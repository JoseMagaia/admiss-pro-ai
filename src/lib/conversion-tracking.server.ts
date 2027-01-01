// Server-only conversion tracking: attribution capture, conversion events outbox,
// Meta Conversions API sender and reporting queries. The access token never leaves
// this module and is never returned to the browser or written to logs.
import {
  bookingDedupeKey,
  buildMetaPayload,
  computeConversionReport,
  conversationStartedDedupeKey,
  DEFAULT_CONVERSION_SETTINGS,
  isQualifiedStage,
  mapMetaEventName,
  nextSendState,
  qualifiedDedupeKey,
  redactError,
  resolveAttribution,
  touchPatch,
  type AttributionTouch,
  type ConversionReport,
  type ConversionSettings,
  type KeywordMapping,
} from "./conversion-tracking";
import type { StageRow } from "./chat-booking";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = any;

const GRAPH_VERSION = "v21.0";
const CONFIG_RETRY_MS = 3_600_000;

export interface ConversionSettingsRow extends ConversionSettings {
  access_token: string | null;
}

function asSettings(row: Record<string, any> | null | undefined): ConversionSettingsRow {
  const r = row ?? {};
  const num = Number(r.max_attempts ?? 5);
  return {
    capture_enabled: r.capture_enabled !== false,
    send_enabled: r.send_enabled === true,
    dry_run: r.dry_run !== false,
    dataset_id: r.dataset_id ? String(r.dataset_id) : null,
    whatsapp_business_account_id: r.whatsapp_business_account_id
      ? String(r.whatsapp_business_account_id)
      : null,
    page_id: r.page_id ? String(r.page_id) : null,
    test_event_code: r.test_event_code ? String(r.test_event_code) : null,
    event_mapping: (r.event_mapping && typeof r.event_mapping === "object"
      ? r.event_mapping
      : {}) as Record<string, string>,
    keyword_mapping: (r.keyword_mapping && typeof r.keyword_mapping === "object"
      ? r.keyword_mapping
      : {}) as KeywordMapping,
    hashed_fallback_enabled: r.hashed_fallback_enabled === true,
    hashed_fallback_consent: r.hashed_fallback_consent === true,
    max_attempts: Number.isFinite(num) && num >= 1 ? Math.min(Math.round(num), 20) : 5,
    access_token: r.access_token ? String(r.access_token) : null,
  };
}

/** Read the Space's conversion settings through a Space-scoped client. Defaults are safe. */
export async function loadConversionSettings(db: Db): Promise<ConversionSettingsRow> {
  try {
    const { data } = await db.from("space_conversion_settings").select("*").maybeSingle();
    return asSettings(data as Record<string, any> | null);
  } catch {
    return asSettings(null);
  }
}

export function publicSettings(s: ConversionSettingsRow): ConversionSettings & {
  token_configured: boolean;
  dataset_configured: boolean;
  waba_configured: boolean;
} {
  return {
    capture_enabled: s.capture_enabled,
    send_enabled: s.send_enabled,
    dry_run: s.dry_run,
    dataset_id: s.dataset_id,
    whatsapp_business_account_id: s.whatsapp_business_account_id,
    page_id: s.page_id,
    test_event_code: s.test_event_code,
    event_mapping: s.event_mapping,
    keyword_mapping: s.keyword_mapping,
    hashed_fallback_enabled: s.hashed_fallback_enabled,
    hashed_fallback_consent: s.hashed_fallback_consent,
    max_attempts: s.max_attempts,
    token_configured: !!s.access_token,
    dataset_configured: !!s.dataset_id,
    waba_configured: !!s.whatsapp_business_account_id,
  };
}

/**
 * Capture attribution for one inbound WhatsApp message. Defensive and idempotent:
 * every failure is swallowed so message processing and the agent reply never break.
 */
