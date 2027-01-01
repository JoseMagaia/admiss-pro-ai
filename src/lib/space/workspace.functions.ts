import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { spaceCtx, scopedDb, guard } from "@/lib/dashboard-helpers";
import type { SpaceConfig } from "./config";
import type { QueueRow } from "./workspace.server";

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGERS = ["super_admin", "admin"] as const;

/** Signed-in caller + Space-scoped client + that Space's configuration. Null when not allowed. */
async function session(opts: { team?: boolean } = {}) {
  const { getRequestUser } = await import("@/integrations/supabase/role-guard.server");
  const me = await getRequestUser();
  if (!me?.role) return null;
  // Internal workspace: the client role has no access, by design.
  const { TEAM_ROLES } = await import("@/lib/roles");
  if (!(TEAM_ROLES as readonly string[]).includes(me.role)) return null;
  const ctx = await spaceCtx();
  if (!ctx || (ctx.status === "suspended" && !ctx.isSuperAdmin)) return null;
  const db = await scopedDb();
  const { loadSpaceConfig } = await import("./config.server");
  const cfg = await loadSpaceConfig(db, ctx, me.userId, opts);
  return { me, db, cfg, isManager: me.role === "super_admin" || me.role === "admin" };
}

export const getSpaceConfig = createServerFn({ method: "GET" }).handler(async (): Promise<SpaceConfig | null> => {
  const s = await session({ team: true });
  return s?.cfg ?? null;
});

/* ------------------------------ TODAY ------------------------------ */

export const getToday = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ queue: z.string().max(60).nullable().optional(), page: z.number().int().min(0).max(10_000).default(0), sort: z.enum(["recommended", "newest", "oldest", "name"]).default("recommended") }).parse(d ?? {}))
  .handler(async ({ data }) => {
    const empty = { queues: [] as { code: string; count: number; mapped: boolean }[], active: null as string | null, rows: [] as QueueRow[], total: 0, pageSize: 25 };
    const s = await session();
    if (!s) return empty;
    const { queuesForRole, queueStageKeys } = await import("./config");
    const W = await import("./workspace.server");
    const now = new Date();
    const defs = queuesForRole(s.me.role, s.cfg.rules);
    const queues = await Promise.all(
      defs.map(async (q) => {
        if (q.kind === "records") {
          const keys = queueStageKeys(q, s.cfg.stages);
          return { code: q.code, count: await W.countRecordQueue(s.db, q, s.cfg, now), mapped: keys === null || keys.length > 0 };
        }
        const { appts } = await W.listAppointmentQueue(s.db, q, s.cfg, now);
        return { code: q.code, count: appts.length, mapped: true };
      }),
    );
    const active = defs.find((q) => q.code === data.queue) ?? defs.find((q) => (queues.find((x) => x.code === q.code)?.count ?? 0) > 0) ?? defs[0];
    if (!active) return empty;
    const res = active.kind === "records"
      ? await W.listRecordQueue(s.db, active, s.cfg, now, data.page, data.sort)
      : await W.appointmentRows(s.db, active, s.cfg, now, data.page, data.sort);
    return { queues, active: active.code, rows: res.rows, total: res.total, pageSize: W.PAGE_SIZE };
  });

/* ------------------------- RECORD WORKSPACE ------------------------- */

export const findRecordId = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ phone: z.string().min(3).max(60) }).parse(d))
  .handler(async ({ data }) => {
    const s = await session();
    if (!s) return { id: null as string | null };
    const exact = await s.db.from("leads").select("id").eq("phone_number", data.phone).limit(1).maybeSingle();
    if (exact.data?.id) return { id: exact.data.id as string };
    const digits = data.phone.replace(/\D/g, "");
    if (digits.length < 7) return { id: null };
    const { data: rows } = await s.db.from("leads").select("id, phone_number").ilike("phone_number", `%${digits.slice(-7)}`).limit(20);
    const hit = ((rows ?? []) as any[]).find((r) => String(r.phone_number ?? "").replace(/\D/g, "").slice(-9) === digits.slice(-9));
    return { id: (hit?.id as string | undefined) ?? null };
  });

