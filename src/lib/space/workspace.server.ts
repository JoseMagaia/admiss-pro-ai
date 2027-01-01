// Server-only helpers for the Today queues, Record Workspace and funnel dashboard.
// `db` is always the Space-scoped client, so every read and write is limited to the active Space.
import {
  CALL_EVENTS, dayBounds, hasOutcome, outcomesDue, queueStageKeys, recordQueueOrder, SLA_RISK_RATIO, sortAppointmentQueue, stageForKey,
  type ApptLite, type OutcomeLite, type QueueDef, type SpaceConfig, type TodaySort,
} from "./config";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any;

export const PAGE_SIZE = 25;

export interface QueueRow {
  leadId: string | null;
  name: string | null;
  phone: string | null;
  stageKey: string;
  ownerId: string | null;
  score: number | null;
  source: string | null;
  stageEnteredAt: string | null;
  nextAction: string | null;
  nextActionAt: string | null;
  attempts: number;
  lastDisposition: string | null;
  lastActivityAt: string | null;
  appointment: { id: string; date: string | null; status: string; type: string | null; meetingUrl: string | null } | null;
  outcomeDue: boolean;
  record: Record<string, string | number | boolean | null>;
}

const LEAD_COLS = "*";

function flat(o: Record<string, unknown> | null | undefined): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(o ?? {})) {
    out[k] = v === null || v === undefined ? null
      : typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : JSON.stringify(v);
  }
  return out;
}
export const flatRow = flat;

/** Apply a record queue's rule as database filters. Returns null when nothing can match. */
export function applyQueueFilter(q0: any, def: QueueDef, cfg: SpaceConfig, now: Date): any | null {
  let q = q0;
  const keys = queueStageKeys(def, cfg.stages);
  if (keys !== null) {
    if (keys.length === 0) return null;
    if (!def.sla) q = q.in("qualification_status", keys);
  }
  if (def.owner === "me") {
    if (!cfg.userId) return null;
    q = q.eq("owner_user_id", cfg.userId);
  }
  if (def.owner === "unassigned") q = q.is("owner_user_id", null);
  if (def.nextActionDue) q = q.lte("next_action_at", dayBounds(cfg.timezone, now).end.toISOString());
  if (def.sla) {
    const parts = cfg.stages
      .filter((s) => s.type === "open" && s.slaHours && s.keys.length > 0)
      .map((s) => {
        const cutoff = new Date(now.getTime() - (s.slaHours as number) * 3600_000 * SLA_RISK_RATIO).toISOString();
        return `and(qualification_status.in.(${s.keys.map((k) => `"${k}"`).join(",")}),stage_entered_at.lt."${cutoff}")`;
      });
    if (parts.length === 0) return null;
    q = q.or(parts.join(","));
  }
  if (def.stale) {
    const days = cfg.rules.staleDays ?? 7;
    q = q.lt("stage_entered_at", new Date(now.getTime() - days * 86400_000).toISOString());
  }
  return q;
}

export async function countRecordQueue(db: Db, def: QueueDef, cfg: SpaceConfig, now: Date): Promise<number> {
  const q = applyQueueFilter(db.from("leads").select("id", { count: "exact", head: true }), def, cfg, now);
  if (!q) return 0;
  const { count } = await q;
  return count ?? 0;
}

/** Call attempts, last call result, last activity and next appointment for a page of records. */
export async function enrich(db: Db, leads: any[], cfg: SpaceConfig, now: Date): Promise<QueueRow[]> {
  const ids = leads.map((l) => l.id as string);
  if (ids.length === 0) return [];
  const [{ data: acts }, { data: appts }, { data: outs }] = await Promise.all([
    db.from("activities").select("lead_id, event_type, disposition_code, occurred_at").in("lead_id", ids).order("occurred_at", { ascending: false }).limit(2000),
    db.from("appointments").select("id, lead_id, appointment_date, status, appointment_type, meeting_url").in("lead_id", ids).neq("status", "archived").order("appointment_date", { ascending: true }).limit(1000),
    db.from("meeting_outcomes").select("appointment_id, lead_id, created_at").in("lead_id", ids).limit(1000),
  ]);
  const outcomes = (outs ?? []) as OutcomeLite[];
  return leads.map((l) => {
    const mine = ((acts ?? []) as any[]).filter((a) => a.lead_id === l.id);
    const calls = mine.filter((a) => CALL_EVENTS.includes(a.event_type));
    const mineAppts = ((appts ?? []) as any[]).filter((a) => a.lead_id === l.id);
    const due = outcomesDue(mineAppts as ApptLite[], outcomes, now.getTime());
    const upcoming = mineAppts.find((a) => a.appointment_date && new Date(a.appointment_date).getTime() >= now.getTime() && a.status !== "cancelled");
    const pick = (due[0] as any) ?? upcoming ?? null;
    return {
      leadId: l.id,
      name: l.lead_name ?? null,
      phone: l.phone_number ?? null,
      stageKey: l.qualification_status ?? "",
      ownerId: l.owner_user_id ?? null,
      score: l.score ?? null,
      source: l.source ?? null,
      stageEnteredAt: l.stage_entered_at ?? null,
      nextAction: l.next_action ?? null,
      nextActionAt: l.next_action_at ?? null,
      attempts: calls.length,
      lastDisposition: calls[0]?.disposition_code ?? null,
      lastActivityAt: mine[0]?.occurred_at ?? null,
      appointment: pick ? { id: pick.id, date: pick.appointment_date, status: pick.status, type: pick.appointment_type ?? null, meetingUrl: pick.meeting_url ?? null } : null,
      outcomeDue: due.length > 0,
      record: flat(l),
    };
  });
}

