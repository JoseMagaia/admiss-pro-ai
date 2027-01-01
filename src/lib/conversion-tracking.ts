// Conversion tracking rules shared by the webhooks, the cron worker, the report and tests.
// Pure and client-safe: no database, no network. Nothing here names a company, industry,
// stage, currency, campaign or language; every label comes from the Space configuration.
import { LEGACY_ORDER, type StageRow } from "./chat-booking";
import { stepOrder } from "./space/config";

export type SourceMethod = "ctwa_referral" | "keyword" | "unknown";
export type InternalEventName = "conversation_started" | "lead_qualified" | "meeting_booked";
export type MetaEventName = "LeadSubmitted" | "QualifiedLead" | "OrderCreated";

export const META_EVENT_DEFAULTS: Record<InternalEventName, MetaEventName> = {
  // First inbound WhatsApp conversation; Meta's LeadSubmitted is the closest
  // business-messaging event for "the person wrote to us from the ad".
  conversation_started: "LeadSubmitted",
  lead_qualified: "QualifiedLead",
  meeting_booked: "OrderCreated",
};

const ALLOWED_META_EVENTS = new Set<string>(["LeadSubmitted", "QualifiedLead", "OrderCreated"]);

/** Meta rejects business-messaging events older than 7 days. */
export const META_MAX_EVENT_AGE_MS = 7 * 86400_000;

export interface ReferralFields {
  ctwa_clid: string | null;
  ad_id: string | null;
  source_type: string | null;
  source_url: string | null;
  headline: string | null;
  body: string | null;
}

export interface AttributionTouch extends ReferralFields {
  channel: "whatsapp";
  source_method: SourceMethod;
  keyword: string | null;
  segment_label: string | null;
  campaign_label: string | null;
  first_seen_at: string;
  last_seen_at: string;
  /** Redacted, allow-listed snapshot of the raw referral (never a full raw dump). */
  raw_referral: ReferralFields | null;
}

function text(v: unknown, max = 1024): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
}

/**
 * Read msg.referral from a WhatsApp Cloud inbound message. Defensive: malformed input returns null.
 * The stored snapshot is allow-listed (no arbitrary fields from the payload are kept).
 */
export function parseReferral(raw: unknown): ReferralFields | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const ctwa = text(r["ctwa_clid"], 512);
  const adId = text(r["source_id"], 128) ?? text(r["ad_id"], 128);
  const sourceType = text(r["source_type"], 64);
  const sourceUrl = text(r["source_url"], 2048);
  const headline = text(r["headline"], 512);
  const body = text(r["body"], 1024);
  if (!ctwa && !adId && !headline && !body && !sourceUrl) return null;
  return {
    ctwa_clid: ctwa,
    ad_id: adId,
    source_type: sourceType,
    source_url: sourceUrl,
    headline,
    body,
  };
}

export type KeywordMapping = Record<
  string,
  string | { segment_label?: string | null; campaign_label?: string | null }
>;

export interface KeywordMatch {
  keyword: string;
  segment_label: string | null;
  campaign_label: string | null;
}

/**
 * Prefilled-keyword fallback. The mapping is configured per Space (keyword -> segment/campaign label).
 * Longest keyword wins. Matching is case-insensitive and anchored at the start of the message.
 */
export function matchKeyword(
  message: string | null | undefined,
  mapping: KeywordMapping | null | undefined,
): KeywordMatch | null {
  if (!message || !mapping) return null;
  const msg = message.trim().toUpperCase().replace(/\s+/g, " ");
  if (!msg) return null;
  const keys = Object.keys(mapping)
    .map((k) => ({ raw: k, norm: k.trim().toUpperCase().replace(/\s+/g, " ") }))
    .filter((k) => k.norm.length > 0)
    .sort((a, b) => b.norm.length - a.norm.length);
  for (const k of keys) {
    if (
      msg === k.norm ||
      msg.startsWith(`${k.norm} `) ||
      msg.startsWith(`${k.norm}-`) ||
      msg.startsWith(`${k.norm}:`)
    ) {
      const v = mapping[k.raw];
      if (typeof v === "string") return { keyword: k.raw, segment_label: v, campaign_label: null };
      if (v && typeof v === "object") {
        return {
          keyword: k.raw,
          segment_label: v.segment_label ?? null,
          campaign_label: v.campaign_label ?? null,
        };
      }
      return { keyword: k.raw, segment_label: null, campaign_label: null };
    }
  }
  return null;
}