export async function captureInboundAttribution(params: {
  db: Db;
  leadId: string | null;
  conversationId?: string | null;
  phone?: string | null;
  message?: string | null;
  referral?: unknown;
  sourceMessageId?: string | null;
  now?: Date;
}): Promise<{ captured: boolean; source_method?: string }> {
  try {
    const { db, leadId } = params;
    if (!leadId) return { captured: false };
    const settings = await loadConversionSettings(db);
    if (!settings.capture_enabled) return { captured: false };

    const touch = resolveAttribution({
      referral: params.referral,
      message: params.message,
      keywordMapping: settings.keyword_mapping,
      now: params.now,
    });

    // Idempotency: one touch per provider message id.
    if (params.sourceMessageId) {
      const { data: already } = await db
        .from("lead_attribution_touches")
        .select("id")
        .eq("source_message_id", params.sourceMessageId)
        .limit(1)
        .maybeSingle();
      if (already) return { captured: false, source_method: touch.source_method };
    }

    const { error: touchErr } = await db.from("lead_attribution_touches").insert({
      lead_id: leadId,
      conversation_id: params.conversationId ?? null,
      channel: "whatsapp",
      source_method: touch.source_method,
      ctwa_clid: touch.ctwa_clid,
      ad_id: touch.ad_id,
      source_type: touch.source_type,
      source_url: touch.source_url,
      headline: touch.headline,
      body: touch.body,
      keyword: touch.keyword,
      segment_label: touch.segment_label,
      campaign_label: touch.campaign_label,
      raw_referral: touch.raw_referral,
      source_message_id: params.sourceMessageId ?? null,
      first_seen_at: touch.first_seen_at,
      last_seen_at: touch.last_seen_at,
    } as never);
    if (touchErr) return { captured: false, source_method: touch.source_method };

    if (touch.source_method === "unknown")
      return { captured: true, source_method: touch.source_method };

    // First touch stays immutable; last touch moves on the lead.
    const { data: lead } = await db
      .from("leads")
      .select("id, first_touch, last_touch, first_touch_at, last_touch_at")
      .eq("id", leadId)
      .maybeSingle();
    if (lead) {
      const patch = touchPatch(lead as Record<string, unknown>, touch);
      if (Object.keys(patch).length > 0) {
        await db
          .from("leads")
          .update(patch as never)
          .eq("id", leadId);
      }
    }

    // Mirror the same attribution fields on the conversation when it is known.
    let conversationId = params.conversationId ?? null;
    if (!conversationId && params.phone) {
      const { data: conv } = await db
        .from("conversations")
        .select("id, first_touch, last_touch, first_touch_at, last_touch_at")
        .eq("phone_number", params.phone)
        .maybeSingle();
      if (conv) {
        conversationId = (conv as { id?: string }).id ?? null;
        const patch = touchPatch(conv as Record<string, unknown>, touch);
        if (Object.keys(patch).length > 0) {
          await db
            .from("conversations")
            .update(patch as never)
            .eq("id", conversationId);
        }
      }
    } else if (conversationId) {
      const { data: conv } = await db
        .from("conversations")
        .select("id, first_touch, last_touch, first_touch_at, last_touch_at")
        .eq("id", conversationId)
        .maybeSingle();
      if (conv) {
        const patch = touchPatch(conv as Record<string, unknown>, touch);
        if (Object.keys(patch).length > 0) {
          await db
            .from("conversations")
            .update(patch as never)
            .eq("id", conversationId);
        }
      }
    }

    return { captured: true, source_method: touch.source_method };
  } catch (e) {
    // Never log referral values or phone numbers.
    console.error("Attribution capture skipped:", redactError(e));
    return { captured: false };
  }
}

async function loadStages(db: Db): Promise<StageRow[]> {
  const { data } = await db
    .from("pipeline_stages")
    .select("stage_keys, funnel_step, stage_type, position, pipeline_id");
  return (data ?? []) as StageRow[];
}

async function eventLeadSnapshot(
  db: Db,
  leadId: string | null,
): Promise<{ first_touch: AttributionTouch | null; conversationId: string | null }> {
  if (!leadId) return { first_touch: null, conversationId: null };
  const { data: lead } = await db
    .from("leads")
    .select("id, first_touch, chatwoot_conversation_id")
    .eq("id", leadId)
    .maybeSingle();
  const l = lead as {
    first_touch?: AttributionTouch | null;
    chatwoot_conversation_id?: string | null;
  } | null;
  return { first_touch: (l?.first_touch as AttributionTouch | null) ?? null, conversationId: null };
}

