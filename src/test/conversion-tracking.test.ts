/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import {
  bookingDedupeKey,
  buildMetaPayload,
  computeConversionReport,
  conversationStartedDedupeKey,
  conversionReportCsv,
  DEFAULT_CONVERSION_SETTINGS,
  earliestFirstTouch,
  isQualifiedStage,
  mapMetaEventName,
  matchKeyword,
  nextSendState,
  parseReferral,
  qualifiedDedupeKey,
  redactError,
  resolveAttribution,
  touchPatch,
  type AttributionTouch,
  type ConversionSettings,
  type ReportLead,
} from "@/lib/conversion-tracking";
import {
  captureInboundAttribution,
  emitConversationStarted,
  emitMeetingBooked,
  emitQualifiedForLead,
  recordBookingCancelled,
} from "@/lib/conversion-tracking.server";
import { makeScopedClient, TENANT_TABLES } from "@/lib/space-context.server";
import type { StageRow } from "@/lib/chat-booking";

/* ------------------------- tiny in-memory DB fake ------------------------- */

function makeFakeDb(seed: Record<string, Array<Record<string, unknown>>> = {}) {
  const tables: Record<string, Array<Record<string, any>>> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  let seq = 0;

  const from = (table: string) => {
    if (!tables[table]) tables[table] = [];
    let op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    let payload: any;
    let upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } | undefined;
    const filters: Array<[string, unknown]> = [];
    let limitN: number | null = null;

    const apply = () => {
      let rows = tables[table];
      for (const [k, v] of filters) rows = rows.filter((r) => (r[k] ?? null) === (v ?? null));
      if (op === "select")
        return { data: rows.slice(0, limitN ?? rows.length).map((r) => ({ ...r })), error: null };
      if (op === "insert") {
        const list = Array.isArray(payload) ? payload : [payload];
        for (const r of list) tables[table].push({ id: `id-${++seq}`, space_id: "space-A", ...r });
        return { data: null, error: null };
      }
      if (op === "upsert") {
        const list = Array.isArray(payload) ? payload : [payload];
        const conflict = (upsertOpts?.onConflict ?? "id").split(",");
        for (const r of list) {
          const row = { space_id: "space-A", ...r };
          const hit = tables[table].find((existing) =>
            conflict.every((c) => existing[c] === row[c]),
          );
          if (hit) {
            if (!upsertOpts?.ignoreDuplicates) Object.assign(hit, row);
          } else {
            tables[table].push({ id: `id-${++seq}`, ...row });
          }
        }
        return { data: null, error: null };
      }
      if (op === "update") {
        for (const r of rows) Object.assign(r, payload);
        return { data: null, error: null };
      }
      return { data: null, error: null };
    };

    const b: any = {
      select: () => b,
      eq: (k: string, v: unknown) => {
        filters.push([k, v]);
        return b;
      },
      is: (k: string, v: unknown) => {
        filters.push([k, v]);
        return b;
      },
      limit: (n: number) => {
        limitN = n;
        return b;
      },
      order: () => b,
      insert: (p: any) => {
        op = "insert";
        payload = p;
        return b;
      },
      upsert: (p: any, o: any) => {
        op = "upsert";
        payload = p;
        upsertOpts = o;
        return b;
      },
      update: (p: any) => {
        op = "update";
        payload = p;
        return b;
      },
      maybeSingle: () => Promise.resolve({ data: apply().data?.[0] ?? null, error: null }),
      single: () => Promise.resolve({ data: apply().data?.[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
        try {
          resolve(apply());
        } catch (e) {
          reject(e);
        }
      },
    };
    return b;
  };
  return { from, tables };
}

const STAGES: StageRow[] = [
  {
    stage_keys: ["NEW"],
    funnel_step: "created",
    stage_type: "open",
    position: 0,
    pipeline_id: "p",
  },
  {
    stage_keys: ["QUALIFIED"],
    funnel_step: "qualified",
    stage_type: "open",
    position: 1,
    pipeline_id: "p",
  },
  {
    stage_keys: ["BOOKED"],
    funnel_step: "appointment_scheduled",
    stage_type: "open",
    position: 2,
    pipeline_id: "p",
  },
  { stage_keys: ["LOST"], funnel_step: null, stage_type: "lost", position: 3, pipeline_id: "p" },
];

const NOW = new Date("2026-12-31T10:00:00.000Z");

function touch(overrides: Partial<AttributionTouch> = {}): AttributionTouch {
  return {
    channel: "whatsapp",
    source_method: "ctwa_referral",
    ctwa_clid: "clid-1",
    ad_id: "ad-1",
    source_type: "ad",
    source_url: "https://fb.example/ad",
    headline: "Study abroad",
    body: null,
    keyword: null,
    segment_label: null,
    campaign_label: null,
    raw_referral: null,
    first_seen_at: NOW.toISOString(),
    last_seen_at: NOW.toISOString(),
    ...overrides,
  };
}

describe("referral capture", () => {
  it("reads the referral fields from a WhatsApp message", () => {
    expect(
      parseReferral({
        ctwa_clid: "abc",
        source_id: "123",
        source_type: "ad",
        source_url: "https://x",
        headline: "Hi",
        body: "Body",
      }),
    ).toEqual({
      ctwa_clid: "abc",
      ad_id: "123",
      source_type: "ad",
      source_url: "https://x",
      headline: "Hi",
      body: "Body",
    });
  });
  it("returns null for missing or malformed referral values", () => {
    expect(parseReferral(null)).toBeNull();
    expect(parseReferral(undefined)).toBeNull();
    expect(parseReferral("ctwa_clid=abc")).toBeNull();
    expect(parseReferral([])).toBeNull();
    expect(parseReferral({})).toBeNull();
    expect(parseReferral({ headline: 42 })).toMatchObject({ headline: "42", ctwa_clid: null });
  });
  it("falls back to keyword when there is no referral", () => {
    const a = resolveAttribution({
      message: "CONSULTA-ESTUDANTE quero estudar",
      keywordMapping: { "CONSULTA-ESTUDANTE": "Students" },
      now: NOW,
    });
    expect(a.source_method).toBe("keyword");
    expect(a.keyword).toBe("CONSULTA-ESTUDANTE");
    expect(a.segment_label).toBe("Students");
    expect(a.ctwa_clid).toBeNull();
  });
  it("gives the referral precedence over a keyword", () => {
    const a = resolveAttribution({
      referral: { ctwa_clid: "c1", source_id: "ad9" },
      message: "CONSULTA-ESTUDANTE",
      keywordMapping: { "CONSULTA-ESTUDANTE": "Students" },
      now: NOW,
    });
    expect(a.source_method).toBe("ctwa_referral");
    expect(a.ctwa_clid).toBe("c1");
    expect(a.ad_id).toBe("ad9");
    expect(a.keyword).toBeNull();
  });
  it("keeps attribution unknown when nothing matches", () => {
    const a = resolveAttribution({
      message: "hello",
      keywordMapping: { CONSULTA: "General" },
      now: NOW,
    });
    expect(a.source_method).toBe("unknown");
    expect(parseReferral({ raw_extra: "drop me" })).toBeNull();
    expect(matchKeyword("hello", { CONSULTA: "General" })).toBeNull();
  });
  it("matches the longest keyword and supports segment/campaign objects", () => {
    const m = matchKeyword("consulta-pais now", {
      CONSULTA: "All",
      "CONSULTA-PAIS": { segment_label: "Country", campaign_label: "Camp" },
    });
    expect(m).toEqual({
      keyword: "CONSULTA-PAIS",
      segment_label: "Country",
      campaign_label: "Camp",
    });
  });
  it("keeps the first touch immutable and moves only the last touch", () => {
    const first = touch({
      first_seen_at: "2026-12-01T00:00:00.000Z",
      last_seen_at: "2026-12-01T00:00:00.000Z",
      ctwa_clid: "c1",
    });
    const later = touch({
      first_seen_at: "2026-12-20T00:00:00.000Z",
      last_seen_at: "2026-12-20T00:00:00.000Z",
      ctwa_clid: "c2",
    });
    const patch = touchPatch(
      { first_touch: first, last_touch: first, first_touch_at: first.first_seen_at },
      later,
    );
    expect(patch.first_touch).toBeUndefined();
    expect(patch.last_touch).toEqual(later);
    const initial = touchPatch(null, first);
    expect(initial.first_touch).toEqual(first);
    expect(
      touchPatch({ first_touch: first }, resolveAttribution({ message: "hi", now: NOW })),
    ).toEqual({});
    expect(earliestFirstTouch(later, first)).toEqual(first);
    expect(earliestFirstTouch(null, later)).toEqual(later);
  });
});

describe("capture into the database (defensive, idempotent)", () => {
  it("stores the touch, sets the first touch, and ignores a repeated message id", async () => {
    const db = makeFakeDb({ leads: [{ id: "lead-1", space_id: "space-A", first_touch: null }] });
    const r1 = await captureInboundAttribution({
      db,
      leadId: "lead-1",
      phone: "+258840000001",
      message: "hi",
      referral: { ctwa_clid: "clid-1", source_id: "ad-1", headline: "Ad" },
      sourceMessageId: "wamid-1",
      now: NOW,
    });
    expect(r1).toEqual({ captured: true, source_method: "ctwa_referral" });
    expect(db.tables["lead_attribution_touches"]).toHaveLength(1);
    expect(db.tables["leads"][0].first_touch).toMatchObject({ ctwa_clid: "clid-1", ad_id: "ad-1" });
    const r2 = await captureInboundAttribution({
      db,
      leadId: "lead-1",
      message: "hi",
      referral: { ctwa_clid: "clid-1" },
      sourceMessageId: "wamid-1",
      now: NOW,
    });
    expect(r2.captured).toBe(false);
    expect(db.tables["lead_attribution_touches"]).toHaveLength(1);
  });
  it("never overwrites a first touch, and does nothing when capture is disabled", async () => {
    const first = touch({ first_seen_at: "2026-12-01T00:00:00.000Z", ctwa_clid: "c1" });
    const db = makeFakeDb({
      leads: [
        {
          id: "lead-1",
          space_id: "space-A",
          first_touch: first,
          first_touch_at: first.first_seen_at,
        },
      ],
      space_conversion_settings: [
        {
          space_id: "space-A",
          keyword_mapping: { "CONSULTA-PAIS": "Country" },
          capture_enabled: true,
        },
      ],
    });
    expect(
      await captureInboundAttribution({ db, leadId: "lead-1", message: "CONSULTA-PAIS", now: NOW }),
    ).toEqual({ captured: true, source_method: "keyword" });
    expect(db.tables["leads"][0].first_touch).toEqual(first);

    const dbOff = makeFakeDb({
      leads: [{ id: "lead-1", space_id: "space-A", first_touch: null }],
      space_conversion_settings: [
        { space_id: "space-A", capture_enabled: false, dry_run: true, send_enabled: false },
      ],
    });
    const off = await captureInboundAttribution({
      db: dbOff,
      leadId: "lead-1",
      message: "x",
      referral: { ctwa_clid: "c" },
      now: NOW,
    });
    expect(off.captured).toBe(false);
    expect(dbOff.tables["lead_attribution_touches"] ?? []).toHaveLength(0);
  });
  it("does not throw when the database fails (message processing is never blocked)", async () => {
    const broken = {
      from: () => {
        throw new Error("db down");
      },
    };
    await expect(
      captureInboundAttribution({
        db: broken,
        leadId: "lead-1",
        message: "x",
        referral: { ctwa_clid: "c" },
      }),
    ).resolves.toEqual({ captured: false });
  });
});

describe("qualified stage dedupe", () => {
  it("recognises the Space-configured qualified-or-later step only", () => {
    expect(isQualifiedStage(STAGES, "NEW")).toBe(false);
    expect(isQualifiedStage(STAGES, "QUALIFIED")).toBe(true);
    expect(isQualifiedStage(STAGES, "BOOKED")).toBe(true);
    expect(isQualifiedStage(STAGES, "LOST")).toBe(false);
    expect(isQualifiedStage(STAGES, "UNKNOWN")).toBe(false);
    expect(isQualifiedStage([], "QUALIFIED")).toBe(true);
    expect(isQualifiedStage([], "NEW_LEAD")).toBe(false);
  });
  it("emits lead_qualified once even when the stage moves back and forth or is edited by hand", async () => {
    const db = makeFakeDb({
      leads: [
        { id: "lead-1", space_id: "space-A", qualification_status: "NEW", first_touch: touch() },
      ],
      pipeline_stages: STAGES.map((s) => ({ space_id: "space-A", ...s })),
    });
    expect(
      await emitQualifiedForLead({ db, leadId: "lead-1", stageKey: "NEW", actor: "manual" }),
    ).toBe(false);
    expect(
      await emitQualifiedForLead({ db, leadId: "lead-1", stageKey: "QUALIFIED", actor: "ai" }),
    ).toBe(true);
    expect(
      await emitQualifiedForLead({ db, leadId: "lead-1", stageKey: "QUALIFIED", actor: "manual" }),
    ).toBe(true);
    expect(
      await emitQualifiedForLead({ db, leadId: "lead-1", stageKey: "BOOKED", actor: "calcom" }),
    ).toBe(true);
    const events = db.tables["conversion_events"].filter((e) => e.event_name === "lead_qualified");
    expect(events).toHaveLength(1);
    expect(events[0].dedupe_key).toBe(qualifiedDedupeKey("lead-1"));
    expect(events[0].meta_event_name).toBe("QualifiedLead");
    expect(events[0].attribution_snapshot).toMatchObject({ ctwa_clid: "clid-1" });
  });
});

describe("conversation_started (the funnel top)", () => {
  it("emits once per lead from the inbound path, snapshotting the first touch", async () => {
    const db = makeFakeDb({
      leads: [{ id: "lead-1", space_id: "space-A", first_touch: touch() }],
    });
    expect(
      await emitConversationStarted({ db, leadId: "lead-1", conversationId: "conv-1", now: NOW }),
    ).toBe(true);
    // A second inbound message must not create a second event.
    expect(
      await emitConversationStarted({ db, leadId: "lead-1", conversationId: "conv-1", now: NOW }),
    ).toBe(true);
    const events = db.tables["conversion_events"].filter(
      (e) => e.event_name === "conversation_started",
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      dedupe_key: conversationStartedDedupeKey("lead-1"),
      meta_event_name: "LeadSubmitted",
      source_table: "leads",
      source_id: "lead-1",
      conversation_id: "conv-1",
      actor: "whatsapp",
    });
    expect(events[0].attribution_snapshot).toMatchObject({ ctwa_clid: "clid-1" });
  });
  it("does nothing when capture is disabled or the lead is unknown", async () => {
    const dbOff = makeFakeDb({
      leads: [{ id: "lead-1", space_id: "space-A", first_touch: null }],
      space_conversion_settings: [
        { space_id: "space-A", capture_enabled: false, dry_run: true, send_enabled: false },
      ],
    });
    expect(await emitConversationStarted({ db: dbOff, leadId: "lead-1", now: NOW })).toBe(false);
    expect((dbOff.tables["conversion_events"] ?? []).length).toBe(0);
    const dbNoLead = makeFakeDb({ leads: [] });
    expect(await emitConversationStarted({ db: dbNoLead, leadId: "lead-9", now: NOW })).toBe(false);
  });
});

