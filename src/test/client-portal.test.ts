import { describe, expect, it } from "vitest";
import type { StageDef } from "@/lib/space/config";
import {
  computePortalFunnel,
  computePortalHome,
  derivePortalActions,
  isQualifiedOrLater,
  monthBounds,
  planFlags,
  toAppointmentView,
  toBranding,
  toOutcomeView,
} from "@/lib/client-portal";

const NOW = new Date("2027-01-15T10:00:00.000Z").getTime();

const STAGES: StageDef[] = [
  { id: "s1", pipelineId: "p", pipelineName: "P", label: "New", labels: {}, keys: ["NEW"], type: "open", slaHours: null, funnelStep: "created", position: 0 },
  { id: "s2", pipelineId: "p", pipelineName: "P", label: "Qualified", labels: {}, keys: ["QUALIFIED"], type: "open", slaHours: null, funnelStep: "qualified", position: 1 },
  { id: "s3", pipelineId: "p", pipelineName: "P", label: "Lost", labels: {}, keys: ["LOST"], type: "lost", slaHours: null, funnelStep: null, position: 2 },
];

describe("plan flags", () => {
  it("defaults every upgrade to off and ignores unknown keys", () => {
    const flags = planFlags({ growth_insights: true, made_up_feature: true });
    expect(flags.growth_insights).toBe(true);
    expect(flags.revenue_view).toBe(false);
    expect("made_up_feature" in flags).toBe(false);
    expect(planFlags(null).crm_lite).toBe(false);
    expect(planFlags("junk").reviews_referrals).toBe(false);
  });
});

describe("outcome allowlist", () => {
  it("exposes only the approved fields and money state", () => {
    const v = toOutcomeView(
      {
        id: "o1",
        client_name: "Ana Silva",
        service_label: "Consulta",
        status: "invoiced",
        amount: "150.50",
        currency: null,
        delivered_at: "2027-01-14T09:00:00.000Z",
        // internal fields that must never leak:
        lead_id: "lead-1",
        dispute_reason: "internal note",
        resolved_at: "2027-01-15T00:00:00.000Z",
      },
      { currency: "MZN", disputeWindowDays: 7, now: NOW },
    );
    expect(v).toMatchObject({
      id: "o1",
      client_name: "Ana Silva",
      service_label: "Consulta",
      status: "invoiced",
      amount: 150.5,
      currency: "MZN",
      can_dispute: true,
      can_pay: true,
    });
    expect("lead_id" in v).toBe(false);
    expect("dispute_reason" in v).toBe(false);
  });
  it("dispute window: closed after the window, never for paid or disputed", () => {
    const base = { currency: "USD", disputeWindowDays: 3, now: NOW };
    const inside = toOutcomeView({ id: "a", client_name: "x", status: "delivered", amount: 0, delivered_at: new Date(NOW - 2 * 86400_000).toISOString() }, base);
    const outside = toOutcomeView({ id: "b", client_name: "x", status: "delivered", amount: 0, delivered_at: new Date(NOW - 4 * 86400_000).toISOString() }, base);
    const paid = toOutcomeView({ id: "c", client_name: "x", status: "paid", amount: 0, delivered_at: new Date(NOW).toISOString() }, base);
    const disputed = toOutcomeView({ id: "d", client_name: "x", status: "disputed", amount: 0, delivered_at: new Date(NOW).toISOString() }, base);
    expect(inside.can_dispute).toBe(true);
    expect(outside.can_dispute).toBe(false);
    expect(paid.can_dispute).toBe(false);
    expect(disputed.can_dispute).toBe(false);
    expect(paid.can_pay).toBe(false);
    expect(toOutcomeView({ id: "e", client_name: "x", status: "weird", amount: 0, delivered_at: new Date(NOW).toISOString() }, base).status).toBe("delivered");
  });
});

describe("appointment allowlist", () => {
  it("shows only client-safe fields and hides internal ones", () => {
    const v = toAppointmentView(
      { id: "ap1", lead_name: "João", phone_number: "+258840000001", appointment_date: "2027-01-15T14:00:00.000Z", appointment_type: "booking", status: "confirmed", notes: "internal" },
      null,
    );
    expect(v).toMatchObject({
      id: "ap1",
      person_name: "João",
      whatsapp: "+258840000001",
      service_label: "booking",
      attended: null,
      can_mark: true,
    });
    expect("notes" in v).toBe(false);
    expect("status" in v).toBe(false);
    expect(toAppointmentView({ id: "ap2", lead_name: "R", phone_number: null, appointment_date: "x", status: "confirmed" }, { attended: false }).can_mark).toBe(false);
  });
});