export async function listRecordQueue(db: Db, def: QueueDef, cfg: SpaceConfig, now: Date, page: number, sort: TodaySort = "recommended") {
  const base = applyQueueFilter(db.from("leads").select(LEAD_COLS, { count: "exact" }), def, cfg, now);
  if (!base) return { rows: [] as QueueRow[], total: 0 };
  const order = recordQueueOrder(def, sort);
  const from = page * PAGE_SIZE;
  const { data, count } = await base.order(order.column, { ascending: order.ascending, nullsFirst: false }).order("id", { ascending: true }).range(from, from + PAGE_SIZE - 1);
  return { rows: await enrich(db, (data ?? []) as any[], cfg, now), total: count ?? 0 };
}

/** Appointment queues: today's appointments, or past ones still waiting for an outcome. */
export async function listAppointmentQueue(db: Db, def: QueueDef, cfg: SpaceConfig, now: Date) {
  let q = db.from("appointments").select("id, lead_id, phone_number, lead_name, appointment_date, status, appointment_type, meeting_url");
  if (def.when === "today") {
    const { start, end } = dayBounds(cfg.timezone, now);
    q = q.gte("appointment_date", start.toISOString()).lte("appointment_date", end.toISOString()).not("status", "in", "(cancelled,archived)");
  } else {
    q = q.lt("appointment_date", now.toISOString()).not("status", "in", "(cancelled,archived)");
  }
  const { data } = await q.order("appointment_date", { ascending: def.when === "today" }).limit(1000);
  let appts = (data ?? []) as any[];
  const leadIds = [...new Set(appts.map((a) => a.lead_id).filter(Boolean))] as string[];
  const chunks: string[][] = [];
  for (let i = 0; i < leadIds.length; i += 200) chunks.push(leadIds.slice(i, i + 200));
  const outcomes: OutcomeLite[] = [];
  const leads: any[] = [];
  for (const c of chunks) {
    const [o, l] = await Promise.all([
      db.from("meeting_outcomes").select("appointment_id, lead_id, created_at").in("lead_id", c).limit(1000),
      db.from("leads").select(LEAD_COLS).in("id", c),
    ]);
    outcomes.push(...((o.data ?? []) as OutcomeLite[]));
    leads.push(...((l.data ?? []) as any[]));
  }
  if (def.when === "past_no_outcome") appts = outcomesDue(appts as ApptLite[], outcomes, now.getTime()) as any[];
  return { appts, leads, outcomes };
}

export async function appointmentRows(db: Db, def: QueueDef, cfg: SpaceConfig, now: Date, page: number, sort: TodaySort = "recommended") {
  const loaded = await listAppointmentQueue(db, def, cfg, now);
  const { leads, outcomes } = loaded;
  const appts = sortAppointmentQueue(loaded.appts as any[], sort);
  const slice = appts.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const byId = new Map(leads.map((l) => [l.id, l]));
  const enriched = await enrich(db, slice.map((a) => byId.get(a.lead_id)).filter(Boolean), cfg, now);
  const enrichedById = new Map(enriched.map((r) => [r.leadId, r]));
  const rows: QueueRow[] = slice.map((a) => {
    const base = a.lead_id ? enrichedById.get(a.lead_id) : undefined;
    const appointment = { id: a.id, date: a.appointment_date, status: a.status, type: a.appointment_type ?? null, meetingUrl: a.meeting_url ?? null };
    const due = !!a.appointment_date && new Date(a.appointment_date).getTime() < now.getTime() && !hasOutcome(a as ApptLite, outcomes);
    if (base) return { ...base, appointment, outcomeDue: due };
    return {
      leadId: null, name: a.lead_name ?? null, phone: a.phone_number ?? null, stageKey: "", ownerId: null, score: null, source: null,
      stageEnteredAt: null, nextAction: null, nextActionAt: null, attempts: 0, lastDisposition: null, lastActivityAt: null,
      appointment, outcomeDue: due, record: {},
    };
  });
  return { rows, total: appts.length };
}

/** Read every matching row in 1,000-row pages (the Data API caps a single response). */
export async function readAll<T>(build: (from: number, to: number) => any, max = 50_000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

export async function audit(db: Db, me: { email: string | null; role: string | null }, action: string, entityType: string, entityId: string | null, details: Record<string, unknown>) {
  await db.from("audit_logs").insert({ actor_email: me.email, actor_role: me.role, action, entity_type: entityType, entity_id: entityId, details });
}

export const actorTag = (me: { userId: string; email: string | null }) => `user|${me.userId}|${(me.email ?? "").replace(/\|/g, " ")}`;

/**
 * Space rule: a record may not leave an appointment stage while a past appointment has no outcome.
 * Returns true when the move must be blocked (unless a manager overrides with a reason).
 */
export async function stageExitBlocked(db: Db, cfg: SpaceConfig, lead: { id: string; qualification_status: string | null }, toStage: string, now = Date.now()): Promise<boolean> {
  if (!cfg.rules.requireOutcomeBeforeStageExit) return false;
  const cur = stageForKey(cfg.stages, lead.qualification_status);
  if (!cur || !["appointment_scheduled", "showed"].includes(cur.funnelStep ?? "")) return false;
  if (cur.keys.includes(toStage)) return false;
  const [{ data: appts }, { data: outs }] = await Promise.all([
    db.from("appointments").select("id, lead_id, appointment_date, status").eq("lead_id", lead.id).limit(200),
    db.from("meeting_outcomes").select("appointment_id, lead_id, created_at").eq("lead_id", lead.id).limit(200),
  ]);
  return outcomesDue((appts ?? []) as ApptLite[], (outs ?? []) as OutcomeLite[], now).length > 0;
}