describe("booking dedupe across Cal.com and in-chat", () => {
  it("emits meeting_booked once per appointment, even for duplicates and reschedules", async () => {
    const db = makeFakeDb({
      appointments: [
        {
          id: "appt-1",
          space_id: "space-A",
          lead_id: "lead-1",
          status: "confirmed",
          external_booking_uid: "cal-1",
        },
      ],
      leads: [{ id: "lead-1", space_id: "space-A", first_touch: touch() }],
    });
    await emitMeetingBooked({ db, appointmentId: "appt-1", actor: "ai" });
    // Cal.com webhook for the same row (assistant booking or reschedule attached to the same row).
    await emitMeetingBooked({ db, appointmentId: "appt-1", actor: "calcom" });
    const events = db.tables["conversion_events"];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event_name: "meeting_booked",
      dedupe_key: bookingDedupeKey("appt-1"),
      meta_event_name: "OrderCreated",
      source_table: "appointments",
      source_id: "appt-1",
    });
  });
  it("never emits for a cancelled or archived appointment", async () => {
    const db = makeFakeDb({
      appointments: [
        { id: "a1", space_id: "space-A", lead_id: "lead-1", status: "cancelled" },
        { id: "a2", space_id: "space-A", lead_id: "lead-1", status: "archived" },
      ],
      leads: [{ id: "lead-1", space_id: "space-A", first_touch: touch() }],
    });
    await emitMeetingBooked({ db, appointmentId: "a1" });
    await emitMeetingBooked({ db, appointmentId: "a2" });
    // pending appointments are not booked either
    db.tables["appointments"].push({
      id: "a3",
      space_id: "space-A",
      lead_id: "lead-1",
      status: "pending",
    });
    await emitMeetingBooked({ db, appointmentId: "a3" });
    expect(db.tables["conversion_events"] ?? []).toHaveLength(0);
  });
  it("marks the internal event cancelled and skips an unsent event", async () => {
    const db = makeFakeDb({
      appointments: [{ id: "appt-1", space_id: "space-A", lead_id: "lead-1", status: "confirmed" }],
      leads: [{ id: "lead-1", space_id: "space-A", first_touch: touch() }],
    });
    await emitMeetingBooked({ db, appointmentId: "appt-1" });
    db.tables["appointments"][0].status = "cancelled";
    await recordBookingCancelled({
      db,
      appointmentId: "appt-1",
      reason: "cancelled_in_app",
      now: NOW,
    });
    const ev = db.tables["conversion_events"][0];
    expect(ev.send_status).toBe("skipped_cancelled");
    expect(ev.cancelled_at).toBeTruthy();
  });
});