describe("home cards", () => {
  it("counts the month in the Space's timezone, today/tomorrow, needs-you and balance", () => {
    // Africa/Maputo is UTC+2: local 15 Jan 12:00 = UTC 10:00.
    const home = computePortalHome({
      now: NOW,
      timezone: "Africa/Maputo",
      monthlyGoal: 10,
      outcomes: [
        { status: "delivered", amount: 100, delivered_at: "2027-01-10T09:00:00.000Z" },
        { status: "paid", amount: 50, delivered_at: "2027-01-12T09:00:00.000Z" },
        { status: "invoiced", amount: 75, delivered_at: "2027-01-14T09:00:00.000Z" },
        { status: "disputed", amount: 20, delivered_at: "2027-01-13T09:00:00.000Z" },
        { status: "no_show", amount: 5, delivered_at: "2027-01-13T09:00:00.000Z" },
        { status: "delivered", amount: 999, delivered_at: "2026-12-31T09:00:00.000Z" }, // last month
      ],
      appointments: [
        { when: "2027-01-15T13:00:00.000Z", attended: null, status: "confirmed" }, // today 15:00 local, still ahead
        { when: "2027-01-16T07:00:00.000Z", attended: null, status: "confirmed" }, // tomorrow
        { when: "2027-01-14T07:00:00.000Z", attended: null, status: "confirmed" }, // past, unmarked → needs you
        { when: "2027-01-13T07:00:00.000Z", attended: true, status: "completed" }, // past, marked
        { when: "2027-01-15T13:00:00.000Z", attended: null, status: "cancelled" }, // cancelled: ignored
      ],
    });
    // month_delivered counts delivered/confirmed/paid outcomes in the month, excluding no_show/disputed
    expect(home.month_delivered).toBe(3);
    expect(home.month_goal).toBe(10);
    expect(home.goal_ratio).toBeCloseTo(0.3);
    expect(home.today_count).toBe(1);
    expect(home.tomorrow_count).toBe(1);
    expect(home.needs_you).toBe(1);
    // Balance is the ledger's money state across all rows (including last month's),
    // so the client always sees what is outstanding, delivered and paid.
    expect(home.balance).toMatchObject({ delivered_value: 1099, paid_value: 50, invoiced_value: 75, disputed_value: 20 });
  });
  it("month bounds use the Space timezone, not UTC", () => {
    const { from, to } = monthBounds(new Date("2027-01-31T23:30:00.000Z"), "Africa/Maputo");
    // UTC 31 Jan 23:30 is already 1 Feb 01:30 local → the local month is February.
    expect(from.toISOString()).toBe("2027-01-31T22:00:00.000Z");
    expect(to.toISOString()).toBe("2027-02-28T22:00:00.000Z");
  });
  it("no goal means no ratio (nothing to promise)", () => {
    const home = computePortalHome({ now: NOW, timezone: "UTC", monthlyGoal: 0, outcomes: [], appointments: [] });
    expect(home.goal_ratio).toBeNull();
  });
});

describe("client actions", () => {
  it("derives attendance, payment and dispute-review actions only from real data", () => {
    const actions = derivePortalActions({
      now: NOW,
      outcomes: [
        { id: "o1", client_name: "A", status: "invoiced", can_dispute: false, can_pay: true },
        { id: "o2", client_name: "B", status: "disputed", can_dispute: false, can_pay: false },
        { id: "o3", client_name: "C", status: "delivered", can_dispute: false, can_pay: false },
      ],
      appointments: [
        { id: "a1", person_name: "P1", when: new Date(NOW + 2 * 3600_000).toISOString(), service_label: null, whatsapp: null, attended: null, can_mark: true },
        { id: "a2", person_name: "P2", when: new Date(NOW + 30 * 3600_000).toISOString(), service_label: null, whatsapp: null, attended: null, can_mark: true },
        { id: "a3", person_name: "P3", when: new Date(NOW - 3600_000).toISOString(), service_label: null, whatsapp: null, attended: true, can_mark: false },
      ],
    });
    expect(actions.map((a) => a.kind)).toEqual(["attendance", "pay", "dispute_review"]);
    expect(actions[0].ref_id).toBe("a1");
  });
});

describe("results funnel", () => {
  it("counts requests, qualified, booked and attended with Space-configured stages", () => {
    expect(isQualifiedOrLater(STAGES, "QUALIFIED")).toBe(true);
    expect(isQualifiedOrLater(STAGES, "NEW")).toBe(false);
    expect(isQualifiedOrLater(STAGES, "LOST")).toBe(false);
    expect(isQualifiedOrLater(STAGES, null)).toBe(false);
    const funnel = computePortalFunnel({
      stages: STAGES,
      leads: [
        { created_at: "2027-01-02T09:00:00.000Z", qualification_status: "QUALIFIED" },
        { created_at: "2027-01-03T09:00:00.000Z", qualification_status: "NEW" },
        { created_at: "2027-01-04T09:00:00.000Z", qualification_status: "LOST" },
        { created_at: "2027-02-01T09:00:00.000Z", qualification_status: "QUALIFIED" }, // outside
      ],
      appointments: [
        { appointment_date: "2027-01-10T09:00:00.000Z", status: "confirmed", client_attended: true },
        { appointment_date: "2027-01-11T09:00:00.000Z", status: "cancelled", client_attended: null },
        { appointment_date: "2027-01-12T09:00:00.000Z", status: "confirmed", client_attended: null },
        { appointment_date: "2027-02-01T09:00:00.000Z", status: "confirmed", client_attended: null }, // outside
      ],
      from: "2027-01-01T00:00:00.000Z",
      to: "2027-02-01T00:00:00.000Z",
    });
    expect(funnel).toEqual([
      { key: "requests", count: 3 },
      { key: "qualified", count: 1 },
      { key: "booked", count: 2 },
      { key: "attended", count: 1 },
    ]);
  });
});

describe("client branding", () => {
  it("accepts only safe values", () => {
    expect(toBranding(null)).toEqual({ name: null, logo_url: null, primary_color: null });
    expect(toBranding({ name: "  Clínica X  ", logo_url: "https://x.com/l.png", primary_color: "#0ea5e9" })).toEqual({
      name: "Clínica X",
      logo_url: "https://x.com/l.png",
      primary_color: "#0ea5e9",
    });
    expect(toBranding({ name: "", logo_url: "javascript:alert(1)", primary_color: "red" })).toEqual({
      name: null,
      logo_url: null,
      primary_color: null,
    });
  });
});