export const getRecord = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().max(60) }).parse(d))
  .handler(async ({ data }) => {
    const s = await session();
    if (!s || !UUID.test(data.id)) return null;
    const W = await import("./workspace.server");
    const { data: lead } = await s.db.from("leads").select("*").eq("id", data.id).maybeSingle();
    if (!lead) return null;
    const phone = String((lead as any).phone_number ?? "");
    const [acts, msgs, appts, outs, conv] = await Promise.all([
      s.db.from("activities").select("*").eq("lead_id", data.id).order("occurred_at", { ascending: false }).limit(500),
      s.db.from("whatsapp_messages").select("id, message_content, sender, message_type, received_at, attachment_url, attachment_mime, attachment_kind, delivery_status").eq("phone_number", phone).order("received_at", { ascending: false }).limit(60),
      s.db.from("appointments").select("*").eq("lead_id", data.id).order("appointment_date", { ascending: false }).limit(100),
      s.db.from("meeting_outcomes").select("*").eq("lead_id", data.id).order("created_at", { ascending: false }).limit(100),
      s.db.from("conversations").select("human_takeover, status").eq("phone_number", phone).limit(1).maybeSingle(),
    ]);
    const [row] = await W.enrich(s.db, [lead], s.cfg, new Date());
    return {
      row: row ?? null,
      activities: ((acts.data ?? []) as any[]).map((a) => ({
        id: a.id as string, type: a.event_type as string, at: a.occurred_at as string, actorType: a.actor_type as string,
        actorId: (a.actor_id ?? null) as string | null, actorLabel: (a.actor_label ?? null) as string | null,
        channel: (a.channel ?? null) as string | null, disposition: (a.disposition_code ?? null) as string | null,
        summary: (a.summary ?? null) as string | null, metadata: JSON.stringify(a.metadata ?? {}),
        backfilled: !!a.backfilled, pinned: !!a.pinned,
      })),
      messages: ((msgs.data ?? []) as any[]).map(W.flatRow),
      appointments: ((appts.data ?? []) as any[]).map(W.flatRow),
      outcomes: ((outs.data ?? []) as any[]).map(W.flatRow),
      humanTakeover: !!(conv.data as any)?.human_takeover,
    };
  });

const logSchema = z.object({
  leadId: z.string().uuid(),
  type: z.enum(["call", "note", "payment_requested", "payment_received", "document_checked"]),
  disposition: z.string().max(80).nullable().optional(),
  note: z.string().max(4000).nullable().optional(),
  nextAction: z.string().max(200).nullable().optional(),
  nextActionAt: z.string().max(40).nullable().optional(),
  clearNext: z.boolean().optional(),
});

export const logActivity = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => logSchema.parse(d))
  .handler(async ({ data }) => {
    const s = await session();
    if (!s) return { ok: false, error: "forbidden" };
    const { eventForLog, taxValues } = await import("./config");
    const { data: lead } = await s.db.from("leads").select("id, phone_number").eq("id", data.leadId).maybeSingle();
    if (!lead) return { ok: false, error: "not_found" };
    const disp = data.type === "call" && data.disposition
      ? taxValues(s.cfg, "call_disposition").find((v) => v.code === data.disposition) ?? null
      : null;
    if (data.type === "call" && data.disposition && !disp) return { ok: false, error: "unknown_disposition" };
    if (data.type === "note" && !data.note?.trim()) return { ok: false, error: "empty_note" };
    const { error } = await s.db.from("activities").insert({
      lead_id: data.leadId,
      phone_number: (lead as any).phone_number,
      event_type: eventForLog(data.type, disp),
      actor_type: "user",
      actor_id: s.me.userId,
      actor_label: s.me.email,
      channel: data.type === "call" ? "phone" : null,
      disposition_code: disp?.code ?? null,
      summary: data.note?.trim() || null,
      metadata: { v: 1, next_action: data.nextAction ?? null, next_action_at: data.nextActionAt ?? null },
    });
    if (error) return { ok: false, error: error.message };
    if (data.nextActionAt || data.clearNext) {
      await s.db.from("leads").update({
        next_action: data.clearNext ? null : data.nextAction?.trim() || null,
        next_action_at: data.clearNext ? null : data.nextActionAt,
      }).eq("id", data.leadId);
    }
    return { ok: true, error: null };
  });