/**
 * Emit conversation_started once per lead: the first inbound WhatsApp message. Only the live
 * webhook path calls this, so historical leads never get a fabricated event. Never throws:
 * a conversion failure must not break inbound message processing.
 */
export async function emitConversationStarted(params: {
  db: Db;
  leadId: string;
  conversationId?: string | null;
  actor?: string | null;
  now?: Date;
}): Promise<boolean> {
  try {
    const { db, leadId } = params;
    if (!leadId) return false;
    const settings = await loadConversionSettings(db);
    if (!settings.capture_enabled) return false;

    const { data: lead } = await db
      .from("leads")
      .select("id, first_touch")
      .eq("id", leadId)
      .maybeSingle();
    const l = lead as { first_touch?: AttributionTouch | null } | null;
    if (!l) return false;

    const nowIso = (params.now ?? new Date()).toISOString();
    const { error } = await db.from("conversion_events").upsert(
      {
        lead_id: leadId,
        conversation_id: params.conversationId ?? null,
        event_name: "conversation_started",
        occurred_at: nowIso,
        source_table: "leads",
        source_id: leadId,
        actor: params.actor ?? "whatsapp",
        stage_snapshot: null,
        outcome_snapshot: {},
        attribution_snapshot: l.first_touch ?? null,
        dedupe_key: conversationStartedDedupeKey(leadId),
        meta_event_name: mapMetaEventName("conversation_started", settings.event_mapping),
        send_status: "pending",
      } as never,
      { onConflict: "space_id,dedupe_key", ignoreDuplicates: true },
    );
    return !error;
  } catch (e) {
    console.error("Conversion event conversation_started skipped:", redactError(e));
    return false;
  }
}

/**
 * Emit lead_qualified once when the lead first reaches the Space-configured qualified-or-later
 * funnel step. Moving the stage back and forth never duplicates because of the unique dedupe key.
 * Never throws: a conversion failure must not break stage edits.
 */
export async function emitQualifiedForLead(params: {
  db: Db;
  leadId: string;
  stageKey?: string | null;
  actor?: string | null;
  now?: Date;
}): Promise<boolean> {
  try {
    const { db, leadId } = params;
    if (!leadId) return false;
    const stages = await loadStages(db);
    const { data: lead } = await db
      .from("leads")
      .select("id, qualification_status, first_touch, chatwoot_conversation_id")
      .eq("id", leadId)
      .maybeSingle();
    const l = lead as {
      qualification_status?: string | null;
      first_touch?: AttributionTouch | null;
      chatwoot_conversation_id?: string | null;
    } | null;
    if (!l) return false;
    const stage = params.stageKey ?? l.qualification_status ?? null;
    if (!isQualifiedStage(stages, stage)) return false;

    const settings = await loadConversionSettings(db);
    if (!settings.capture_enabled) return false;

    const nowIso = (params.now ?? new Date()).toISOString();
    const { error } = await db.from("conversion_events").upsert(
      {
        lead_id: leadId,
        conversation_id: null,
        event_name: "lead_qualified",
        occurred_at: nowIso,
        source_table: "leads",
        source_id: leadId,
        actor: params.actor ?? "system",
        stage_snapshot: stage,
        outcome_snapshot: { stage },
        attribution_snapshot: l.first_touch ?? null,
        dedupe_key: qualifiedDedupeKey(leadId),
        meta_event_name: mapMetaEventName("lead_qualified", settings.event_mapping),
        send_status: "pending",
      } as never,
      { onConflict: "space_id,dedupe_key", ignoreDuplicates: true },
    );
    return !error;
  } catch (e) {
    console.error("Conversion event lead_qualified skipped:", redactError(e));
    return false;
  }
}

/**
 * Emit meeting_booked once per unique appointment. Cal.com and in-chat booking both call this
 * with the same appointment row id, so reschedules and duplicate webhooks converge on one event.
 * Cancelled/archived appointments are never emitted.
 */