describe("Meta payload", () => {
  const base: ConversionSettings = {
    ...DEFAULT_CONVERSION_SETTINGS,
    dataset_id: "ds-1",
    whatsapp_business_account_id: "waba-1",
  };
  const event = {
    event_name: "lead_qualified",
    occurred_at: NOW.toISOString(),
    ctwa_clid: "clid-1",
  };

  it("maps qualified to QualifiedLead and booked to OrderCreated", async () => {
    expect(mapMetaEventName("conversation_started", {})).toBe("LeadSubmitted");
    expect(mapMetaEventName("lead_qualified", {})).toBe("QualifiedLead");
    expect(mapMetaEventName("meeting_booked", {})).toBe("OrderCreated");
    const q = await buildMetaPayload(
      { ...event, event_id: "11111111-2222-3333-4444-555555555555" },
      base,
      {},
      NOW,
    );
    expect(q.action).toBe("dry_run");
    expect(q.payload).toMatchObject({
      event_name: "QualifiedLead",
      action_source: "business_messaging",
      messaging_channel: "whatsapp",
      event_time: Math.floor(NOW.getTime() / 1000),
      event_id: "11111111-2222-3333-4444-555555555555",
      user_data: { whatsapp_business_account_id: "waba-1", ctwa_clid: "clid-1" },
    });
    const b = await buildMetaPayload({ ...event, event_name: "meeting_booked" }, base, {}, NOW);
    expect(b.payload).toMatchObject({ event_name: "OrderCreated" });
    // Test code is carried for the request, not inside the data item.
    const t = await buildMetaPayload(event, { ...base, test_event_code: "TEST1" }, {}, NOW);
    expect((t.payload as Record<string, unknown>).test_event_code).toBeUndefined();
    expect(t.test_event_code).toBe("TEST1");
  });

  it("sends only when send_enabled is on and dry_run is off", async () => {
    const live = await buildMetaPayload(
      event,
      { ...base, send_enabled: true, dry_run: false },
      {},
      NOW,
    );
    expect(live.action).toBe("send");
    expect(
      (await buildMetaPayload(event, { ...base, send_enabled: false, dry_run: false }, {}, NOW))
        .action,
    ).toBe("dry_run");
    expect(
      (await buildMetaPayload(event, { ...base, send_enabled: true, dry_run: true }, {}, NOW))
        .action,
    ).toBe("dry_run");
  });

  it("skips an event without ctwa_clid by default (hashed fallback disabled)", async () => {
    const r = await buildMetaPayload(
      { event_name: "meeting_booked", occurred_at: NOW.toISOString() },
      base,
      { phone: "+258840000001", email: "Ana@Example.com" },
      NOW,
    );
    expect(r).toEqual({ action: "skip", reason: "skipped_no_ctwa_clid" });
  });

  it("hashes phone and email only when fallback and consent are both enabled", async () => {
    const settings = {
      ...base,
      hashed_fallback_enabled: true,
      hashed_fallback_consent: true,
      page_id: "page-1",
    };
    const r = await buildMetaPayload(
      { event_name: "lead_qualified", occurred_at: NOW.toISOString() },
      settings,
      { phone: "+258 84 000 0001", email: "Ana@Example.com" },
      NOW,
    );
    expect(r.action).toBe("dry_run");
    const ud = (r.payload as { user_data: Record<string, string> }).user_data;
    expect(ud.ctwa_clid).toBeUndefined();
    expect(ud.page_id).toBe("page-1");
    expect(ud.ph).toMatch(/^[0-9a-f]{64}$/);
    expect(ud.em).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(r.payload)).not.toContain("Ana@Example.com");
    expect(JSON.stringify(r.payload)).not.toContain("258840000001");
    const noConsent = await buildMetaPayload(
      { event_name: "lead_qualified", occurred_at: NOW.toISOString() },
      { ...settings, hashed_fallback_consent: false },
      { phone: "+258840000001" },
      NOW,
    );
    expect(noConsent).toEqual({ action: "skip", reason: "skipped_no_ctwa_clid" });
  });

  it("skips an event older than Meta's 7-day limit", async () => {
    const old = new Date(NOW.getTime() - 8 * 86400_000).toISOString();
    const r = await buildMetaPayload({ ...event, occurred_at: old }, base, {}, NOW);
    expect(r).toEqual({ action: "skip", reason: "expired_too_old" });
  });

  it("skips when dataset or WABA is missing", async () => {
    expect(await buildMetaPayload(event, { ...base, dataset_id: null }, {}, NOW)).toMatchObject({
      action: "skip",
      reason: "missing_dataset_id",
    });
    expect(
      await buildMetaPayload(event, { ...base, whatsapp_business_account_id: null }, {}, NOW),
    ).toMatchObject({ action: "skip", reason: "missing_waba_id" });
  });
});