const outcomeSchema = z.object({
  leadId: z.string().uuid(),
  appointmentId: z.string().uuid().nullable().optional(),
  outcome: z.string().min(1).max(80),
  values: z.record(z.string().max(60), z.string().max(80)).default({}),
  followUpDate: z.string().max(40).nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
});

export const recordOutcome = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => outcomeSchema.parse(d))
  .handler(async ({ data }) => {
    const s = await session();
    if (!s) return { ok: false, error: "forbidden", stage: null as string | null };
    const { taxValues, taxLabel } = await import("./config");
    const W = await import("./workspace.server");
    const outcome = taxValues(s.cfg, "appointment_outcome").find((v) => v.code === data.outcome);
    if (!outcome) return { ok: false, error: "unknown_outcome", stage: null };
    for (const [tax, code] of Object.entries(data.values)) {
      if (!taxValues(s.cfg, tax).some((v) => v.code === code)) return { ok: false, error: "unknown_value", stage: null };
    }
    const nextStep = data.values["next_step"] ?? null;
    if (!nextStep && taxValues(s.cfg, "next_step").length > 0) return { ok: false, error: "next_step_required", stage: null };

    const { data: lead } = await s.db.from("leads").select("id, phone_number, lead_name, qualification_status").eq("id", data.leadId).maybeSingle();
    const l = lead as { id: string; phone_number: string; lead_name: string | null; qualification_status: string | null } | null;
    if (!l) return { ok: false, error: "not_found", stage: null };
    let appt: { id: string; appointment_date: string | null } | null = null;
    if (data.appointmentId) {
      const r = await s.db.from("appointments").select("id, appointment_date, lead_id").eq("id", data.appointmentId).maybeSingle();
      appt = (r.data as any) ?? null;
      if (!appt) return { ok: false, error: "not_found", stage: null };
    }

    const { obstacle, readiness, next_step: _ns, ...extra } = data.values;
    void _ns;
    const workflow = typeof outcome.meta["workflow"] === "string" ? (outcome.meta["workflow"] as string) : null;
    const { error } = await s.db.from("meeting_outcomes").insert({
      lead_id: l.id,
      phone_number: l.phone_number,
      lead_name: l.lead_name,
      appointment_id: appt?.id ?? null,
      meeting_date: appt?.appointment_date ?? new Date().toISOString(),
      outcome: outcome.code,
      commitment_level: readiness ?? null,
      main_obstacle: obstacle ?? null,
      next_action: nextStep,
      follow_up_date: data.followUpDate || null,
      internal_notes: data.notes?.trim() || null,
      workflow_triggered: workflow,
      recorded_by: s.me.email ?? "Team",
      values: extra,
    });
    if (error) return { ok: false, error: error.message, stage: null };

    const target = typeof outcome.meta["target_stage"] === "string" ? (outcome.meta["target_stage"] as string) : null;
    const validTarget = target && s.cfg.stages.some((st) => st.keys.includes(target)) ? target : null;
    const update: Record<string, unknown> = { change_actor: W.actorTag(s.me) };
    if (validTarget) update["qualification_status"] = validTarget;
    if (nextStep) update["next_action"] = taxLabel(s.cfg, "next_step", nextStep);
    if (data.followUpDate) update["next_action_at"] = new Date(data.followUpDate).toISOString();
    await s.db.from("leads").update(update).eq("id", l.id);
    if (validTarget) {
      try {
        const { emitQualifiedForLead } = await import("@/lib/conversion-tracking.server");
        await emitQualifiedForLead({ db: s.db, leadId: l.id, stageKey: validTarget, actor: "outcome" });
      } catch (e) {
        console.error("Conversion qualified emit failed:", (e as Error)?.message ?? e);
      }
    }
    if (appt) await s.db.from("appointments").update({ status: "completed" }).eq("id", appt.id).in("status", ["pending", "confirmed"]);

    // Space-configured automation: enroll in the follow-up workflow named on the outcome (best-effort).
    let workflowStatus = "none";
    if (workflow) {
      try {
        const { enrollLeadInWorkflowByName } = await import("@/lib/admissions.server");
        const res = await enrollLeadInWorkflowByName({ workflowName: workflow, phone: l.phone_number, leadId: l.id, workspaceId: null, sendNow: false, startDelayMs: 60_000 });
        workflowStatus = res.status;
      } catch (e) {
        console.error("Outcome workflow enrollment failed:", e);
        workflowStatus = "failed";
      }
    }
    await W.audit(s.db, s.me, "meeting_outcome_recorded", "lead", l.id, {
      outcome: outcome.code, new_stage: validTarget, appointment_id: appt?.id ?? null, next_step: nextStep, workflow, workflow_status: workflowStatus,
    });
    return { ok: true, error: null, stage: validTarget };
  });

