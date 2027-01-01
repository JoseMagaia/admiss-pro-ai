import { describe, expect, it } from "vitest";
import {
  computeFunnel, dayBounds, eventForLog, fieldDisplay, outcomesDue, queueStageKeys, queuesForRole, recordInQueue, slaState,
  stageForKey, taxLabel, DEFAULT_QUEUES, type SpaceConfig, type StageDef,
} from "../lib/space/config";
import { translate } from "../lib/space/i18n";
import { CLINIC, EDUCATION, type Blueprint } from "../lib/space/blueprints";
import { makeScopedClient, TENANT_TABLES } from "../lib/space-context.server";

function cfgFrom(bp: Blueprint, locale = bp.locale): SpaceConfig {
  const stages: StageDef[] = bp.stages.map((s, i) => ({
    id: `s${i}`, pipelineId: "p", pipelineName: bp.pipelineName, label: s.label, labels: s.labels, keys: s.keys,
    type: s.type, slaHours: s.slaHours, funnelStep: s.funnelStep, position: i,
  }));
  return {
    spaceId: bp.code, spaceName: bp.code, blueprint: bp.code, locale, timezone: bp.timezone, currency: bp.currency,
    terminology: bp.terminology, rules: bp.rules, stages,
    fields: bp.fields.map((f, i) => ({
      code: f.code, labels: f.labels, type: f.type, group: f.group, groupLabels: f.groupLabels, taxonomy: f.taxonomy ?? null,
      sourceColumn: f.sourceColumn ?? null, required: !!f.required, showInList: !!f.showInList, showInCard: !!f.showInCard,
      showInWorkspace: true, reportable: !!f.reportable, position: i,
    })),
    taxonomies: bp.taxonomies.map((t, i) => ({ taxonomy: t.taxonomy, code: t.code, labels: t.labels, meta: t.meta ?? {}, position: i })),
    team: [], role: "admin", isSuperAdmin: false, userId: "u1",
  };
}
const edu = cfgFrom(EDUCATION, "pt");
const clinic = cfgFrom(CLINIC);
const H = 3600_000;
const now = Date.parse("2026-12-29T12:00:00Z");
const ago = (h: number) => new Date(now - h * H).toISOString();
const queue = (code: string) => DEFAULT_QUEUES.find((q) => q.code === code)!;

describe("i18n + Space terminology", () => {
  it("renders the same key with each Space's own word and language", () => {
    expect(translate("pt", edu.terminology["pt"], "queue.unassigned")).toBe("Candidatos sem responsável");
    expect(translate("es", clinic.terminology["es"], "queue.unassigned")).toBe("Pacientes sin responsable");
    expect(translate("es", clinic.terminology["es"], "queue.appointments_today")).toBe("Citas de hoy");
  });
  it("falls back to default terms and never leaks another Space's words", () => {
    expect(translate("en", undefined, "queue.unassigned")).toBe("Unassigned leads");
    const all = ["queue.unassigned", "ev.record_created", "out.blocked", "kpi.created"].map((k) => translate("es", clinic.terminology["es"], k)).join(" ");
    expect(all.toLowerCase()).not.toMatch(/candidat|applicant|admiss|consulta\b/);
  });
  it("labels picklist codes for people, in the Space language", () => {
    expect(taxLabel(edu, "appointment_outcome", "ready_to_pay")).toBe("Pronto a pagar");
    expect(taxLabel(clinic, "appointment_outcome", "treatment_accepted")).toBe("Tratamiento aceptado");
    expect(taxLabel(clinic, "call_disposition", "some_new_code")).toBe("Some new code");
  });
});

describe("custom fields", () => {
  it("prefers the structured value and keeps the original text when unmapped", () => {
    const f = edu.fields.find((x) => x.code === "contact_type")!;
    expect(fieldDisplay(edu, f, { student_or_parent: "estudante", custom_values: { contact_type: "student" } })).toBe("Estudante");
    expect(fieldDisplay(edu, f, { student_or_parent: "tio do aluno", custom_values: {} })).toBe("tio do aluno");
  });
  it("formats money in the Space currency", () => {
    const f = clinic.fields.find((x) => x.code === "quote_amount")!;
    expect(fieldDisplay(clinic, f, { custom_values: { quote_amount: 1200 } })).toMatch(/1\.?200\s?€/);
  });
});

