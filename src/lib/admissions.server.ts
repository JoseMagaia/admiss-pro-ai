// Server-only admissions processing pipeline. Uses the admin Supabase client.
import {
  detectHumanTakeover,
  fillTemplate,
  runQualification,
  type EngineMessage,
  type LeadRecord,
  type QualificationDecision,
} from "./ai-engine.server";
import { addDays, computeSlots, dateKeyInZone, isSlotAvailable } from "./calendar-slots";
import {
  bookingPromptContext,
  bookingReplyWithMeetingLink,
  bookingResultText,
  candidateStarts,
  cleanEmail,
  resolveRequestedStart,
  spreadSlots,
  stageAfterBooking,
  type BookingAvailability,
  type BookingOutcome,
  type FreeSlot,
  type StageRow,
} from "./chat-booking";
import {
  activeBooking,
  keepStageProgress,
  leadHistoryBrief,
  openBookingRequest,
  type LeadActivity,
  type LeadAppointment,
} from "./lead-history";
import {
  buildSendComponents,
  missingSlots,
  renderTemplateText,
  resolveSlotValues,
  type SlotValues,
  type TplComponent,
} from "./waba-template-vars";
import { DEFAULT_TIMEZONE } from "./space/config";


type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

// Raw service-role client (NOT space-scoped). Use for cross-space discovery
// such as matching an inbound workspace/inbox or sweeping due cron rows.
async function rawAdmin(): Promise<AdminClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

// Space-aware client. When the current async context is bound to a space (via
// runInSpace) tenant tables are filtered/tagged by that space; otherwise it
// falls back to the Default Space so legacy single-tenant behaviour is preserved.
async function admin(): Promise<AdminClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { currentSpaceId, makeScopedClient, getDefaultSpaceId } = await import("./space-context.server");
  const sid = currentSpaceId() ?? (await getDefaultSpaceId());
  return makeScopedClient(supabaseAdmin, sid) as AdminClient;
}

// Re-export so dashboard/advanced server functions can run admissions helpers
// inside a resolved space.
import { runInSpace } from "./space-context.server";
export { runInSpace };

import type { ProviderConfig } from "./ai-engine.server";

export interface AiContext {
  systemPrompt: string;
  model: string;
  temperature: number;
  variables: Record<string, string>;
  settings: Record<string, unknown> | null;
  provider: ProviderConfig | null;
}

export interface WorkspaceRow {
  id: string;
  name: string;
  /** Connection provider: "chatwoot" (default), "evolution" (Evolution API / WhatsApp), or "whatsapp_cloud" (Meta official WhatsApp Business Cloud API). */
  provider_type: string;
  chatwoot_url: string | null;
  chatwoot_account_id: string | null;
  chatwoot_inbox_id: string | null;
  chatwoot_api_token: string | null;
  evolution_url: string | null;
  evolution_api_key: string | null;
  evolution_instance: string | null;
  /** WhatsApp Business Cloud API (Meta / Facebook) — phone number id from the WhatsApp Manager. */
  wa_phone_number_id: string | null;
  wa_business_account_id: string | null;
  wa_access_token: string | null;
  /** Verification token echoed to Meta during webhook setup. */
  wa_verify_token: string | null;
  wa_app_secret: string | null;
  /** Approved template used when the 24-hour free-form window is closed. */
  wa_default_template?: string | null;
  wa_template_language?: string | null;

  enabled: boolean;
  is_default: boolean;
  use_shared_ai: boolean;
  space_id?: string | null;
}

/** Attachment payload accepted by outbound message helpers. Storage-backed
 * media carries its portable object path; the URL is only a local preview. */
export interface OutboundAttachment {
  url: string;
  path?: string | null;
  mime: string;
  /** Coarse category used to pick provider media API. */
  kind: "image" | "audio" | "video" | "document" | "sticker";
  filename?: string | null;
  caption?: string | null;
}

/** Interactive quick-reply button. The `id` is echoed back in the inbound
 *  webhook when the recipient taps it, which lets the engine route replies. */
export interface InteractiveButton {
  id: string;
  title: string;
}

export interface ChatwootCreds {
  url: string;
  accountId: string;
  apiToken: string;
}

export async function loadAiContext(): Promise<AiContext> {
  const db = await admin();
  const [{ data: config }, { data: vars }, { data: settings }, { data: pool }] = await Promise.all([
    db.from("ai_configuration").select("*").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("ai_variables").select("variable_name, variable_value"),
    db.from("education_settings").select("*").limit(1).maybeSingle(),
    db.from("ai_provider_pool").select("*").eq("enabled", true).order("priority", { ascending: true }),
  ]);

  const variables: Record<string, string> = {};
  for (const v of vars ?? []) variables[v.variable_name] = v.variable_value;

  const cfg = config as Record<string, unknown> | null;
  const builtInModel = (config?.model as string) ?? "google/gemini-3-flash-preview";

  // Build the prioritized fallback chain when rotation is enabled and at least
  // one provider is configured. Built-in Lovable AI is always appended last.
  let fallbackChain: import("./ai-engine.server").AiFallbackTarget[] | null = null;
  if (cfg?.fallback_enabled && Array.isArray(pool) && pool.length > 0) {
    const chain: import("./ai-engine.server").AiFallbackTarget[] = (pool as Array<Record<string, unknown>>)
      .map((row) => ({
        provider: String(row.provider ?? ""),
        baseUrl: (row.base_url as string | null) ?? null,
        apiKey: (row.api_key as string | null) ?? null,
        models: Array.isArray(row.models) ? (row.models as string[]).filter(Boolean) : [],
      }))
      .filter((t) => t.provider && (t.provider.toLowerCase() === "built_in" || (t.apiKey && t.models.length > 0)));
    chain.push({ provider: "built_in", baseUrl: null, apiKey: null, models: [builtInModel] });
    fallbackChain = chain;
  }

  const provider: ProviderConfig = {
    mode: (cfg?.provider_mode as "built_in" | "custom") ?? "built_in",
    custom_provider: (cfg?.custom_provider as string) ?? null,
    custom_base_url: (cfg?.custom_base_url as string) ?? null,
    custom_model: (cfg?.custom_model as string) ?? null,
    custom_api_key: (cfg?.custom_api_key as string) ?? null,
    fallbackChain,
  };

  return {
    systemPrompt: config?.system_prompt ?? "You are an admissions assistant.",
    model: builtInModel,
    temperature: Number(config?.temperature ?? 0.7),
    variables,
    settings: settings ?? null,
    provider,
  };
}

/* --------------------------- WORKSPACES -------------------------- */

// Find the workspace handling an incoming message. Priority:
// 1. explicit workspace id (e.g. stored on the lead),
// 2. matching Evolution API instance name,
// 3. matching Chatwoot inbox id,
// 4. matching Chatwoot account id,
// 5. the default workspace.
export async function resolveWorkspace(params: {
  workspaceId?: string | null;
  inboxId?: string | null;
  accountId?: string | null;
  instance?: string | null;
}): Promise<WorkspaceRow | null> {
  // Discovery must search across all spaces to find the owning workspace.
  const db = await rawAdmin();
  const { data } = await db.from("chatwoot_workspaces").select("*").eq("enabled", true);
  const rows = (data as WorkspaceRow[]) ?? [];
  if (rows.length === 0) return null;

  if (params.workspaceId) {
    const byId = rows.find((w) => w.id === params.workspaceId);
    if (byId) return byId;
  }
  if (params.instance) {
    const wanted = String(params.instance).trim();
    const byInstance = rows.find(
      (w) =>
        w.provider_type === "evolution" &&
        w.evolution_instance &&
        String(w.evolution_instance).trim() === wanted,
    );
    if (byInstance) return byInstance;
    // Also match WhatsApp Cloud workspaces by their phone_number_id (the
    // stable identifier Meta sends in every webhook payload).
    const byWaPhone = rows.find(
      (w) =>
        w.provider_type === "whatsapp_cloud" &&
        w.wa_phone_number_id &&
        String(w.wa_phone_number_id).trim() === wanted,
    );
    if (byWaPhone) return byWaPhone;
  }
  if (params.inboxId) {
    const byInbox = rows.find((w) => w.chatwoot_inbox_id && String(w.chatwoot_inbox_id) === String(params.inboxId));
    if (byInbox) return byInbox;
  }
  if (params.accountId) {
    const byAccount = rows.find(
      (w) => w.chatwoot_account_id && String(w.chatwoot_account_id) === String(params.accountId),
    );
    if (byAccount) return byAccount;
  }
  return rows.find((w) => w.is_default) ?? rows[0];
}

// Resolve usable Chatwoot credentials from a workspace, falling back to the
// company-wide education_settings for backward compatibility.
export async function resolveCreds(workspace: WorkspaceRow | null): Promise<ChatwootCreds | null> {
  if (workspace?.chatwoot_url && workspace.chatwoot_account_id && workspace.chatwoot_api_token) {
    return {
      url: workspace.chatwoot_url,
      accountId: workspace.chatwoot_account_id,
      apiToken: workspace.chatwoot_api_token,
    };
  }
  const db = await admin();
  const { data: settings } = await db
    .from("education_settings")
    .select("chatwoot_url, chatwoot_account_id, chatwoot_api_token")
    .limit(1)
    .maybeSingle();
  if (settings?.chatwoot_url && settings?.chatwoot_account_id && settings?.chatwoot_api_token) {
    return {
      url: String(settings.chatwoot_url),
      accountId: String(settings.chatwoot_account_id),
      apiToken: String(settings.chatwoot_api_token),
    };
  }
  return null;
}

export async function getOrCreateLead(
  phone: string,
  chatwootConversationId?: string | null,
  chatwootContactId?: string | null,
  workspaceId?: string | null,
): Promise<LeadRecord> {
  const db = await admin();
  const { data: existing } = await db.from("leads").select("*").eq("phone_number", phone).maybeSingle();
  if (existing) {
    if (workspaceId && !(existing as Record<string, unknown>).workspace_id) {
      await db.from("leads").update({ workspace_id: workspaceId } as never).eq("id", (existing as LeadRecord).id!);
    }
    return existing as LeadRecord;
  }

  const { data: created } = await db
    .from("leads")
    .insert({
      phone_number: phone,
      chatwoot_conversation_id: chatwootConversationId ?? null,
      chatwoot_contact_id: chatwootContactId ?? null,
      workspace_id: workspaceId ?? null,
      qualification_status: "NEW_LEAD",
    } as never)
    .select("*")
    .single();

  return created as LeadRecord;
}

export async function recentHistory(phone: string): Promise<EngineMessage[]> {
  const db = await admin();
  const { data } = await db
    .from("whatsapp_messages")
    .select("sender, message_content")
    .eq("phone_number", phone)
    .order("received_at", { ascending: false })
    .limit(30);
  // The latest messages, oldest first: the agent must read the end of the thread, not its beginning.
  return ((data as EngineMessage[]) ?? []).reverse();
}

const APPOINTMENT_FIELDS =
  "id, status, appointment_date, appointment_type, meeting_url, external_booking_uid, attendee_email, source, created_at";

/** Every meeting on the Bookings list for this lead (matched by record or by phone), newest first. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadLeadAppointments(db: any, who: { leadId?: string | null; phone: string }): Promise<LeadAppointment[]> {
  const digits = who.phone.replace(/\D/g, "");
  const filters = [
    who.leadId ? `lead_id.eq.${who.leadId}` : null,
    digits.length >= 7 ? `phone_number.like.*${digits.slice(-9)}` : null,
  ].filter(Boolean);
  let q = db.from("appointments").select(APPOINTMENT_FIELDS).neq("status", "archived");
  q = filters.length ? q.or(filters.join(",")) : q.eq("phone_number", who.phone);
  const { data } = await q.order("created_at", { ascending: false }).limit(25);
  return (data ?? []) as LeadAppointment[];
}

/** What the app knows about this lead beyond the chat: meetings, team activity, and whether a meeting is upcoming. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadLeadContext(db: any, lead: { id?: string; phone_number: string }): Promise<{ brief: string; active: LeadAppointment | null }> {
  const [appointments, acts, stages, settings, count] = await Promise.all([
    loadLeadAppointments(db, { leadId: lead.id ?? null, phone: lead.phone_number }),
    lead.id
      ? db
          .from("activities")
          .select("event_type, occurred_at, actor_label, disposition_code, summary, metadata")
          .eq("lead_id", lead.id)
          .in("event_type", ["stage_changed", "call_attempted", "call_completed", "outcome_recorded", "note_added"])
          .order("occurred_at", { ascending: false })
          .limit(20)
      : Promise.resolve({ data: [] }),
    db.from("pipeline_stages").select("label, stage_keys"),
    db.from("space_settings").select("timezone").maybeSingle(),
    db.from("whatsapp_messages").select("id", { count: "exact", head: true }).eq("phone_number", lead.phone_number),
  ]);
  const labels = new Map<string, string>();
  for (const st of (stages.data ?? []) as Array<{ label: string | null; stage_keys: string[] | null }>) {
    for (const k of st.stage_keys ?? []) if (st.label) labels.set(k, st.label);
  }
  const brief = leadHistoryBrief({
    appointments,
    activities: (acts.data ?? []) as LeadActivity[],
    timeZone: (settings.data as { timezone?: string | null } | null)?.timezone || DEFAULT_TIMEZONE,
    stageLabel: (k) => labels.get(k) ?? k,
    ...(typeof count.count === "number" ? { messageCount: count.count } : {}),
  });
  return { brief, active: activeBooking(appointments) };
}

async function runHttpActions(stage: string, lead: LeadRecord) {
  const db = await admin();
  const { data: actions } = await db
    .from("http_actions")
    .select("*")
    .eq("enabled", true)
    .eq("trigger_stage", stage);

  for (const action of actions ?? []) {
    try {
      const ctx = {
        lead_name: lead.lead_name ?? "",
        phone_number: lead.phone_number,
        course_interest: lead.course_interest ?? "",
        country_interest: lead.country_interest ?? "",
        qualification_status: lead.qualification_status ?? "",
        parent_phone: lead.parent_phone ?? "",
      };
      const body = fillTemplate(action.payload_template ?? "{}", ctx);
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (action.headers && typeof action.headers === "object") {
        for (const [k, v] of Object.entries(action.headers as Record<string, unknown>)) {
          headers[k] = String(v);
        }
      }
      await fetch(action.url, {
        method: (action.method as string) || "POST",
        headers,
        body: action.method === "GET" ? undefined : body,
      });
    } catch (e) {
      console.error("HTTP action failed:", action.name, e);
    }
  }
}

const BOOKING_STATUSES = ["pending", "confirmed", "completed", "cancelled"];

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Load the space's booking calendar (default, else first active one). */
async function loadBookingCalendar(db: any): Promise<{
  calendar: import("./calendar-slots").CalendarConfig | null;
  rules: import("./calendar-slots").AvailabilityRule[];
  exceptions: import("./calendar-slots").CalendarException[];
  busy: Array<{ start: string; durationMinutes: number }>;
}> {
  const empty = { calendar: null, rules: [], exceptions: [], busy: [] };
  try {
    const { data: cals } = await db
      .from("calendars")
      .select("*")
      .eq("active", true)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1);
    const calendar = (cals ?? [])[0];
    if (!calendar) return empty;
    const [{ data: rules }, { data: exceptions }, { data: booked }] = await Promise.all([
      db.from("calendar_availability").select("*").eq("calendar_id", calendar.id),
      db.from("calendar_exceptions").select("*").eq("calendar_id", calendar.id),
      db
        .from("appointments")
        .select("appointment_date, duration_minutes, status")
        .eq("calendar_id", calendar.id)
        .not("appointment_date", "is", null),
    ]);
    return {
      calendar,
      rules: rules ?? [],
      exceptions: exceptions ?? [],
      busy: (booked ?? [])
        .filter((b: any) => b.status !== "cancelled")
        .map((b: any) => ({ start: b.appointment_date, durationMinutes: b.duration_minutes ?? 30 })),
    };
  } catch {
    return empty;
  }
}

/**
 * Free times for the next two weeks from the Space's booking calendar: Cal.com when it is connected,
 * otherwise the in-app calendar. Null when the Space has no calendar to book into.
 */
export async function loadBookingAvailability(db: any, perDay = 4, maxDays = 5): Promise<BookingAvailability | null> {
  const { loadCalcomConfig, fetchCalcomSlots } = await import("./calcom.server");
  const cfg = await loadCalcomConfig(db);
  if (cfg) {
    const today = dateKeyInZone(new Date(), cfg.timezone);
    const all = await fetchCalcomSlots(cfg, today, addDays(today, 14), 1000);
    return { source: "calcom", timezone: cfg.timezone, slots: spreadSlots(all, perDay, maxDays) };
  }
  const { calendar, rules, exceptions, busy } = await loadBookingCalendar(db);
  if (!calendar) return null;
  const timezone = calendar.timezone || DEFAULT_TIMEZONE;
  const today = dateKeyInZone(new Date(), timezone);
  const all = computeSlots({ calendar, rules, exceptions, busy, fromDate: today, toDate: addDays(today, 14), maxSlots: 1000 });
  return { source: "calendar", timezone, slots: spreadSlots(all as FreeSlot[], perDay, maxDays) };
}

/**
 * A compact list of genuinely free slots, handed to responder agents so they only ever
 * offer times the calendar can actually honour.
 */
export async function buildAvailabilityBrief(db: any): Promise<string | null> {
  const avail = await loadBookingAvailability(db, 4, 4);
  if (!avail || avail.slots.length === 0) return null;
  const byDate = new Map<string, string[]>();
  for (const sl of avail.slots) {
    if (!byDate.has(sl.date)) byDate.set(sl.date, []);
    byDate.get(sl.date)!.push(`${sl.label} (${sl.start})`);
  }
  return `Times are in ${avail.timezone} time.\n${Array.from(byDate.entries())
    .map(([d, times]) => `- ${d}: ${times.join(", ")}`)
    .join("\n")}`;
}

