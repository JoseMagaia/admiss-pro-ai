// Cal.com (API v2) integration: availability lookup + real bookings so the AI
// can agree a time with a lead and confirm it without a human in the loop.
// Server-only: the API key never leaves this module.
import { DEFAULT_TIMEZONE } from "./space/config";

const CAL_BASE = "https://api.cal.com/v2";

export interface CalcomConfig {
  enabled: boolean;
  apiKey: string;
  eventTypeId: number;
  timezone: string;
  notifyQueueId: string | null;
  /** Public self-booking page the team and the assistant can share. */
  bookingUrl?: string | null;
  webhookSecret?: string | null;
}

export interface CalcomSlot {
  /** ISO start instant (UTC). */
  start: string;
  /** YYYY-MM-DD in the configured time zone. */
  date: string;
  /** HH:MM wall clock in the configured time zone. */
  label: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Read the Space's Cal.com configuration; Space setup owns the timezone. */
export async function loadCalcomConfig(db: any): Promise<CalcomConfig | null> {
  try {
    const [{ data }, { data: spaceSettings }] = await Promise.all([
      db
        .from("education_settings")
        .select("calcom_enabled, calcom_api_key, calcom_event_type_id, calcom_timezone, calcom_notify_queue_id, calcom_booking_url, calcom_webhook_secret")
        .limit(1)
        .maybeSingle(),
      db.from("space_settings").select("timezone").maybeSingle(),
    ]);
    if (!data) return null;
    const eventTypeId = Number(data.calcom_event_type_id ?? 0);
    if (!data.calcom_enabled || !data.calcom_api_key || !eventTypeId) return null;
    return {
      enabled: true,
      apiKey: String(data.calcom_api_key),
      eventTypeId,
      // Space setup is authoritative; the Cal.com column is only a legacy fallback.
      timezone: spaceSettings?.timezone || data.calcom_timezone || DEFAULT_TIMEZONE,
      notifyQueueId: data.calcom_notify_queue_id ?? null,
      bookingUrl: data.calcom_booking_url ?? null,
      webhookSecret: data.calcom_webhook_secret ?? null,
    };
  } catch {
    return null;
  }
}

function headers(apiKey: string, version: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    "cal-api-version": version,
    "Content-Type": "application/json",
  };
}

function parts(iso: string, timeZone: string): { date: string; label: string } {
  const d = new Date(iso);
  try {
    const date = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
    const label = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
    return { date, label };
  } catch {
    return { date: d.toISOString().slice(0, 10), label: d.toISOString().slice(11, 16) };
  }
}

/** Free slots between two YYYY-MM-DD dates, as reported by Cal.com. */
export async function fetchCalcomSlots(
  cfg: CalcomConfig,
  fromDate: string,
  toDate: string,
  maxSlots = 12,
): Promise<CalcomSlot[]> {
  const url = new URL(`${CAL_BASE}/slots`);
  url.searchParams.set("eventTypeId", String(cfg.eventTypeId));
  url.searchParams.set("start", fromDate);
  url.searchParams.set("end", toDate);
  url.searchParams.set("timeZone", cfg.timezone);

  const res = await fetch(url.toString(), { headers: headers(cfg.apiKey, "2024-09-04") });
  const text = await res.text();
  if (!res.ok) {
    console.error(`Cal.com slots failed [${res.status}]: ${text}`);
    return [];
  }
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    return [];
  }
  const data = body?.data ?? {};
  const out: CalcomSlot[] = [];
  const collect = (entry: any) => {
    const start = typeof entry === "string" ? entry : entry?.start;
    if (!start) return;
    const p = parts(start, cfg.timezone);
    out.push({ start: new Date(start).toISOString(), date: p.date, label: p.label });
  };
  if (Array.isArray(data)) data.forEach(collect);
  else for (const value of Object.values(data)) (value as any[])?.forEach?.(collect);

  return out.sort((a, b) => a.start.localeCompare(b.start)).slice(0, maxSlots);
}

/** Is a specific instant still free on the Cal.com event type? */
export async function isCalcomSlotFree(cfg: CalcomConfig, whenIso: string): Promise<boolean> {
  const when = new Date(whenIso);
  if (Number.isNaN(when.getTime())) return false;
  const day = parts(when.toISOString(), cfg.timezone).date;
  const next = new Date(when.getTime() + 86400000).toISOString().slice(0, 10);
  const slots = await fetchCalcomSlots(cfg, day, next, 200);
  return slots.some((s) => Math.abs(new Date(s.start).getTime() - when.getTime()) < 60000);
}