export const changeStage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ leadId: z.string().uuid(), stage: z.string().min(1).max(120), overrideReason: z.string().max(500).nullable().optional() }).parse(d))
  .handler(async ({ data }) => {
    const s = await session();
    if (!s) return { ok: false, error: "forbidden" };
    const W = await import("./workspace.server");
    if (!s.cfg.stages.some((st) => st.keys.includes(data.stage))) return { ok: false, error: "unknown_stage" };
    const { data: lead } = await s.db.from("leads").select("id, qualification_status").eq("id", data.leadId).maybeSingle();
    if (!lead) return { ok: false, error: "not_found" };
    if (await W.stageExitBlocked(s.db, s.cfg, lead as any, data.stage)) {
      const reason = data.overrideReason?.trim();
      if (!s.isManager || !reason) return { ok: false, error: "outcome_required" };
      await W.audit(s.db, s.me, "stage_rule_override", "lead", data.leadId, { from: (lead as any).qualification_status, to: data.stage, reason });
    }
    const { error } = await s.db.from("leads").update({ qualification_status: data.stage, change_actor: W.actorTag(s.me) }).eq("id", data.leadId);
    if (!error) {
      try {
        const { emitQualifiedForLead } = await import("@/lib/conversion-tracking.server");
        await emitQualifiedForLead({ db: s.db, leadId: data.leadId, stageKey: data.stage, actor: "manual" });
      } catch (e) {
        console.error("Conversion qualified emit failed:", (e as Error)?.message ?? e);
      }
    }
    return { ok: !error, error: error?.message ?? null };
  });

export const assignOwner = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ leadId: z.string().uuid(), ownerId: z.string().uuid().nullable() }).parse(d))
  .handler(async ({ data }) => {
    const s = await session({ team: true });
    if (!s) return { ok: false, error: "forbidden" };
    const W = await import("./workspace.server");
    // Agents may take or release a record themselves; assigning someone else needs a manager.
    if (!s.isManager && data.ownerId !== null && data.ownerId !== s.me.userId) return { ok: false, error: "forbidden" };
    if (data.ownerId && !s.cfg.team.some((m) => m.userId === data.ownerId)) return { ok: false, error: "not_in_space" };
    const { error } = await s.db.from("leads").update({ owner_user_id: data.ownerId, change_actor: W.actorTag(s.me) }).eq("id", data.leadId);
    return { ok: !error, error: error?.message ?? null };
  });