/** Referral (ctwa_clid) takes precedence over a keyword. Unknown stays unknown. */
export function resolveAttribution(params: {
  referral?: unknown;
  message?: string | null;
  keywordMapping?: KeywordMapping | null;
  now?: Date | string;
}): AttributionTouch {
  const nowIso = new Date(params.now ?? Date.now()).toISOString();
  const base = {
    channel: "whatsapp" as const,
    first_seen_at: nowIso,
    last_seen_at: nowIso,
    keyword: null as string | null,
    segment_label: null as string | null,
    campaign_label: null as string | null,
  };
  const ref = parseReferral(params.referral);
  if (ref) {
    return {
      ...base,
      ...ref,
      source_method: "ctwa_referral",
      // Safe snapshot: only the allow-listed referral fields.
      raw_referral: { ...ref },
    };
  }
  const kw = matchKeyword(params.message, params.keywordMapping);
  if (kw) {
    return {
      ...base,
      ctwa_clid: null,
      ad_id: null,
      source_type: null,
      source_url: null,
      headline: null,
      body: null,
      source_method: "keyword",
      keyword: kw.keyword,
      segment_label: kw.segment_label,
      campaign_label: kw.campaign_label,
      raw_referral: null,
    };
  }
  return {
    ...base,
    ctwa_clid: null,
    ad_id: null,
    source_type: null,
    source_url: null,
    headline: null,
    body: null,
    source_method: "unknown",
    raw_referral: null,
  };
}

/**
 * First touch is immutable; last touch moves. Unknown touches never overwrite a known touch.
 * Returns the patch to apply to the lead/conversation row.
 */
export function touchPatch(
  existing: {
    first_touch?: unknown;
    last_touch?: unknown;
    first_touch_at?: string | null;
    last_touch_at?: string | null;
  } | null,
  touch: AttributionTouch,
): Record<string, unknown> {
  if (touch.source_method === "unknown") return {};
  const curFirst =
    existing?.first_touch && typeof existing.first_touch === "object"
      ? (existing.first_touch as { source_method?: string })
      : null;
  const hasFirst = !!curFirst && curFirst.source_method !== "unknown";
  const patch: Record<string, unknown> = {
    last_touch: touch,
    last_touch_at: touch.last_seen_at,
  };
  if (!hasFirst) {
    patch.first_touch = touch;
    patch.first_touch_at = touch.first_seen_at;
  }
  return patch;
}

/** When two leads merge, keep the earliest first touch. */
export function earliestFirstTouch(
  a: AttributionTouch | null | undefined,
  b: AttributionTouch | null | undefined,
): AttributionTouch | null {
  const known = (t: AttributionTouch | null | undefined): t is AttributionTouch =>
    !!t && t.source_method !== "unknown";
  if (!known(a)) return known(b) ? b : null;
  if (!known(b)) return a;
  return Date.parse(a.first_seen_at) <= Date.parse(b.first_seen_at) ? a : b;
}

/** Space-configured qualified-or-later funnel step (never a hardcoded stage name). */
export function isQualifiedStage(rows: StageRow[], stageKey: string | null | undefined): boolean {
  const key = stageKey ?? "";
  if (!key) return false;
  const mapped = rows.filter((r) => (r.stage_keys ?? []).includes(key));
  const threshold = stepOrder("qualified");
  if (mapped.length > 0) {
    return mapped.some(
      (r) =>
        (r.stage_type ?? "open") !== "lost" &&
        stepOrder(r.funnel_step) >= threshold &&
        stepOrder(r.funnel_step) >= 0,
    );
  }
  if (rows.length === 0) {
    // Legacy fallback when the Space has no stage configuration yet.
    const at = LEGACY_ORDER.indexOf(key);
    return at >= LEGACY_ORDER.indexOf("QUALIFIED");
  }
  return false;
}

export const qualifiedDedupeKey = (leadId: string) => `lead_qualified:${leadId}`;
export const bookingDedupeKey = (appointmentIdOrUid: string) =>
  `meeting_booked:${appointmentIdOrUid}`;
export const conversationStartedDedupeKey = (leadId: string) => `conversation_started:${leadId}`;

export interface ConversionSettings {
  capture_enabled: boolean;
  send_enabled: boolean;
  dry_run: boolean;
  dataset_id: string | null;
  whatsapp_business_account_id: string | null;
  page_id: string | null;
  test_event_code: string | null;
  event_mapping: Record<string, string>;
  keyword_mapping: KeywordMapping;
  hashed_fallback_enabled: boolean;
  hashed_fallback_consent: boolean;
  max_attempts: number;
}