describe("retry, dead-letter and redaction", () => {
  it("backs off, then dead-letters after the bounded attempts", () => {
    const first = nextSendState({ attempts: 0, maxAttempts: 3, ok: false, now: NOW.getTime() });
    expect(first).toMatchObject({ send_status: "pending", attempts: 1 });
    expect(first.next_attempt_at).toBe(new Date(NOW.getTime() + 60_000).toISOString());
    const done = nextSendState({ attempts: 2, maxAttempts: 3, ok: false, now: NOW.getTime() });
    expect(done).toMatchObject({ send_status: "dead_letter", attempts: 3 });
    const sent = nextSendState({ attempts: 0, maxAttempts: 3, ok: true, now: NOW.getTime() });
    expect(sent).toMatchObject({ send_status: "sent", sent_at: NOW.toISOString() });
  });
  it("redacts tokens, email, phone and ctwa-like secrets from errors", () => {
    const secret = "EAAB-super-secret-token-value-123456789";
    const out = redactError(
      `Failed for Ana@Example.com +258840000001 ${secret} access_token=${secret}`,
      [secret],
    );
    expect(out).not.toContain(secret);
    expect(out).not.toContain("Ana@Example.com");
    expect(out).not.toContain("258840000001");
    expect(out).toContain("[redacted]");
  });
});