export const bulkUpdateRecords = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({
      ids: z.array(z.string().uuid()).min(1).max(500),
      ownerId: z.string().uuid().nullable().optional(),
      stage: z.string().max(120).optional(),
    }).parse(d),
  )
  .handler(async ({ data }) => {
    const s = await session({ team: true });
    if (!s || !s.isManager) return { ok: false, error: "forbidden", updated: 0 };
    const W = await import("./workspace.server");
    const update: Record<string, unknown> = { change_actor: W.actorTag(s.me) };
    if (data.ownerId !== undefined) {
      if (data.ownerId && !s.cfg.team.some((m) => m.userId === data.ownerId)) return { ok: false, error: "not_in_space", updated: 0 };
      update["owner_user_id"] = data.ownerId;
    }
    if (data.stage !== undefined) {
      if (!s.cfg.stages.some((st) => st.keys.includes(data.stage as string))) return { ok: false, error: "unknown_stage", updated: 0 };
      update["qualification_status"] = data.stage;
    }
    if (Object.keys(update).length === 1) return { ok: false, error: "nothing_to_do", updated: 0 };
    let updated = 0;
    for (let i = 0; i < data.ids.length; i += 100) {
      const { data: rows, error } = await s.db.from("leads").update(update).in("id", data.ids.slice(i, i + 100)).select("id");
      if (error) return { ok: false, error: error.message, updated };
      updated += (rows ?? []).length;
    }
    await W.audit(s.db, s.me, "bulk_record_update", "lead", null, { count: updated, owner_id: data.ownerId ?? undefined, stage: data.stage ?? undefined, ids: data.ids.slice(0, 50) });
    return { ok: true, error: null, updated };
  });

export const pinActivity = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), pinned: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    const s = await session();
    if (!s) return { ok: false };
    const { error } = await s.db.from("activities").update({ pinned: data.pinned }).eq("id", data.id);
    return { ok: !error };
  });

/* --------------------------- DASHBOARD --------------------------- */

export const getFunnelData = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ from: z.string().max(40).nullable().optional(), to: z.string().max(40).nullable().optional() }).parse(d ?? {}))
  .handler(async ({ data }) => {
    const empty = { records: [] as Record<string, string | number | boolean | null>[], appointments: [] as Record<string, string | number | boolean | null>[], outcomes: [] as { appointment_id: string | null; lead_id: string | null; created_at: string }[], callsAttempted: 0, callsCompleted: 0 };
    const s = await session();
    if (!s || !s.isManager) return empty;
    const W = await import("./workspace.server");
    const cols = ["id", "lead_name", "phone_number", "qualification_status", "owner_user_id", "source", "created_at", "custom_values",
      ...new Set(s.cfg.fields.filter((f) => f.reportable && f.sourceColumn && /^[a-z_]+$/.test(f.sourceColumn)).map((f) => f.sourceColumn as string))].join(", ");
    const ranged = (q: any, col: string) => {
      let x = q;
      if (data.from) x = x.gte(col, data.from);
      if (data.to) x = x.lte(col, data.to);
      return x;
    };
    const [records, appointments, outcomes, attempted, completed] = await Promise.all([
      W.readAll<any>((a, b) => ranged(s.db.from("leads").select(cols), "created_at").order("created_at", { ascending: false }).order("id", { ascending: true }).range(a, b)),
      W.readAll<any>((a, b) => ranged(s.db.from("appointments").select("id, lead_id, lead_name, appointment_date, status, created_at"), "created_at").order("created_at", { ascending: false }).order("id", { ascending: true }).range(a, b)),
      W.readAll<any>((a, b) => s.db.from("meeting_outcomes").select("id, appointment_id, lead_id, created_at").order("created_at", { ascending: false }).order("id", { ascending: true }).range(a, b)),
      ranged(s.db.from("activities").select("id", { count: "exact", head: true }).eq("event_type", "call_attempted"), "occurred_at"),
      ranged(s.db.from("activities").select("id", { count: "exact", head: true }).eq("event_type", "call_completed"), "occurred_at"),
    ]);
    return {
      records: records.map(W.flatRow),
      appointments: appointments.map(W.flatRow),
      outcomes: outcomes.map((o) => ({ appointment_id: o.appointment_id ?? null, lead_id: o.lead_id ?? null, created_at: o.created_at as string })),
      callsAttempted: attempted.count ?? 0,
      callsCompleted: completed.count ?? 0,
    };
  });