export const DEFAULT_CONVERSION_SETTINGS: ConversionSettings = {
  capture_enabled: true,
  send_enabled: false,
  dry_run: true,
  dataset_id: null,
  whatsapp_business_account_id: null,
  page_id: null,
  test_event_code: null,
  event_mapping: {},
  keyword_mapping: {},
  hashed_fallback_enabled: false,
  hashed_fallback_consent: false,
  max_attempts: 5,
};

export function mapMetaEventName(
  eventName: string,
  mapping: Record<string, string> | null | undefined,
): MetaEventName | null {
  const configured = mapping?.[eventName];
  if (configured && ALLOWED_META_EVENTS.has(configured)) return configured as MetaEventName;
  return META_EVENT_DEFAULTS[eventName as InternalEventName] ?? null;
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Normalize before hashing: phone = digits only (country code included), email = trimmed lowercase. */
export function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export interface MetaEventInput {
  event_name: string;
  occurred_at: string;
  /** Stable outbox event id: Meta dedupes retries on (event_name, event_id). */
  event_id?: string | null;
  ctwa_clid?: string | null;
  attribution?: {
    ctwa_clid?: string | null;
    ad_id?: string | null;
    source_method?: string | null;
  } | null;
}

export interface MetaPayloadResult {
  /** send = real POST allowed; dry_run = built but not sent; skip = do not send, with reason. */
  action: "send" | "dry_run" | "skip";
  reason?: string;
  payload?: Record<string, unknown>;
  dataset_id?: string | null;
  test_event_code?: string | null;
}

/**
 * Build the Conversions API for Business Messaging payload.
 * ctwa_clid is sent unhashed in user_data when present. Without it the event is internal-only,
 * unless the Space explicitly enabled the hashed fallback with a consent basis and a page_id.
 */
export async function buildMetaPayload(
  event: MetaEventInput,
  settings: ConversionSettings,
  identifiers: { phone?: string | null; email?: string | null } = {},
  now: Date | number = Date.now(),
): Promise<MetaPayloadResult> {
  const nowMs = typeof now === "number" ? now : now.getTime();
  const metaName = mapMetaEventName(event.event_name, settings.event_mapping);
  if (!metaName) return { action: "skip", reason: "unsupported_event_name" };

  const occurredMs = Date.parse(event.occurred_at);
  if (Number.isNaN(occurredMs)) return { action: "skip", reason: "invalid_occurred_at" };
  if (nowMs - occurredMs > META_MAX_EVENT_AGE_MS)
    return { action: "skip", reason: "expired_too_old" };

  if (!settings.dataset_id) return { action: "skip", reason: "missing_dataset_id" };
  const waba = settings.whatsapp_business_account_id;
  if (!waba) return { action: "skip", reason: "missing_waba_id" };

  const ctwa = text(event.ctwa_clid ?? event.attribution?.ctwa_clid, 512);
  const user_data: Record<string, unknown> = { whatsapp_business_account_id: waba };

  if (ctwa) {
    user_data.ctwa_clid = ctwa;
  } else {
    if (!settings.hashed_fallback_enabled || !settings.hashed_fallback_consent) {
      return { action: "skip", reason: "skipped_no_ctwa_clid" };
    }
    if (!settings.page_id) return { action: "skip", reason: "missing_page_id" };
    const phone = identifiers.phone ? normalizePhone(identifiers.phone) : "";
    const email = identifiers.email ? normalizeEmail(identifiers.email) : "";
    if (!phone && !email) return { action: "skip", reason: "skipped_no_ctwa_clid" };
    user_data.page_id = settings.page_id;
    if (phone) user_data.ph = await sha256Hex(phone);
    if (email) user_data.em = await sha256Hex(email);
  }

  const payload: Record<string, unknown> = {
    event_name: metaName,
    event_time: Math.floor(occurredMs / 1000),
    action_source: "business_messaging",
    messaging_channel: "whatsapp",
    user_data,
  };
  // Meta dedupes on (event_name, event_id): a retried send must not double-count.
  const eventId = text(event.event_id ?? null, 128);
  if (eventId) payload.event_id = eventId;
  const live = settings.send_enabled && !settings.dry_run;
  return {
    action: live ? "send" : "dry_run",
    payload,
    dataset_id: settings.dataset_id,
    test_event_code: settings.test_event_code,
  };
}

/** Backoff before the next attempt, in milliseconds. Bounded retries end in dead_letter. */
export const RETRY_BACKOFF_MS = [60_000, 300_000, 1_800_000, 7_200_000];

export function nextSendState(params: {
  attempts: number;
  maxAttempts: number;
  ok: boolean;
  now?: number;
}): {
  send_status: "sent" | "pending" | "dead_letter";
  attempts: number;
  sent_at?: string;
  next_attempt_at?: string;
} {
  const now = params.now ?? Date.now();
  const attempts = params.attempts + 1;
  if (params.ok) return { send_status: "sent", attempts, sent_at: new Date(now).toISOString() };
  const max = Math.max(1, params.maxAttempts || 5);
  if (attempts >= max) return { send_status: "dead_letter", attempts };
  const backoff = RETRY_BACKOFF_MS[Math.min(attempts - 1, RETRY_BACKOFF_MS.length - 1)];
  return {
    send_status: "pending",
    attempts,
    next_attempt_at: new Date(now + backoff).toISOString(),
  };
}

/** Remove secrets and personal identifiers from any error text before storing or logging it. */
export function redactError(input: unknown, secrets: string[] = []): string {
  let s = typeof input === "string" ? input : ((input as Error)?.message ?? String(input ?? ""));
  for (const secret of secrets) {
    if (secret && secret.length >= 4) s = s.split(secret).join("[redacted]");
  }
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]");
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
  s = s.replace(/(access_token|token|apikey|api_key)=([^&\s"']+)/gi, "$1=[redacted]");
  // Phone-like digit runs (7+ digits, optional + and separators).
  s = s.replace(/\+?\d[\d\s().-]{5,}\d/g, "[phone]");
  // Long opaque tokens.
  s = s.replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[token]");
  return s.slice(0, 500);
}

/* ------------------------------- reporting ------------------------------- */

export interface ReportLead {
  id: string;
  created_at: string;
  first_touch: AttributionTouch | null;
}
export interface ReportEvent {
  event_name: string;
  lead_id: string | null;
  source_id: string | null;
  source_table?: string | null;
  occurred_at: string;
  cancelled_at?: string | null;
  attribution_snapshot?: AttributionTouch | null;
}
export interface ReportAppointment {
  id: string;
  lead_id: string | null;
  status: string;
}

export interface ConversionReportRow {
  key: string;
  source_method: SourceMethod | "unknown";
  ad_id: string | null;
  keyword: string | null;
  segment_label: string | null;
  campaign_label: string | null;
  leads: number;
  attributed: number;
  qualified: number;
  booked: number;
  /** qualified / attributed (null when no attributed lead). */
  qualified_rate: number | null;
  /** booked / qualified (null when nothing qualified). */
  booked_rate: number | null;
}

export interface ConversionReport {
  totals: {
    leads: number;
    /** Cohort leads with a tracked conversation_started event (the funnel top). */
    conversations: number;
    attributed: number;
    unknown: number;
    qualified: number;
    booked: number;
    qualified_rate: number | null;
    booked_rate: number | null;
  };
  rows: ConversionReportRow[];
  /** Leads with no known first touch, kept separate from the attributed rows. */
  unknown: { leads: number; qualified: number; booked: number };
  from: string | null;
  to: string | null;
}

const EXCLUDED_BOOKING_STATUSES = new Set(["cancelled", "archived"]);

function rate(n: number, d: number): number | null {
  return d > 0 ? n / d : null;
}

function rowKey(touch: AttributionTouch | null): {
  key: string;
  source_method: SourceMethod | "unknown";
  ad_id: string | null;
  keyword: string | null;
  segment_label: string | null;
  campaign_label: string | null;
} {
  if (!touch || touch.source_method === "unknown") {
    return {
      key: "unknown",
      source_method: "unknown",
      ad_id: null,
      keyword: null,
      segment_label: null,
      campaign_label: null,
    };
  }
  if (touch.ad_id) {
    return {
      key: `ad:${touch.ad_id}`,
      source_method: touch.source_method,
      ad_id: touch.ad_id,
      keyword: touch.keyword,
      segment_label: touch.segment_label,
      campaign_label: touch.campaign_label,
    };
  }
  if (touch.keyword) {
    return {
      key: `kw:${touch.keyword}`,
      source_method: touch.source_method,
      ad_id: null,
      keyword: touch.keyword,
      segment_label: touch.segment_label,
      campaign_label: touch.campaign_label,
    };
  }
  return {
    key: touch.source_method,
    source_method: touch.source_method,
    ad_id: null,
    keyword: null,
    segment_label: touch.segment_label,
    campaign_label: touch.campaign_label,
  };
}

/**
 * First-touch cohort report. The cohort is the leads created inside [from, to].
 * Qualified/booked count conversion_events for those leads. A booked event is excluded when the
 * appointment is cancelled/archived or the event itself was marked cancelled. Unknown attribution
 * is shown separately and never mixed into the attributed rows.
 */
export function computeConversionReport(input: {
  leads: ReportLead[];
  events: ReportEvent[];
  appointments?: ReportAppointment[];
  from?: string | null;
  to?: string | null;
}): ConversionReport {
  const fromMs = input.from ? Date.parse(input.from) : null;
  const toMs = input.to ? Date.parse(input.to) : null;
  const cohort = input.leads.filter((l) => {
    const ms = Date.parse(l.created_at);
    if (Number.isNaN(ms)) return false;
    if (fromMs !== null && !Number.isNaN(fromMs) && ms < fromMs) return false;
    if (toMs !== null && !Number.isNaN(toMs) && ms > toMs) return false;
    return true;
  });
  const cohortIds = new Set(cohort.map((l) => l.id));
  const apptStatus = new Map((input.appointments ?? []).map((a) => [a.id, a.status]));

  const qualified = new Set<string>();
  const booked = new Set<string>();
  const conversations = new Set<string>();
  for (const e of input.events) {
    if (!e.lead_id || !cohortIds.has(e.lead_id)) continue;
    if (e.event_name === "conversation_started") {
      conversations.add(e.lead_id);
    } else if (e.event_name === "lead_qualified") {
      qualified.add(e.lead_id);
    } else if (e.event_name === "meeting_booked") {
      if (e.cancelled_at) continue;
      const appt = e.source_id ? apptStatus.get(e.source_id) : undefined;
      if (e.source_table === "appointments" && appt && EXCLUDED_BOOKING_STATUSES.has(appt))
        continue;
      booked.add(e.lead_id);
    }
  }

  const rows = new Map<string, ConversionReportRow>();
  const unknown = { leads: 0, qualified: 0, booked: 0 };
  let attributed = 0;
  let totalQualified = 0;
  let totalBooked = 0;

  for (const lead of cohort) {
    const k = rowKey(lead.first_touch);
    const isQualified = qualified.has(lead.id);
    const isBooked = booked.has(lead.id);
    if (isQualified) totalQualified++;
    if (isBooked) totalBooked++;
    if (k.source_method === "unknown") {
      unknown.leads++;
      if (isQualified) unknown.qualified++;
      if (isBooked) unknown.booked++;
      continue;
    }
    attributed++;
    const row = rows.get(k.key) ?? {
      ...k,
      leads: 0,
      attributed: 0,
      qualified: 0,
      booked: 0,
      qualified_rate: null,
      booked_rate: null,
    };
    row.leads++;
    row.attributed++;
    if (isQualified) row.qualified++;
    if (isBooked) row.booked++;
    rows.set(k.key, row);
  }

  const list = [...rows.values()]
    .map((r) => ({
      ...r,
      qualified_rate: rate(r.qualified, r.attributed),
      booked_rate: rate(r.booked, r.qualified),
    }))
    .sort((a, b) => b.leads - a.leads || a.key.localeCompare(b.key));

  let totalConversations = 0;
  for (const lead of cohort) if (conversations.has(lead.id)) totalConversations++;

  return {
    totals: {
      leads: cohort.length,
      conversations: totalConversations,
      attributed,
      unknown: unknown.leads,
      qualified: totalQualified,
      booked: totalBooked,
      qualified_rate: rate(totalQualified, attributed),
      booked_rate: rate(totalBooked, totalQualified),
    },
    rows: list,
    unknown,
    from: input.from ?? null,
    to: input.to ?? null,
  };
}

/** CSV export for the conversion report (no personal identifiers: no phone, email or ctwa_clid). */
export function conversionReportCsv(report: ConversionReport): string {
  const head = [
    "key",
    "source_method",
    "ad_id",
    "keyword",
    "segment_label",
    "campaign_label",
    "leads",
    "attributed",
    "qualified",
    "booked",
    "qualified_rate",
    "booked_rate",
  ];
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const pct = (v: number | null) => (v === null ? "" : `${Math.round(v * 1000) / 10}%`);
  const lines = [head.join(",")];
  for (const r of report.rows) {
    lines.push(
      [
        r.key,
        r.source_method,
        r.ad_id,
        r.keyword,
        r.segment_label,
        r.campaign_label,
        r.leads,
        r.attributed,
        r.qualified,
        r.booked,
        pct(r.qualified_rate),
        pct(r.booked_rate),
      ]
        .map(esc)
        .join(","),
    );
  }
  lines.push(
    [
      "unknown",
      "unknown",
      "",
      "",
      "",
      "",
      report.unknown.leads,
      0,
      report.unknown.qualified,
      report.unknown.booked,
      "",
      "",
    ].join(","),
  );
  return lines.join("\n");
}