describe("SLA and queue rules", () => {
  it("flags at-risk at 75% of the stage target and breached at 100%", () => {
    const st = stageForKey(edu.stages, "BOOKING_REQUEST_CREATED");
    expect(slaState(st, ago(10), now)).toBe("ok");
    expect(slaState(st, ago(19), now)).toBe("at_risk");
    expect(slaState(st, ago(30), now)).toBe("breached");
    expect(slaState(stageForKey(edu.stages, "ONBOARDING"), ago(999), now)).toBe("none");
  });
  it("maps the same generic queue to each Space's own stages", () => {
    expect(queueStageKeys(queue("calls_due"), edu.stages)).toEqual(["BOOKING_REQUEST_CREATED"]);
    expect(queueStageKeys(queue("calls_due"), clinic.stages)).toEqual(["to_book"]);
    expect(queueStageKeys(queue("payment_pending"), clinic.stages)).toEqual(["quote_sent"]);
  });
  it("applies owner, due date, SLA and stale rules", () => {
    const ctx = { stages: clinic.stages, userId: "u1", now, endOfToday: now + 6 * H, staleDays: 5 };
    const r = { stageKey: "to_book", ownerId: "u1", nextActionAt: ago(1), stageEnteredAt: ago(30) };
    expect(recordInQueue(queue("my_actions"), r, ctx)).toBe(true);
    expect(recordInQueue(queue("my_actions"), { ...r, ownerId: "u2" }, ctx)).toBe(false);
    expect(recordInQueue(queue("sla"), r, ctx)).toBe(true);
    expect(recordInQueue(queue("sla"), { ...r, stageEnteredAt: ago(2) }, ctx)).toBe(false);
    expect(recordInQueue(queue("unassigned"), { ...r, ownerId: null }, ctx)).toBe(true);
    expect(recordInQueue(queue("unassigned"), { ...r, ownerId: null, stageKey: "enquiry" }, ctx)).toBe(false);
    expect(recordInQueue(queue("stale_late"), { ...r, stageKey: "quote_sent", stageEnteredAt: ago(24 * 6) }, ctx)).toBe(true);
    expect(recordInQueue(queue("stale_late"), { ...r, stageKey: "quote_sent", stageEnteredAt: ago(24) }, ctx)).toBe(false);
  });
  it("shows manager queues only to managers", () => {
    expect(queuesForRole("agent", {}).map((q) => q.code)).not.toContain("unassigned");
    expect(queuesForRole("admin", {}).map((q) => q.code)).toContain("unassigned");
    expect(queuesForRole("admin", { hiddenQueues: ["sla"] }).map((q) => q.code)).not.toContain("sla");
    expect(queuesForRole(null, {})).toEqual([]);
  });
});

describe("outcomes due", () => {
  const appts = [
    { id: "a1", lead_id: "l1", appointment_date: ago(26), status: "confirmed" },
    { id: "a2", lead_id: "l2", appointment_date: ago(50), status: "completed" },
    { id: "a3", lead_id: "l3", appointment_date: ago(50), status: "cancelled" },
    { id: "a4", lead_id: "l4", appointment_date: new Date(now + 2 * H).toISOString(), status: "confirmed" },
    { id: "a5", lead_id: "l5", appointment_date: ago(80), status: "pending" },
  ];
  it("lists past appointments without an outcome, skipping cancelled and future ones", () => {
    const outcomes = [
      { appointment_id: "a2", lead_id: "l2", created_at: ago(40) },
      { appointment_id: null, lead_id: "l5", created_at: ago(70) },
    ];
    expect(outcomesDue(appts, outcomes, now).map((a) => a.id)).toEqual(["a1"]);
  });
  it("does not count an outcome recorded before the appointment", () => {
    expect(outcomesDue(appts, [{ appointment_id: null, lead_id: "l1", created_at: ago(100) }], now).map((a) => a.id)).toContain("a1");
  });
});

describe("funnel", () => {
  const recs = [
    { id: "1", stageKey: "enquiry" }, { id: "2", stageKey: "to_book" }, { id: "3", stageKey: "booked" },
    { id: "4", stageKey: "in_treatment" }, { id: "5", stageKey: "not_proceeding" }, { id: "6", stageKey: "triage" },
  ];
  const f = computeFunnel(recs, clinic);
  it("counts records at a step or further, with lost apart, and every number is a list of records", () => {
    const by = Object.fromEntries(f.steps.map((s) => [s.step, s.ids]));
    expect(by["created"]).toHaveLength(6);
    expect(by["engaged"]).toEqual(["2", "3", "4", "6"]);
    expect(by["appointment_pending"]).toEqual(["2", "3", "4"]);
    expect(by["won"]).toEqual(["4"]);
    expect(f.lostIds).toEqual(["5"]);
  });
  it("labels steps with the Space's own stage names and computes step-to-step conversion", () => {
    const pending = f.steps.find((s) => s.step === "appointment_pending")!;
    expect(pending.label).toBe("Cita por reservar");
    const qualified = f.steps.find((s) => s.step === "qualified")!;
    expect(pending.conversion).toBe(pending.ids.length / qualified.ids.length);
    expect(computeFunnel([{ id: "x", stageKey: "BOOKING_REQUEST_CREATED" }], edu).steps.find((s) => s.step === "appointment_pending")!.label).toBe("Marcação pendente");
  });
});

describe("activity logging", () => {
  it("writes a completed call only when the Space marks the result as a contact", () => {
    const d = (code: string) => clinic.taxonomies.find((t) => t.taxonomy === "call_disposition" && t.code === code)!;
    expect(eventForLog("call", d("answered"))).toBe("call_completed");
    expect(eventForLog("call", d("no_answer"))).toBe("call_attempted");
    expect(eventForLog("note", null)).toBe("note_added");
    expect(eventForLog("payment_requested", null)).toBe("payment_requested");
  });
});