describe("first-touch cohort reporting", () => {
  const ads: AttributionTouch = touch({
    ad_id: "ad-1",
    ctwa_clid: "c1",
    first_seen_at: "2026-12-05T00:00:00.000Z",
  });
  const kw: AttributionTouch = touch({
    source_method: "keyword",
    ctwa_clid: null,
    ad_id: null,
    keyword: "CONSULTA-ESTUDANTE",
    segment_label: "Students",
    first_seen_at: "2026-12-06T00:00:00.000Z",
  });
  const leads: ReportLead[] = [
    { id: "l1", created_at: "2026-12-05T00:00:00.000Z", first_touch: ads },
    { id: "l2", created_at: "2026-12-06T00:00:00.000Z", first_touch: kw },
    { id: "l3", created_at: "2026-12-07T00:00:00.000Z", first_touch: ads },
    { id: "l4", created_at: "2026-12-08T00:00:00.000Z", first_touch: null },
    { id: "l5", created_at: "2026-11-01T00:00:00.000Z", first_touch: ads }, // outside the range
  ];
  const events = [
    {
      event_name: "conversation_started",
      lead_id: "l1",
      source_id: "l1",
      source_table: "leads",
      occurred_at: "2026-12-05T00:05:00.000Z",
      cancelled_at: null,
      attribution_snapshot: ads,
    },
    {
      event_name: "conversation_started",
      lead_id: "l3",
      source_id: "l3",
      source_table: "leads",
      occurred_at: "2026-12-07T00:05:00.000Z",
      cancelled_at: null,
      attribution_snapshot: ads,
    },
    {
      // l5 is outside the cohort: its conversation must not be counted.
      event_name: "conversation_started",
      lead_id: "l5",
      source_id: "l5",
      source_table: "leads",
      occurred_at: "2026-11-01T00:05:00.000Z",
      cancelled_at: null,
      attribution_snapshot: ads,
    },
    {
      event_name: "lead_qualified",
      lead_id: "l1",
      source_id: "l1",
      source_table: "leads",
      occurred_at: "2026-12-10T00:00:00.000Z",
      cancelled_at: null,
      attribution_snapshot: ads,
    },
    {
      event_name: "lead_qualified",
      lead_id: "l3",
      source_id: "l3",
      source_table: "leads",
      occurred_at: "2026-12-10T00:00:00.000Z",
      cancelled_at: null,
      attribution_snapshot: ads,
    },
    {
      event_name: "meeting_booked",
      lead_id: "l1",
      source_id: "a1",
      source_table: "appointments",
      occurred_at: "2026-12-11T00:00:00.000Z",
      cancelled_at: null,
      attribution_snapshot: ads,
    },
    {
      event_name: "meeting_booked",
      lead_id: "l2",
      source_id: "a2",
      source_table: "appointments",
      occurred_at: "2026-12-11T00:00:00.000Z",
      cancelled_at: null,
      attribution_snapshot: kw,
    },
    {
      event_name: "meeting_booked",
      lead_id: "l3",
      source_id: "a3",
      source_table: "appointments",
      occurred_at: "2026-12-11T00:00:00.000Z",
      cancelled_at: null,
      attribution_snapshot: ads,
    },
    {
      event_name: "meeting_booked",
      lead_id: "l4",
      source_id: "a4",
      source_table: "appointments",
      occurred_at: "2026-12-11T00:00:00.000Z",
      cancelled_at: null,
      attribution_snapshot: null,
    },
  ];
  const appointments = [
    { id: "a1", lead_id: "l1", status: "confirmed" },
    { id: "a2", lead_id: "l2", status: "cancelled" }, // cancelled booking does not count
    { id: "a3", lead_id: "l3", status: "archived" }, // archived booking does not count
    { id: "a4", lead_id: "l4", status: "confirmed" },
  ];
  const report = computeConversionReport({
    leads,
    events,
    appointments,
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-31T23:59:59.999Z",
  });

  it("computes cohort totals with unknown attribution separate", () => {
    // Totals include every lead in the cohort (unknown attribution included); unknown is also shown apart.
    expect(report.totals).toMatchObject({
      leads: 4,
      conversations: 2,
      attributed: 3,
      unknown: 1,
      qualified: 2,
      booked: 2,
    });
    expect(report.totals.qualified_rate).toBeCloseTo(2 / 3);
    expect(report.totals.booked_rate).toBeCloseTo(2 / 2);
    expect(report.unknown).toEqual({ leads: 1, qualified: 0, booked: 1 });
  });
  it("groups by ad_id / keyword with canonical rates", () => {
    const ad = report.rows.find((r) => r.ad_id === "ad-1")!;
    expect(ad).toMatchObject({ source_method: "ctwa_referral", leads: 2, qualified: 2, booked: 1 });
    expect(ad.qualified_rate).toBe(1);
    expect(ad.booked_rate).toBe(0.5);
    const keyword = report.rows.find((r) => r.keyword === "CONSULTA-ESTUDANTE")!;
    expect(keyword).toMatchObject({
      source_method: "keyword",
      segment_label: "Students",
      leads: 1,
      qualified: 0,
      booked: 0,
    });
    expect(keyword.qualified_rate).toBe(0);
    expect(keyword.booked_rate).toBeNull();
  });
  it("exports a CSV without personal identifiers", () => {
    const csv = conversionReportCsv(report);
    expect(csv.split("\n")[0]).toContain("qualified_rate");
    expect(csv).toContain("ad:ad-1");
    expect(csv).toContain("unknown");
    expect(csv).not.toContain("clid-1");
    expect(csv).not.toContain("+258");
  });
});