export interface CalcomBooking {
  ok: boolean;
  uid?: string | null;
  status?: string | null;
  meetingUrl?: string | null;
  error?: string;
}

/** Create a real booking on Cal.com for the agreed time. */
export async function createCalcomBooking(
  cfg: CalcomConfig,
  params: { startIso: string; name: string; email?: string | null; phone?: string | null; notes?: string | null },
): Promise<CalcomBooking> {
  const email =
    params.email && /.+@.+\..+/.test(params.email)
      ? params.email
      : `lead-${String(params.phone ?? "unknown").replace(/\D/g, "")}@no-reply.invalid`;

  const res = await fetch(`${CAL_BASE}/bookings`, {
    method: "POST",
    headers: headers(cfg.apiKey, "2026-02-25"),
    body: JSON.stringify({
      start: new Date(params.startIso).toISOString(),
      eventTypeId: cfg.eventTypeId,
      attendee: {
        name: params.name || "Lead",
        email,
        timeZone: cfg.timezone,
        language: "en",
        ...(params.phone ? { phoneNumber: params.phone } : {}),
      },
      ...(params.notes ? { bookingFieldsResponses: { notes: params.notes.slice(0, 500) } } : {}),
      metadata: { source: "ai-agent", phone: params.phone ?? "" },
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(`Cal.com booking failed [${res.status}]: ${text}`);
    return { ok: false, error: `Cal.com booking failed [${res.status}]: ${text.slice(0, 300)}` };
  }
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, error: "Cal.com returned an unreadable response." };
  }
  const d = body?.data ?? {};
  return {
    ok: true,
    uid: d.uid ?? null,
    status: (d.status as string) ?? "accepted",
    meetingUrl: calcomMeetingUrl(d),
  };
}

/** Cancel a Cal.com booking (used when a booking is cancelled in-app). */
export async function cancelCalcomBooking(cfg: CalcomConfig, uid: string, reason?: string): Promise<boolean> {
  const res = await fetch(`${CAL_BASE}/bookings/${encodeURIComponent(uid)}/cancel`, {
    method: "POST",
    headers: headers(cfg.apiKey, "2026-02-25"),
    body: JSON.stringify({ cancellationReason: reason ?? "Cancelled in admissions dashboard" }),
  });
  if (!res.ok) console.error(`Cal.com cancel failed [${res.status}]: ${await res.text()}`);
  return res.ok;
}

async function readCalcomBooking(cfg: CalcomConfig, uid: string): Promise<any | null> {
  const res = await fetch(`${CAL_BASE}/bookings/${encodeURIComponent(uid)}`, { headers: headers(cfg.apiKey, "2026-02-25") });
  if (!res.ok) {
    console.error(`Cal.com booking read failed [${res.status}]: ${await res.text()}`);
    return null;
  }
  try {
    return (await res.json())?.data ?? null;
  } catch {
    return null;
  }
}

/** Read one booking back from Cal.com. */
export async function getCalcomBookingStatus(cfg: CalcomConfig, uid: string): Promise<string | null> {
  const data = await readCalcomBooking(cfg, uid);
  return typeof data?.status === "string" ? data.status : null;
}

/** Full booking details, including a conferencing link once Cal.com has generated it. */
export async function getCalcomBooking(cfg: CalcomConfig, uid: string): Promise<NormalizedBooking | null> {
  const data = await readCalcomBooking(cfg, uid);
  return data ? normalizeCalcomBooking(data) : null;
}

/**
 * Cal.com creates accepted bookings before the conferencing link is always ready.
 * Poll only accepted bookings; pending ones get their link after host confirmation/payment.
 */
export async function waitForCalcomMeetingUrl(cfg: CalcomConfig, uid: string, timeoutMs = 30_000): Promise<string | null> {
  const started = Date.now();
  for (;;) {
    const booking = await getCalcomBooking(cfg, uid);
    if (!booking || booking.status !== "confirmed") return null;
    if (booking.meetingUrl) return booking.meetingUrl;
    const remaining = timeoutMs - (Date.now() - started);
    if (remaining <= 0) return null;
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(2500, remaining)));
  }
}