/** Every reading of the requested time, checked against the live calendar. Reads only. */
async function resolveBookingTime(
  db: any,
  rawDate: string,
): Promise<{
  provider: "calcom" | "calendar" | null;
  timezone: string;
  iso: string | null;
  free: boolean;
  calcom: import("./calcom.server").CalcomConfig | null;
  calendarId: string | null;
  durationMinutes: number;
}> {
  const { loadCalcomConfig, fetchCalcomSlots } = await import("./calcom.server");
  const calcom = await loadCalcomConfig(db);
  if (calcom) {
    const candidates = candidateStarts(rawDate, calcom.timezone);
    if (candidates.length === 0) return { provider: "calcom", timezone: calcom.timezone, iso: null, free: false, calcom, calendarId: null, durationMinutes: 30 };
    const days = candidates.map((c) => dateKeyInZone(new Date(c), calcom.timezone)).sort();
    const free = await fetchCalcomSlots(calcom, addDays(days[0]!, -1), addDays(days[days.length - 1]!, 2), 2000);
    const r = resolveRequestedStart(rawDate, calcom.timezone, free.map((f) => f.start));
    return { provider: "calcom", timezone: calcom.timezone, ...r, calcom, calendarId: null, durationMinutes: 30 };
  }
  const { calendar, rules, exceptions, busy } = await loadBookingCalendar(db);
  if (!calendar) {
    return { provider: null, timezone: DEFAULT_TIMEZONE, iso: candidateStarts(rawDate, DEFAULT_TIMEZONE)[0] ?? null, free: false, calcom: null, calendarId: null, durationMinutes: 30 };
  }
  const timezone = calendar.timezone || DEFAULT_TIMEZONE;
  const candidates = candidateStarts(rawDate, timezone);
  const hit = candidates.find((when) => isSlotAvailable({ calendar, rules, exceptions, busy, when }));
  return {
    provider: "calendar",
    timezone,
    iso: hit ?? candidates[0] ?? null,
    free: Boolean(hit),
    calcom: null,
    calendarId: calendar.id,
    durationMinutes: calendar.slot_duration_minutes ?? 30,
  };
}

/** Prompt Lab: what a booking for this time would do, checked against the live calendar. Writes nothing. */
export async function previewChatBooking(db: any, rawDate: string, email: string | null): Promise<BookingOutcome> {
  const r = await resolveBookingTime(db, rawDate);
  const base = { provider: r.provider, whenIso: r.iso, timezone: r.provider ? r.timezone : null, email, meetingUrl: null };
  if (!r.provider) return { ...base, kind: "requested", alternatives: [] };
  if (r.free) return { ...base, kind: "booked", alternatives: [] };
  const avail = await loadBookingAvailability(db, 3, 3);
  return { ...base, kind: "unavailable", alternatives: avail?.slots ?? [] };
}

export async function loadStageRows(db: any): Promise<StageRow[]> {
  const { data } = await db.from("pipeline_stages").select("stage_keys, funnel_step, stage_type, position, pipeline_id");
  return (data ?? []) as StageRow[];
}

/**
 * A meeting is confirmed: hand the conversation to the team by escalating its
 * ticket to the configured queue and notifying whoever staffs it.
 */
async function forwardBookingToTeam(
  db: any,
  params: {
    phone: string;
    leadName: string | null;
    whenIso: string;
    meetingUrl?: string | null;
    queueId?: string | null;
  },
): Promise<void> {
  try {
    const ticketId = await ensureConversationTicket({
      phone: params.phone,
      leadName: params.leadName,
      firstMessage: `Meeting booked for ${params.whenIso}`,
    });

    const { data: queueRows } = await db
      .from("ticket_queues")
      .select("id, name, is_ai_default")
      .order("position", { ascending: true });
    const queues = (queueRows ?? []) as Array<{ id: string; name: string; is_ai_default: boolean | null }>;
    const routed =
      (params.queueId ? queues.find((q) => q.id === params.queueId) : null) ??
      queues.find((q) => q.is_ai_default) ??
      null;

    let members: string[] = [];
    if (routed) {
      const { data: rows } = await db.from("ticket_queue_members").select("user_id").eq("queue_id", routed.id);
      members = ((rows ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);
    }

    const body = `Meeting confirmed for ${params.whenIso}${params.meetingUrl ? ` — ${params.meetingUrl}` : ""}`;

    if (ticketId) {
      await db
        .from("tickets")
        .update({
          status: "open",
          priority: "high",
          subject: `Meeting booked — ${params.leadName ?? params.phone}`,
          ...(routed ? { queue_id: routed.id } : {}),
          ...(members[0] ? { assigned_user_id: members[0] } : {}),
        } as never)
        .eq("id", ticketId);
      await db.from("ticket_events").insert({
        ticket_id: ticketId,
        actor_label: "AI Agent",
        kind: "escalated",
        detail: routed ? `Booked and routed to ${routed.name}. ${body}` : body,
      } as never);
    }

    const title = `Meeting booked with ${params.leadName ?? params.phone}`;
    const rows =
      members.length > 0
        ? members.map((user_id) => ({
            user_id,
            title,
            body,
            kind: "ticket",
            ticket_id: ticketId,
            link_phone: params.phone,
          }))
        : [{ user_id: null, title, body, kind: "ticket", ticket_id: ticketId, link_phone: params.phone }];
    await db.from("notifications").insert(rows as never);
  } catch (e) {
    console.error("Failed to forward booking to the team:", e);
  }
}

// Create or update a lead's "booking" appointment. With an agreed time, the meeting is booked for real:
// on Cal.com when it is connected, otherwise in the in-app calendar. The returned outcome says what
// actually happened, so the assistant never tells a lead a time is booked when it is not.
async function upsertLeadBooking(
  db: any,
  params: {
    phone: string;
    leadId?: string | null;
    leadName: string | null;
    /** The agreed time as written by the assistant (local calendar time, or ISO with offset). */
    date: string | null;
    email?: string | null;
    status: string;
    notes?: string;
  },
): Promise<BookingOutcome> {
  const baseNotes = params.notes ?? "Set by AI.";
  const email = cleanEmail(params.email);

  // One upcoming meeting per lead. A new booking fills in an open request that has no time yet;
  // otherwise it becomes a new row, so cancelled and past meetings stay in the history untouched.
  const appointments = await loadLeadAppointments(db, { leadId: params.leadId ?? null, phone: params.phone });
  const active = activeBooking(appointments);
  const existing = openBookingRequest(appointments);

  let rowId: string | null = existing?.id ?? null;
  const save = async (fields: Record<string, unknown>) => {
    if (rowId) {
      await db.from("appointments").update(fields as never).eq("id", rowId);
    } else {
      const { data: created } = await db.from("appointments").insert({
        phone_number: params.phone,
        lead_name: params.leadName,
        lead_id: params.leadId ?? null,
        appointment_type: "booking",
        status: "pending",
        duration_minutes: 30,
        notes: baseNotes,
        source: "chat",
        ...fields,
      }).select("id").maybeSingle();
      rowId = (created as { id: string } | null)?.id ?? null;
    }
  };

  // No time agreed yet: just make sure the team sees a booking request.
  if (!params.date) {
    if (active) return { kind: "unchanged", provider: null, whenIso: active.appointment_date, timezone: null, email, meetingUrl: active.meeting_url ?? null, alternatives: [] };
    if (!existing) await save(email ? { attendee_email: email } : {});
    else if (email && !existing.attendee_email) await save({ attendee_email: email });
    return { kind: "requested", provider: null, whenIso: null, timezone: null, email, meetingUrl: null, alternatives: [] };
  }

  const r = await resolveBookingTime(db, params.date);
  const out = (kind: BookingOutcome["kind"], extra: Partial<BookingOutcome> = {}): BookingOutcome => ({
    kind,
    provider: r.provider,
    whenIso: r.iso,
    timezone: r.provider ? r.timezone : null,
    email: email ?? existing?.attendee_email ?? null,
    meetingUrl: existing?.meeting_url ?? null,
    alternatives: [],
    ...extra,
  });
  const inviteEmail = email ?? existing?.attendee_email ?? null;

  // The lead still holds an upcoming meeting: nothing new is booked until it is cancelled or has passed.
  if (active) {
    const sameTime = Boolean(r.iso) && Math.abs(Date.parse(active.appointment_date!) - Date.parse(r.iso!)) < 60_000;
    return out(sameTime ? "unchanged" : "already_booked", {
      whenIso: active.appointment_date,
      meetingUrl: active.meeting_url ?? null,
      email: active.attendee_email ?? email,
    });
  }

  // No calendar to check against: keep the time as a request for the team.
  if (!r.provider || !r.iso) {
    const status = BOOKING_STATUSES.includes(params.status) ? params.status : "pending";
    await save({ status: status === "cancelled" || status === "completed" ? "pending" : status, notes: baseNotes, ...(r.iso ? { appointment_date: r.iso } : {}), ...(email ? { attendee_email: email } : {}) });
    return out("requested");
  }

  if (!r.free) {
    if (!existing) await save({});
    const avail = await loadBookingAvailability(db, 3, 3);
    return out("unavailable", { alternatives: avail?.slots ?? [] });
  }

  let meetingUrl: string | null = null;
  let uid: string | null = null;
  const booked = () => ({
    status: "confirmed",
    appointment_date: r.iso,
    duration_minutes: r.durationMinutes,
    notes: `${baseNotes} (${r.provider === "calcom" ? "Booked on Cal.com from the chat." : "Reserved in the calendar from the chat."})`,
    ...(r.calendarId ? { calendar_id: r.calendarId } : {}),
    ...(r.provider === "calcom" ? { external_provider: "calcom", external_booking_uid: uid, meeting_url: meetingUrl } : {}),
    ...(inviteEmail ? { attendee_email: inviteEmail } : {}),
    ...(params.leadId ? { lead_id: params.leadId } : {}),
  });

  if (r.provider === "calcom" && r.calcom) {
    const { createCalcomBooking, waitForCalcomMeetingUrl } = await import("./calcom.server");
    const booking = await createCalcomBooking(r.calcom, {
      startIso: r.iso,
      name: params.leadName ?? "Lead",
      email: inviteEmail,
      phone: params.phone,
      notes: params.notes ?? null,
    });
    if (!booking.ok) {
      await save({ status: "pending", appointment_date: r.iso, notes: `${baseNotes} (Cal.com booking failed — needs review.)`, ...(email ? { attendee_email: email } : {}) });
      return out("failed");
    }
    uid = booking.uid ?? null;
    meetingUrl = booking.meetingUrl ?? null;
    if (uid && !meetingUrl) {
      // Store the booking before waiting for its link, so Cal.com's own notification finds this row.
      await save(booked());
      meetingUrl = await waitForCalcomMeetingUrl(r.calcom, uid);
    }
  }

  await save(booked());

  // Conversion tracking: one meeting_booked event per appointment row.
  try {
    const { emitMeetingBooked } = await import("./conversion-tracking.server");
    await emitMeetingBooked({ db, appointmentId: rowId, actor: "ai" });
  } catch (e) {
    console.error("Conversion meeting_booked emit failed:", (e as Error)?.message ?? e);
  }

  await forwardBookingToTeam(db, {
    phone: params.phone,
    leadName: params.leadName,
    whenIso: r.iso,
    meetingUrl,
    queueId: r.calcom?.notifyQueueId ?? null,
  });
  return out("booked", { meetingUrl, email: inviteEmail });
}
/* eslint-enable @typescript-eslint/no-explicit-any */


// Parse an optional [[BOOKING: <iso> | <status>]] directive out of a responder
// agent's reply. Returns the cleaned message plus any captured booking details.
export function extractBookingDirective(text: string): { date: string | null; status: string; clean: string } {
  const re = /\[\[\s*BOOKING:\s*([^\]|]+?)\s*(?:\|\s*([a-zA-Z]+)\s*)?\]\]/i;
  const m = text.match(re);
  if (!m) return { date: null, status: "pending", clean: text };
  const parsed = Date.parse(m[1].trim());
  const date = Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  const status = (m[2] || "pending").toLowerCase();
  const clean = text.replace(re, "").trim();
  return { date, status, clean };
}

export async function applyDecision(lead: LeadRecord, decision: QualificationDecision): Promise<LeadRecord> {
  return (await applyDecisionWithBooking(lead, decision)).lead;
}

/** Saves what the assistant decided and books the meeting when a time was agreed. */
export async function applyDecisionWithBooking(
  lead: LeadRecord,
  decision: QualificationDecision,
): Promise<{ lead: LeadRecord; booking: BookingOutcome | null }> {
  const db = await admin();
  const previousStage = lead.qualification_status;
  const newEmail = cleanEmail(decision.attendee_email);
  const knownEmail = newEmail ?? cleanEmail(lead.custom_values?.["email"]);
  const requestedTime = decision.appointment_raw ?? decision.appointment_date ?? null;

  // Book first, so the stage and the reply reflect what really happened.
  let booking: BookingOutcome | null = null;
  if (decision.create_booking || decision.qualification_status === "BOOKING_REQUEST_CREATED" || requestedTime) {
    try {
      booking = await upsertLeadBooking(db, {
        phone: lead.phone_number,
        leadId: lead.id ?? null,
        leadName: decision.updates.lead_name ?? lead.lead_name ?? null,
        date: requestedTime,
        email: knownEmail,
        status: decision.appointment_status ?? "pending",
        notes: decision.booking_notes || "Auto-created by AI after qualification.",
      });
    } catch (e) {
      console.error("Chat booking failed:", e);
      booking = requestedTime
        ? { kind: "failed", provider: null, whenIso: null, timezone: null, email: knownEmail, meetingUrl: null, alternatives: [] }
        : null;
    }
  }

  // A lead never goes back to a stage it already passed, whatever the assistant returned.
  const stageRows = await loadStageRows(db);
  let stage: string = keepStageProgress(stageRows, previousStage, decision.qualification_status);
  if (booking && (booking.kind === "booked" || booking.kind === "rescheduled")) {
    stage = stageAfterBooking(stageRows, stage) ?? stage;
  }

  const update: Record<string, unknown> = {
    ...decision.updates,
    qualification_status: stage,
    // Lets the timeline show the AI (not "System") as the author of this stage change.
    change_actor: "ai|AI agent",
  };
  if (newEmail) update["custom_values"] = { ...(lead.custom_values ?? {}), email: newEmail };

  const { data: updated } = await db
    .from("leads")
    .update(update as never)
    .eq("id", lead.id!)
    .select("*")
    .single();

  const finalLead = (updated as LeadRecord) ?? { ...lead, ...update };

  // Conversion tracking: emit lead_qualified once when the lead reaches the qualified step.
  if (lead.id) {
    const { emitQualifiedForLead } = await import("./conversion-tracking.server");
    await emitQualifiedForLead({ db, leadId: lead.id, stageKey: stage, actor: "ai" });
  }

  // Fire HTTP actions only when the stage actually changed.
  if (previousStage !== stage) {
    await runHttpActions(stage, finalLead);
  }

  return { lead: finalLead, booking };
}

// Send a message to a WhatsApp contact through Chatwoot using the given
// credentials (workspace-aware, with education_settings fallback).
export interface SendResult {
  ok: boolean;
  error?: string;
  /** Provider message id (WhatsApp Cloud "wamid") used to correlate delivery/read receipts. */
  wamid?: string | null;
  /** Provider error code (Meta Graph API error code) when the send failed. */
  code?: number | null;

}

export async function sendChatwootReply(
  creds: ChatwootCreds | null,
  conversationId: string | null | undefined,
  message: string,
): Promise<SendResult> {
  if (!creds) {
    console.warn("Chatwoot not configured; reply not sent to WhatsApp.");
    return { ok: false, error: "Chatwoot isn't set up for this inbox yet." };
  }
  if (!conversationId) {
    return { ok: false, error: "No active Chatwoot conversation for this contact yet." };
  }
  const base = String(creds.url).replace(/\/$/, "");
  const url = `${base}/api/v1/accounts/${creds.accountId}/conversations/${conversationId}/messages`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        api_access_token: creds.apiToken,
      },
      body: JSON.stringify({ content: message, message_type: "outgoing" }),
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        return { ok: false, error: "Chatwoot rejected the API token (check it in settings)." };
      }
      if (res.status === 404) {
        return { ok: false, error: "Chatwoot couldn't find this conversation or inbox." };
      }
      return { ok: false, error: `Chatwoot returned an error (${res.status}).` };
    }
    return { ok: true };
  } catch (e) {
    console.error("Chatwoot reply failed:", e);
    return { ok: false, error: "Couldn't reach the Chatwoot server." };
  }
}

// Create a brand-new Chatwoot contact + conversation for an agent-initiated
// outbound message. Best-effort: returns the new conversation id, or null when
// Chatwoot isn't configured or the inbox id is missing.
export async function createChatwootConversation(params: {
  creds: ChatwootCreds | null;
  inboxId: string | null | undefined;
  phone: string;
  name?: string | null;
}): Promise<string | null> {
  const { creds, inboxId, phone, name } = params;
  if (!creds || !inboxId) return null;
  const base = String(creds.url).replace(/\/$/, "");
  const headers = {
    "Content-Type": "application/json",
    api_access_token: creds.apiToken,
  };
  try {
    // 1. Create (or get) the contact.
    const contactRes = await fetch(
      `${base}/api/v1/accounts/${creds.accountId}/contacts`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          inbox_id: Number(inboxId),
          name: name || phone,
          phone_number: phone.startsWith("+") ? phone : `+${phone}`,
        }),
      },
    );
    const contactJson = (await contactRes.json().catch(() => null)) as
      | { payload?: { contact?: { id?: number }; contact_inbox?: { source_id?: string } } }
      | null;
    const contact = contactJson?.payload?.contact;
    const sourceId = contactJson?.payload?.contact_inbox?.source_id;
    if (!contact?.id) return null;

    // 2. Create the conversation in the inbox for that contact.
    const convRes = await fetch(
      `${base}/api/v1/accounts/${creds.accountId}/conversations`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          inbox_id: Number(inboxId),
          contact_id: contact.id,
          source_id: sourceId,
        }),
      },
    );
    const convJson = (await convRes.json().catch(() => null)) as { id?: number } | null;
    return convJson?.id ? String(convJson.id) : null;
  } catch (e) {
    console.error("Chatwoot conversation creation failed:", e);
    return null;
  }
}

// Normalize a phone identifier into the digits Evolution API expects (country
// code + number, no "+" or WhatsApp JID suffix).
export function toEvolutionNumber(phone: string): string {
  return String(phone).replace(/@.*$/, "").replace(/[^0-9]/g, "");
}

