// Client-safe Space configuration model + pure rules (SLA, queues, funnel, outcomes due).
// Nothing here names a company, industry, stage or currency: all of it comes from the Space.
import { pickLabel, type Locale, type Terms } from "./i18n";

/** Default Space timezone: GMT+2. Africa/Maputo has no daylight-saving changes. */
export const DEFAULT_TIMEZONE = "Africa/Maputo";

export type Labels = Record<string, string>;
export type StageType = "open" | "won" | "lost" | "paused";
export const STAGE_TYPES: StageType[] = ["open", "won", "lost", "paused"];

/** Generic funnel steps, in order. Spaces map their stages onto these. */
export const FUNNEL_STEPS = [
  "created", "engaged", "qualified", "appointment_pending", "appointment_scheduled", "showed", "payment_pending", "won",
] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];
export const stepOrder = (s: string | null | undefined) => (FUNNEL_STEPS as readonly string[]).indexOf(s ?? "");

export interface StageDef {
  id: string;
  pipelineId: string;
  pipelineName: string;
  label: string;
  labels: Labels;
  keys: string[];
  type: StageType;
  slaHours: number | null;
  funnelStep: string | null;
  position: number;
}

export interface FieldDef {
  code: string;
  labels: Labels;
  type: string;
  group: string;
  groupLabels: Labels;
  taxonomy: string | null;
  sourceColumn: string | null;
  required: boolean;
  showInList: boolean;
  showInCard: boolean;
  showInWorkspace: boolean;
  reportable: boolean;
  position: number;
}

/** Picklist metadata (target stage, workflow name, weight, contact flag…). Plain values only. */
export type TaxMeta = Record<string, string | number | boolean | null>;

export interface TaxValue {
  taxonomy: string;
  code: string;
  labels: Labels;
  meta: TaxMeta;
  position: number;
}

export interface SpaceRules {
  /** Block leaving an appointment stage until the outcome + next step are recorded. */
  requireOutcomeBeforeStageExit?: boolean;
  staleDays?: number;
  hiddenQueues?: string[];
  /** Taxonomies shown as chip groups on the outcome form, in order. */
  outcomeFields?: string[];
  /** Localized headings for taxonomies (e.g. decision_maker -> "Parent/guardian involvement"). */
  taxonomyLabels?: Record<string, Labels>;
}

export interface TeamMember { userId: string; name: string; role: string }

export interface SpaceConfig {
  spaceId: string;
  spaceName: string;
  blueprint: string | null;
  locale: Locale;
  timezone: string;
  currency: string;
  /** terminology[locale][termKey] */
  terminology: Record<string, Terms>;
  rules: SpaceRules;
  stages: StageDef[];
  fields: FieldDef[];
  taxonomies: TaxValue[];
  team: TeamMember[];
  role: string | null;
  isSuperAdmin: boolean;
  userId: string | null;
}

export const DEFAULT_OUTCOME_FIELDS = ["obstacle", "readiness", "decision_maker", "next_step"];

/* ------------------------------ lookups ------------------------------ */