export async function emitMeetingBooked(params: {
  db: Db;
  appointmentId: string | null;
  actor?: string | null;
  now?: Date;
}): Promise<boolean> {
  try {
    const { db, appointmentId } = params;
    if (!appointmentId) return false;
    const { data: appt } = await db
      .from("appointments")
      .select("id, lead_id, status, appointment_date, external_provider, external_booking_uid")
      .eq("id", appointmentId)
      .maybeSingle();
    const a = appt as {
      id: string;
      lead_id: string | null;
      status: string;
      appointment_date: string | null;
      external_provider: string | null;
      external_booking_uid: string | null;
    } | null;
    if (!a) return false;
    // Only a confirmed booking counts. Pending requests, cancelled and archived rows never emit.
    if (a.status !== "confirmed") return false;

    const settings = await loadConversionSettings(db);
    if (!settings.capture_enabled) return false;

    const { first_touch } = await eventLeadSnapshot(db, a.lead_id);
    const nowIso = (params.now ?? new Date()).toISOString();
    const { error } = await db.from("conversion_events").upsert(
      {
        lead_id: a.lead_id ?? null,
        conversation_id: null,
        event_name: "meeting_booked",
        occurred_at: nowIso,
        source_table: "appointments",
        source_id: a.id,
        actor: params.actor ?? "system",
        stage_snapshot: null,
        outcome_snapshot: {
          appointment_id: a.id,
          appointment_date: a.appointment_date,
          status: a.status,
          external_provider: a.external_provider,
          external_booking_uid: a.external_booking_uid,
        },
        attribution_snapshot: first_touch,
        dedupe_key: bookingDedupeKey(a.id),
        meta_event_name: mapMetaEventName("meeting_booked", settings.event_mapping),
        send_status: "pending",
      } as never,
      { onConflict: "space_id,dedupe_key", ignoreDuplicates: true },
    );
    return !error;
  } catch (e) {
    console.error("Conversion event meeting_booked skipped:", redactError(e));
    return false;
  }
}

/**
 * Mark the internal booking conversion as cancelled. Nothing is sent to Meta: if the event was
 * already sent it stays "sent" with cancelled_at set (reporting excludes it); if it is still
 * pending/dry-run it becomes skipped_cancelled so the worker never sends it.
 */
export async function recordBookingCancelled(params: {
  db: Db;
  appointmentId?: string | null;
  externalBookingUid?: string | null;
  reason?: string | null;
  now?: Date;
}): Promise<void> {
  try {
    const { db } = params;
    let appointmentId = params.appointmentId ?? null;
    if (!appointmentId && params.externalBookingUid) {
      const { data } = await db
        .from("appointments")
        .select("id")
        .eq("external_booking_uid", params.externalBookingUid)
        .limit(1)
        .maybeSingle();
      appointmentId = (data as { id?: string } | null)?.id ?? null;
    }
    if (!appointmentId) return;
    const nowIso = (params.now ?? new Date()).toISOString();
    const { data: rows } = await db
      .from("conversion_events")
      .select("id, send_status")
      .eq("source_table", "appointments")
      .eq("source_id", appointmentId)
      .eq("event_name", "meeting_booked")
      .is("cancelled_at", null);
    for (const row of (rows ?? []) as Array<{ id: string; send_status: string }>) {
      const patch: Record<string, unknown> = {
        cancelled_at: nowIso,
        cancelled_reason: params.reason ?? "cancelled",
      };
      if (row.send_status === "pending" || row.send_status === "dry_run")
        patch.send_status = "skipped_cancelled";
      await db
        .from("conversion_events")
        .update(patch as never)
        .eq("id", row.id);
    }
  } catch (e) {
    console.error("Conversion cancellation update skipped:", redactError(e));
  }
}

export interface ProcessConversionsResult {
  spaces: number;
  processed: number;
  sent: number;
  dry_run: number;
  skipped: number;
  failed: number;
  dead_letter: number;
}

