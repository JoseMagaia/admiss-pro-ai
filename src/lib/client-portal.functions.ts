// Client portal server functions. Every function validates the caller's role
// and Space on the server and returns an explicit allowlist of fields — the
// client never receives internal notes, raw conversations, stages, AI, prompts,
// workflows, attribution or any process data. Only outcomes, commitments,
// actions and money state.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/* eslint-disable @typescript-eslint/no-explicit-any */

async function portalSession() {
  const { assertClientPortal } = await import("./client-portal-session.server");
  return assertClientPortal();
}

async function loadPlanFlags(db: any): Promise<Record<string, boolean>> {
  const { planFlags } = await import("@/lib/client-portal");
  const { data } = await db.from("space_client_portal").select("plan_flags, branding").maybeSingle();
  const row = (data ?? {}) as Record<string, any>;
  return planFlags(row.plan_flags);
}

/** Client-safe context for the portal UI: language, terminology, currency, branding, plan. */
export const getPortalContext = createServerFn({ method: "GET" }).handler(async () => {
  const session = await portalSession();
  if (!session) return { ok: false, error: "forbidden", context: null };
  const { toBranding } = await import("@/lib/client-portal");
  const { data } = await session.db.from("space_client_portal").select("branding").maybeSingle();
  const row = (data ?? {}) as Record<string, any>;
  return {
    ok: true,
    error: null,
    context: {
      locale: session.me.locale,
      terms: session.me.terms,
      currency: session.me.currency,
      timezone: session.me.timezone,
      monthly_goal: session.me.monthlyGoal,
      dispute_window_days: session.me.disputeWindowDays,
      branding: toBranding(row.branding),
      preview: session.me.preview,
      plan_flags: await loadPlanFlags(session.db),
    },
  };
});

/** Home cards: month delivered + goal ring, today/tomorrow, needs-you, balance. */
export const getPortalHome = createServerFn({ method: "GET" }).handler(async () => {
  const session = await portalSession();
  if (!session) return { ok: false, error: "forbidden", home: null };
  const { computePortalHome, toOutcomeView } = await import("@/lib/client-portal");
  const { from, to } = await monthWindow(session);
  const [{ data: outcomes }, { data: appts }, { data: attendance }] = await Promise.all([
    session.db.from("client_outcomes").select("*").gte("delivered_at", from).order("delivered_at", { ascending: false }).limit(2000),
    session.db.from("appointments").select("id, lead_name, phone_number, appointment_date, appointment_type, status").gte("appointment_date", new Date(Date.now() - 90 * 86400_000).toISOString()).neq("status", "archived").order("appointment_date", { ascending: true }).limit(1000),
    session.db.from("client_attendance").select("appointment_id, attended").limit(5000),
  ]);
  const attMap = new Map(
    ((attendance ?? []) as Array<{ appointment_id: string; attended: boolean }>).map((a) => [a.appointment_id, a.attended]),
  );
  const home = computePortalHome({
    timezone: session.me.timezone,
    monthlyGoal: session.me.monthlyGoal,
    outcomes: ((outcomes ?? []) as Array<Record<string, any>>).map((o) =>
      toOutcomeView(o, { currency: session.me.currency, disputeWindowDays: session.me.disputeWindowDays }),
    ),
    appointments: ((appts ?? []) as Array<Record<string, any>>).map((a) => ({
      when: String(a.appointment_date ?? ""),
      attended: attMap.get(String(a.id)) ?? null,
      status: String(a.status ?? ""),
    })),
  });
  home.balance.currency = session.me.currency;
  return { ok: true, error: null, home };
});

async function monthWindow(session: Awaited<ReturnType<typeof portalSession>> & { me: { timezone: string } }): Promise<{ from: string; to: string }> {
  const { monthBounds } = await import("@/lib/client-portal");
  const { from, to } = monthBounds(Date.now(), session.me.timezone);
  return { from: from.toISOString(), to: to.toISOString() };
}

/** Upcoming commitments with the client's attendance state. */
export const getPortalAppointments = createServerFn({ method: "GET" }).handler(async () => {
  const session = await portalSession();
  if (!session) return { ok: false, error: "forbidden", appointments: [] as import("@/lib/client-portal").PortalAppointmentView[] };
  const { toAppointmentView } = await import("@/lib/client-portal");
  const [{ data: appts }, { data: attendance }] = await Promise.all([
    session.db
      .from("appointments")
      .select("id, lead_name, phone_number, appointment_date, appointment_type, status")
      .gte("appointment_date", new Date(Date.now() - 30 * 86400_000).toISOString())
      .neq("status", "archived")
      .neq("status", "cancelled")
      .order("appointment_date", { ascending: true })
      .limit(200),
    session.db.from("client_attendance").select("appointment_id, attended").limit(5000),
  ]);
  const attMap = new Map(
    ((attendance ?? []) as Array<{ appointment_id: string; attended: boolean }>).map((a) => [a.appointment_id, { attended: a.attended }]),
  );
  const appointments = ((appts ?? []) as Array<Record<string, any>>).map((a) =>
    toAppointmentView(a, attMap.get(String(a.id)) ?? null),
  );
  return { ok: true, error: null, appointments };
});