describe("timezone", () => {
  it("computes today's bounds in the Space timezone", () => {
    const { start, end } = dayBounds("Africa/Maputo", new Date("2026-12-29T23:30:00Z"));
    expect(start.toISOString()).toBe("2026-12-29T22:00:00.000Z");
    expect(end.getTime() - start.getTime()).toBe(86400_000 - 1);
  });
});

describe("tenant isolation", () => {
  it("scopes every read, update and delete and tags every write for the new tables", () => {
    for (const t of ["space_settings", "custom_fields", "taxonomy_values", "activities", "leads", "appointments", "meeting_outcomes", "space_client_portal", "client_outcomes", "client_attendance"]) {
      expect(TENANT_TABLES.has(t)).toBe(true);
    }
    const calls: unknown[][] = [];
    const builder = () => {
      const b: Record<string, (...a: unknown[]) => unknown> = {};
      for (const m of ["select", "update", "delete", "insert", "upsert", "eq"]) b[m] = (...a: unknown[]) => { calls.push([m, ...a]); return b; };
      return b;
    };
    const db = makeScopedClient({ from: () => builder() }, "space-A");
    db.from("activities").select("*");
    db.from("client_outcomes").select("*");
    db.from("client_attendance").select("appointment_id");
    db.from("space_client_portal").select("*");
    db.from("activities").insert({ event_type: "note_added", space_id: "space-B" });
    db.from("custom_fields").update({ code: "x" });
    db.from("taxonomy_values").delete();
    expect(calls).toEqual([
      ["select", "*"], ["eq", "space_id", "space-A"],
      ["select", "*"], ["eq", "space_id", "space-A"],
      ["select", "appointment_id"], ["eq", "space_id", "space-A"],
      ["select", "*"], ["eq", "space_id", "space-A"],
      ["insert", { event_type: "note_added", space_id: "space-A" }],
      ["update", { code: "x" }], ["eq", "space_id", "space-A"],
      ["delete"], ["eq", "space_id", "space-A"],
    ]);
  });
});

import { normalizeCalcomBooking, verifyCalcomSignature } from "../lib/calcom.server";

describe("Cal.com sync", () => {
  it("reads a booking from the bookings API", () => {
    const n = normalizeCalcomBooking({
      uid: "abc", start: "2026-01-12T09:00:00Z", end: "2026-01-12T09:45:00Z", status: "accepted", title: "Consultation",
      attendees: [{ name: "Ana", email: "ana@example.com", phoneNumber: "+258840000001" }], meetingUrl: "https://meet.example/x",
    })!;
    expect(n).toMatchObject({ uid: "abc", start: "2026-01-12T09:00:00.000Z", durationMinutes: 45, status: "confirmed", name: "Ana", email: "ana@example.com", phone: "+258840000001", meetingUrl: "https://meet.example/x", createdByAssistant: false });
  });
  it("reads a webhook payload, including reschedules, cancellations and assistant bookings", () => {
    const n = normalizeCalcomBooking({
      uid: "new", rescheduleUid: "old", startTime: "2026-01-13T10:00:00Z", endTime: "2026-01-13T10:30:00Z", status: "ACCEPTED",
      attendees: [{ name: "Rui", email: "lead-258840000002@no-reply.invalid" }],
      responses: { attendeePhoneNumber: { value: "+258840000002" } }, metadata: { videoCallUrl: "https://cal.video/1", source: "ai-agent" },
    })!;
    expect(n).toMatchObject({ uid: "new", rescheduledFromUid: "old", phone: "+258840000002", email: null, meetingUrl: "https://cal.video/1", createdByAssistant: true, durationMinutes: 30 });
    expect(normalizeCalcomBooking({ uid: "x", status: "accepted" }, { cancelled: true })!.status).toBe("cancelled");
    expect(normalizeCalcomBooking({ uid: "x", status: "pending" })!.status).toBe("pending");
    expect(normalizeCalcomBooking({ status: "accepted" })).toBeNull();
  });
  it("uses the generated conferencing URL, not Cal.com's integration identifier", () => {
    const n = normalizeCalcomBooking({
      uid: "meet", status: "accepted", location: "integrations:google:meet", meetingUrl: "integrations:google:meet",
      metadata: { videoCallUrl: "https://meet.google.com/abc-defg-hij" },
    })!;
    expect(n.meetingUrl).toBe("https://meet.google.com/abc-defg-hij");
    expect(normalizeCalcomBooking({ uid: "waiting", status: "accepted", location: "integrations:google:meet" })!.meetingUrl).toBeNull();
  });

  it("accepts only webhooks signed with the Space's secret", async () => {
    const body = JSON.stringify({ triggerEvent: "BOOKING_CREATED" });
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("s3cret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body))), (b) => b.toString(16).padStart(2, "0")).join("");
    expect(await verifyCalcomSignature("s3cret", body, sig)).toBe(true);
    expect(await verifyCalcomSignature("other", body, sig)).toBe(false);
    expect(await verifyCalcomSignature("s3cret", body + " ", sig)).toBe(false);
    expect(await verifyCalcomSignature("s3cret", body, null)).toBe(false);
    expect(await verifyCalcomSignature("", body, sig)).toBe(false);
  });
});