/** Send one event through the Meta Conversions API for Business Messaging. */
async function sendToMeta(params: {
  datasetId: string;
  token: string;
  payload: Record<string, unknown>;
  testEventCode?: string | null;
  fetchImpl: typeof fetch;
}): Promise<{ ok: boolean; error?: string }> {
  const body: Record<string, unknown> = { data: [params.payload] };
  if (params.testEventCode) body.test_event_code = params.testEventCode;
  try {
    const res = await params.fetchImpl(
      `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(params.datasetId)}/events`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.token}`,
        },
        body: JSON.stringify(body),
        signal:
          typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
            ? AbortSignal.timeout(10_000)
            : undefined,
      },
    );
    if (res.ok) return { ok: true };
    const text = await res.text().catch(() => "");
    return { ok: false, error: `Meta answered ${res.status}: ${text}` };
  } catch (e) {
    return { ok: false, error: (e as Error)?.message ?? "network_error" };
  }
}

/**
 * Worker: process pending conversion_events one by one for retry isolation. Respects per-Space
 * dry_run / send_enabled. Missing ctwa_clid and events older than 7 days are skipped, not retried.
 */
export async function processConversionEvents(
  opts: {
    now?: Date;
    limit?: number;
    fetchImpl?: typeof fetch;
    /** Force dry-run even when live sending is enabled (used by the UI test action). */
    forceDryRun?: boolean;
  } = {},
): Promise<ProcessConversionsResult> {
  const out: ProcessConversionsResult = {
    spaces: 0,
    processed: 0,
    sent: 0,
    dry_run: 0,
    skipped: 0,
    failed: 0,
    dead_letter: 0,
  };
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
  const fetchImpl = opts.fetchImpl ?? fetch;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { makeScopedClient } = await import("@/lib/space-context.server");

  // Discover spaces that configured conversion tracking. Events never exist for others.
  const raw: Db = supabaseAdmin;
  const { data: cfgRows } = await raw
    .from("space_conversion_settings")
    .select("space_id")
    .limit(500);
  for (const cfg of (cfgRows ?? []) as Array<{ space_id: string }>) {
    out.spaces++;
    const db = makeScopedClient(supabaseAdmin, cfg.space_id);
    const settings = await loadConversionSettings(db);
    if (!settings.capture_enabled) continue;
    // Nothing to do when live sending is off and dry-run also records nothing new.
    if (!settings.send_enabled && !settings.dry_run) continue;

    const { data: events } = await db
      .from("conversion_events")
      .select("*")
      .eq("send_status", "pending")
      .order("occurred_at", { ascending: true })
      .limit(limit);
    const due = ((events ?? []) as Array<Record<string, any>>).filter(
      (e) => !e.next_attempt_at || Date.parse(e.next_attempt_at) <= nowMs,
    );

    for (const ev of due) {
      out.processed++;
      try {
        const { data: lead } = ev.lead_id
          ? await db
              .from("leads")
              .select("phone_number, custom_values")
              .eq("id", ev.lead_id)
              .maybeSingle()
          : { data: null };
        const l = lead as {
          phone_number?: string | null;
          custom_values?: Record<string, unknown> | null;
        } | null;
        const email =
          typeof l?.custom_values?.["email"] === "string" ? String(l.custom_values["email"]) : null;
        const attribution = (ev.attribution_snapshot ?? null) as AttributionTouch | null;

        const effective: ConversionSettingsRow = opts.forceDryRun
          ? { ...settings, send_enabled: false, dry_run: true }
          : settings;
        const built = await buildMetaPayload(
          {
            event_name: String(ev.event_name),
            occurred_at: String(ev.occurred_at),
            event_id: ev.event_id ? String(ev.event_id) : null,
            ctwa_clid: attribution?.ctwa_clid ?? null,
            attribution,
          },
          effective,
          { phone: l?.phone_number ?? null, email },
          now,
        );

        if (built.action === "skip") {
          const reason = built.reason ?? "skipped";
          if (reason === "expired_too_old") {
            await db
              .from("conversion_events")
              .update({ send_status: "skipped_expired", last_error: reason } as never)
              .eq("id", ev.id);
            out.skipped++;
          } else if (reason === "skipped_no_ctwa_clid") {
            await db
              .from("conversion_events")
              .update({ send_status: "skipped_no_ctwa_clid", last_error: reason } as never)
              .eq("id", ev.id);
            out.skipped++;
          } else if (
            reason === "missing_dataset_id" ||
            reason === "missing_waba_id" ||
            reason === "missing_page_id"
          ) {
            // Configuration is incomplete: keep pending, back off, surface the missing setting.
            await db
              .from("conversion_events")
              .update({
                last_error: reason,
                next_attempt_at: new Date(nowMs + CONFIG_RETRY_MS).toISOString(),
              } as never)
              .eq("id", ev.id);
            out.skipped++;
          } else {
            await db
              .from("conversion_events")
              .update({
                send_status: "failed",
                last_error: reason,
                attempts: Number(ev.attempts ?? 0) + 1,
              } as never)
              .eq("id", ev.id);
            out.failed++;
          }
          continue;
        }

        if (built.action === "dry_run" || opts.forceDryRun) {
          await db
            .from("conversion_events")
            .update({ send_status: "dry_run", last_error: null, next_attempt_at: null } as never)
            .eq("id", ev.id);
          out.dry_run++;
          continue;
        }

        // Live send requires a token and dataset configured. Missing config backs off; no request is made.
        if (!settings.access_token || !built.dataset_id) {
          await db
            .from("conversion_events")
            .update({
              last_error: settings.access_token ? "missing_dataset_id" : "missing_access_token",
              next_attempt_at: new Date(nowMs + CONFIG_RETRY_MS).toISOString(),
            } as never)
            .eq("id", ev.id);
          out.skipped++;
          continue;
        }

        const sent = await sendToMeta({
          datasetId: built.dataset_id,
          token: settings.access_token,
          payload: built.payload ?? {},
          testEventCode: settings.test_event_code,
          fetchImpl,
        });
        const state = nextSendState({
          attempts: Number(ev.attempts ?? 0),
          maxAttempts: settings.max_attempts,
          ok: sent.ok,
          now: nowMs,
        });
        const patch: Record<string, unknown> = {
          send_status: state.send_status,
          attempts: state.attempts,
          next_attempt_at: state.next_attempt_at ?? null,
          sent_at: state.sent_at ?? null,
          last_error: sent.ok
            ? null
            : redactError(sent.error ?? "send_failed", [settings.access_token ?? ""]),
        };
        await db
          .from("conversion_events")
          .update(patch as never)
          .eq("id", ev.id);
        if (state.send_status === "sent") out.sent++;
        else if (state.send_status === "dead_letter") {
          out.failed++;
          out.dead_letter++;
        } else {
          out.failed++;
        }
      } catch (e) {
        out.failed++;
        try {
          const state = nextSendState({
            attempts: Number(ev.attempts ?? 0),
            maxAttempts: settings.max_attempts,
            ok: false,
            now: nowMs,
          });
          await db
            .from("conversion_events")
            .update({
              send_status: state.send_status,
              attempts: state.attempts,
              next_attempt_at: state.next_attempt_at ?? null,
              last_error: redactError(e, [settings.access_token ?? ""]),
            } as never)
            .eq("id", ev.id);
        } catch {
          // ignore: the event stays pending and will be retried
        }
      }
    }
  }
  return out;
}

export interface ConversionStatus {
  settings: ReturnType<typeof publicSettings>;
  counts: Record<string, number>;
  last_error: string | null;
  last_event_at: string | null;
  last_sent_at: string | null;
}

/** Status surface for the Space settings UI. Never returns the access token. */
export async function getConversionStatus(db: Db): Promise<ConversionStatus> {
  const settings = await loadConversionSettings(db);
  const counts: Record<string, number> = {};
  const { data } = await db
    .from("conversion_events")
    .select("send_status, last_error, occurred_at, sent_at")
    .order("occurred_at", { ascending: false })
    .limit(2000);
  let lastError: string | null = null;
  let lastEventAt: string | null = null;
  let lastSentAt: string | null = null;
  for (const row of (data ?? []) as Array<{
    send_status: string;
    last_error: string | null;
    occurred_at: string | null;
    sent_at: string | null;
  }>) {
    counts[row.send_status] = (counts[row.send_status] ?? 0) + 1;
    if (!lastError && row.last_error)
      lastError = redactError(row.last_error, [settings.access_token ?? ""]);
    if (!lastEventAt && row.occurred_at) lastEventAt = row.occurred_at;
    if (!lastSentAt && row.sent_at) lastSentAt = row.sent_at;
  }
  return {
    settings: publicSettings(settings),
    counts,
    last_error: lastError,
    last_event_at: lastEventAt,
    last_sent_at: lastSentAt,
  };
}

/** Save settings through a Space-scoped client. The token is only replaced when a new value is sent. */
export async function saveConversionSettings(
  db: Db,
  patch: {
    capture_enabled?: boolean;
    send_enabled?: boolean;
    dry_run?: boolean;
    dataset_id?: string | null;
    whatsapp_business_account_id?: string | null;
    page_id?: string | null;
    test_event_code?: string | null;
    event_mapping?: Record<string, string>;
    keyword_mapping?: KeywordMapping;
    hashed_fallback_enabled?: boolean;
    hashed_fallback_consent?: boolean;
    access_token?: string | null;
    max_attempts?: number;
  },
): Promise<{ ok: boolean; error: string | null }> {
  const fields: Record<string, unknown> = {};
  for (const k of [
    "capture_enabled",
    "send_enabled",
    "dry_run",
    "dataset_id",
    "whatsapp_business_account_id",
    "page_id",
    "test_event_code",
    "event_mapping",
    "keyword_mapping",
    "hashed_fallback_enabled",
    "hashed_fallback_consent",
    "max_attempts",
  ] as const) {
    if (patch[k] !== undefined) fields[k] = patch[k];
  }
  if (patch.access_token !== undefined)
    fields["access_token"] = patch.access_token ? String(patch.access_token).trim() : null;
  // Safety: hashed fallback needs both explicit opt-in and a consent flag.
  if (patch.hashed_fallback_enabled === true && patch.hashed_fallback_consent !== true) {
    const cur = await loadConversionSettings(db);
    if (!cur.hashed_fallback_consent)
      return { ok: false, error: "Hashed fallback needs a recorded consent basis." };
  }
  if (Object.keys(fields).length === 0) return { ok: true, error: null };
  const { error } = await db
    .from("space_conversion_settings")
    .upsert(fields as never, { onConflict: "space_id" });
  return { ok: !error, error: error ? redactError(error.message) : null };
}

/** Build the conversion report for a Space and date range (first-touch cohort). */
export async function getConversionReport(
  db: Db,
  range: { from?: string | null; to?: string | null },
): Promise<ConversionReport> {
  const [{ data: leads }, { data: events }, { data: appts }] = await Promise.all([
    db
      .from("leads")
      .select("id, created_at, first_touch")
      .order("created_at", { ascending: false })
      .limit(20000),
    db
      .from("conversion_events")
      .select(
        "event_name, lead_id, source_id, source_table, occurred_at, cancelled_at, attribution_snapshot",
      )
      .in("event_name", ["conversation_started", "lead_qualified", "meeting_booked"])
      .limit(50000),
    db.from("appointments").select("id, lead_id, status").limit(20000),
  ]);
  return computeConversionReport({
    leads: (leads ?? []) as never,
    events: (events ?? []) as never,
    appointments: (appts ?? []) as never,
    from: range.from ?? null,
    to: range.to ?? null,
  });
}

/** Dry-run preview: how many pending events would send/skip, without any network call or DB change. */
export async function previewConversionDryRun(
  db: Db,
  now = new Date(),
): Promise<{
  pending: number;
  would_send: number;
  would_skip: { expired_too_old: number; skipped_no_ctwa_clid: number; missing_config: number };
}> {
  const settings = await loadConversionSettings(db);
  const { data } = await db
    .from("conversion_events")
    .select("*")
    .eq("send_status", "pending")
    .limit(200);
  const out = {
    pending: (data ?? []).length,
    would_send: 0,
    would_skip: { expired_too_old: 0, skipped_no_ctwa_clid: 0, missing_config: 0 },
  };
  for (const ev of (data ?? []) as Array<Record<string, any>>) {
    const attribution = (ev.attribution_snapshot ?? null) as AttributionTouch | null;
    const built = await buildMetaPayload(
      {
        event_name: String(ev.event_name),
        occurred_at: String(ev.occurred_at),
        ctwa_clid: attribution?.ctwa_clid ?? null,
        attribution,
      },
      { ...settings, send_enabled: settings.send_enabled, dry_run: settings.dry_run },
      {},
      now,
    );
    if (built.action === "skip") {
      const r = built.reason ?? "";
      if (r === "expired_too_old") out.would_skip.expired_too_old++;
      else if (r === "skipped_no_ctwa_clid") out.would_skip.skipped_no_ctwa_clid++;
      else out.would_skip.missing_config++;
    } else {
      out.would_send++;
    }
  }
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