// Inbound webhooks (Meta / Evolution) deliver phone numbers as bare digits
// ("351911925118") while the app stores contacts in E.164 with a leading "+"
// ("+351911925118"). Without canonicalisation every inbound message creates a
// duplicate lead/conversation and never shows up in the existing thread.
// Resolve the variant that already exists in the database, defaulting to
// "+digits" for brand new contacts.
export async function canonicalInboundPhone(rawPhone: string): Promise<string> {
  const digits = toEvolutionNumber(rawPhone);
  if (!digits) return String(rawPhone);
  const plus = `+${digits}`;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { data: convRows } = await supabaseAdmin
    .from("conversations")
    .select("phone_number")
    .in("phone_number", [plus, digits]);
  const convMatch = ((convRows as Array<{ phone_number: string }> | null) ?? []).map((r) => r.phone_number);
  if (convMatch.includes(plus)) return plus;
  if (convMatch.includes(digits)) return digits;

  const { data: leadRows } = await supabaseAdmin
    .from("leads")
    .select("phone_number")
    .in("phone_number", [plus, digits]);
  const leadMatch = ((leadRows as Array<{ phone_number: string }> | null) ?? []).map((r) => r.phone_number);
  if (leadMatch.includes(plus)) return plus;
  if (leadMatch.includes(digits)) return digits;

  return plus;
}

// Send a WhatsApp message through an Evolution API instance. Outbound targets
// the contact's phone number directly (Evolution has no Chatwoot-style
// conversation id). Best-effort: returns whether the send succeeded.
export async function sendEvolutionReply(
  workspace: WorkspaceRow | null,
  phone: string,
  message: string,
): Promise<SendResult> {
  // Trim stored values: trailing spaces in the instance name or URL are a common
  // cause of spurious "instance not found" (404) errors from Evolution.
  const baseRaw = String(workspace?.evolution_url ?? "").trim();
  const instance = String(workspace?.evolution_instance ?? "").trim();
  const apiKey = String(workspace?.evolution_api_key ?? "").trim();
  if (!baseRaw || !apiKey || !instance) {
    console.warn("Evolution API not configured; reply not sent to WhatsApp.");
    return { ok: false, error: "Evolution API isn't fully set up for this inbox yet." };
  }
  const base = baseRaw.replace(/\/+$/, "");
  const url = `${base}/message/sendText/${encodeURIComponent(instance)}`;
  const number = toEvolutionNumber(phone);
  if (!number) return { ok: false, error: "The contact's phone number is invalid." };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: apiKey,
      },
      body: JSON.stringify({ number, text: message }),
    });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      let detail = "";
      try {
        const parsed = JSON.parse(bodyText) as { message?: unknown; response?: { message?: unknown } };
        const m = parsed?.response?.message ?? parsed?.message;
        detail = Array.isArray(m) ? m.join(" ") : typeof m === "string" ? m : "";
      } catch {
        detail = bodyText.slice(0, 160);
      }
      console.error("Evolution send failed:", res.status, bodyText.slice(0, 300));
      if (res.status === 401 || res.status === 403) {
        return { ok: false, error: "Evolution rejected the API key (check it in settings)." };
      }
      if (res.status === 404) {
        return {
          ok: false,
          error: `Evolution instance "${instance}" not found. Check the exact instance name and base URL.`,
        };
      }
      if (res.status === 400) {
        return {
          ok: false,
          error: detail
            ? `Evolution rejected the message: ${detail}`
            : "Evolution rejected the message (check the recipient number).",
        };
      }
      return { ok: false, error: `Evolution returned an error (${res.status}).${detail ? ` ${detail}` : ""}` };
    }
    return { ok: true };
  } catch (e) {
    console.error("Evolution reply failed:", e);
    return { ok: false, error: "Couldn't reach the Evolution API server (check the base URL)." };
  }
}


/* -------------------- EVOLUTION MEDIA -------------------- */

// Send a media attachment through Evolution API. Evolution accepts either a
// URL or base64 payload — we always pass a URL so nothing crosses the wire.
export async function sendEvolutionMedia(
  workspace: WorkspaceRow | null,
  phone: string,
  media: OutboundAttachment,
): Promise<SendResult> {
  const baseRaw = String(workspace?.evolution_url ?? "").trim();
  const instance = String(workspace?.evolution_instance ?? "").trim();
  const apiKey = String(workspace?.evolution_api_key ?? "").trim();
  if (!baseRaw || !apiKey || !instance) {
    return { ok: false, error: "Evolution API isn't fully set up for this inbox yet." };
  }
  const base = baseRaw.replace(/\/+$/, "");
  const number = toEvolutionNumber(phone);
  if (!number) return { ok: false, error: "The contact's phone number is invalid." };

  // Audio can either go out as a native voice note or as a downloadable file,
  // depending on the format the super admin enabled in Settings → Audio.
  let isAudio = media.kind === "audio";
  if (isAudio) {
    const fmt = await loadAudioFormat();
    media = { ...media, filename: audioFilename(media.filename, fmt.ext) };
    if (fmt.asDocument) {
      isAudio = false;
      media = { ...media, kind: "document" };
    }
  }
  const url = isAudio
    ? `${base}/message/sendWhatsAppAudio/${encodeURIComponent(instance)}`
    : `${base}/message/sendMedia/${encodeURIComponent(instance)}`;

  let encodedMedia = media.url;
  try {
    const { loadMessageMedia } = await import("./message-media.server");
    const loaded = await loadMessageMedia(media);
    encodedMedia = Buffer.from(await loaded.blob.arrayBuffer()).toString("base64");
  } catch (error) {
    console.error("Evolution media preparation failed:", error);
    return { ok: false, error: "The attachment could not be read from storage." };
  }
  const body = isAudio
    ? { number, audio: encodedMedia }
    : {
        number,
        mediatype: media.kind, // image | video | document
        mimetype: media.mime,
        media: encodedMedia,
        fileName: media.filename ?? undefined,
        caption: media.caption ?? undefined,
      };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: apiKey },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      return { ok: false, error: `Evolution media send failed (${res.status}). ${t.slice(0, 160)}` };
    }
    return { ok: true };
  } catch (e) {
    console.error("Evolution media send failed:", e);
    return { ok: false, error: "Couldn't reach the Evolution API server." };
  }
}

/* -------------------- WHATSAPP CLOUD API (META) -------------------- */

// Normalize the recipient into the E.164 digits Meta's Cloud API expects.
export function toWhatsAppCloudNumber(phone: string): string {
  return String(phone).replace(/@.*$/, "").replace(/[^0-9]/g, "");
}

async function postWhatsAppCloud(
  workspace: WorkspaceRow,
  body: Record<string, unknown>,
): Promise<SendResult> {
  const phoneId = String(workspace.wa_phone_number_id ?? "").trim();
  const token = String(workspace.wa_access_token ?? "").trim();
  if (!phoneId || !token) {
    return { ok: false, error: "WhatsApp Cloud API isn't fully configured (phone id + access token)." };
  }
  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      let detail = "";
      let code: number | null = null;
      try {
        const parsed = JSON.parse(t) as {
          error?: { message?: string; code?: number; error_subcode?: number; error_data?: { details?: string } };
        };
        detail = parsed.error?.error_data?.details || parsed.error?.message || "";
        code = typeof parsed.error?.code === "number" ? parsed.error.code : null;
      } catch {
        detail = t.slice(0, 200);
      }
      if (res.status === 401 || res.status === 403 || code === 190) {
        return { ok: false, error: "Meta rejected the access token. Regenerate it in Meta Business.", code: code ?? 190 };
      }
      return {
        ok: false,
        error: `WhatsApp Cloud API returned ${res.status}${detail ? `: ${detail}` : ""}`,
        code,
      };
    }
    // Meta returns { messages: [{ id: "wamid.XXX" }] } on success.
    let wamid: string | null = null;
    try {
      const parsed = (await res.clone().json()) as { messages?: Array<{ id?: string }> };
      wamid = parsed?.messages?.[0]?.id ?? null;
    } catch {
      /* ignore — non-JSON body */
    }
    return { ok: true, wamid };
  } catch (e) {
    console.error("WhatsApp Cloud send failed:", e);
    return { ok: false, error: "Couldn't reach the WhatsApp Cloud API." };
  }
}

/** Meta error codes that mean "the 24-hour customer service window is closed",
 *  i.e. only an approved template message can be delivered right now. */
const WA_REENGAGEMENT_CODES = new Set([131047, 131026, 470]);

function isReengagementError(r: SendResult): boolean {
  if (r.ok) return false;
  if (r.code && WA_REENGAGEMENT_CODES.has(r.code)) return true;
  return /re-?engagement|24 hour|24-hour|outside the allowed window/i.test(r.error ?? "");
}

/** Send an approved template message (the only thing Meta delivers outside the
 *  24-hour window). The template must have exactly one body variable, which we
 *  fill with the message text. */
export async function sendWhatsAppCloudTemplate(
  workspace: WorkspaceRow,
  phone: string,
  templateName: string,
  bodyParam: string,
): Promise<SendResult> {
  const to = toWhatsAppCloudNumber(phone);
  if (!to) return { ok: false, error: "The contact's phone number is invalid." };
  const language = String(workspace.wa_template_language ?? "en_US").trim() || "en_US";
  const components = bodyParam.trim()
    ? [{ type: "body", parameters: [{ type: "text", text: bodyParam.slice(0, 1024) }] }]
    : [];
  return postWhatsAppCloud(workspace, {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: { name: templateName, language: { code: language }, components },
  });
}

/** Send an approved template in its own language with every placeholder filled. */
export async function sendWhatsAppCloudTemplateMessage(
  workspace: WorkspaceRow,
  phone: string,
  template: { name: string; language: string; components: TplComponent[] },
  values: SlotValues,
): Promise<SendResult> {
  const to = toWhatsAppCloudNumber(phone);
  if (!to) return { ok: false, error: "The contact's phone number is invalid." };
  return postWhatsAppCloud(workspace, {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: template.name,
      language: { code: template.language || "en_US" },
      components: buildSendComponents(template.components, values),
    },
  });
}

const canSendFromCloud = (w: WorkspaceRow | null | undefined): w is WorkspaceRow =>
  Boolean(
    w &&
      w.provider_type === "whatsapp_cloud" &&
      String(w.wa_phone_number_id ?? "").trim() &&
      String(w.wa_access_token ?? "").trim(),
  );

/**
 * Choose the WhatsApp number a template goes out from. A template belongs to
 * one WhatsApp Business account, so the preferred inbox is used only when it
 * shares that account; otherwise the template's own inbox sends it.
 */
export async function pickTemplateSender(
  templateWorkspaceId: string,
  preferredWorkspaceId?: string | null,
): Promise<WorkspaceRow | null> {
  const db = await rawAdmin();
  const { data } = await db.from("chatwoot_workspaces").select("*").eq("enabled", true);
  const rows = (data as WorkspaceRow[]) ?? [];
  const own = rows.find((w) => w.id === templateWorkspaceId) ?? null;
  const preferred = preferredWorkspaceId ? (rows.find((w) => w.id === preferredWorkspaceId) ?? null) : null;
  const account = (w: WorkspaceRow | null) => String(w?.wa_business_account_id ?? "").trim();
  if (
    canSendFromCloud(preferred) &&
    own &&
    (preferred.id === own.id || (account(preferred) !== "" && account(preferred) === account(own)))
  ) {
    return preferred;
  }
  return canSendFromCloud(own) ? own : null;
}

/**
 * Send an official WhatsApp template to a lead and log it on their timeline.
 * Shared by chat, workflows and campaigns so all three behave the same.
 */
export async function sendLeadTemplate(params: {
  phone: string;
  templateId: string;
  /** Value per placeholder; may contain variables such as {{lead_name}}. */
  bindings: Record<string, string>;
  /** Extra variables (e.g. campaign merge fields). Non-empty values win over the lead's. */
  ctx?: Record<string, unknown>;
  /** Inbox to send from when it can use this template. */
  preferredWorkspaceId?: string | null;
  /** Used only when neither the conversation nor the lead has an inbox. */
  fallbackWorkspaceId?: string | null;
  sender: "human" | "workflow" | "campaign";
  campaignId?: string | null;
  name?: string | null;
}): Promise<SendResult & { rendered?: string }> {
  const db = await admin();
  const { phone } = params;

  const { data: tplRow } = await db
    .from("waba_templates")
    .select("id, workspace_id, name, language, status, components")
    .eq("id", params.templateId)
    .maybeSingle();
  const tpl = tplRow as {
    id: string;
    workspace_id: string;
    name: string;
    language: string;
    status: string;
    components: TplComponent[] | null;
  } | null;
  if (!tpl) return { ok: false, error: "This WhatsApp template no longer exists. Pick another one." };
  const components = Array.isArray(tpl.components) ? tpl.components : [];

  let { data: lead } = await db
    .from("leads")
    .select("id, chatwoot_conversation_id, workspace_id, lead_name, course_interest, country_interest")
    .eq("phone_number", phone)
    .maybeSingle();
  if (!lead) {
    lead = (await getOrCreateLead(
      phone,
      null,
      null,
      params.preferredWorkspaceId ?? params.fallbackWorkspaceId ?? null,
    )) as unknown as typeof lead;
  }
  const { data: conv } = await db
    .from("conversations")
    .select("id, workspace_id")
    .eq("phone_number", phone)
    .maybeSingle();
  const leadRow = (lead as Record<string, unknown> | null) ?? {};
  const convRow = (conv as Record<string, unknown> | null) ?? null;

  const workspace = await pickTemplateSender(
    tpl.workspace_id,
    params.preferredWorkspaceId ??
      (convRow?.workspace_id as string | null) ??
      (leadRow.workspace_id as string | null) ??
      params.fallbackWorkspaceId ??
      null,
  );

  const { data: customVars } = await db.from("ai_variables").select("variable_name, variable_value");
  const ctx: Record<string, unknown> = {};
  for (const v of (customVars as Array<{ variable_name: string; variable_value: string }> | null) ?? []) {
    ctx[v.variable_name] = v.variable_value;
  }
  const leadName = String(leadRow.lead_name ?? "").trim();
  ctx.lead_name = leadName;
  ctx.name = leadName;
  ctx.full_name = leadName;
  ctx.first_name = leadName.split(/\s+/)[0] ?? "";
  ctx.course_interest = leadRow.course_interest ?? "";
  ctx.country_interest = leadRow.country_interest ?? "";
  ctx.phone_number = phone;
  ctx.phone = phone;
  for (const [key, value] of Object.entries(params.ctx ?? {})) {
    if (value !== null && value !== undefined && String(value).trim() !== "") ctx[key] = value;
  }

  const values = resolveSlotValues(params.bindings, ctx);
  const rendered = renderTemplateText(components, values);
  const missing = missingSlots(components, values);

  let sent: SendResult;
  if (tpl.status !== "APPROVED") {
    sent = { ok: false, error: `WhatsApp hasn't approved the template "${tpl.name}" yet (status: ${tpl.status}).` };
  } else if (!workspace) {
    sent = {
      ok: false,
      error: `The WhatsApp inbox that owns the template "${tpl.name}" is missing its phone number ID or access token.`,
    };
  } else if (missing.length > 0) {
    sent = { ok: false, error: `No value for ${missing.map((m) => m.label).join(", ")}.` };
  } else {
    sent = await sendWhatsAppCloudTemplateMessage(
      workspace,
      phone,
      { name: tpl.name, language: tpl.language, components },
      values,
    );
  }

  if (!convRow) {
    await db.from("conversations").insert({
      phone_number: phone,
      lead_id: (leadRow.id as string | null) ?? null,
      workspace_id: workspace?.id ?? null,
      status: "open",
      human_takeover: false,
    } as never);
  } else if (workspace?.id && !convRow.workspace_id) {
    await db.from("conversations").update({ workspace_id: workspace.id } as never).eq("phone_number", phone);
  }

  // Log it so the conversation shows what the lead received. The message id
  // lets delivery and read receipts update this row (and the campaign report).
  await db.from("whatsapp_messages").insert({
    phone_number: phone,
    message_content: rendered || `[Template: ${tpl.name}]`,
    sender: params.sender,
    message_type: "text",
    processed: true,
    wamid: sent.wamid ?? null,
    delivery_status: sent.ok ? "sent" : "failed",
    delivery_error: sent.ok ? null : (sent.error ?? null),
    ...(params.campaignId ? { campaign_id: params.campaignId } : {}),
  } as never);

  return { ...sent, rendered };
}

// Send a plain text message via the official WhatsApp Business Cloud API.
// When Meta refuses because the 24-hour service window is closed, retry with
// the workspace's configured fallback template so the contact still gets it.
export async function sendWhatsAppCloudReply(
  workspace: WorkspaceRow | null,
  phone: string,
  message: string,
): Promise<SendResult> {
  if (!workspace) return { ok: false, error: "No WhatsApp Cloud workspace resolved." };
  const to = toWhatsAppCloudNumber(phone);
  if (!to) return { ok: false, error: "The contact's phone number is invalid." };
  const first = await postWhatsAppCloud(workspace, {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "text",
    text: { body: message, preview_url: true },
  });
  if (first.ok || !isReengagementError(first)) return first;

  const template = String(workspace.wa_default_template ?? "").trim();
  if (!template) {
    return {
      ok: false,
      code: first.code ?? null,
      error:
        "WhatsApp only delivers free-form messages within 24 hours of the contact's last reply. Set a fallback template on this inbox to reach them now.",
    };
  }
  const viaTemplate = await sendWhatsAppCloudTemplate(workspace, phone, template, message);
  if (viaTemplate.ok) return viaTemplate;
  return {
    ok: false,
    code: viaTemplate.code ?? null,
    error: `Outside the 24-hour window and the fallback template "${template}" failed: ${viaTemplate.error ?? "unknown error"}`,
  };
}


// Mime types WhatsApp Cloud accepts for each media type. Anything else is
// delivered as a document so the message still reaches the contact instead of
// failing silently (e.g. browser-recorded audio/webm).
const WA_CLOUD_MIME: Record<string, string[]> = {
  image: ["image/jpeg", "image/png"],
  audio: ["audio/aac", "audio/amr", "audio/mpeg", "audio/mp4", "audio/ogg"],
  video: ["video/mp4", "video/3gp", "video/3gpp"],
  sticker: ["image/webp"],
};

// Audio delivery format chosen by the super admin (Settings → Audio). When the
// format is a "document" one, audio is delivered as a downloadable file so the
// contact opens it in their local player instead of an inline voice bubble.
export async function loadAudioFormat() {
  const { resolveAudioFormat } = await import("./audio/formats");
  try {
    const db = await admin();
    const { data } = await db.from("education_settings").select("audio_delivery_format").limit(1).maybeSingle();
    return resolveAudioFormat((data as { audio_delivery_format?: string } | null)?.audio_delivery_format);
  } catch {
    return resolveAudioFormat(undefined);
  }
}

