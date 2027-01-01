// Client portal pure rules. Shared by the portal server functions, the UI and the tests.
// Pure and client-safe: no database, no network, no internal terminology.
// The client sees only outcomes, commitments, their own actions and money state —
// never process, AI, prompts, agents, workflows, attribution or internal notes.
import { stepOrder, type StageDef } from "./space/config";

/* ------------------------------- plan flags ------------------------------- */

/** Commercial upgrades. Off by default; a Space buys them per plan. */
export const UPGRADE_FEATURES = [
  "growth_insights",
  "revenue_view",
  "crm_lite",
  "team_access",
  "custom_reports",
  "priority_capacity",
  "reactivation",
  "reviews_referrals",
] as const;
export type UpgradeFeature = (typeof UPGRADE_FEATURES)[number];
export type PlanFlags = Partial<Record<UpgradeFeature, boolean>>;

export const DEFAULT_PLAN_FLAGS: Record<UpgradeFeature, boolean> = {
  growth_insights: false,
  revenue_view: false,
  crm_lite: false,
  team_access: false,
  custom_reports: false,
  priority_capacity: false,
  reactivation: false,
  reviews_referrals: false,
};

/** Merge stored flags over the defaults; unknown keys are ignored. */
export function planFlags(raw: unknown): Record<UpgradeFeature, boolean> {
  const out = { ...DEFAULT_PLAN_FLAGS };
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const key of UPGRADE_FEATURES) {
      const v = (raw as Record<string, unknown>)[key];
      out[key] = v === true;
    }
  }
  return out;
}

/* ------------------------------ allowlists ------------------------------- */

export type OutcomeStatus = "delivered" | "confirmed" | "invoiced" | "paid" | "disputed" | "no_show";

/** What the client may see about a delivered outcome. Nothing else leaks. */
export interface PortalOutcomeView {
  id: string;
  client_name: string;
  service_label: string | null;
  status: OutcomeStatus;
  amount: number;
  currency: string;
  delivered_at: string;
  can_dispute: boolean;
  can_pay: boolean;
}

/** Raw server row → client view. Explicit allowlist: any new column stays internal. */
export function toOutcomeView(
  row: Record<string, unknown>,
  opts: { currency: string; disputeWindowDays: number; now?: number },
): PortalOutcomeView {
  const status = normalizeStatus(row["status"]);
  const deliveredAt = Date.parse(String(row["delivered_at"] ?? ""));
  const now = opts.now ?? Date.now();
  const inWindow =
    opts.disputeWindowDays > 0 &&
    Number.isFinite(deliveredAt) &&
    now - deliveredAt <= opts.disputeWindowDays * 86400_000;
  return {
    id: String(row["id"] ?? ""),
    client_name: String(row["client_name"] ?? ""),
    service_label: row["service_label"] ? String(row["service_label"]) : null,
    status,
    amount: Number(row["amount"] ?? 0),
    currency: row["currency"] ? String(row["currency"]) : opts.currency,
    delivered_at: String(row["delivered_at"] ?? ""),
    can_dispute: inWindow && status !== "paid" && status !== "disputed" && status !== "no_show",
    can_pay: status === "invoiced",
  };
}

function normalizeStatus(v: unknown): OutcomeStatus {
  const s = String(v ?? "");
  return (["delivered", "confirmed", "invoiced", "paid", "disputed", "no_show"] as const).includes(
    s as OutcomeStatus,
  )
    ? (s as OutcomeStatus)
    : "delivered";
}

/** What the client may see about an upcoming commitment. */
export interface PortalAppointmentView {
  id: string;
  person_name: string;
  when: string;
  service_label: string | null;
  whatsapp: string | null;
  attended: boolean | null;
  /** The team can still act on it; the client only confirms what happened. */
  can_mark: boolean;
}

export function toAppointmentView(
  row: Record<string, unknown>,
  attendance: { attended: boolean } | null,
): PortalAppointmentView {
  const status = String(row["status"] ?? "");
  const date = Date.parse(String(row["appointment_date"] ?? ""));
  const past = Number.isFinite(date) && date < Date.now();
  return {
    id: String(row["id"] ?? ""),
    person_name: String(row["lead_name"] ?? row["phone_number"] ?? ""),
    when: String(row["appointment_date"] ?? ""),
    service_label: row["appointment_type"] ? String(row["appointment_type"]) : null,
    whatsapp: row["phone_number"] ? String(row["phone_number"]) : null,
    attended: attendance ? attendance.attended : null,
    can_mark: !attendance && status !== "cancelled" && status !== "archived",
  };
}