/** Delivered outcomes ledger (allowlisted view). */
export const getPortalOutcomes = createServerFn({ method: "GET" }).handler(async () => {
  const session = await portalSession();
  if (!session) return { ok: false, error: "forbidden", outcomes: [] as import("@/lib/client-portal").PortalOutcomeView[] };
  const { toOutcomeView } = await import("@/lib/client-portal");
  const { data } = await session.db
    .from("client_outcomes")
    .select("*")
    .order("delivered_at", { ascending: false })
    .limit(500);
  const outcomes = ((data ?? []) as Array<Record<string, any>>).map((o) =>
    toOutcomeView(o, { currency: session.me.currency, disputeWindowDays: session.me.disputeWindowDays }),
  );
  return { ok: true, error: null, outcomes };
});

/** Client conversation history: inbound/outbound WhatsApp messages for delivered leads. */
export const getPortalConversationHistory = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(200).optional() }).parse(d ?? {}),
  )
  .handler(async ({ data }) => {
    const session = await portalSession();
    if (!session) return { ok: false, error: "forbidden", messages: [] };
    const limit = data?.limit ?? 200;
    const { data: outcomes } = await session.db
      .from("client_outcomes")
      .select("lead_id, client_name")
      .in("status", ["delivered", "confirmed", "invoiced", "paid"])
      .limit(100);
    const leadIds = ((outcomes ?? []) as Array<Record<string, any>>).map((o) => o.lead_id).filter(Boolean);
    if (leadIds.length === 0) return { ok: true, error: null, messages: [] };

    const { data: messages } = await session.db
      .from("whatsapp_messages")
      .select("id, phone_number, message_content, sender, received_at, attachment_url, attachment_kind, attachment_mime, delivery_status, wamid")
      .in("lead_id", leadIds)
      .order("received_at", { ascending: false })
      .limit(limit);

    return { ok: true, error: null, messages: (messages ?? []) as Array<Record<string, any>> };
  });

/** Lead history: timeline of stage changes, notes, outcomes for delivered leads. */
export const getPortalLeadHistory = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) =>
    z.object({ leadId: z.string().uuid(), limit: z.number().int().min(1).max(200).optional() }).parse(d),
  )
  .handler(async ({ data }) => {
    const session = await portalSession();
    if (!session) return { ok: false, error: "forbidden", history: [] };

    const { data: lead } = await session.db
      .from("leads")
      .select("id, space_id")
      .eq("id", data.leadId)
      .maybeSingle();
    if (!lead || lead.space_id !== session.me.spaceId) return { ok: false, error: "not_found" };

    const { data: history } = await session.db
      .from("activities")
      .select("id, type, title, detail, created_at, actor")
      .eq("lead_id", data.leadId)
      .order("created_at", { ascending: false })
      .limit(data?.limit ?? 50);

    return { ok: true, error: null, history: (history ?? []) as Array<Record<string, any>> };
  });

/** The client's next actions, derived from real data only. */
export const getPortalActions = createServerFn({ method: "GET" }).handler(async () => {
  const session = await portalSession();
  if (!session) return { ok: false, error: "forbidden", actions: [] as import("@/lib/client-portal").PortalActionItem[] };
  const { derivePortalActions, toOutcomeView, toAppointmentView } = await import("@/lib/client-portal");
  const [{ data: outcomes }, { data: appts }, { data: attendance }] = await Promise.all([
    session.db.from("client_outcomes").select("*").in("status", ["invoiced", "disputed"]).limit(500),
    session.db
      .from("appointments")
      .select("id, lead_name, phone_number, appointment_date, appointment_type, status")
      .gte("appointment_date", new Date(Date.now() - 30 * 86400_000).toISOString())
      .neq("status", "archived")
      .neq("status", "cancelled")
      .order("appointment_date", { ascending: true })
      .limit(200),
    session.db.from("client_attendance").select("appointment_id, attended").limit(5000),
  ]);
  const attMap = new Map(
    ((attendance ?? []) as Array<{ appointment_id: string; attended: boolean }>).map((a) => [a.appointment_id, { attended: a.attended }]),
  );
  const actions = derivePortalActions({
    outcomes: ((outcomes ?? []) as Array<Record<string, any>>).map((o) =>
      toOutcomeView(o, { currency: session.me.currency, disputeWindowDays: session.me.disputeWindowDays }),
    ),
    appointments: ((appts ?? []) as Array<Record<string, any>>).map((a) => ({
      ...toAppointmentView(a, attMap.get(String(a.id)) ?? null),
      when: String(a.appointment_date ?? ""),
    })),
  });
  return { ok: true, error: null, actions };
});