/** Filename with the extension matching the active audio format. */
function audioFilename(name: string | null | undefined, ext: string): string {
  const base = (name ?? `audio-${Date.now()}`).replace(/\.[a-z0-9]+$/i, "");
  return `${base}.${ext}`;
}

// Send a media message (image/video/audio/document) via WhatsApp Cloud API.
export async function sendWhatsAppCloudMedia(
  workspace: WorkspaceRow | null,
  phone: string,
  media: OutboundAttachment,
): Promise<SendResult> {
  if (!workspace) return { ok: false, error: "No WhatsApp Cloud workspace resolved." };
  const to = toWhatsAppCloudNumber(phone);
  if (!to) return { ok: false, error: "The contact's phone number is invalid." };
  let kind = media.kind === "sticker" ? "sticker" : media.kind;
  const baseMime = (media.mime ?? "").split(";")[0]!.trim().toLowerCase();
  const allowed = WA_CLOUD_MIME[kind];
  if (allowed && baseMime && !allowed.includes(baseMime)) kind = "document";
  // Honour the configured audio delivery format: file attachment vs voice bubble.
  if (media.kind === "audio") {
    const fmt = await loadAudioFormat();
    if (fmt.asDocument) kind = "document";
    media = { ...media, filename: audioFilename(media.filename, fmt.ext) };
  }
  const phoneId = String(workspace.wa_phone_number_id ?? "").trim();
  const token = String(workspace.wa_access_token ?? "").trim();
  if (!phoneId || !token) return { ok: false, error: "WhatsApp Cloud API isn't fully configured." };
  let mediaId: string;
  try {
    const { loadMessageMedia } = await import("./message-media.server");
    const loaded = await loadMessageMedia(media);
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", baseMime || loaded.blob.type || "application/octet-stream");
    form.append("file", loaded.blob, media.filename ?? "attachment");
    const upload = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const result = (await upload.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
    if (!upload.ok || !result.id) {
      return { ok: false, error: result.error?.message ?? `WhatsApp media upload failed (${upload.status}).` };
    }
    mediaId = result.id;
  } catch (error) {
    console.error("WhatsApp media preparation failed:", error);
    return { ok: false, error: "The attachment could not be read from storage." };
  }
  const mediaObj: Record<string, unknown> = { id: mediaId };
  if (kind === "document") mediaObj.filename = media.filename ?? "attachment";
  if (media.caption && (kind === "image" || kind === "video" || kind === "document")) {
    mediaObj.caption = media.caption;
  }
  return postWhatsAppCloud(workspace, {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: kind,
    [kind]: mediaObj,
  });
}

// Send an interactive reply-buttons message via WhatsApp Cloud API. Buttons
// are quick-reply chips; each button id is echoed back in the webhook when
// the user taps it, letting the AI/agent route the reply.
export async function sendWhatsAppCloudButtons(
  workspace: WorkspaceRow | null,
  phone: string,
  bodyText: string,
  buttons: Array<{ id: string; title: string }>,
): Promise<SendResult> {
  if (!workspace) return { ok: false, error: "No WhatsApp Cloud workspace resolved." };
  const to = toWhatsAppCloudNumber(phone);
  if (!to) return { ok: false, error: "The contact's phone number is invalid." };
  const capped = buttons.slice(0, 3).map((b) => ({
    type: "reply" as const,
    reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) },
  }));
  return postWhatsAppCloud(workspace, {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: bodyText.slice(0, 1024) },
      action: { buttons: capped },
    },
  });
}

/* -------------------- CHATWOOT MEDIA (fallback) -------------------- */

// Chatwoot's message endpoint accepts multipart uploads. We download the file
// from its URL and forward the real bytes as an attachment so the contact sees
// a normal media bubble in WhatsApp instead of a long link. If the upload
// fails for any reason we fall back to posting the link as text.
export async function sendChatwootMedia(
  creds: ChatwootCreds | null,
  conversationId: string | null | undefined,
  media: OutboundAttachment,
): Promise<SendResult> {
  if (!creds) return { ok: false, error: "Chatwoot isn't set up for this inbox yet." };
  if (!conversationId) return { ok: false, error: "No active Chatwoot conversation for this contact yet." };

  try {
    const { loadMessageMedia } = await import("./message-media.server");
    const { blob } = await loadMessageMedia(media);
    const filename = media.filename ?? media.url.split("/").pop()?.split("?")[0] ?? "attachment";

    const form = new FormData();
    form.append("message_type", "outgoing");
    if (media.caption) form.append("content", media.caption);
    form.append("attachments[]", new File([blob], filename, { type: media.mime ?? blob.type }));

    const base = String(creds.url).replace(/\/$/, "");
    const res = await fetch(
      `${base}/api/v1/accounts/${creds.accountId}/conversations/${conversationId}/messages`,
      { method: "POST", headers: { api_access_token: creds.apiToken }, body: form },
    );
    if (res.ok) return { ok: true };
    console.error("Chatwoot media upload failed:", res.status, (await res.text().catch(() => "")).slice(0, 200));
  } catch (e) {
    console.error("Chatwoot media upload failed:", e);
  }

  // Last resort so the message still reaches the contact.
  const label = media.caption ? `${media.caption}\n${media.url}` : media.url;
  return sendChatwootReply(creds, conversationId, label);
}


/* -------------------- ROUTER -------------------- */

// Provider-agnostic outbound delivery. Routes to the workspace's provider so
// the AI engine, responder agents, workflows, manual replies and scheduled
// messages all share the same send path. Optional `attachment` triggers the
// provider's media path instead of the plain text path.
export async function sendWorkspaceMessage(params: {
  workspace: WorkspaceRow | null;
  creds: ChatwootCreds | null;
  phone: string;
  conversationId: string | null | undefined;
  message: string;
  attachment?: OutboundAttachment | null;
  buttons?: InteractiveButton[] | null;
}): Promise<SendResult> {
  const { workspace, creds, phone, conversationId, message, attachment } = params;
  const buttons = (params.buttons ?? []).filter((b) => b && b.id && b.title).slice(0, 3);
  if (!workspace) {
    return { ok: false, error: "No inbox is connected to send from." };
  }

  // Interactive buttons are only natively supported on the WhatsApp Cloud API.
  // For other providers we degrade gracefully to a numbered text list.
  if (buttons.length > 0 && workspace.provider_type === "whatsapp_cloud") {
    // Send the media first (no caption — the buttons carry the body text).
    if (attachment) {
      const mediaRes = await sendWhatsAppCloudMedia(workspace, phone, { ...attachment, caption: null });
      if (!mediaRes.ok) return mediaRes;
    }
    const body = (message ?? "").trim() || "Please choose an option:";
    return sendWhatsAppCloudButtons(workspace, phone, body, buttons);
  }

  // For non-cloud providers, fold the buttons into the outgoing text so the
  // recipient can still reply by number/label.
  const messageWithButtons =
    buttons.length > 0
      ? [message?.trim() ?? "", "", ...buttons.map((b, i) => `${i + 1}) ${b.title}`)].filter(Boolean).join("\n")
      : message;

  // Media path (skipped when there's no attachment).
  if (attachment) {
    if (workspace.provider_type === "whatsapp_cloud") {
      const mediaRes = await sendWhatsAppCloudMedia(workspace, phone, {
        ...attachment,
        caption: attachment.caption ?? (messageWithButtons?.trim() || null),
      });
      // If a caption wasn't supported (e.g. audio) and there's extra text, send it separately.
      if (mediaRes.ok && messageWithButtons?.trim() && attachment.kind === "audio") {
        return sendWhatsAppCloudReply(workspace, phone, messageWithButtons);
      }
      return mediaRes;
    }
    if (workspace.provider_type === "evolution") {
      const mediaRes = await sendEvolutionMedia(workspace, phone, {
        ...attachment,
        caption: attachment.caption ?? (messageWithButtons?.trim() || null),
      });
      if (mediaRes.ok && messageWithButtons?.trim() && attachment.kind === "audio") {
        return sendEvolutionReply(workspace, phone, messageWithButtons);
      }
      return mediaRes;
    }
    return sendChatwootMedia(creds, conversationId, {
      ...attachment,
      caption: attachment.caption ?? (messageWithButtons?.trim() || null),
    });
  }
  // Text-only path.
  if (workspace.provider_type === "whatsapp_cloud") {
    return sendWhatsAppCloudReply(workspace, phone, messageWithButtons);
  }
  if (workspace.provider_type === "evolution") {
    return sendEvolutionReply(workspace, phone, messageWithButtons);
  }
  return sendChatwootReply(creds, conversationId, messageWithButtons);
}



export interface ProcessResult {
  reply: string;
  stage: string;
  humanTakeover: boolean;
  error?: string;
}

/**
 * Make sure the conversation with this lead is represented by an open ticket.
 *
 * A ticket is the conversation, not an internal note: it is created
 * automatically on the first (or first-after-close) inbound message, and can
 * then be transferred to a queue or to another user/role for handling.
 * Returns the ticket id (existing or newly created).
 */
export async function ensureConversationTicket(params: {
  phone: string;
  leadId?: string | null;
  leadName?: string | null;
  conversationId?: string | null;
  firstMessage?: string | null;
}): Promise<string | null> {
  const db = await admin();
  try {
    const { data: existing } = await db
      .from("tickets")
      .select("id")
      .eq("phone_number", params.phone)
      .neq("status", "closed")
      .limit(1);
    const found = ((existing ?? []) as Array<{ id: string }>)[0];
    if (found) return found.id;

    const { data: created } = await db
      .from("tickets")
      .insert({
        subject: `Conversation — ${params.leadName ?? params.phone}`,
        phone_number: params.phone,
        lead_id: params.leadId ?? null,
        conversation_id: params.conversationId ?? null,
        status: "open",
        priority: "normal",
        created_by_kind: "system",
        notes: params.firstMessage ? params.firstMessage.slice(0, 500) : null,
      } as never)
      .select("id")
      .maybeSingle();
    const id = (created as { id?: string } | null)?.id ?? null;
    if (id) {
      await db.from("ticket_events").insert({
        ticket_id: id,
        actor_label: "System",
        kind: "created",
        detail: "Conversation started",
      } as never);
    }
    return id;
  } catch (e) {
    console.error("Failed to ensure conversation ticket:", e);
    return null;
  }
}