/* --------------------------------- home ---------------------------------- */

export interface PortalBalance {
  delivered_value: number;
  invoiced_value: number;
  paid_value: number;
  disputed_value: number;
  currency: string;
}

export interface PortalHome {
  month_delivered: number;
  month_goal: number;
  goal_ratio: number | null;
  today_count: number;
  tomorrow_count: number;
  needs_you: number;
  balance: PortalBalance;
}

export interface PortalHomeInput {
  now?: Date | number;
  timezone: string;
  monthlyGoal: number;
  outcomes: Array<Pick<PortalOutcomeView, "status" | "amount" | "delivered_at">>;
  appointments: Array<{ when: string; attended: boolean | null; status: string }>;
}

/** Offset (ms) between a timezone and UTC at a given instant. */
function zoneOffsetMs(date: Date, timezone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value;
  const asUtc = Date.UTC(
    Number(parts["year"]),
    Number(parts["month"]) - 1,
    Number(parts["day"]),
    Number(parts["hour"]) % 24,
    Number(parts["minute"]),
    Number(parts["second"]),
  );
  return asUtc - date.getTime();
}

/** Month window in the Space's timezone (UTC month boundary is wrong for most Spaces). */
export function monthBounds(now: Date | number, timezone: string): { from: Date; to: Date } {
  const d = new Date(now);
  let year = d.getUTCFullYear();
  let month = d.getUTCMonth();
  let validTz = true;
  try {
    const local = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit" }).format(d);
    const [y, m] = local.split("-").map(Number);
    year = y;
    month = m - 1;
  } catch {
    validTz = false; // keep UTC on an unknown timezone
  }
  if (!validTz) {
    return { from: new Date(Date.UTC(year, month, 1)), to: new Date(Date.UTC(year, month + 1, 1)) };
  }
  // Local midnight of the 1st: start from the UTC guess, then correct by the
  // zone offset at that instant (and once more in case the shift crossed a day).
  let fromMs = Date.UTC(year, month, 1);
  for (let i = 0; i < 2; i++) {
    const off = zoneOffsetMs(new Date(fromMs), timezone);
    if (Date.UTC(year, month, 1) - off === fromMs) break;
    fromMs = Date.UTC(year, month, 1) - off;
  }
  const toMs = (() => {
    let ms = Date.UTC(year, month + 1, 1);
    for (let i = 0; i < 2; i++) {
      const off = zoneOffsetMs(new Date(ms), timezone);
      if (Date.UTC(year, month + 1, 1) - off === ms) break;
      ms = Date.UTC(year, month + 1, 1) - off;
    }
    return ms;
  })();
  return { from: new Date(fromMs), to: new Date(toMs) };
}