/* --------------------------- SPACE SETUP --------------------------- */

const setupSchema = z.object({
  locale: z.enum(["en", "pt", "es"]),
  timezone: z.string().min(1).max(60),
  currency: z.string().regex(/^[A-Z]{3}$/),
  terminology: z.record(z.string().max(5), z.record(z.string().max(30), z.string().max(60))),
  requireOutcomeBeforeStageExit: z.boolean(),
  staleDays: z.number().int().min(1).max(365),
  stages: z.array(z.object({
    id: z.string().uuid(),
    type: z.enum(["open", "won", "lost", "paused"]),
    slaHours: z.number().int().min(1).max(8760).nullable(),
    funnelStep: z.string().max(40).nullable(),
  })).max(200),
});

export const saveSpaceSetup = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => setupSchema.parse(d))
  .handler(async ({ data }) => {
    let me;
    try { me = await guard([...MANAGERS]); } catch { return { ok: false, error: "forbidden" }; }
    const s = await session();
    if (!s) return { ok: false, error: "forbidden" };
    const { FUNNEL_STEPS } = await import("./config");
    const W = await import("./workspace.server");
    try { new Intl.DateTimeFormat("en", { timeZone: data.timezone }); } catch { return { ok: false, error: "bad_timezone" }; }
    const rules = { ...s.cfg.rules, requireOutcomeBeforeStageExit: data.requireOutcomeBeforeStageExit, staleDays: data.staleDays };
    const row = { locale: data.locale, timezone: data.timezone, currency: data.currency, terminology: data.terminology, rules, updated_at: new Date().toISOString() };
    const { data: existing } = await s.db.from("space_settings").select("space_id").maybeSingle();
    const res = existing ? await s.db.from("space_settings").update(row) : await s.db.from("space_settings").insert(row);
    if (res.error) return { ok: false, error: res.error.message };
    for (const st of data.stages) {
      const step = st.funnelStep && (FUNNEL_STEPS as readonly string[]).includes(st.funnelStep) ? st.funnelStep : null;
      await s.db.from("pipeline_stages").update({ stage_type: st.type, sla_hours: st.slaHours, funnel_step: st.type === "lost" ? null : step }).eq("id", st.id);
    }
    await W.audit(s.db, me, "space_setup_changed", "space", s.cfg.spaceId, { locale: data.locale, timezone: data.timezone, currency: data.currency, stages: data.stages.length });
    return { ok: true, error: null };
  });

export const applySpaceBlueprint = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ code: z.string().max(40) }).parse(d))
  .handler(async ({ data }) => {
    let me;
    try { me = await guard([...MANAGERS]); } catch { return { ok: false, error: "forbidden" }; }
    const s = await session();
    if (!s) return { ok: false, error: "forbidden" };
    const { findBlueprint } = await import("./blueprints");
    const { applyBlueprint } = await import("./config.server");
    const W = await import("./workspace.server");
    const bp = findBlueprint(data.code);
    if (!bp) return { ok: false, error: "unknown_blueprint" };
    const res = await applyBlueprint(s.db, bp);
    await W.audit(s.db, me, "blueprint_applied", "space", s.cfg.spaceId, { blueprint: bp.code, ...res });
    return { ok: true, error: null };
  });