describe("tenant isolation for the new tables", () => {
  it("scopes reads/writes and injects space_id for touches, events and settings", () => {
    for (const t of [
      "lead_attribution_touches",
      "conversion_events",
      "space_conversion_settings",
    ]) {
      expect(TENANT_TABLES.has(t)).toBe(true);
    }
    const calls: unknown[][] = [];
    const builder = () => {
      const b: Record<string, (...a: unknown[]) => unknown> = {};
      for (const m of ["select", "update", "delete", "insert", "upsert", "eq"])
        b[m] = (...a: unknown[]) => {
          calls.push([m, ...a]);
          return b;
        };
      return b;
    };
    const db = makeScopedClient({ from: () => builder() }, "space-A");
    db.from("conversion_events").select("*").eq("event_name", "lead_qualified");
    db.from("conversion_events").insert({ event_name: "meeting_booked", space_id: "space-B" });
    db.from("space_conversion_settings").upsert(
      { send_enabled: false },
      { onConflict: "space_id" },
    );
    expect(calls).toEqual([
      ["select", "*"],
      ["eq", "space_id", "space-A"],
      ["eq", "event_name", "lead_qualified"],
      ["insert", { event_name: "meeting_booked", space_id: "space-A" }],
      ["upsert", { send_enabled: false, space_id: "space-A" }, { onConflict: "space_id" }],
    ]);
  });
});