function dayKey(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Home cards: delivered outcomes this month vs the goal, today/tomorrow
 * commitments, actions needed from the client and the money state.
 */
export function computePortalHome(input: PortalHomeInput): PortalHome {
  const now = input.now ?? Date.now();
  const nowMs = typeof now === "number" ? now : now.getTime();
  const { from, to } = monthBounds(nowMs, input.timezone);

  let monthDelivered = 0;
  const balance: PortalBalance = {
    delivered_value: 0,
    invoiced_value: 0,
    paid_value: 0,
    disputed_value: 0,
    currency: "",
  };
  for (const o of input.outcomes) {
    const t = Date.parse(o.delivered_at);
    if (Number.isFinite(t) && t >= from.getTime() && t < to.getTime()) {
      if (o.status !== "no_show" && o.status !== "disputed") monthDelivered++;
    }
    if (o.status === "invoiced") balance.invoiced_value += o.amount;
    else if (o.status === "paid") balance.paid_value += o.amount;
    else if (o.status === "disputed") balance.disputed_value += o.amount;
    else if (o.status === "delivered" || o.status === "confirmed") balance.delivered_value += o.amount;
  }

  const todayKey = dayKey(new Date(nowMs), input.timezone);
  const tomorrowKey = dayKey(new Date(nowMs + 86400_000), input.timezone);
  let today = 0;
  let tomorrow = 0;
  let needsYou = 0;
  for (const a of input.appointments) {
    const t = Date.parse(a.when);
    if (!Number.isFinite(t)) continue;
    if (a.status === "cancelled" || a.status === "archived") continue;
    const key = dayKey(new Date(t), input.timezone);
    if (key === todayKey) today++;
    else if (key === tomorrowKey) tomorrow++;
    // A past commitment without the client's attendance mark needs them.
    if (t < nowMs && a.attended === null) needsYou++;
  }

  const goal = Math.max(0, input.monthlyGoal | 0);
  return {
    month_delivered: monthDelivered,
    month_goal: goal,
    goal_ratio: goal > 0 ? Math.min(1, monthDelivered / goal) : null,
    today_count: today,
    tomorrow_count: tomorrow,
    needs_you: needsYou,
    balance,
  };
}

/* -------------------------------- actions -------------------------------- */

export interface PortalActionItem {
  id: string;
  kind: "attendance" | "pay" | "dispute_review";
  ref_id: string;
  title: string;
  when: string | null;
}

/** Derive the client's next actions from real data only. */
export function derivePortalActions(params: {
  outcomes: Array<Pick<PortalOutcomeView, "id" | "client_name" | "status" | "can_dispute" | "can_pay">>;
  appointments: Array<PortalAppointmentView & { when: string }>;
  now?: number;
}): PortalActionItem[] {
  const now = params.now ?? Date.now();
  const actions: PortalActionItem[] = [];
  for (const a of params.appointments) {
    const t = Date.parse(a.when);
    if (!Number.isFinite(t)) continue;
    if (a.attended !== null) continue;
    if (t <= now + 12 * 3600_000) {
      actions.push({ id: `att-${a.id}`, kind: "attendance", ref_id: a.id, title: a.person_name, when: a.when });
    }
  }
  for (const o of params.outcomes) {
    if (o.can_pay) {
      actions.push({ id: `pay-${o.id}`, kind: "pay", ref_id: o.id, title: o.client_name, when: null });
    } else if (o.status === "disputed") {
      actions.push({ id: `rev-${o.id}`, kind: "dispute_review", ref_id: o.id, title: o.client_name, when: null });
    }
  }
  return actions;
}

/* --------------------------------- funnel -------------------------------- */

export interface PortalFunnelStep {
  key: string;
  count: number;
}

/**
 * Simple business funnel in the client's own words: requests → qualified →
 * booked → attended. Counts only; no records, ids or stages are exposed.
 */
export function computePortalFunnel(params: {
  stages: StageDef[];
  leads: Array<{ created_at: string; qualification_status: string | null }>;
  appointments: Array<{ appointment_date: string; status: string; client_attended: boolean | null }>;
  from: string;
  to: string;
}): PortalFunnelStep[] {
  const fromMs = Date.parse(params.from);
  const toMs = Date.parse(params.to);
  const inRange = (t: number) => t >= fromMs && t < toMs;

  const requests = params.leads.filter((l) => {
    const t = Date.parse(l.created_at);
    return Number.isFinite(t) && inRange(t);
  });
  const qualified = requests.filter((l) => isQualifiedOrLater(params.stages, l.qualification_status));
  const booked = params.appointments.filter((a) => {
    const t = Date.parse(a.appointment_date);
    return Number.isFinite(t) && inRange(t) && a.status !== "cancelled" && a.status !== "archived";
  });
  const attended = booked.filter((a) => a.client_attended === true || a.status === "completed");

  return [
    { key: "requests", count: requests.length },
    { key: "qualified", count: qualified.length },
    { key: "booked", count: booked.length },
    { key: "attended", count: attended.length },
  ];
}

/** Space-configured qualified-or-later step (no hardcoded stage names). */
export function isQualifiedOrLater(stages: StageDef[], stageKey: string | null | undefined): boolean {
  const key = stageKey ?? "";
  if (!key) return false;
  const stage = stages.find((s) => (s.keys ?? []).includes(key));
  if (!stage) return false;
  return stage.type !== "lost" && stepOrder(stage.funnelStep) >= stepOrder("qualified");
}

/* -------------------------------- branding ------------------------------- */

export interface PortalBranding {
  name: string | null;
  logo_url: string | null;
  primary_color: string | null;
}

export function toBranding(raw: unknown): PortalBranding {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { name: null, logo_url: null, primary_color: null };
  }
  const r = raw as Record<string, unknown>;
  return {
    name: typeof r["name"] === "string" && r["name"].trim() ? r["name"].trim().slice(0, 120) : null,
    logo_url: typeof r["logo_url"] === "string" && /^https?:\/\//.test(r["logo_url"]) ? r["logo_url"] : null,
    primary_color:
      typeof r["primary_color"] === "string" && /^#[0-9a-fA-F]{6}$/.test(r["primary_color"]) ? r["primary_color"] : null,
  };
}