/** Validate credentials + event type and report back in plain language. */
export async function checkCalcomConnection(
  apiKey: string,
  eventTypeId: number,
  timezone: string,
): Promise<{ ok: boolean; message: string; slotsFound?: number }> {
  try {
    const me = await fetch(`${CAL_BASE}/me`, { headers: headers(apiKey, "2024-08-13") });
    if (!me.ok) {
      const body = await me.text();
      return { ok: false, message: `Cal.com rejected the API key [${me.status}]: ${body.slice(0, 200)}` };
    }
    const today = new Date().toISOString().slice(0, 10);
    const end = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    const slots = await fetchCalcomSlots(
      { enabled: true, apiKey, eventTypeId, timezone, notifyQueueId: null },
      today,
      end,
      50,
    );
    return {
      ok: true,
      slotsFound: slots.length,
      message:
        slots.length > 0
          ? `Connected. ${slots.length} open times found in the next 14 days.`
          : "Connected, but this event type has no open times in the next 14 days.",
    };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

/* ------------------------- Two-way sync ------------------------- */

export interface NormalizedBooking {
  uid: string;
  start: string | null;
  durationMinutes: number;
  /** App status: pending | confirmed | cancelled. */
  status: "pending" | "confirmed" | "cancelled";
  name: string | null;
  email: string | null;
  phone: string | null;
  meetingUrl: string | null;
  title: string | null;
  /** Booking this one replaced (reschedule). */
  rescheduledFromUid: string | null;
  /** True when the app's assistant created it (it stores its own row). */
  createdByAssistant: boolean;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function calcomMeetingUrl(raw: any): string | null {
  const url = (v: unknown): string | null => {
    const text = str(v);
    return text && /^https?:\/\//i.test(text) ? text : null;
  };
  const meta = raw?.metadata ?? {};
  const references = Array.isArray(raw?.references) ? raw.references : [];
  const referenceUrl = references.map((r: any) => url(r?.meetingUrl) ?? url(r?.url)).find(Boolean) ?? null;
  return (
    url(raw?.meetingUrl) ??
    url(raw?.videoCallUrl) ??
    url(meta?.videoCallUrl) ??
    url(raw?.videoCallData?.url) ??
    url(raw?.conferencingData?.url) ??
    referenceUrl ??
    url(raw?.location)
  );
}

function mapStatus(raw: unknown, cancelledEvent = false): NormalizedBooking["status"] {
  const s = String(raw ?? "").toLowerCase();
  if (cancelledEvent || s === "cancelled" || s === "canceled" || s === "rejected") return "cancelled";
  if (s === "pending" || s === "unconfirmed" || s === "awaiting_host") return "pending";
  return "confirmed";
}

/**
 * One shape for a Cal.com booking, whether it came from the bookings API or from a webhook payload.
 * Returns null when there is no booking uid.
 */
export function normalizeCalcomBooking(raw: any, opts: { cancelled?: boolean } = {}): NormalizedBooking | null {
  if (!raw || typeof raw !== "object") return null;
  const uid = str(raw.uid) ?? str(raw.bookingUid);
  if (!uid) return null;
  const start = str(raw.start) ?? str(raw.startTime);
  const end = str(raw.end) ?? str(raw.endTime);
  const attendee = Array.isArray(raw.attendees) ? raw.attendees[0] ?? {} : {};
  const responses = raw.bookingFieldsResponses ?? raw.responses ?? {};
  const resp = (k: string): string | null => {
    const v = responses?.[k];
    return str(typeof v === "object" && v !== null ? v.value : v);
  };
  const startMs = start ? Date.parse(start) : NaN;
  const endMs = end ? Date.parse(end) : NaN;
  const duration = Number(raw.duration ?? raw.length);
  const meta = raw.metadata ?? {};
  return {
    uid,
    start: Number.isNaN(startMs) ? null : new Date(startMs).toISOString(),
    durationMinutes:
      Number.isFinite(duration) && duration > 0
        ? Math.round(duration)
        : !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs
          ? Math.round((endMs - startMs) / 60000)
          : 30,
    status: mapStatus(raw.status, opts.cancelled),
    name: str(attendee.name) ?? resp("name"),
    email: (() => {
      const e = str(attendee.email) ?? resp("email");
      return e && !e.endsWith("@no-reply.invalid") ? e : null;
    })(),
    phone: str(attendee.phoneNumber) ?? resp("attendeePhoneNumber") ?? resp("phone") ?? str(meta.phone),
    meetingUrl: calcomMeetingUrl(raw),
    title: str(raw.title),
    rescheduledFromUid: str(raw.rescheduledFromUid) ?? str(raw.rescheduleUid) ?? str(raw.fromReschedule),
    createdByAssistant: meta.source === "ai-agent",
  };
}

/** Every booking on the account for the given statuses (cursor-paged). */
export async function listCalcomBookings(
  cfg: CalcomConfig,
  statuses: string[] = ["upcoming", "unconfirmed", "past", "cancelled"],
): Promise<{ bookings: NormalizedBooking[]; error: string | null }> {
  const out = new Map<string, NormalizedBooking>();
  for (const status of statuses) {
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const url = new URL(`${CAL_BASE}/bookings`);
      url.searchParams.set("status", status);
      url.searchParams.set("limit", "100");
      if (cursor) url.searchParams.set("cursor", cursor);
      const res = await fetch(url.toString(), { headers: headers(cfg.apiKey, "2026-05-01") });
      const text = await res.text();
      if (!res.ok) {
        console.error(`Cal.com bookings list failed [${res.status}]: ${text}`);
        return { bookings: [...out.values()], error: `Cal.com answered ${res.status}: ${text.slice(0, 200)}` };
      }
      let body: any;
      try {
        body = JSON.parse(text);
      } catch {
        return { bookings: [...out.values()], error: "Cal.com returned an unreadable response." };
      }
      const items: any[] = Array.isArray(body?.data) ? body.data : Array.isArray(body?.data?.bookings) ? body.data.bookings : [];
      for (const item of items) {
        const n = normalizeCalcomBooking(item, { cancelled: status === "cancelled" });
        if (n) out.set(n.uid, n);
      }
      const next = body?.pagination?.nextCursor;
      if (!body?.pagination?.hasMore || !next || items.length === 0) break;
      cursor = String(next);
    }
  }
  return { bookings: [...out.values()], error: null };
}

/** Move a Cal.com booking to a new start time. */
export async function rescheduleCalcomBooking(cfg: CalcomConfig, uid: string, startIso: string): Promise<{ ok: boolean; uid: string | null; error?: string }> {
  const res = await fetch(`${CAL_BASE}/bookings/${encodeURIComponent(uid)}/reschedule`, {
    method: "POST",
    headers: headers(cfg.apiKey, "2026-02-25"),
    body: JSON.stringify({ start: new Date(startIso).toISOString() }),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(`Cal.com reschedule failed [${res.status}]: ${text}`);
    return { ok: false, uid: null, error: `Cal.com answered ${res.status}: ${text.slice(0, 200)}` };
  }
  try {
    return { ok: true, uid: str(JSON.parse(text)?.data?.uid) };
  } catch {
    return { ok: true, uid: null };
  }
}

/** Cal.com signs each webhook with HMAC-SHA256 of the raw body (hex, header X-Cal-Signature-256). */
export async function verifyCalcomSignature(secret: string, rawBody: string, signature: string | null): Promise<boolean> {
  if (!secret || !signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(rawBody)));
  const expected = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const given = signature.trim().toLowerCase().replace(/^sha256=/, "");
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/**
 * Store a Cal.com booking in the Space's bookings (matched by its Cal.com uid, so syncing twice never duplicates).
 * `db` must be the Space-scoped client. Returns what happened.
 */
export async function upsertCalcomAppointment(db: any, n: NormalizedBooking): Promise<"created" | "updated" | "skipped"> {
  const find = async (uid: string) =>
    (await db.from("appointments").select("id, status, source").eq("external_booking_uid", uid).limit(1).maybeSingle()).data as
      | { id: string; status: string; source: string | null }
      | null;
  let row = await find(n.uid);
  if (!row && n.rescheduledFromUid) row = await find(n.rescheduledFromUid);
  if (!row && n.createdByAssistant) {
    // The assistant writes its own booking row; attach the Cal.com uid to it instead of adding a second row.
    if (!n.phone) return "skipped";
    const { data } = await db
      .from("appointments").select("id, status, source").eq("phone_number", n.phone).eq("appointment_type", "booking")
      .is("external_booking_uid", null).limit(1).maybeSingle();
    row = (data as { id: string; status: string; source: string | null } | null) ?? null;
    if (!row) return "skipped";
  }
  if (row) {
    // Never reopen a booking the team already completed or cleared; a cancellation always applies.
    const keep = ["completed", "archived"].includes(row.status) && n.status !== "cancelled";
    const update: Record<string, unknown> = {
      external_provider: "calcom",
      external_booking_uid: n.uid,
      duration_minutes: n.durationMinutes,
    };
    if (n.start) update["appointment_date"] = n.start;
    if (!keep) update["status"] = n.status;
    if (n.meetingUrl) update["meeting_url"] = n.meetingUrl;
    if (n.email) update["attendee_email"] = n.email;
    await db.from("appointments").update(update).eq("id", row.id);
    await syncBookingConversionEvent(db, row.id, n.status);
    return "updated";
  }
  const { data: created, error } = await db.from("appointments").insert({
    phone_number: n.phone,
    lead_name: n.name,
    appointment_date: n.start,
    appointment_type: "booking",
    status: n.status,
    duration_minutes: n.durationMinutes,
    notes: n.title ? `Booked on Cal.com — ${n.title}` : "Booked on Cal.com",
    external_provider: "calcom",
    external_booking_uid: n.uid,
    meeting_url: n.meetingUrl,
    attendee_email: n.email,
    source: "calcom",
  }).select("id").maybeSingle();
  if (error) {
    console.error("Cal.com booking could not be stored:", error.message);
    return "skipped";
  }
  const createdId = (created as { id?: string } | null)?.id ?? null;
  if (createdId) await syncBookingConversionEvent(db, createdId, n.status);
  return "created";
}

/**
 * Keep the conversion outbox in step with a confirmed/cancelled booking. Both Cal.com and the
 * in-chat path call emitMeetingBooked with the same appointment id, so they converge.
 */
async function syncBookingConversionEvent(db: any, appointmentId: string, status: string): Promise<void> {
  try {
    const mod = await import("./conversion-tracking.server");
    if (status === "cancelled") {
      await mod.recordBookingCancelled({ db, appointmentId, reason: "calcom_cancelled" });
    } else if (status === "confirmed") {
      await mod.emitMeetingBooked({ db, appointmentId, actor: "calcom" });
    }
  } catch (e) {
    console.error("Conversion booking sync failed:", (e as Error)?.message ?? e);
  }
}

/**
 * A meeting was booked on Cal.com (for example through the public booking page): find the record it
 * belongs to, by phone or by the email on file, link the booking to it and move it to the Space's
 * scheduled-meeting stage when it is still earlier in the pipeline. Returns the record id, if any.
 */
export async function advanceLeadForBooking(db: any, n: NormalizedBooking): Promise<string | null> {
  const { stageAfterBooking } = await import("./chat-booking");
  let lead: { id: string; qualification_status: string | null; custom_values: Record<string, unknown> | null } | null = null;
  const digits = (n.phone ?? "").replace(/\D/g, "");
  if (digits.length >= 7) {
    const { data } = await db
      .from("leads").select("id, qualification_status, custom_values")
      .ilike("phone_number", `%${digits.slice(-9)}`).order("updated_at", { ascending: false }).limit(1);
    lead = (data ?? [])[0] ?? null;
  }
  if (!lead && n.email) {
    const { data } = await db
      .from("leads").select("id, qualification_status, custom_values")
      .eq("custom_values->>email", n.email.toLowerCase()).order("updated_at", { ascending: false }).limit(1);
    lead = (data ?? [])[0] ?? null;
  }
  if (!lead) return null;

  await db.from("appointments").update({ lead_id: lead.id }).eq("external_booking_uid", n.uid).is("lead_id", null);

  const update: Record<string, unknown> = {};
  if (n.email && !lead.custom_values?.["email"]) update["custom_values"] = { ...(lead.custom_values ?? {}), email: n.email.toLowerCase() };
  if (n.status === "confirmed") {
    const { data: stages } = await db.from("pipeline_stages").select("stage_keys, funnel_step, stage_type, position, pipeline_id");
    const next = stageAfterBooking(stages ?? [], lead.qualification_status);
    if (next) {
      update["qualification_status"] = next;
      update["change_actor"] = "system|Cal.com";
    }
  }
  if (Object.keys(update).length > 0) {
    await db.from("leads").update(update).eq("id", lead.id);
    try {
      const { emitQualifiedForLead } = await import("./conversion-tracking.server");
      await emitQualifiedForLead({ db, leadId: lead.id, stageKey: (update["qualification_status"] as string | undefined) ?? lead.qualification_status, actor: "calcom" });
    } catch (e) {
      console.error("Conversion qualified emit failed:", (e as Error)?.message ?? e);
    }
  }
  return lead.id;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