export function humanize(code: string | null | undefined): string {
  if (!code) return "";
  const s = code.replace(/[_-]+/g, " ").trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Stage (board column) holding a record's stage key. Unknown keys fall into the first open stage. */
export function stageForKey(stages: StageDef[], key: string | null | undefined): StageDef | null {
  if (stages.length === 0) return null;
  const hit = stages.find((s) => s.keys.includes(key ?? ""));
  if (hit) return hit;
  const sorted = [...stages].sort((a, b) => a.position - b.position);
  return sorted.find((s) => s.type === "open") ?? sorted[0] ?? null;
}

export function stageLabel(cfg: Pick<SpaceConfig, "locale">, stage: StageDef | null): string {
  if (!stage) return "";
  return pickLabel(stage.labels, cfg.locale, stage.label) || stage.label;
}

export function taxValues(cfg: Pick<SpaceConfig, "taxonomies">, taxonomy: string): TaxValue[] {
  return cfg.taxonomies.filter((v) => v.taxonomy === taxonomy).sort((a, b) => a.position - b.position);
}

/** Human label for a stored code; never shows the raw code when a label or a readable form exists. */
export function taxLabel(cfg: Pick<SpaceConfig, "taxonomies" | "locale">, taxonomy: string, code: string | null | undefined): string {
  if (!code) return "";
  const v = cfg.taxonomies.find((x) => x.taxonomy === taxonomy && x.code === code);
  return v ? pickLabel(v.labels, cfg.locale, humanize(code)) : humanize(code);
}

export type RecordLike = Record<string, unknown>;

/** Raw stored value of a configured field: structured custom value first, then the legacy column. */
export function fieldRaw(field: FieldDef, record: RecordLike): unknown {
  let custom: unknown = record["custom_values"];
  if (typeof custom === "string") {
    try { custom = JSON.parse(custom); } catch { custom = null; }
  }
  const cv = custom && typeof custom === "object" ? (custom as Record<string, unknown>)[field.code] : undefined;
  if (cv !== undefined && cv !== null && cv !== "") return cv;
  if (field.sourceColumn) {
    const v = record[field.sourceColumn];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
}

export function fieldDisplay(cfg: SpaceConfig, field: FieldDef, record: RecordLike, yes = "Yes", no = "No"): string {
  const v = fieldRaw(field, record);
  if (v === null) return "";
  if (field.type === "boolean") return v === true || v === "true" ? yes : no;
  if (field.taxonomy && typeof v === "string") {
    const known = cfg.taxonomies.some((x) => x.taxonomy === field.taxonomy && x.code === v);
    return known ? taxLabel(cfg, field.taxonomy, v) : v;
  }
  if (field.type === "money" && (typeof v === "number" || !Number.isNaN(Number(v)))) return formatMoney(cfg, Number(v));
  if (field.type === "date" || field.type === "datetime") return formatDate(cfg, String(v), field.type === "datetime");
  return String(v);
}

export function missingRequired(cfg: SpaceConfig, record: RecordLike): FieldDef[] {
  return cfg.fields.filter((f) => f.required && fieldRaw(f, record) === null);
}

/* ------------------------------ formats ------------------------------ */

export function formatDate(cfg: Pick<SpaceConfig, "locale" | "timezone">, iso: string | null | undefined, withTime = true): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(cfg.locale, {
      timeZone: cfg.timezone, day: "2-digit", month: "short", year: "numeric",
      ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    }).format(d);
  } catch {
    return d.toISOString().slice(0, withTime ? 16 : 10).replace("T", " ");
  }
}