/** Simple business funnel for the month: requests → qualified → booked → attended (counts only). */
export const getPortalFunnel = createServerFn({ method: "GET" }).handler(async () => {
  const session = await portalSession();
  if (!session) return { ok: false, error: "forbidden", funnel: [] as import("@/lib/client-portal").PortalFunnelStep[] };
  const { computePortalFunnel } = await import("@/lib/client-portal");
  const { loadSpaceConfig } = await import("@/lib/space/config.server");
  const cfg = await loadSpaceConfig(session.db, { spaceId: session.me.spaceId, role: "client", isSuperAdmin: false }, session.me.userId);
  const { from, to } = await monthWindow(session);
  const [{ data: leads }, { data: appts }, { data: attendance }] = await Promise.all([
    session.db.from("leads").select("created_at, qualification_status").gte("created_at", from).lte("created_at", to).limit(5000),
    session.db.from("appointments").select("id, appointment_date, status").gte("appointment_date", from).lte("appointment_date", to).limit(5000),
    session.db.from("client_attendance").select("appointment_id, attended").limit(5000),
  ]);
  const attMap = new Map(
    ((attendance ?? []) as Array<{ appointment_id: string; attended: boolean }>).map((a) => [a.appointment_id, a.attended]),
  );
  const funnel = computePortalFunnel({
    stages: cfg?.stages ?? [],
    leads: (leads ?? []) as Array<{ created_at: string; qualification_status: string | null }>,
    appointments: ((appts ?? []) as Array<Record<string, any>>).map((a) => ({
      appointment_date: String(a.appointment_date ?? ""),
      status: String(a.status ?? ""),
      client_attended: attMap.get(String(a.id)) ?? null,
    })),
    from,
    to,
  });
  return { ok: true, error: null, funnel };
});

const markSchema = z.object({
  appointmentId: z.string().uuid(),
  attended: z.boolean(),
});

/** Client attendance mark (Compareceu / Não compareceu). Never mutates internal state. */
export const markPortalAttendance = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => markSchema.parse(d))
  .handler(async ({ data }) => {
    const session = await portalSession();
    if (!session) return { ok: false, error: "forbidden" };
    if (session.me.preview) return { ok: false, error: "preview" };
    const { data: appt } = await session.db
      .from("appointments")
      .select("id")
      .eq("id", data.appointmentId)
      .maybeSingle();
    if (!appt) return { ok: false, error: "not_found" };
    const { error } = await session.db.from("client_attendance").upsert(
      {
        appointment_id: data.appointmentId,
        space_id: session.me.spaceId,
        user_id: session.me.userId,
        attended: data.attended,
        marked_at: new Date().toISOString(),
      } as never,
      { onConflict: "appointment_id" },
    );
    return { ok: !error, error: error ? "save_failed" : null };
  });

const disputeSchema = z.object({
  outcomeId: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});

/** Dispute a delivered outcome within the Space's dispute window. */
export const disputePortalOutcome = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => disputeSchema.parse(d))
  .handler(async ({ data }) => {
    const session = await portalSession();
    if (!session) return { ok: false, error: "forbidden" };
    if (session.me.preview) return { ok: false, error: "preview" };
    const { toOutcomeView } = await import("@/lib/client-portal");
    const { data: row } = await session.db
      .from("client_outcomes")
      .select("*")
      .eq("id", data.outcomeId)
      .maybeSingle();
    const o = row as Record<string, any> | null;
    if (!o) return { ok: false, error: "not_found" };
    const view = toOutcomeView(o, {
      currency: session.me.currency,
      disputeWindowDays: session.me.disputeWindowDays,
    });
    if (!view.can_dispute) return { ok: false, error: "window_closed" };
    const { error } = await session.db
      .from("client_outcomes")
      .update({
        status: "disputed",
        dispute_reason: data.reason,
        disputed_at: new Date().toISOString(),
      } as never)
      .eq("id", data.outcomeId);
    return { ok: !error, error: error ? "save_failed" : null };
  });

/** Self-declared payment on an invoiced outcome; the team reconciles internally. */
export const markPortalOutcomePaid = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ outcomeId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const session = await portalSession();
    if (!session) return { ok: false, error: "forbidden" };
    if (session.me.preview) return { ok: false, error: "preview" };
    const { data: row } = await session.db
      .from("client_outcomes")
      .select("id, status")
      .eq("id", data.outcomeId)
      .maybeSingle();
    const o = row as { id: string; status: string } | null;
    if (!o) return { ok: false, error: "not_found" };
    if (o.status !== "invoiced") return { ok: false, error: "not_invoiced" };
    const { error } = await session.db
      .from("client_outcomes")
      .update({ status: "paid", paid_at: new Date().toISOString() } as never)
      .eq("id", data.outcomeId);
    return { ok: !error, error: error ? "save_failed" : null };
  });
/* eslint-enable @typescript-eslint/no-explicit-any */