export async function processInboundMessage(params: {

  phone: string;
  message: string;
  chatwootConversationId?: string | null;
  chatwootContactId?: string | null;
  chatwootInboxId?: string | null;
  chatwootAccountId?: string | null;
  /** Evolution API instance name (when the message arrived via Evolution webhook). */
  evolutionInstance?: string | null;
  /** Interactive button id (WhatsApp Cloud quick-reply / template button payload). */
  buttonId?: string | null;
  /** Stable provider message id, used to de-duplicate webhook retries and inbox syncs. */
  externalId?: string | null;
  /** Inbound media (Chatwoot attachment / WhatsApp media). */
  attachment?: { url: string | null; path?: string | null; mime: string | null; kind: string | null } | null;
  /** Click-to-WhatsApp ad referral object from the WhatsApp Cloud webhook, when present. */
  referral?: unknown;
}): Promise<ProcessResult> {
  const {
    message,
    chatwootConversationId,
    chatwootContactId,
    chatwootInboxId,
    chatwootAccountId,
    evolutionInstance,
    buttonId,
    externalId,
    attachment,
    referral,
  } = params;
  // Match the stored contact format so inbound messages land on the existing
  // lead/conversation instead of spawning a digits-only duplicate.
  const phone = await canonicalInboundPhone(params.phone);

  // Resolve which workspace (Chatwoot inbox or Evolution instance) handles this
  // conversation FIRST so the rest of the pipeline runs inside the owning Space.
  const workspace = await resolveWorkspace({
    inboxId: chatwootInboxId,
    accountId: chatwootAccountId,
    instance: evolutionInstance,
  });
  const { getDefaultSpaceId } = await import("./space-context.server");
  const spaceId = (workspace?.space_id as string | null) ?? (await getDefaultSpaceId());

  return runInSpace(spaceId, async () => {
  const db = await admin();
  const creds = await resolveCreds(workspace);

  // De-duplicate provider retries (Meta and Chatwoot both re-deliver webhooks).
  if (externalId) {
    const { data: dupe } = await db
      .from("whatsapp_messages")
      .select("id")
      .eq("wamid", externalId)
      .maybeSingle();
    if (dupe) {
      return { reply: "", stage: "DUPLICATE", humanTakeover: false };
    }
  }

  // Log inbound message.
  await db.from("whatsapp_messages").insert({
    phone_number: phone,
    message_content: message,
    sender: "lead",
    message_type: attachment?.url ? "media" : "text",
    processed: false,
    wamid: externalId ?? null,
    attachment_url: attachment?.url ?? null,
    attachment_path: attachment?.path ?? null,
    attachment_mime: attachment?.mime ?? null,
    attachment_kind: attachment?.kind ?? null,
  } as never);


  // Drip Campaigns: a reply from this contact stops any further campaign
  // messages to them and records the reply for campaign reporting. The reply
  // itself continues through the normal inbound pipeline below (inbox,
  // AI agents, workflows, CRM), so all existing automations still fire.
  await stopCampaignsForPhone(phone);


  const lead = await getOrCreateLead(phone, chatwootConversationId, chatwootContactId, workspace?.id ?? null);

  // Interactive button reply: `wf:<workflowId>` enrolls the lead into the
  // referenced follow-up workflow (used by campaigns and workflow messages
  // that expose conditional buttons).
  if (buttonId && buttonId.startsWith("wf:")) {
    const targetWorkflowId = buttonId.slice(3).trim();
    if (targetWorkflowId) {
      try {
        await enrollLeadInWorkflowById({
          workflowId: targetWorkflowId,
          phone,
          leadId: lead.id,
          workspaceId: workspace?.id ?? null,
          sendNow: true,
        });
      } catch (e) {
        console.error("Button workflow enrollment failed:", e);
      }
    }
  }

  // Track / upsert conversation.
  const { data: conv } = await db
    .from("conversations")
    .select("*")
    .eq("phone_number", phone)
    .maybeSingle();

  let humanTakeover = conv?.human_takeover ?? false;

  if (!conv) {
    await db.from("conversations").insert({
      phone_number: phone,
      lead_id: lead.id,
      chatwoot_conversation_id: chatwootConversationId ?? null,
      workspace_id: workspace?.id ?? null,
      status: "open",
    } as never);
  } else if (workspace?.id && !(conv as Record<string, unknown>).workspace_id) {
    await db.from("conversations").update({ workspace_id: workspace.id } as never).eq("phone_number", phone);
  }

  // A ticket represents the conversation itself, so every lead thread gets one
  // automatically. Agents then transfer it to a queue or a colleague. Reopened
  // threads (a new message after the previous ticket was closed) get a fresh
  // ticket so the handling history stays auditable.
  await ensureConversationTicket({
    phone,
    leadId: (lead as { id?: string } | null)?.id ?? null,
    leadName: (lead as { lead_name?: string | null } | null)?.lead_name ?? null,
    conversationId: (conv as { id?: string } | null)?.id ?? null,
    firstMessage: message,
  });

  // Conversion tracking (click-to-WhatsApp attribution + keyword fallback).
  // Best effort: an attribution failure must never drop or delay this message.
  if (referral || message) {
    try {
      const { captureInboundAttribution } = await import("./conversion-tracking.server");
      await captureInboundAttribution({
        db,
        leadId: (lead as { id?: string } | null)?.id ?? null,
        conversationId: (conv as { id?: string } | null)?.id ?? null,
        phone,
        message,
        referral,
        sourceMessageId: externalId ?? null,
      });
    } catch (e) {
      console.error("Conversion attribution capture failed:", (e as Error)?.message ?? e);
    }
  }

  // Conversion tracking: the funnel top. One conversation_started per lead, emitted
  // from the live inbound path only, after attribution so the snapshot is complete.
  if (lead?.id) {
    try {
      const { emitConversationStarted } = await import("./conversion-tracking.server");
      await emitConversationStarted({
        db,
        leadId: lead.id,
        conversationId: (conv as { id?: string } | null)?.id ?? null,
        actor: "whatsapp",
      });
    } catch (e) {
      console.error("Conversion conversation_started emit failed:", (e as Error)?.message ?? e);
    }
  }


  // Human takeover detection.
  if (!humanTakeover && detectHumanTakeover(message)) {
    humanTakeover = true;
    await db
      .from("conversations")
      .update({ human_takeover: true, status: "pending", assigned_agent: "Admissions Team" })
      .eq("phone_number", phone);

    // The lead asked for a human: escalate the conversation's ticket and
    // notify the space so an agent picks it up.
    try {
      const ticketId = await ensureConversationTicket({
        phone,
        leadId: lead.id ?? null,
        leadName: lead.lead_name ?? null,
        firstMessage: message,
      });
      // Route the escalation to the queue configured for this lead's stage
      // (falling back to the queue marked as the AI's default handoff target).
      const stage = String(lead.qualification_status ?? "");
      const { data: queueRows } = await db
        .from("ticket_queues")
        .select("id, name, ai_handoff_stages, is_ai_default")
        .order("position", { ascending: true });
      const queues = (queueRows ?? []) as Array<{
        id: string;
        name: string;
        ai_handoff_stages: string[] | null;
        is_ai_default: boolean | null;
      }>;
      const routed =
        queues.find((q) => (q.ai_handoff_stages ?? []).includes(stage)) ??
        queues.find((q) => q.is_ai_default) ??
        null;

      let assignee: string | null = null;
      let queueMembers: string[] = [];
      if (routed) {
        const { data: members } = await db
          .from("ticket_queue_members")
          .select("user_id")
          .eq("queue_id", routed.id);
        queueMembers = ((members ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);
        assignee = queueMembers[0] ?? null;
      }

      if (ticketId) {
        await db
          .from("tickets")
          .update({
            priority: "high",
            status: "open",
            subject: `Human requested — ${lead.lead_name ?? phone}`,
            ...(routed ? { queue_id: routed.id } : {}),
            ...(assignee ? { assigned_user_id: assignee } : {}),
          } as never)
          .eq("id", ticketId);
        await db.from("ticket_events").insert({
          ticket_id: ticketId,
          actor_label: "AI Agent",
          kind: "escalated",
          detail: routed
            ? `Routed to ${routed.name}: ${message.slice(0, 260)}`
            : message.slice(0, 300),
        } as never);
      }

      const title = `AI requested a human for ${lead.lead_name ?? phone}`;
      if (queueMembers.length > 0) {
        // Notify everyone staffing the queue that owns this stage.
        await db.from("notifications").insert(
          queueMembers.map((user_id) => ({
            user_id,
            title,
            body: message.slice(0, 300),
            kind: "ticket",
            ticket_id: ticketId,
            link_phone: phone,
          })) as never,
        );
      } else {
        await db.from("notifications").insert({
          user_id: null,
          title,
          body: message.slice(0, 300),
          kind: "ticket",
          ticket_id: ticketId,
          link_phone: phone,
        } as never);
      }
    } catch (e) {
      console.error("Failed to raise handoff ticket:", e);
    }

  }

  if (humanTakeover) {
    return {
      reply: "",
      stage: lead.qualification_status ?? "NEW_LEAD",
      humanTakeover: true,
    };
  }

  // Workflow reaction routing: if the lead is enrolled in an active orchestration
  // workflow that has a responder agent, the lead reacting hands the conversation
  // to that responder agent and stops the outbound sequence.
  const responderReply = await tryWorkflowResponder({
    phone,
    message,
    lead,
    conversationId: chatwootConversationId ?? lead.chatwoot_conversation_id ?? null,
    creds,
    workspace,
  });
  if (responderReply !== null) {
    return { reply: responderReply, stage: lead.qualification_status ?? "NEW_LEAD", humanTakeover: false };
  }


  // agent has switched the AI back on (ai_resumed), it resumes replying to the
  // next message in context per its defined role.
  const aiResumed = (conv as Record<string, unknown> | null)?.ai_resumed === true;
  // While a meeting time is still being agreed in the chat the assistant keeps talking; it stops once
  // the meeting exists (the lead is then with the team) or when there is no calendar to book into.
  let availability: BookingAvailability | null = null;
  let stageStop = stageBeyondAi(lead.qualification_status);
  if (!stageStop || aiResumed) {
    try {
      availability = await loadBookingAvailability(db);
    } catch (e) {
      console.error("Booking availability failed:", e);
    }
  }
  if (!stageStop && lead.qualification_status === "BOOKING_REQUEST_CREATED") {
    stageStop = !availability || (await leadHasMeetingTime(db, { leadId: lead.id ?? null, phone }));
  }
  if (stageStop && !aiResumed) {
    return {
      reply: "",
      stage: lead.qualification_status ?? "NEW_LEAD",
      humanTakeover: false,
    };
  }

  const ctx = await loadAiContext();
  const history = await recentHistory(phone);
  const leadContext = await loadLeadContext(db, lead).catch((e) => {
    console.error("Lead history failed:", e);
    return { brief: "", active: null };
  });

  // No free times are offered while the lead still holds an upcoming meeting.
  const bookingCtx = availability && !leadContext.active
    ? bookingPromptContext(availability, cleanEmail(lead.custom_values?.["email"]))
    : null;
  const engineArgs = {
    history,
    userMessage: message,
    systemPrompt: ctx.systemPrompt,
    model: ctx.model,
    temperature: ctx.temperature,
    variables: ctx.variables,
    settings: ctx.settings,
    provider: ctx.provider,
    booking: bookingCtx,
    leadContext: leadContext.brief || null,
    meetingLocked: Boolean(leadContext.active),
  };
  const { decision, error } = await runQualification({ ...engineArgs, lead });

  const applied = await applyDecisionWithBooking(lead, decision);
  const updatedLead = applied.lead;

  // A time was agreed: the system tried to book it, so the message is rewritten from the real result.
  const bookingResult = applied.booking ? bookingResultText(applied.booking) : null;
  if (bookingResult) {
    const second = await runQualification({ ...engineArgs, lead: updatedLead, bookingResult });
    if (!second.error && second.decision.reply.trim()) decision.reply = second.decision.reply;
  }
  decision.reply = bookingReplyWithMeetingLink(decision.reply, applied.booking);

  // Mark inbound message processed.
  await db
    .from("whatsapp_messages")
    .update({ processed: true })
    .eq("phone_number", phone)
    .eq("sender", "lead")
    .eq("processed", false);

  // Send reply back through the lead's connection provider (Chatwoot or Evolution).
  const aiSent = await sendWorkspaceMessage({
    workspace,
    creds,
    phone,
    conversationId: chatwootConversationId ?? lead.chatwoot_conversation_id,
    message: decision.reply,
  });

  // Log AI response (after send, so wamid + delivery_status are captured).
  await db.from("whatsapp_messages").insert({
    phone_number: phone,
    message_content: decision.reply,
    sender: "ai",
    message_type: "text",
    ai_response: decision.reply,
    processed: true,
    wamid: aiSent.wamid ?? null,
    delivery_status: aiSent.ok ? "sent" : "failed",
    delivery_error: aiSent.ok ? null : (aiSent.error ?? null),
  } as never);

  return {
    reply: decision.reply,
    stage: updatedLead.qualification_status ?? decision.qualification_status,
    humanTakeover: false,
    error,
  };
  });
}

// Mirror a message an agent sent from the Chatwoot UI (or a Chatwoot bot/
// template message) into the app timeline, so the Messages tab shows the same
// thread the connected inbox does. History only — never triggers the AI.
export async function recordOutboundEcho(params: {
  phone: string;
  message: string;
  externalId?: string | null;
  chatwootConversationId?: string | null;
  chatwootContactId?: string | null;
  chatwootInboxId?: string | null;
  chatwootAccountId?: string | null;
  sender?: "human" | "ai" | "note";
  attachment?: { url: string | null; mime: string | null; kind: string | null } | null;
  createdAt?: string | null;
}): Promise<{ ok: boolean; duplicate?: boolean }> {
  const workspace = await resolveWorkspace({
    inboxId: params.chatwootInboxId,
    accountId: params.chatwootAccountId,
  });
  const { getDefaultSpaceId } = await import("./space-context.server");
  const spaceId = (workspace?.space_id as string | null) ?? (await getDefaultSpaceId());

  return runInSpace(spaceId, async () => {
    const db = await admin();
    const phone = await canonicalInboundPhone(params.phone);

    if (params.externalId) {
      const { data: dupe } = await db
        .from("whatsapp_messages")
        .select("id")
        .eq("wamid", params.externalId)
        .maybeSingle();
      if (dupe) return { ok: true, duplicate: true };
    }

    // Keep the lead/conversation records in step with the inbox.
    const lead = await getOrCreateLead(
      phone,
      params.chatwootConversationId ?? null,
      params.chatwootContactId ?? null,
      workspace?.id ?? null,
    );
    const { data: conv } = await db.from("conversations").select("id").eq("phone_number", phone).maybeSingle();
    if (!conv) {
      await db.from("conversations").insert({
        phone_number: phone,
        lead_id: lead?.id ?? null,
        chatwoot_conversation_id: params.chatwootConversationId ?? null,
        workspace_id: workspace?.id ?? null,
        status: "open",
      } as never);
    }

    await db.from("whatsapp_messages").insert({
      phone_number: phone,
      message_content: params.message,
      sender: params.sender ?? "human",
      message_type: params.attachment?.url ? "media" : "text",
      processed: true,
      wamid: params.externalId ?? null,
      attachment_url: params.attachment?.url ?? null,
      attachment_mime: params.attachment?.mime ?? null,
      attachment_kind: params.attachment?.kind ?? null,
      delivery_status: "sent",
      ...(params.createdAt ? { received_at: params.createdAt } : {}),
    } as never);

    return { ok: true };
  });
}

// Deliver a single manual/scheduled message to a contact and log it.

export async function deliverHumanMessage(params: {
  phone: string;
  message: string;
  scheduled?: boolean;
  /** When set, the agent chose to deliver through this specific workspace. */
  workspaceId?: string | null;
  /** Label of the agent acting, recorded in the internal switch note. */
  actor?: string | null;
  /** Optional file (image, voice note, document…) to send alongside the text. */
  attachment?: OutboundAttachment | null;
}): Promise<{ ok: boolean; error?: string }> {
  const db = await admin();
  const { phone, message } = params;
  const attachment = params.attachment ?? null;

  let { data: lead } = await db
    .from("leads")
    .select("id, chatwoot_conversation_id, workspace_id")
    .eq("phone_number", phone)
    .maybeSingle();
  let { data: conv } = await db
    .from("conversations")
    .select("id, chatwoot_conversation_id, workspace_id")
    .eq("phone_number", phone)
    .maybeSingle();

  if (!lead) {
    lead = (await getOrCreateLead(phone, null, null, null)) as unknown as NonNullable<typeof lead>;
  }
  if (!conv) {
    const { data: createdConv } = await db
      .from("conversations")
      .insert({
        phone_number: phone,
        lead_id: (lead as Record<string, unknown> | null)?.id ?? null,
        workspace_id:
          (params.workspaceId ?? (lead as Record<string, unknown> | null)?.workspace_id) ?? null,
        chatwoot_conversation_id: (lead as Record<string, unknown> | null)?.chatwoot_conversation_id ?? null,
        status: "pending",
        human_takeover: true,
        assigned_agent: params.actor ?? "Admissions Team",
        ai_resumed: false,
      } as never)
      .select("id, chatwoot_conversation_id, workspace_id")
      .single();
    conv = createdConv;
  }

  // Agent-started threads are conversations too — make sure they carry a ticket.
  await ensureConversationTicket({
    phone,
    leadId: (lead as { id?: string } | null)?.id ?? null,
    leadName: null,
    conversationId: (conv as { id?: string } | null)?.id ?? null,
    firstMessage: message,
  });

  const currentWorkspaceId =

    ((conv as Record<string, unknown> | null)?.workspace_id as string | null) ??
    ((lead as Record<string, unknown> | null)?.workspace_id as string | null) ??
    null;
  let conversationId =
    ((conv as Record<string, unknown> | null)?.chatwoot_conversation_id as string | null) ??
    ((lead as Record<string, unknown> | null)?.chatwoot_conversation_id as string | null) ??
    null;

  // Decide which workspace this message is delivered through.
  const requested = params.workspaceId ?? null;
  const switching = Boolean(requested) && requested !== currentWorkspaceId;
  const effectiveWorkspaceId = requested ?? currentWorkspaceId;

  const workspace = await resolveWorkspace({ workspaceId: effectiveWorkspaceId });
  const creds = await resolveCreds(workspace);

  // When the agent switches the delivery workspace, the stored Chatwoot
  // conversation id belongs to the previous account, so reissue one in the new
  // workspace and drop an internal note into the same chat window.
  if (switching) {
    const prevWorkspace = currentWorkspaceId
      ? await resolveWorkspace({ workspaceId: currentWorkspaceId })
      : null;

    // WhatsApp Cloud + Evolution don't use Chatwoot conversation ids.
    if (workspace?.provider_type === "evolution" || workspace?.provider_type === "whatsapp_cloud") {
      conversationId = null;
    } else {
      conversationId = await createChatwootConversation({
        creds,
        inboxId: workspace?.chatwoot_inbox_id ?? null,
        phone,
        name: null,
      });
    }

    const fromLabel = prevWorkspace?.name ?? "previous workspace";
    const toLabel = workspace?.name ?? "default workspace";
    const actorLabel = params.actor ? ` by ${params.actor}` : "";
    await db.from("whatsapp_messages").insert({
      phone_number: phone,
      message_content: `Delivery workspace switched from "${fromLabel}" to "${toLabel}"${actorLabel}.`,
      sender: "note",
      message_type: "text",
      processed: true,
    });

    await db
      .from("conversations")
      .update({ workspace_id: workspace?.id ?? null, chatwoot_conversation_id: conversationId } as never)
      .eq("phone_number", phone);
    if ((lead as Record<string, unknown> | null)?.id) {
      await db
        .from("leads")
        .update({ workspace_id: workspace?.id ?? null } as never)
        .eq("id", (lead as Record<string, unknown>).id as string);
    }
  }

  // Not switching, but the lead's own workspace is a Chatwoot inbox with no
  // recorded conversation id yet (e.g. evolution-origin lead, or a partial
  // record). Create one on the lead's workspace so the human reply actually
  // delivers there instead of failing with "no active conversation".
  if (
    !switching &&
    workspace &&
    workspace.provider_type !== "evolution" &&
    workspace.provider_type !== "whatsapp_cloud" &&
    !conversationId
  ) {
    conversationId = await createChatwootConversation({
      creds,
      inboxId: workspace.chatwoot_inbox_id ?? null,
      phone,
      name: null,
    });
    if (conversationId) {
      await db
        .from("conversations")
        .update({
          workspace_id: workspace.id,
          chatwoot_conversation_id: conversationId,
        } as never)
        .eq("phone_number", phone);
      if ((lead as Record<string, unknown> | null)?.id) {
        await db
          .from("leads")
          .update({
            workspace_id: workspace.id,
            chatwoot_conversation_id: conversationId,
          } as never)
          .eq("id", (lead as Record<string, unknown>).id as string);
      }
    }
  } else if (
    !switching &&
    workspace?.id &&
    workspace.id !== currentWorkspaceId
  ) {
    // Persist the resolved workspace so future replies stay on the lead's inbox.
    await db
      .from("conversations")
      .update({ workspace_id: workspace.id } as never)
      .eq("phone_number", phone);
  }

  const sent = await sendWorkspaceMessage({
    workspace,
    creds,
    phone,
    conversationId,
    message,
    attachment,
  });

  // Log the human message regardless of delivery success so the timeline is complete.
  await db.from("whatsapp_messages").insert({
    phone_number: phone,
    message_content: message,
    sender: "human",
    message_type: attachment ? attachment.kind : "text",
    processed: true,
    attachment_url: attachment?.url ?? null,
    attachment_path: attachment?.path ?? null,
    attachment_mime: attachment?.mime ?? null,
    attachment_kind: attachment?.kind ?? null,
    wamid: sent.wamid ?? null,
    delivery_status: sent.ok ? "sent" : "failed",
    delivery_error: sent.ok ? null : (sent.error ?? null),
  } as never);

  await db
    .from("conversations")
    .update({ human_takeover: true, status: "pending", updated_at: new Date().toISOString() } as never)
    .eq("phone_number", phone);

  if (!sent.ok) {
    const reason = sent.error ?? "the connection could not be reached";
    return {
      ok: false,
      error: `Message saved but not delivered: ${reason}`,
    };
  }
  return { ok: true };
}

// Process all scheduled messages that are due. Called by the cron route.
export async function processScheduledMessages(): Promise<{ processed: number }> {
  const db = await rawAdmin();
  const { getDefaultSpaceId } = await import("./space-context.server");
  const fallbackSpace = await getDefaultSpaceId();
  const nowIso = new Date().toISOString();
  const { data: due } = await db
    .from("scheduled_messages")
    .select("*")
    .eq("status", "pending")
    .lte("scheduled_for", nowIso)
    .limit(50);

  let processed = 0;
  for (const row of (due as Array<Record<string, unknown>>) ?? []) {
    const spaceId = (row.space_id as string | null) ?? fallbackSpace;
    const result = await runInSpace(spaceId, () =>
      deliverHumanMessage({
        phone: String(row.phone_number),
        message: String(row.message_content),
        scheduled: true,
      }),
    );
    await db
      .from("scheduled_messages")
      .update({
        status: result.ok ? "sent" : "failed",
        sent_at: new Date().toISOString(),
        error: result.ok ? null : result.error ?? "delivery failed",
      } as never)
      .eq("id", row.id as string);
    processed += 1;
  }
  return { processed };
}

/** Does this lead hold an upcoming meeting? A cancelled meeting or one whose date has passed does not count. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function leadHasMeetingTime(db: any, who: { leadId?: string | null; phone: string }): Promise<boolean> {
  return activeBooking(await loadLeadAppointments(db, who)) !== null;
}

export function stageBeyondAi(stage?: string | null): boolean {
  const beyond = [
    "BOOKING_CONFIRMATION_CALL",
    "SPECIALIST_CONSULTATION",
    "PAYMENT_ACTIVATION",
    "ONBOARDING",
  ];
  return beyond.includes(stage ?? "");
}

/* ===================== ORCHESTRATION WORKFLOWS ===================== */

import { PIPELINE_COLUMNS } from "./pipeline";
import { DEFAULT_AGENT_ID, delayToMs, type StepAnchor } from "./orchestration";
import { runResponderAgent } from "./ai-engine.server";

export interface WorkflowStep {
  /** Step kind: send a message, branch on a condition, run an action, or call a workflow. */
  kind: "message" | "call_workflow" | "condition" | "action";
  content: string;
  /** For call_workflow steps: the workflow to enroll the lead into. */
  targetWorkflowId?: string | null;
  /** Delay before sending this step, in milliseconds (used by the "wait" anchor). */
  delayMs: number;
  /** How this step is scheduled: relative wait, or countdown to a target date. */
  anchor: StepAnchor;
  /** For countdown anchors: how long before the target date to send, in ms. */
  offsetMs: number;
  /** Optional media attachment sent with the message. */
  media?: OutboundAttachment | null;
  /** Optional quick-reply buttons. Each may link to a follow-up workflow. */
  buttons?: Array<{ id?: string; title: string; next_workflow_id?: string | null }>;
  /** Official WhatsApp template to send instead of free text. */
  templateId?: string | null;
  /** Value for each template placeholder; may contain {{lead_name}}-style variables. */
  templateVars?: Record<string, string>;
  /** Graph node id this step came from (used by the branching walker). */
  nodeId?: string;
  /** Condition step config. */
  conditionField?: string;
  conditionOperator?: string;
  conditionValue?: string;
  /** Action step config. */
  actionType?: string;
  actionValue?: string;
  actionField?: string;
  actionWorkflowId?: string | null;
}

interface GraphNode {
  id: string;
  type?: string;
  data?: {
    content?: string;
    targetWorkflowId?: string | null;
    delayMinutes?: number;
    delayValue?: number;
    delayUnit?: string;
    anchor?: string;
    offsetValue?: number;
    offsetUnit?: string;
    media?: OutboundAttachment | null;
    buttons?: Array<{ id?: string; title: string; next_workflow_id?: string | null }>;
    templateId?: string | null;
    templateVars?: Record<string, string>;
    conditionField?: string;
    conditionOperator?: string;
    conditionValue?: string;
    actionType?: string;
    actionValue?: string;
    actionField?: string;
    actionWorkflowId?: string | null;
  };
}
interface GraphEdge {
  source: string;
  target: string;
  /** "true" / "false" on condition nodes, null on plain sequential edges. */
  sourceHandle?: string | null;
}
interface WorkflowGraph {
  nodes?: GraphNode[];
  edges?: GraphEdge[];
}

// Resolve the delay (ms) of a message node, supporting selectable time units
// (days/hours/minutes/seconds) with backward-compatible delayMinutes fallback.
function nodeDelayMs(data?: GraphNode["data"]): number {
  if (data && data.delayValue !== undefined && data.delayUnit) {
    return delayToMs(Number(data.delayValue), String(data.delayUnit));
  }
  return Math.max(0, Number(data?.delayMinutes ?? 0)) * 60_000;
}

// Resolve the countdown offset (ms) for goal/appointment anchored steps.
function nodeOffsetMs(data?: GraphNode["data"]): number {
  if (data && data.offsetValue !== undefined && data.offsetUnit) {
    return delayToMs(Number(data.offsetValue), String(data.offsetUnit));
  }
  return 0;
}

// Compute when a step should next run, honoring its scheduling anchor.
// Falls back to a relative delay when an anchored target date is unavailable,
// and never schedules in the past.
export function stepNextRunAt(
  step: WorkflowStep | undefined,
  goalAtIso: string | null,
  apptAtIso: string | null,
): Date {
  const now = Date.now();
  if (!step) return new Date(now);
  if (step.anchor === "before_goal" && goalAtIso) {
    const t = new Date(goalAtIso).getTime();
    if (!Number.isNaN(t)) return new Date(Math.max(now, t - step.offsetMs));
  }
  if (step.anchor === "before_appointment" && apptAtIso) {
    const t = new Date(apptAtIso).getTime();
    if (!Number.isNaN(t)) return new Date(Math.max(now, t - step.offsetMs));
  }
  const rel = step.anchor === "wait" ? step.delayMs : step.offsetMs;
  return new Date(now + Math.max(0, rel));
}

// Find the most relevant appointment date for a lead: the soonest upcoming one,
// otherwise the most recent past appointment. Returns null when none exist.
async function getLeadAppointmentAt(phone: string): Promise<string | null> {
  const db = await admin();
  const nowIso = new Date().toISOString();
  const { data: future } = await db
    .from("appointments")
    .select("appointment_date")
    .eq("phone_number", phone)
    .not("appointment_date", "is", null)
    .gte("appointment_date", nowIso)
    .order("appointment_date", { ascending: true })
    .limit(1);
  const f = (future as Array<{ appointment_date: string }> | null)?.[0]?.appointment_date;
  if (f) return f;
  const { data: past } = await db
    .from("appointments")
    .select("appointment_date")
    .eq("phone_number", phone)
    .not("appointment_date", "is", null)
    .order("appointment_date", { ascending: false })
    .limit(1);
  return (past as Array<{ appointment_date: string }> | null)?.[0]?.appointment_date ?? null;
}

// Convert a graph node into an executable workflow step.
function nodeToStep(n: GraphNode): WorkflowStep {
  const common = {
    delayMs: nodeDelayMs(n.data),
    anchor: (n.data?.anchor as StepAnchor) ?? "wait",
    offsetMs: nodeOffsetMs(n.data),
    nodeId: n.id,
  };
  if (n.type === "workflow") {
    return {
      kind: "call_workflow",
      content: "",
      targetWorkflowId: (n.data?.targetWorkflowId as string | null) ?? null,
      ...common,
    };
  }
  if (n.type === "condition") {
    return {
      kind: "condition",
      content: "",
      conditionField: String(n.data?.conditionField ?? "qualification_status"),
      conditionOperator: String(n.data?.conditionOperator ?? "equals"),
      conditionValue: String(n.data?.conditionValue ?? ""),
      ...common,
    };
  }
  if (n.type === "action") {
    return {
      kind: "action",
      content: "",
      actionType: String(n.data?.actionType ?? "add_tag"),
      actionValue: String(n.data?.actionValue ?? ""),
      actionField: String(n.data?.actionField ?? ""),
      actionWorkflowId: (n.data?.actionWorkflowId as string | null) ?? null,
      ...common,
    };
  }
  return {
    kind: "message",
    content: String(n.data?.content ?? "").trim(),
    targetWorkflowId: null,
    media: (n.data?.media as OutboundAttachment | null) ?? null,
    buttons: Array.isArray(n.data?.buttons) ? n.data!.buttons : [],
    templateId: n.data?.templateId ? String(n.data.templateId) : null,
    templateVars: (n.data?.templateVars as Record<string, string> | undefined) ?? {},
    ...common,
  };
}

// A step is executable if it carries a payload (message body/media/buttons),
// a target workflow, or is a condition/action node.
function isExecutableStep(s: WorkflowStep): boolean {
  if (s.kind === "call_workflow") return Boolean(s.targetWorkflowId);
  if (s.kind === "condition" || s.kind === "action") return true;
  return Boolean(s.templateId) || s.content.length > 0 || Boolean(s.media?.url) || (s.buttons?.length ?? 0) > 0;
}

function isStepNode(n: GraphNode): boolean {
  return n.type !== "trigger";
}

/** First executable node id in the graph (the node wired under the trigger). */
export function firstStepNodeId(graph: unknown): string | null {
  const g = (graph ?? {}) as WorkflowGraph;
  const nodes = g.nodes ?? [];
  const edges = g.edges ?? [];
  const trigger = nodes.find((n) => n.type === "trigger");
  if (trigger) {
    const edge = edges.find((e) => e.source === trigger.id);
    if (edge) return edge.target;
  }
  const first = nodes.find((n) => isStepNode(n));
  return first?.id ?? null;
}

/** Look up a single executable step by node id. */
export function stepAtNode(graph: unknown, nodeId: string | null): WorkflowStep | null {
  if (!nodeId) return null;
  const g = (graph ?? {}) as WorkflowGraph;
  const node = (g.nodes ?? []).find((n) => n.id === nodeId && isStepNode(n));
  if (!node) return null;
  const step = nodeToStep(node);
  return isExecutableStep(step) ? step : { ...step, kind: step.kind };
}

/** Follow the outgoing edge from a node. `branch` picks the true/false path. */
export function nextStepNodeId(graph: unknown, nodeId: string, branch?: "true" | "false"): string | null {
  const g = (graph ?? {}) as WorkflowGraph;
  const edges = (g.edges ?? []).filter((e) => e.source === nodeId);
  if (edges.length === 0) return null;
  if (branch) {
    const match = edges.find((e) => (e.sourceHandle ?? "") === branch);
    if (match) return match.target;
    // Fall back to the only unlabeled edge so half-wired branches still flow.
    const plain = edges.find((e) => !e.sourceHandle);
    return plain?.target ?? null;
  }
  const plain = edges.find((e) => !e.sourceHandle) ?? edges[0];
  return plain?.target ?? null;
}

// Resolve the ordered steps from a saved visual graph. Walks the edges starting
// from the trigger node; falls back to node array order. Used for linear
// scheduling/preview; branching execution uses the node walker above.
export function orderedSteps(graph: unknown): WorkflowStep[] {
  const g = (graph ?? {}) as WorkflowGraph;
  const nodes = g.nodes ?? [];
  const edges = g.edges ?? [];
  const stepNodes = nodes.filter(isStepNode);
  if (stepNodes.length === 0) return [];

  const trigger = nodes.find((n) => n.type === "trigger");

  if (trigger && edges.length > 0) {
    const ordered: WorkflowStep[] = [];
    const seen = new Set<string>();
    let currentId: string | undefined = trigger.id;
    while (currentId) {
      const edge = edges.find((e) => e.source === currentId && !e.sourceHandle) ?? edges.find((e) => e.source === currentId);
      if (!edge || seen.has(edge.target)) break;
      seen.add(edge.target);
      const node = nodes.find((n) => n.id === edge.target);
      if (node && isStepNode(node)) ordered.push(nodeToStep(node));
      currentId = edge.target;
    }
    const filtered = ordered.filter(isExecutableStep);
    if (filtered.length > 0) return filtered;
  }

  return stepNodes.map(nodeToStep).filter(isExecutableStep);
}


// Send an outbound workflow message on the lead's conversation. The message
// content may contain {{lead_name}} / {{course_interest}} / {{country_interest}}
// / {{phone_number}} placeholders, filled from the lead record before sending.
async function sendWorkflowMessage(
  phone: string,
  message: string,
  workflowWorkspaceId: string | null,
  extras?: { media?: OutboundAttachment | null; buttons?: InteractiveButton[] | null },
) {
  const db = await admin();
  const { data: conv } = await db
    .from("conversations")
    .select("chatwoot_conversation_id, workspace_id")
    .eq("phone_number", phone)
    .maybeSingle();
  const { data: lead } = await db
    .from("leads")
    .select("chatwoot_conversation_id, workspace_id, lead_name, course_interest, country_interest")
    .eq("phone_number", phone)
    .maybeSingle();

  const leadRow = (lead as Record<string, unknown> | null) ?? {};

  const { data: customVars } = await db.from("ai_variables").select("variable_name, variable_value");
  const ctx: Record<string, unknown> = {};
  for (const v of (customVars as Array<{ variable_name: string; variable_value: string }> | null) ?? []) {
    ctx[v.variable_name] = v.variable_value;
  }
  ctx.lead_name = leadRow.lead_name ?? "";
  ctx.course_interest = leadRow.course_interest ?? "";
  ctx.country_interest = leadRow.country_interest ?? "";
  ctx.phone_number = phone;
  const filled = fillTemplate(message, ctx);

  const workspaceId =
    (conv as Record<string, unknown> | null)?.workspace_id ??
    leadRow.workspace_id ??
    workflowWorkspaceId ??
    null;
  const conversationId =
    (conv as Record<string, unknown> | null)?.chatwoot_conversation_id ??
    leadRow.chatwoot_conversation_id ??
    null;

  const workspace = await resolveWorkspace({ workspaceId: workspaceId as string | null });
  const creds = await resolveCreds(workspace);
  const sent = await sendWorkspaceMessage({
    workspace,
    creds,
    phone,
    conversationId: conversationId as string | null,
    message: filled,
    attachment: extras?.media ?? null,
    buttons: extras?.buttons ?? null,
  });

  await db.from("whatsapp_messages").insert({
    phone_number: phone,
    message_content: filled,
    sender: "workflow",
    message_type: extras?.media ? extras.media.kind : "text",
    processed: true,
    attachment_url: extras?.media?.url ?? null,
    attachment_path: extras?.media?.path ?? null,
    attachment_mime: extras?.media?.mime ?? null,
    attachment_kind: extras?.media?.kind ?? null,
    wamid: sent.wamid ?? null,
    delivery_status: sent.ok ? "sent" : "failed",
    delivery_error: sent.ok ? null : (sent.error ?? null),
  } as never);
  return sent;
}

// ---------- Typebot-style conditions & actions ----------

/** Fetch the fields a condition can test for a lead/phone. */
async function conditionContext(phone: string, leadId: string | null) {
  const db = await admin();
  const q = db.from("leads").select("*").limit(1);
  const { data } = leadId ? await q.eq("id", leadId) : await q.eq("phone_number", phone);
  const lead = ((data as Array<Record<string, unknown>> | null) ?? [])[0] ?? null;
  const { data: msgs } = await db
    .from("whatsapp_messages")
    .select("message_content, sender, received_at")
    .eq("phone_number", phone)
    .order("received_at", { ascending: false })
    .limit(20);
  const rows = (msgs as Array<Record<string, unknown>> | null) ?? [];
  const lastLead = rows.find((m) => m.sender === "lead");
  return {
    lead,
    tags: Array.isArray(lead?.tags) ? (lead!.tags as string[]) : [],
    lastReply: String(lastLead?.message_content ?? ""),
    hasReplied: Boolean(lastLead),
  };
}

/** Evaluate a condition step against the lead. Returns the branch to follow. */
export async function evaluateCondition(step: WorkflowStep, phone: string, leadId: string | null): Promise<boolean> {
  const ctx = await conditionContext(phone, leadId);
  const field = step.conditionField ?? "qualification_status";
  const op = step.conditionOperator ?? "equals";
  const value = String(step.conditionValue ?? "").trim();

  if (field === "tags") {
    const has = ctx.tags.some((t) => t.toLowerCase() === value.toLowerCase());
    return op === "not_has_tag" || op === "not_contains" || op === "not_equals" ? !has : has;
  }
  if (field === "has_replied") {
    return op === "not_equals" ? !ctx.hasReplied : ctx.hasReplied;
  }

  const raw =
    field === "last_reply"
      ? ctx.lastReply
      : String(((ctx.lead ?? {}) as Record<string, unknown>)[field] ?? "");
  const a = raw.toLowerCase();
  const b = value.toLowerCase();
  switch (op) {
    case "equals":
      return a === b;
    case "not_equals":
      return a !== b;
    case "contains":
      return a.includes(b);
    case "not_contains":
      return !a.includes(b);
    case "is_empty":
      return a.trim().length === 0;
    case "is_not_empty":
      return a.trim().length > 0;
    case "gt":
      return Number(a) > Number(b);
    case "lt":
      return Number(a) < Number(b);
    default:
      return false;
  }
}

/** Run an action step (tagging, field/status updates, flow assignment/removal). */
export async function runWorkflowAction(
  step: WorkflowStep,
  phone: string,
  leadId: string | null,
  workspaceId: string | null,
): Promise<{ stop: boolean }> {
  const db = await admin();
  const type = step.actionType ?? "add_tag";
  const value = String(step.actionValue ?? "").trim();

  const loadLead = async () => {
    const q = db.from("leads").select("id, tags").limit(1);
    const { data } = leadId ? await q.eq("id", leadId) : await q.eq("phone_number", phone);
    return ((data as Array<Record<string, unknown>> | null) ?? [])[0] ?? null;
  };

  if (type === "add_tag" || type === "remove_tag") {
    const lead = await loadLead();
    if (!lead || !value) return { stop: false };
    const current = Array.isArray(lead.tags) ? (lead.tags as string[]) : [];
    const next =
      type === "add_tag"
        ? Array.from(new Set([...current, value]))
        : current.filter((t) => t.toLowerCase() !== value.toLowerCase());
    await db.from("leads").update({ tags: next } as never).eq("id", lead.id as string);
    return { stop: false };
  }

  if (type === "set_status") {
    const lead = await loadLead();
    if (lead && value) {
      await db.from("leads").update({ qualification_status: value } as never).eq("id", lead.id as string);
      try {
        const { emitQualifiedForLead } = await import("./conversion-tracking.server");
        await emitQualifiedForLead({ db, leadId: lead.id as string, stageKey: value, actor: "workflow" });
      } catch (e) {
        console.error("Conversion qualified emit failed:", (e as Error)?.message ?? e);
      }
    }
    return { stop: false };
  }

  if (type === "set_field") {
    const lead = await loadLead();
    const field = String(step.actionField ?? "").trim();
    const allowed = [
      "lead_name",
      "course_interest",
      "country_interest",
      "notes",
      "email",
      "assigned_to",
      "qualification_status",
    ];
    if (lead && field && allowed.includes(field)) {
      await db.from("leads").update({ [field]: value } as never).eq("id", lead.id as string);
      if (field === "qualification_status") {
        try {
          const { emitQualifiedForLead } = await import("./conversion-tracking.server");
          await emitQualifiedForLead({ db, leadId: lead.id as string, stageKey: value, actor: "workflow" });
        } catch (e) {
          console.error("Conversion qualified emit failed:", (e as Error)?.message ?? e);
        }
      }
    }
    return { stop: false };
  }

  if (type === "enroll_workflow") {
    if (step.actionWorkflowId) {
      await enrollLeadInWorkflowById({ workflowId: step.actionWorkflowId, phone, leadId, workspaceId });
    }
    return { stop: false };
  }

  if (type === "remove_workflow") {
    const target = step.actionWorkflowId;
    const q = db
      .from("workflow_enrollments")
      .update({ status: "cancelled" } as never)
      .eq("phone_number", phone)
      .eq("status", "active");
    if (target) await q.eq("workflow_id", target);
    else await q;
    return { stop: false };
  }

  if (type === "human_takeover") {
    await db
      .from("conversations")
      .update({ human_takeover: true, status: "pending" } as never)
      .eq("phone_number", phone);
    return { stop: false };
  }

  if (type === "stop_flow") return { stop: true };

  return { stop: false };
}

// Execute a single workflow step: send its message, or (for a "call workflow"
// step) enroll the lead into the target workflow. Enrolling without sendNow lets
// the cron advance the called workflow on its next tick, which also prevents
// infinite recursion between workflows that reference each other (the dedup in
// enrollLeadInWorkflowById stops a lead being enrolled twice in the same flow).
// Returns the branch taken for condition steps and whether the flow should stop.
async function executeWorkflowStep(
  step: WorkflowStep | undefined,
  phone: string,
  workspaceId: string | null,
  leadId: string | null,
): Promise<{ branch?: "true" | "false"; stop?: boolean }> {
  if (!step) return {};
  if (step.kind === "condition") {
    const result = await evaluateCondition(step, phone, leadId);
    return { branch: result ? "true" : "false" };
  }
  if (step.kind === "action") {
    const { stop } = await runWorkflowAction(step, phone, leadId, workspaceId);
    return { stop };
  }
  if (step.kind === "call_workflow") {
    if (step.targetWorkflowId) {
      await enrollLeadInWorkflowById({ workflowId: step.targetWorkflowId, phone, leadId, workspaceId });
    }
    return {};
  }
  if (step.templateId) {
    // Official template step: delivers even outside the 24-hour window.
    await sendLeadTemplate({
      phone,
      templateId: step.templateId,
      bindings: step.templateVars ?? {},
      fallbackWorkspaceId: workspaceId,
      sender: "workflow",
    });
    return {};
  }
  const hasMedia = Boolean(step.media?.url);
  const rawButtons = (step.buttons ?? []).filter((b) => b && String(b.title ?? "").trim()).slice(0, 3);
  const buttons: InteractiveButton[] = rawButtons.map((b, i) => ({
    id: b.next_workflow_id ? `wf:${b.next_workflow_id}` : `btn:${String(b.id ?? i)}`.slice(0, 255),
    title: String(b.title).slice(0, 20),
  }));
  if (step.content || hasMedia || buttons.length > 0) {
    await sendWorkflowMessage(phone, step.content ?? "", workspaceId, {
      media: hasMedia ? step.media : null,
      buttons: buttons.length > 0 ? buttons : null,
    });
  }
  return {};
}


// Build the effective AI context for a responder agent (provider, variables, model).
export async function loadResponderContext(agent: Record<string, unknown>): Promise<AiContext> {
  const base = await loadAiContext();
  const db = await admin();

  // Variables: optionally inherit qualification variables, then apply overrides.
  const variables: Record<string, string> = agent.inherit_variables ? { ...base.variables } : {};
  const { data: overrides } = await db
    .from("responder_agent_variables")
    .select("variable_name, variable_value")
    .eq("agent_id", agent.id as string);
  for (const v of (overrides as Array<{ variable_name: string; variable_value: string }>) ?? []) {
    variables[v.variable_name] = v.variable_value;
  }

  const mode = String(agent.provider_mode ?? "inherit");
  let provider: ProviderConfig;
  let model = String(agent.model ?? base.model);
  if (mode === "inherit") {
    provider = base.provider ?? { mode: "built_in" };
    if (provider.mode === "built_in") model = base.model;
  } else if (mode === "custom") {
    provider = {
      mode: "custom",
      custom_provider: (agent.custom_provider as string) ?? null,
      custom_base_url: (agent.custom_base_url as string) ?? null,
      custom_model: (agent.custom_model as string) ?? null,
      custom_api_key: (agent.custom_api_key as string) ?? null,
    };
  } else {
    provider = { mode: "built_in" };
  }

  return {
    systemPrompt: String(agent.system_prompt ?? "You are a helpful follow-up assistant."),
    model,
    temperature: Number(agent.temperature ?? 0.7),
    variables,
    settings: base.settings,
    provider,
  };
}

// If the lead has an active workflow enrollment with a responder agent, handle
// the reaction with that agent and return its reply. Returns null if there is no
// applicable workflow (so the caller falls back to the qualification engine).
async function tryWorkflowResponder(params: {
  phone: string;
  message: string;
  lead: LeadRecord;
  conversationId: string | null;
  creds: ChatwootCreds | null;
  workspace: WorkspaceRow | null;
}): Promise<string | null> {
  const db = await admin();
  const { data: enrollments } = await db
    .from("workflow_enrollments")
    .select("id, workflow_id, status")
    .eq("phone_number", params.phone)
    .in("status", ["active", "reacted"])
    .order("updated_at", { ascending: false });

  const rows = (enrollments as Array<Record<string, unknown>>) ?? [];
  if (rows.length === 0) return null;

  for (const enr of rows) {
    const { data: wf } = await db
      .from("workflows")
      .select("id, agent_id, enabled")
      .eq("id", enr.workflow_id as string)
      .maybeSingle();
    const workflow = wf as Record<string, unknown> | null;
    if (!workflow || !workflow.enabled || !workflow.agent_id) continue;

    const agentId = String(workflow.agent_id);

    // Resolve the responder context. The built-in default agent uses the
    // qualification agent's prompt/model/variables/provider from AI Settings.
    let ctx: AiContext;
    if (agentId === DEFAULT_AGENT_ID) {
      ctx = await loadAiContext();
    } else {
      const { data: ag } = await db
        .from("responder_agents")
        .select("*")
        .eq("id", agentId)
        .maybeSingle();
      const agent = ag as Record<string, unknown> | null;
      if (!agent || !agent.enabled) continue;
      ctx = await loadResponderContext(agent);
    }

    // Mark the enrollment as reacted so the outbound sequence stops.
    await db
      .from("workflow_enrollments")
      .update({ reacted: true, status: "reacted", next_run_at: null } as never)
      .eq("id", enr.id as string);


    const history = await recentHistory(params.phone);
    const leadContext = await loadLeadContext(db, params.lead).catch((e) => {
      console.error("Lead history failed:", e);
      return { brief: "", active: null };
    });
    const responderArgs = {
      systemPrompt: ctx.systemPrompt,
      model: ctx.model,
      temperature: ctx.temperature,
      variables: ctx.variables,
      settings: ctx.settings,
      lead: params.lead,
      history,
      userMessage: params.message,
      provider: ctx.provider,
      // No free times are offered while the lead still holds an upcoming meeting.
      availability: leadContext.active ? null : await buildAvailabilityBrief(db),
      leadContext: leadContext.brief || null,
      meetingLocked: Boolean(leadContext.active),
    };
    const { reply, error } = await runResponderAgent(responderArgs);


    if (error || !reply) {
      // Let the qualification engine handle it rather than going silent.
      return null;
    }

    // Responder agents may capture a booking time via a hidden directive.
    const booking = extractBookingDirective(reply);
    let cleanReply = booking.clean || reply;
    let bookingOutcome: BookingOutcome | null = null;
    if (booking.date) {
      bookingOutcome = await upsertLeadBooking(db, {
        phone: params.phone,
        leadName: params.lead.lead_name ?? null,
        leadId: (params.lead as { id?: string }).id ?? null,
        date: booking.date,
        email: cleanEmail((params.lead as { custom_values?: Record<string, unknown> | null }).custom_values?.["email"]),
        status: booking.status,
        notes: "Set by AI responder agent.",
      });
      // The message is rewritten from what really happened, so it never claims a booking that was refused.
      const resultText = bookingResultText(bookingOutcome);
      if (resultText) {
        const second = await runResponderAgent({ ...responderArgs, bookingResult: resultText });
        const rewritten = extractBookingDirective(second.reply ?? "").clean;
        if (!second.error && rewritten.trim()) cleanReply = rewritten;
      }
    }
    cleanReply = bookingReplyWithMeetingLink(cleanReply, bookingOutcome);

    // Send first so the provider message id + delivery status are captured.
    const agentSent = await sendWorkspaceMessage({
      workspace: params.workspace,
      creds: params.creds,
      phone: params.phone,
      conversationId: params.conversationId,
      message: cleanReply,
    });
    await db.from("whatsapp_messages").insert({
      phone_number: params.phone,
      message_content: cleanReply,
      sender: "ai",
      message_type: "text",
      ai_response: cleanReply,
      processed: true,
      wamid: agentSent.wamid ?? null,
      delivery_status: agentSent.ok ? "sent" : "failed",
    delivery_error: agentSent.ok ? null : (agentSent.error ?? null),
    } as never);
    return cleanReply;
  }

  return null;
}

// Enroll matching leads into enabled workflows and advance due sequences.
// Called every minute by the process-workflows cron route.
export async function processWorkflows(): Promise<{ enrolled: number; sent: number }> {
  const raw = await rawAdmin();
  const { getDefaultSpaceId } = await import("./space-context.server");
  const fallbackSpace = await getDefaultSpaceId();
  const nowIso = new Date().toISOString();
  let enrolled = 0;
  let sent = 0;

  const { data: workflowsData } = await raw.from("workflows").select("*").eq("enabled", true);
  const workflows = (workflowsData as Array<Record<string, unknown>>) ?? [];

  // --- Enrollment (scoped to each workflow's space) ---
  for (const wf of workflows) {
    const wfSpace = (wf.space_id as string | null) ?? fallbackSpace;
    enrolled += await runInSpace(wfSpace, async () => {
      const db = await admin();
      let count = 0;
      const triggerType = String(
        wf.trigger_type ?? (String(wf.trigger_segment ?? "manual") === "manual" ? "manual" : "pipeline_stage"),
      );
      if (triggerType === "manual") return 0;

      const steps = orderedSteps(wf.graph);
      if (steps.length === 0) return 0;
      const cfg = (wf.trigger_config ?? {}) as {
        segment?: string;
        amount?: number;
        unit?: string;
        status?: string;
      };

      const { data: enrolledRows } = await db
        .from("workflow_enrollments")
        .select("phone_number")
        .eq("workflow_id", wf.id as string);
      const enrolledSet = new Set(
        ((enrolledRows as Array<{ phone_number: string }>) ?? []).map((r) => r.phone_number),
      );

      const candidates: Array<{ id: string | null; phone_number: string }> = [];

      if (triggerType === "pipeline_stage") {
        const segment = String(cfg.segment ?? wf.trigger_segment ?? "");
        const column = PIPELINE_COLUMNS.find((c) => c.id === segment);
        if (!column) return 0;
        const { data: leadsData } = await db
          .from("leads")
          .select("id, phone_number")
          .in("qualification_status", column.stages as unknown as string[])
          .limit(500);
        for (const l of (leadsData as Array<{ id: string; phone_number: string }>) ?? []) candidates.push(l);
      } else if (triggerType === "booking_status") {
        const status = String(cfg.status ?? "pending");
        const { data: appts } = await db
          .from("appointments")
          .select("phone_number")
          .eq("status", status)
          .limit(500);
        const phones = [
          ...new Set(
            ((appts as Array<{ phone_number: string | null }>) ?? [])
              .map((a) => a.phone_number)
              .filter((p): p is string => Boolean(p)),
          ),
        ];
        if (phones.length === 0) return 0;
        const { data: leadsData } = await db.from("leads").select("id, phone_number").in("phone_number", phones);
        for (const l of (leadsData as Array<{ id: string; phone_number: string }>) ?? []) candidates.push(l);
      } else if (triggerType === "time_since_first_message" || triggerType === "time_since_last_message") {
        const thresholdMs = delayToMs(Number(cfg.amount ?? 0), String(cfg.unit ?? "hours"));
        if (thresholdMs <= 0) return 0;
        const cutoff = Date.now() - thresholdMs;
        const earliest = triggerType === "time_since_first_message";
        const { data: leadsData } = await db.from("leads").select("id, phone_number").limit(500);
        for (const l of (leadsData as Array<{ id: string; phone_number: string }>) ?? []) {
          if (enrolledSet.has(l.phone_number)) continue;
          const { data: msgs } = await db
            .from("whatsapp_messages")
            .select("received_at")
            .eq("phone_number", l.phone_number)
            .order("received_at", { ascending: earliest })
            .limit(1);
          const ts = (msgs as Array<{ received_at: string }> | null)?.[0]?.received_at;
          if (!ts) continue;
          if (new Date(ts).getTime() <= cutoff) candidates.push(l);
        }
      } else {
        return 0;
      }

      const step0 = steps[0];
      for (const lead of candidates) {
        if (enrolledSet.has(lead.phone_number)) continue;
        enrolledSet.add(lead.phone_number);
        const apptAt =
          step0?.anchor === "before_appointment" ? await getLeadAppointmentAt(lead.phone_number) : null;
        const runAt = stepNextRunAt(step0, null, apptAt);
        await db.from("workflow_enrollments").insert({
          workflow_id: wf.id,
          lead_id: lead.id,
          phone_number: lead.phone_number,
          current_step: 0,
          current_node_id: step0?.nodeId ?? firstStepNodeId(wf.graph),
          status: "active",
          next_run_at: runAt.toISOString(),
        } as never);
        count += 1;
      }
      return count;
    });
  }

  // --- Advance due enrollments (scoped to each enrollment's space) ---
  const { data: dueData } = await raw
    .from("workflow_enrollments")
    .select("*")
    .eq("status", "active")
    .eq("reacted", false)
    .lte("next_run_at", nowIso)
    .limit(100);
  const due = (dueData as Array<Record<string, unknown>>) ?? [];

  for (const enr of due) {
    const wf = workflows.find((w) => w.id === enr.workflow_id);
    const enrSpace = (enr.space_id as string | null) ?? fallbackSpace;
    sent += await runInSpace(enrSpace, async () => {
      const db = await admin();
      if (!wf) {
        await db.from("workflow_enrollments").update({ status: "stopped" } as never).eq("id", enr.id as string);
        return 0;
      }
      const steps = orderedSteps(wf.graph);
      const stepIndex = Number(enr.current_step ?? 0);
      // Branching walker: prefer the stored node id, falling back to the legacy
      // linear index for enrollments created before branching existed.
      let nodeId =
        (enr.current_node_id as string | null) ??
        steps[stepIndex]?.nodeId ??
        (stepIndex === 0 ? firstStepNodeId(wf.graph) : null);
      if (!nodeId) {
        await db
          .from("workflow_enrollments")
          .update({ status: "completed", next_run_at: null } as never)
          .eq("id", enr.id as string);
        return 0;
      }

      const phone = String(enr.phone_number);
      const goalAt = (enr.goal_at as string | null) ?? null;
      let executed = 0;
      let done = false;
      let scheduled = false;
      let nextNodeId: string | null = null;
      let nextStepObj: WorkflowStep | null = null;

      // Run the due node; chain through instant condition/action nodes so a
      // branch resolves within the same tick.
      for (let hops = 0; hops < 25; hops += 1) {
        const step = stepAtNode(wf.graph, nodeId);
        if (!step) {
          done = true;
          break;
        }
        const result = await executeWorkflowStep(
          step,
          phone,
          (wf.workspace_id as string) ?? null,
          (enr.lead_id as string | null) ?? null,
        );
        executed = 1;
        if (result.stop) {
          done = true;
          break;
        }
        const candidate = nextStepNodeId(wf.graph, nodeId!, result.branch);
        if (!candidate) {
          done = true;
          break;
        }
        const candidateStep = stepAtNode(wf.graph, candidate);
        const instant =
          candidateStep !== null &&
          (candidateStep.kind === "condition" || candidateStep.kind === "action") &&
          candidateStep.anchor === "wait" &&
          candidateStep.delayMs <= 0;
        if (instant) {
          nodeId = candidate;
          continue;
        }
        nextNodeId = candidate;
        nextStepObj = candidateStep;
        scheduled = true;
        break;
      }

      if (done || !scheduled || !nextNodeId) {
        await db
          .from("workflow_enrollments")
          .update({
            current_step: stepIndex + 1,
            current_node_id: null,
            status: "completed",
            next_run_at: null,
            last_step_at: new Date().toISOString(),
          } as never)
          .eq("id", enr.id as string);
        return executed;
      }

      const apptAt =
        nextStepObj?.anchor === "before_appointment" ? await getLeadAppointmentAt(phone) : null;
      const runAt = stepNextRunAt(nextStepObj ?? undefined, goalAt, apptAt);
      await db
        .from("workflow_enrollments")
        .update({
          current_step: stepIndex + 1,
          current_node_id: nextNodeId,
          next_run_at: runAt.toISOString(),
          last_step_at: new Date().toISOString(),
        } as never)
        .eq("id", enr.id as string);
      return executed;
    });
  }

  return { enrolled, sent };
}

interface EnrollLeadParams {
  phone: string;
  leadId?: string | null;
  /** Workspace (connection) to send the messages through. */
  workspaceId?: string | null;
  /** When true, the first step runs right away instead of waiting for the cron. */
  sendNow?: boolean;
  /** Extra delay (ms) before the first message becomes due. */
  startDelayMs?: number;
  /** Optional per-lead goal/deadline date for countdown-anchored steps. */
  goalAt?: string | null;
}

type EnrollStatus = "enrolled" | "already_enrolled" | "no_workflow" | "no_steps";

// Shared enrollment core: given a resolved workflow row, enroll the lead and
// optionally fire the first step immediately. Used by both the by-name and
// by-id helpers.
async function enrollLeadInWorkflowRow(
  target: Record<string, unknown>,
  params: EnrollLeadParams,
): Promise<{ status: EnrollStatus; workflowId?: string }> {
  const db = await admin();
  const steps = orderedSteps(target.graph);
  if (steps.length === 0) return { status: "no_steps", workflowId: target.id as string };

  // Route messages through the selected workspace for this lead going forward.
  if (params.workspaceId) {
    await db
      .from("leads")
      .update({ workspace_id: params.workspaceId } as never)
      .eq("phone_number", params.phone);
    await db
      .from("conversations")
      .update({ workspace_id: params.workspaceId } as never)
      .eq("phone_number", params.phone);
  }
  const workspaceId = params.workspaceId ?? (target.workspace_id as string) ?? null;

  const { data: existing } = await db
    .from("workflow_enrollments")
    .select("id")
    .eq("workflow_id", target.id as string)
    .eq("phone_number", params.phone)
    .maybeSingle();
  if (existing) return { status: "already_enrolled", workflowId: target.id as string };

  const goalAt = params.goalAt ?? null;

  // Immediate activation: run the first step now and advance the sequence so the
  // lead starts receiving the follow-up the moment the outcome is recorded.
  if (params.sendNow) {
    await executeWorkflowStep(steps[0], params.phone, workspaceId, params.leadId ?? null);
    const nextStep = 1;
    if (nextStep >= steps.length) {
      await db.from("workflow_enrollments").insert({
        workflow_id: target.id,
        lead_id: params.leadId ?? null,
        phone_number: params.phone,
        current_step: nextStep,
        current_node_id: null,
        status: "completed",
        reacted: false,
        goal_at: goalAt,
        next_run_at: null,
        last_step_at: new Date().toISOString(),
      } as never);
    } else {
      const nextStepObj = steps[nextStep];
      const apptAt =
        nextStepObj?.anchor === "before_appointment" ? await getLeadAppointmentAt(params.phone) : null;
      const runAt = stepNextRunAt(nextStepObj, goalAt, apptAt);
      await db.from("workflow_enrollments").insert({
        workflow_id: target.id,
        lead_id: params.leadId ?? null,
        phone_number: params.phone,
        current_step: nextStep,
        current_node_id: nextStepObj?.nodeId ?? null,
        status: "active",
        reacted: false,
        goal_at: goalAt,
        next_run_at: runAt.toISOString(),
        last_step_at: new Date().toISOString(),
      } as never);
    }
    return { status: "enrolled", workflowId: target.id as string };
  }

  const startDelayMs = Math.max(0, params.startDelayMs ?? 0);
  const step0 = steps[0];
  const apptAt = step0?.anchor === "before_appointment" ? await getLeadAppointmentAt(params.phone) : null;
  let runAtMs = stepNextRunAt(step0, goalAt, apptAt).getTime();
  // The meeting-outcome edit window only applies to plain relative-wait steps.
  if (step0?.anchor === "wait") runAtMs += startDelayMs;
  await db.from("workflow_enrollments").insert({
    workflow_id: target.id,
    lead_id: params.leadId ?? null,
    phone_number: params.phone,
    current_step: 0,
    current_node_id: step0?.nodeId ?? firstStepNodeId(target.graph),
    status: "active",
    reacted: false,
    goal_at: goalAt,
    next_run_at: new Date(runAtMs).toISOString(),
  } as never);
  return { status: "enrolled", workflowId: target.id as string };
}

// Manually enroll a single lead into a workflow identified by name (case
// insensitive). Used by the Meeting Outcomes flow to route a lead into the
// follow-up sequence that matches the recorded outcome.
export async function enrollLeadInWorkflowByName(
  params: EnrollLeadParams & { workflowName: string },
): Promise<{ status: EnrollStatus; workflowId?: string }> {
  const db = await admin();
  const { data: rows } = await db.from("workflows").select("*").eq("enabled", true);
  const workflows = (rows as Array<Record<string, unknown>>) ?? [];
  const target = workflows.find(
    (w) => String(w.name ?? "").trim().toLowerCase() === params.workflowName.trim().toLowerCase(),
  );
  if (!target) return { status: "no_workflow" };
  return enrollLeadInWorkflowRow(target, params);
}

// Enroll a lead into a workflow by id. Used by "call workflow" steps so renaming
// the target workflow doesn't break the reference.
export async function enrollLeadInWorkflowById(
  params: EnrollLeadParams & { workflowId: string },
): Promise<{ status: EnrollStatus; workflowId?: string }> {
  const db = await admin();
  const { data: row } = await db
    .from("workflows")
    .select("*")
    .eq("id", params.workflowId)
    .eq("enabled", true)
    .maybeSingle();
  const target = row as Record<string, unknown> | null;
  if (!target) return { status: "no_workflow" };
  return enrollLeadInWorkflowRow(target, params);
}

/* ===================== MEETING OUTCOME WORKFLOW TEMPLATES ===================== */

import { UNIT_SECONDS } from "./orchestration";
import { MEETING_OUTCOME_TEMPLATES, type TemplateStep } from "./meeting-outcomes";

// Build a visual-builder-compatible graph from a list of template steps.
function buildTemplateGraph(steps: TemplateStep[]) {
  const nodes: Array<Record<string, unknown>> = [
    { id: "trigger", type: "trigger", position: { x: 80, y: 20 }, data: { label: "Trigger" } },
  ];
  const edges: Array<Record<string, unknown>> = [];
  let prev = "trigger";
  steps.forEach((s, i) => {
    const id = `m${i + 1}`;
    nodes.push({
      id,
      type: "message",
      position: { x: 80, y: 140 + i * 130 },
      data: {
        content: s.content,
        delayValue: s.delayValue,
        delayUnit: s.delayUnit,
        // keep delayMinutes for backward-compatible readers
        delayMinutes: Math.round((s.delayValue * (UNIT_SECONDS[s.delayUnit] ?? 60)) / 60),
        index: i,
      },
    });
    edges.push({ id: `e-${prev}-${id}`, source: prev, target: id });
    prev = id;
  });
  return { nodes, edges };
}

// Create any missing Meeting Outcome follow-up workflow templates (idempotent).
// Existing workflows with the same name are left untouched so user edits persist.
export async function ensureMeetingOutcomeWorkflows(): Promise<{ created: number }> {
  const db = await admin();
  const { data: rows } = await db.from("workflows").select("name");
  const existing = new Set(
    ((rows as Array<{ name: string }>) ?? []).map((r) => String(r.name ?? "").trim().toLowerCase()),
  );

  let created = 0;
  for (const tpl of MEETING_OUTCOME_TEMPLATES) {
    if (existing.has(tpl.name.trim().toLowerCase())) continue;
    const { error } = await db.from("workflows").insert({
      name: tpl.name,
      description: tpl.description,
      workspace_id: null,
      agent_id: DEFAULT_AGENT_ID,
      trigger_type: "manual",
      trigger_segment: "manual",
      trigger_config: {},
      enabled: true,
      graph: buildTemplateGraph(tpl.steps),
    } as never);
    if (error) {
      console.error("[workflows] could not create template workflow", tpl.name, error.message);
      continue;
    }
    created += 1;
  }
  return { created };
}

/* ===================== DRIP CAMPAIGNS ===================== */

const PHONE_DIGITS = (p: string | null | undefined): string =>
  String(p ?? "").replace(/@.*$/, "").replace(/[^0-9]/g, "");

// Render a campaign template, replacing {{merge_field}} tokens with the
// recipient's merge data (with sensible defaults derived from name/phone).
export function renderCampaignTemplate(
  template: string,
  recipient: { name?: string | null; phone_number: string; merge_data?: Record<string, unknown> | null },
): string {
  const name = (recipient.name ?? "").trim();
  const firstName = name ? name.split(/\s+/)[0] : "";
  const data: Record<string, unknown> = {
    name,
    full_name: name,
    first_name: firstName,
    phone: recipient.phone_number,
    phone_number: recipient.phone_number,
    ...(recipient.merge_data ?? {}),
  };
  return String(template ?? "").replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, key: string) => {
    const v = data[key];
    return v === undefined || v === null ? "" : String(v);
  });
}