export function formatMoney(cfg: Pick<SpaceConfig, "locale" | "currency">, amount: number): string {
  try {
    return new Intl.NumberFormat(cfg.locale, { style: "currency", currency: cfg.currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${amount.toLocaleString()} ${cfg.currency}`;
  }
}

export function formatNumber(cfg: Pick<SpaceConfig, "locale">, n: number): string {
  return new Intl.NumberFormat(cfg.locale).format(n);
}

/** "3 days ago" / "in 2 hours" in the Space language. */
export function formatRelative(cfg: Pick<SpaceConfig, "locale">, iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const diff = new Date(iso).getTime() - now;
  if (Number.isNaN(diff)) return "";
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(cfg.locale, { numeric: "auto" });
  if (abs < 3600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < 86400_000) return rtf.format(Math.round(diff / 3600_000), "hour");
  return rtf.format(Math.round(diff / 86400_000), "day");
}

/** Compact duration since a moment: "45m", "5h", "3d". */
export function formatAge(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const ms = Math.max(0, now - new Date(iso).getTime());
  if (Number.isNaN(ms)) return "";
  if (ms < 3600_000) return `${Math.max(1, Math.round(ms / 60_000))}m`;
  if (ms < 86400_000) return `${Math.round(ms / 3600_000)}h`;
  return `${Math.round(ms / 86400_000)}d`;
}

/** UTC instants for the start and end of "today" in a timezone. */
export function dayBounds(timeZone: string, now = new Date()): { start: Date; end: Date } {
  let offsetMs = 0;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(now);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
    offsetMs = asUtc - Math.floor(now.getTime() / 1000) * 1000;
  } catch {
    offsetMs = 0;
  }
  const local = new Date(now.getTime() + offsetMs);
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const start = new Date(startLocal - offsetMs);
  return { start, end: new Date(start.getTime() + 86400_000 - 1) };
}

/** Rolling period -> ISO range, anchored on the Space timezone's day. */
export function rangeForPeriod(period: string, timeZone: string, now = new Date()): { from: string | null; to: string | null } {
  const { start } = dayBounds(timeZone, now);
  const days: Record<string, number> = { today: 0, "7d": 6, "30d": 29, "90d": 89 };
  if (!(period in days)) return { from: null, to: null };
  return { from: new Date(start.getTime() - (days[period] ?? 0) * 86400_000).toISOString(), to: null };
}

/* -------------------------------- SLA -------------------------------- */

export type SlaState = "none" | "ok" | "at_risk" | "breached";
export const SLA_RISK_RATIO = 0.75;

export function slaState(stage: StageDef | null, enteredAt: string | null | undefined, now = Date.now()): SlaState {
  if (!stage || stage.type !== "open" || !stage.slaHours || !enteredAt) return "none";
  const age = now - new Date(enteredAt).getTime();
  if (Number.isNaN(age)) return "none";
  const limit = stage.slaHours * 3600_000;
  if (age >= limit) return "breached";
  if (age >= limit * SLA_RISK_RATIO) return "at_risk";
  return "ok";
}

/* ------------------------------- queues ------------------------------- */

export interface QueueDef {
  code: string;
  kind: "records" | "appointments";
  /** Roles that see the queue. */
  audience: string[];
  owner?: "me" | "unassigned";
  nextActionDue?: boolean;
  sla?: boolean;
  funnelSteps?: string[];
  /** Only records at or beyond this funnel step. */
  minStep?: string;
  stale?: boolean;
  when?: "today" | "past_no_outcome";
  sort: "next_action" | "stage_age" | "appointment";
}

const EVERYONE = ["super_admin", "admin", "agent"];
const MANAGERS = ["super_admin", "admin"];

/** Generic default queues. They are rules over stage type / funnel step / owner / dates, never stage names. */
export const DEFAULT_QUEUES: QueueDef[] = [
  { code: "my_actions", kind: "records", audience: EVERYONE, owner: "me", nextActionDue: true, sort: "next_action" },
  { code: "sla", kind: "records", audience: EVERYONE, sla: true, sort: "stage_age" },
  { code: "calls_due", kind: "records", audience: EVERYONE, funnelSteps: ["appointment_pending"], sort: "stage_age" },
  { code: "appointments_today", kind: "appointments", audience: EVERYONE, when: "today", sort: "appointment" },
  { code: "outcomes_due", kind: "appointments", audience: EVERYONE, when: "past_no_outcome", sort: "appointment" },
  { code: "payment_pending", kind: "records", audience: EVERYONE, funnelSteps: ["payment_pending"], sort: "stage_age" },
  { code: "followups_due", kind: "records", audience: MANAGERS, nextActionDue: true, sort: "next_action" },
  { code: "unassigned", kind: "records", audience: MANAGERS, owner: "unassigned", minStep: "qualified", sort: "stage_age" },
  { code: "stale_late", kind: "records", audience: MANAGERS, minStep: "appointment_scheduled", stale: true, sort: "stage_age" },
];

/** How a Today queue can be ordered. "recommended" keeps each queue's own urgency order. */
export const TODAY_SORTS = ["recommended", "newest", "oldest", "name"] as const;
export type TodaySort = (typeof TODAY_SORTS)[number];

/** Column and direction for a record queue under the chosen sort. */
export function recordQueueOrder(def: Pick<QueueDef, "sort">, sort: TodaySort): { column: string; ascending: boolean } {
  if (sort === "newest") return { column: "created_at", ascending: false };
  if (sort === "oldest") return { column: "created_at", ascending: true };
  if (sort === "name") return { column: "lead_name", ascending: true };
  return { column: def.sort === "next_action" ? "next_action_at" : "stage_entered_at", ascending: true };
}

/** Orders an appointment queue: by appointment time for newest/oldest, by name, or as loaded. */
export function sortAppointmentQueue<T extends { appointment_date?: string | null; lead_name?: string | null }>(rows: T[], sort: TodaySort): T[] {
  if (sort === "recommended") return rows;
  const time = (r: T) => (r.appointment_date ? new Date(r.appointment_date).getTime() : 0);
  const out = [...rows];
  if (sort === "name") out.sort((a, b) => (a.lead_name ?? "\uffff").localeCompare(b.lead_name ?? "\uffff"));
  else out.sort((a, b) => (sort === "newest" ? time(b) - time(a) : time(a) - time(b)));
  return out;
}

export function queuesForRole(role: string | null | undefined, rules: SpaceRules): QueueDef[] {
  const hidden = new Set(rules.hiddenQueues ?? []);
  return DEFAULT_QUEUES.filter((q) => !!role && q.audience.includes(role) && !hidden.has(q.code));
}

/** Stage keys a record queue covers; null = no stage restriction; [] = nothing can match (unmapped Space). */
export function queueStageKeys(q: QueueDef, stages: StageDef[]): string[] | null {
  const open = stages.filter((s) => s.type === "open");
  let pool: StageDef[] | null = null;
  if (q.funnelSteps) pool = open.filter((s) => q.funnelSteps!.includes(s.funnelStep ?? ""));
  else if (q.minStep) pool = open.filter((s) => stepOrder(s.funnelStep) >= stepOrder(q.minStep));
  else if (q.sla) pool = open.filter((s) => !!s.slaHours);
  if (pool === null) return null;
  return pool.flatMap((s) => s.keys);
}

/** Does a record belong to a record queue right now? Mirrors the database filter; used by tests and the UI. */
export function recordInQueue(
  q: QueueDef,
  r: { stageKey: string; ownerId: string | null; nextActionAt: string | null; stageEnteredAt: string | null },
  ctx: { stages: StageDef[]; userId: string; now: number; endOfToday: number; staleDays: number },
): boolean {
  if (q.kind !== "records") return false;
  const stage = ctx.stages.find((s) => s.keys.includes(r.stageKey)) ?? null;
  const keys = queueStageKeys(q, ctx.stages);
  if (keys !== null && !keys.includes(r.stageKey)) return false;
  if (q.owner === "me" && r.ownerId !== ctx.userId) return false;
  if (q.owner === "unassigned" && r.ownerId) return false;
  if (q.nextActionDue && !(r.nextActionAt && new Date(r.nextActionAt).getTime() <= ctx.endOfToday)) return false;
  if (q.sla) {
    const st = slaState(stage, r.stageEnteredAt, ctx.now);
    if (st !== "breached" && st !== "at_risk") return false;
  }
  if (q.stale) {
    if (!r.stageEnteredAt) return false;
    if (ctx.now - new Date(r.stageEnteredAt).getTime() < ctx.staleDays * 86400_000) return false;
  }
  return true;
}

/* --------------------------- outcomes due --------------------------- */

export interface ApptLite { id: string; lead_id: string | null; appointment_date: string | null; status: string }
export interface OutcomeLite { appointment_id: string | null; lead_id: string | null; created_at: string }

const NO_OUTCOME_NEEDED = new Set(["cancelled", "archived"]);

export function hasOutcome(a: ApptLite, outcomes: OutcomeLite[]): boolean {
  return outcomes.some(
    (o) =>
      o.appointment_id === a.id ||
      (!o.appointment_id && !!a.lead_id && o.lead_id === a.lead_id && !!a.appointment_date &&
        new Date(o.created_at).getTime() >= new Date(a.appointment_date).getTime()),
  );
}

/** Past appointments (not cancelled/cleared) with no recorded outcome. One rule for the queue and the KPI. */
export function outcomesDue<T extends ApptLite>(appts: T[], outcomes: OutcomeLite[], now = Date.now()): T[] {
  return appts.filter(
    (a) =>
      !!a.appointment_date &&
      new Date(a.appointment_date).getTime() < now &&
      !NO_OUTCOME_NEEDED.has(a.status) &&
      !hasOutcome(a, outcomes),
  );
}

/* ------------------------------- funnel ------------------------------- */

export interface FunnelRecord { id: string; stageKey: string }
export interface FunnelStepResult {
  step: string;
  label: string;
  ids: string[];
  /** Share of the previous step, 0–1; null for the first step. */
  conversion: number | null;
}
export interface FunnelResult { steps: FunnelStepResult[]; lostIds: string[]; unmappedIds: string[] }

/**
 * Funnel = records that are now at a step or further (lost records counted apart).
 * Because it is derived from each record's current stage, every number drills down to records
 * and, for an all-time range, each step equals the sum of the pipeline columns at or after it.
 */
export function computeFunnel(records: FunnelRecord[], cfg: Pick<SpaceConfig, "stages" | "locale">): FunnelResult {
  const mapped = cfg.stages.filter((s) => s.type !== "lost" && stepOrder(s.funnelStep) >= 0);
  const usedSteps = FUNNEL_STEPS.filter((st) => st === "created" || mapped.some((s) => s.funnelStep === st));
  const lostIds: string[] = [];
  const unmappedIds: string[] = [];
  const orderOf = new Map<string, number>();
  for (const r of records) {
    const stage = stageForKey(cfg.stages, r.stageKey);
    if (stage?.type === "lost") { lostIds.push(r.id); continue; }
    const o = stepOrder(stage?.funnelStep);
    if (o < 0) unmappedIds.push(r.id);
    orderOf.set(r.id, Math.max(o, 0));
  }
  const steps: FunnelStepResult[] = [];
  for (const st of usedSteps) {
    const o = stepOrder(st);
    const ids = st === "created" ? records.map((r) => r.id) : [...orderOf.entries()].filter(([, v]) => v >= o).map(([k]) => k);
    const first = mapped.filter((s) => s.funnelStep === st).sort((a, b) => a.position - b.position)[0];
    const prev = steps[steps.length - 1];
    steps.push({
      step: st,
      label: st === "created" || !first ? "" : stageLabel(cfg, first),
      ids,
      conversion: prev ? (prev.ids.length ? ids.length / prev.ids.length : 0) : null,
    });
  }
  return { steps, lostIds, unmappedIds };
}

export const pct = (n: number, d: number): number | null => (d > 0 ? n / d : null);

/* --------------------------- activity events --------------------------- */

export const EVENT_TYPES = [
  "record_created", "field_updated", "stage_changed", "owner_changed", "message_sent", "message_received",
  "call_attempted", "call_completed", "note_added", "task_created", "task_completed", "appointment_booked",
  "appointment_rescheduled", "appointment_cancelled", "appointment_no_show", "outcome_recorded",
  "payment_requested", "payment_received", "file_uploaded", "document_checked", "qualification_updated",
  "lost", "reactivated", "automation_run", "ai_handoff", "human_takeover",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const CALL_EVENTS = ["call_attempted", "call_completed"];
export const PAYMENT_EVENTS = ["payment_requested", "payment_received"];

/** Activity kinds a person can log by hand, and the event each one writes. */
export const LOG_TYPES = ["call", "note", "payment_requested", "payment_received", "document_checked"] as const;
export type LogType = (typeof LOG_TYPES)[number];

/** A call disposition marked `contact: true` in the Space picklist counts as a completed call. */
export function eventForLog(type: LogType, disposition: TaxValue | null): EventType {
  if (type === "call") return disposition?.meta["contact"] === true ? "call_completed" : "call_attempted";
  if (type === "note") return "note_added";
  return type;
}