// When a contact replies, stop further campaign sends to that contact and
// record the reply for campaign reporting. Runs inside the current space.
export async function stopCampaignsForPhone(phone: string): Promise<void> {
  try {
    const db = await admin();
    const digits = PHONE_DIGITS(phone);
    const { data: rows } = await db
      .from("campaign_recipients")
      .select("id, phone_number, status")
      .in("status", ["pending", "sent", "delivered", "opened"]);
    const matches = ((rows as Array<{ id: string; phone_number: string; status: string }>) ?? []).filter((r) => {
      const d = PHONE_DIGITS(r.phone_number);
      return d && (d === digits || d.endsWith(digits) || digits.endsWith(d));
    });
    if (matches.length === 0) return;
    const nowIso = new Date().toISOString();
    await db
      .from("campaign_recipients")
      .update({ status: "replied", replied_at: nowIso } as never)
      .in(
        "id",
        matches.map((m) => m.id),
      );
  } catch (e) {
    console.error("stopCampaignsForPhone failed:", e);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Deliver a single campaign message to a contact through the unified messaging
// layer (Chatwoot or Evolution), WITHOUT flagging human takeover — so the AI
// agents, workflows and CRM automations remain free to handle any reply. Creates
// the lead/conversation (and a Chatwoot conversation when needed) on demand.
export async function deliverCampaignMessage(params: {
  phone: string;
  message: string;
  workspaceId?: string | null;
  name?: string | null;
  attachment?: OutboundAttachment | null;
  buttons?: InteractiveButton[] | null;
  /** Links the outbound message row to a drip campaign so delivery/read
   *  receipts can update the recipient status for reporting. */
  campaignId?: string | null;
}): Promise<{ ok: boolean; error?: string; wamid?: string | null }> {
  const db = await admin();
  const { phone, message } = params;

  let { data: lead } = await db
    .from("leads")
    .select("id, chatwoot_conversation_id, workspace_id")
    .eq("phone_number", phone)
    .maybeSingle();
  if (!lead) {
    lead = (await getOrCreateLead(phone, null, null, params.workspaceId ?? null)) as unknown as typeof lead;
  }
  const { data: conv } = await db
    .from("conversations")
    .select("id, chatwoot_conversation_id, workspace_id")
    .eq("phone_number", phone)
    .maybeSingle();

  const leadRow = (lead as Record<string, unknown> | null) ?? {};
  const convRow = (conv as Record<string, unknown> | null) ?? null;

  const effectiveWorkspaceId =
    params.workspaceId ??
    (convRow?.workspace_id as string | null) ??
    (leadRow.workspace_id as string | null) ??
    null;

  const workspace = await resolveWorkspace({ workspaceId: effectiveWorkspaceId });
  const creds = await resolveCreds(workspace);

  let conversationId =
    (convRow?.chatwoot_conversation_id as string | null) ??
    (leadRow.chatwoot_conversation_id as string | null) ??
    null;

  // Chatwoot needs an existing conversation to post into; create one on demand.
  if (
    workspace &&
    workspace.provider_type !== "evolution" &&
    workspace.provider_type !== "whatsapp_cloud" &&
    !conversationId
  ) {
    conversationId = await createChatwootConversation({
      creds,
      inboxId: workspace.chatwoot_inbox_id ?? null,
      phone,
      name: params.name ?? null,
    });
  }

  if (!convRow) {
    await db.from("conversations").insert({
      phone_number: phone,
      lead_id: (leadRow.id as string | null) ?? null,
      workspace_id: workspace?.id ?? null,
      chatwoot_conversation_id: conversationId,
      status: "open",
      human_takeover: false,
    } as never);
  } else if (workspace?.id && (!convRow.workspace_id || (conversationId && !convRow.chatwoot_conversation_id))) {
    await db
      .from("conversations")
      .update({ workspace_id: workspace.id, chatwoot_conversation_id: conversationId } as never)
      .eq("phone_number", phone);
  }

  const sent = await sendWorkspaceMessage({
    workspace,
    creds,
    phone,
    conversationId,
    message,
    attachment: params.attachment ?? null,
    buttons: params.buttons ?? null,
  });

  // Log the campaign message so it appears in the conversation timeline.
  // wamid + delivery_status let the WhatsApp Cloud webhook update this row
  // (and the linked campaign_recipients row) when delivery/read receipts arrive.
  await db.from("whatsapp_messages").insert({
    phone_number: phone,
    message_content: message,
    sender: "campaign",
    message_type: params.attachment ? params.attachment.kind : "text",
    processed: true,
    attachment_url: params.attachment?.url ?? null,
    attachment_path: params.attachment?.path ?? null,
    attachment_mime: params.attachment?.mime ?? null,
    attachment_kind: params.attachment?.kind ?? null,
    wamid: sent.wamid ?? null,
    delivery_status: sent.ok ? "sent" : "failed",
    delivery_error: sent.ok ? null : (sent.error ?? null),
    campaign_id: params.campaignId ?? null,
  } as never);

  if (!sent.ok) {
    return { ok: false, error: sent.error ?? "delivery failed" };
  }
  return { ok: true, wamid: sent.wamid ?? null };
}

// Returns the current weekday (0-6) and minutes-since-midnight for a timezone.
function nowInTimezone(tz: string): { day: number; minutes: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz || "UTC",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const day = dayMap[map.weekday] ?? new Date().getUTCDay();
    let hour = Number(map.hour);
    if (hour === 24) hour = 0; // some runtimes emit "24" for midnight
    const minutes = hour * 60 + Number(map.minute);
    return { day, minutes };
  } catch {
    const d = new Date();
    return { day: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
  }
}

const hhmmToMinutes = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};

// True when the campaign is allowed to send right now given its weekday +
// time-of-day window (interpreted in the campaign's timezone).
function withinSendSchedule(c: Record<string, unknown>): boolean {
  const days = (c.send_days as number[] | null) ?? [0, 1, 2, 3, 4, 5, 6];
  const tz = String(c.send_timezone ?? "UTC");
  const { day, minutes } = nowInTimezone(tz);
  if (Array.isArray(days) && days.length > 0 && !days.includes(day)) return false;

  const start = hhmmToMinutes(c.send_window_start as string | null);
  const end = hhmmToMinutes(c.send_window_end as string | null);
  if (start === null || end === null) return true; // no time window → any hour
  if (start === end) return true;
  if (start < end) return minutes >= start && minutes < end;
  // Overnight window (e.g. 22:00 → 06:00)
  return minutes >= start || minutes < end;
}


// Process due drip campaigns: advances scheduled campaigns into running, sends
// the next batch of pending recipients for each running campaign (respecting
// batch size, inter-message delay, and start/end windows), and marks campaigns
// completed when no recipients remain. Called every minute by the cron route.
export async function processCampaigns(
  opts: { campaignId?: string; immediate?: boolean } = {},
): Promise<{ campaigns: number; sent: number }> {
  const immediate = Boolean(opts.immediate && opts.campaignId);
  const db = await rawAdmin();
  const { getDefaultSpaceId } = await import("./space-context.server");
  const fallbackSpace = await getDefaultSpaceId();
  const now = Date.now();
  const nowIso = new Date().toISOString();
  const startBudget = Date.now();
  const TIME_BUDGET_MS = 50_000;

  let campQuery = db.from("campaigns").select("*");
  campQuery = immediate
    ? campQuery.eq("id", opts.campaignId as string)
    : campQuery.in("status", ["scheduled", "running"]);
  const { data: camps } = await campQuery
    .order("last_batch_at", { ascending: true, nullsFirst: true })
    .limit(20);

  let campaignsTouched = 0;
  let totalSent = 0;

  for (const c of (camps as Array<Record<string, unknown>>) ?? []) {
    if (Date.now() - startBudget > TIME_BUDGET_MS) break;

    const id = String(c.id);
    const spaceId = (c.space_id as string | null) ?? fallbackSpace;
    const startAt = c.start_at ? new Date(String(c.start_at)).getTime() : null;
    const endAt = c.end_at ? new Date(String(c.end_at)).getTime() : null;

    // End window passed → finish the campaign.
    if (!immediate && endAt !== null && now > endAt) {
      await db.from("campaigns").update({ status: "completed" } as never).eq("id", id);
      continue;
    }
    // Not yet started.
    if (!immediate && startAt !== null && now < startAt) continue;
    // Outside the allowed weekday / time-of-day window → wait for next slot.
    if (!immediate && !withinSendSchedule(c)) continue;

    // Respect the configured break between batches (drip pacing).
    const batchBreakSeconds = Math.min(Math.max(0, Number(c.batch_break_seconds) || 0), 86400);
    const lastBatchAt = c.last_batch_at ? new Date(String(c.last_batch_at)).getTime() : null;
    if (!immediate && batchBreakSeconds > 0 && lastBatchAt !== null && now - lastBatchAt < batchBreakSeconds * 1000) {
      continue;
    }

    // Flip scheduled → running once the window opens.
    if (c.status === "scheduled" || (immediate && c.status !== "running")) {
      await db.from("campaigns").update({ status: "running" } as never).eq("id", id);
    }

    const batchSize = immediate ? 1000 : Math.min(Math.max(1, Number(c.batch_size) || 25), 100);
    const delaySeconds = immediate ? 0 : Math.min(Math.max(0, Number(c.delay_seconds) || 0), 5);
    const workspaceId = (c.workspace_id as string | null) ?? null;
    const template = String(c.message_template ?? "");
    // An approved WhatsApp template, when chosen, replaces the free-form text.
    const wabaTemplateId = (c.waba_template_id as string | null) ?? null;
    const wabaTemplateVars = ((c.template_variables as Record<string, string> | null) ?? {}) as Record<string, string>;
    // Rotate evenly between the main template and any variations to reduce spam flags.
    const variations = ((c.message_variations as string[] | null) ?? []).filter((v) => String(v ?? "").trim());
    const templatePool = [template, ...variations].filter((t) => String(t ?? "").trim());
    const pool = templatePool.length > 0 ? templatePool : [template];

    // Optional media + interactive buttons on the campaign. Button IDs get
    // prefixed with `wf:<workflowId>` when they link to a follow-up workflow
    // so the inbound webhook can enroll the lead automatically.
    const media = (c.media as OutboundAttachment | null) ?? null;
    const rawButtons = Array.isArray(c.buttons)
      ? (c.buttons as Array<{ id?: string; title?: string; next_workflow_id?: string | null }>)
      : [];
    const buttons: InteractiveButton[] = rawButtons
      .filter((b) => b && String(b.title ?? "").trim())
      .slice(0, 3)
      .map((b, i) => ({
        id: b.next_workflow_id
          ? `wf:${b.next_workflow_id}`
          : `btn:${String(b.id ?? i)}`.slice(0, 255),
        title: String(b.title).slice(0, 20),
      }));

    const { data: pending } = await db
      .from("campaign_recipients")
      .select("id, phone_number, name, merge_data")
      .eq("campaign_id", id)
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .limit(batchSize);

    const batch = (pending as Array<Record<string, unknown>>) ?? [];

    if (batch.length === 0) {
      // No pending left → mark completed.
      await db.from("campaigns").update({ status: "completed" } as never).eq("id", id);
      continue;
    }

    campaignsTouched += 1;

    for (let bi = 0; bi < batch.length; bi++) {
      const r = batch[bi];
      if (Date.now() - startBudget > TIME_BUDGET_MS) break;
      const rid = String(r.id);
      const phone = String(r.phone_number);
      const chosenTemplate = pool[(totalSent + bi) % pool.length] ?? template;
      const message = renderCampaignTemplate(chosenTemplate, {
        name: (r.name as string | null) ?? null,
        phone_number: phone,
        merge_data: (r.merge_data as Record<string, unknown> | null) ?? null,
      });
      const recipientName = String((r.name as string | null) ?? "").trim();
      const result = wabaTemplateId
        ? await runInSpace(spaceId, () =>
            sendLeadTemplate({
              phone,
              templateId: wabaTemplateId,
              bindings: media?.url ? { "header:media": media.url, ...wabaTemplateVars } : wabaTemplateVars,
              ctx: {
                name: recipientName,
                full_name: recipientName,
                first_name: recipientName.split(/\s+/)[0] ?? "",
                lead_name: recipientName,
                ...((r.merge_data as Record<string, unknown> | null) ?? {}),
              },
              preferredWorkspaceId: workspaceId,
              sender: "campaign",
              campaignId: id,
              name: recipientName || null,
            }),
          )
        : await runInSpace(spaceId, () =>
        deliverCampaignMessage({
          phone,
          message,
          workspaceId,
          name: (r.name as string | null) ?? null,
          attachment: media && media.url ? media : null,
          buttons: buttons.length > 0 ? buttons : null,
          campaignId: id,
        }),
      );

      await db
        .from("campaign_recipients")
        .update({
          status: result.ok ? "sent" : "failed",
          sent_at: new Date().toISOString(),
          error: result.ok ? null : result.error ?? "delivery failed",
          attempts: (Number(r.attempts) || 0) + 1,
        } as never)
        .eq("id", rid);
      if (result.ok) totalSent += 1;
      if (delaySeconds > 0) await sleep(delaySeconds * 1000);
    }

    await db.from("campaigns").update({ last_batch_at: new Date().toISOString() } as never).eq("id", id);

    // If nothing pending remains after this batch, complete the campaign.
    const { count } = await db
      .from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", id)
      .eq("status", "pending");
    if ((count ?? 0) === 0) {
      await db.from("campaigns").update({ status: "completed" } as never).eq("id", id);
    }
  }

  void nowIso;
  return { campaigns: campaignsTouched, sent: totalSent };
}

