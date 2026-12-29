// In-chat booking rules shared by the live assistant, the Cal.com webhook and the Prompt Lab.
// Pure and client-safe: no database, no network.
import { zonedToUtc } from "./calendar-slots";
import { DEFAULT_TIMEZONE } from "./space/config";

export interface FreeSlot {
  /** ISO start instant (UTC). */
  start: string;
  /** YYYY-MM-DD in the calendar's time zone. */
  date: string;
  /** HH:MM wall clock in the calendar's time zone. */
  label: string;
}

export interface BookingAvailability {
  source: "calcom" | "calendar";
  timezone: string;
  slots: FreeSlot[];
}

export interface BookingOutcome {
  /** booked/rescheduled: the event exists. unavailable/failed: it does not. requested: only a request for the team.
   *  already_booked: refused, the lead still holds an upcoming meeting (whenIso/meetingUrl describe that meeting). */
  kind: "booked" | "rescheduled" | "unchanged" | "unavailable" | "failed" | "requested" | "already_booked";
  provider: "calcom" | "calendar" | null;
  whenIso: string | null;
  timezone: string | null;
  email: string | null;
  meetingUrl: string | null;
  alternatives: FreeSlot[];
}

const HAS_OFFSET = /(?:z|[+-]\d{2}:?\d{2})$/i;
const WALL = /^(\d{4}-\d{2}-\d{2})[t\s]+(\d{1,2}):(\d{2})/i;

/** "2026-06-20T15:00" read as a wall-clock time in `timeZone`. */
export function wallClockToUtc(raw: string, timeZone: string): string | null {
  const m = raw.trim().match(WALL);
  if (!m) return null;
  const hours = Number(m[2]);
  const minutes = Number(m[3]);
  if (hours > 23 || minutes > 59) return null;
  const d = zonedToUtc(m[1]!, hours * 60 + minutes, timeZone);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * The instants a time written by the assistant could mean, most likely first.
 * A time with no offset is local to the calendar. A time with an offset is taken as written, with the
 * same digits read as local time as a second guess (models often append "Z" to a local time).
 */
export function candidateStarts(raw: string | null | undefined, timeZone: string): string[] {
  const text = (raw ?? "").trim();
  if (!text) return [];
  const out: string[] = [];
  const local = wallClockToUtc(text, timeZone);
  if (HAS_OFFSET.test(text)) {
    const ms = Date.parse(text);
    if (!Number.isNaN(ms)) out.push(new Date(ms).toISOString());
  }
  if (local && !out.includes(local)) out.push(local);
  if (out.length === 0) {
    const ms = Date.parse(text);
    if (!Number.isNaN(ms)) out.push(new Date(ms).toISOString());
  }
  return out;
}

const sameInstant = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) < 60_000;

/** Pick the reading of the requested time that is actually free; otherwise the most likely reading. */
export function resolveRequestedStart(
  raw: string | null | undefined,
  timeZone: string,
  freeStarts: string[],
): { iso: string | null; free: boolean } {
  const candidates = candidateStarts(raw, timeZone);
  for (const c of candidates) if (freeStarts.some((f) => sameInstant(f, c))) return { iso: c, free: true };
  return { iso: candidates[0] ?? null, free: false };
}

/** A few times per day over a few days, so the assistant can offer real choices instead of one morning. */
export function spreadSlots(slots: FreeSlot[], perDay = 4, maxDays = 5): FreeSlot[] {
  const byDay = new Map<string, FreeSlot[]>();
  for (const s of [...slots].sort((a, b) => a.start.localeCompare(b.start))) {
    if (!byDay.has(s.date)) byDay.set(s.date, []);
    byDay.get(s.date)!.push(s);
  }
  const out: FreeSlot[] = [];
  for (const day of [...byDay.values()].slice(0, maxDays)) {
    if (day.length <= perDay) {
      out.push(...day);
      continue;
    }
    const step = (day.length - 1) / (perDay - 1);
    const picked = new Set<number>();
    for (let i = 0; i < perDay; i++) picked.add(Math.round(i * step));
    for (const i of picked) out.push(day[i]!);
  }
  return out;
}

function weekday(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long" }).format(new Date(iso));
  } catch {
    return "";
  }
}

/** "Wednesday 2026-12-30 at 10:00" in the calendar's time zone. */
export function formatInZone(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
    return `${weekday(iso, timeZone)} ${date} at ${time}`.trim();
  } catch {
    return d.toISOString();
  }
}

/** One line per day: "- Wednesday 2026-12-30: 09:00, 11:30". */
export function availabilityLines(slots: FreeSlot[], timeZone: string): string {
  const byDay = new Map<string, FreeSlot[]>();
  for (const s of slots) {
    if (!byDay.has(s.date)) byDay.set(s.date, []);
    byDay.get(s.date)!.push(s);
  }
  return [...byDay.entries()]
    .map(([date, list]) => `- ${weekday(list[0]!.start, timeZone)} ${date}: ${list.map((s) => s.label).join(", ")}`)
    .join("\n");
}

export function cleanEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254 ? e : null;
}

export interface BookingPromptContext {
  timezone: string;
  /** Current local date and time in the calendar's time zone. */
  now: string;
  /** Free times, one line per day. Empty when nothing is free. */
  lines: string;
  knownEmail: string | null;
}

export function bookingPromptContext(avail: BookingAvailability, knownEmail: string | null, now = new Date()): BookingPromptContext {
  return {
    timezone: avail.timezone,
    now: formatInZone(now.toISOString(), avail.timezone),
    lines: availabilityLines(avail.slots, avail.timezone),
    knownEmail,
  };
}

/** What the assistant is told after the system tried to book, so its message states only what really happened. */
export function bookingResultText(o: BookingOutcome): string | null {
  const tz = o.timezone ?? DEFAULT_TIMEZONE;
  const when = o.whenIso ? `${formatInZone(o.whenIso, tz)} (${tz} time)` : "the requested time";
  if (o.kind === "booked" || o.kind === "rescheduled") {
    const verb = o.kind === "booked" ? "BOOKED" : "MOVED";
    const mail =
      o.provider === "calcom"
        ? o.email
          ? `The calendar is emailing the meeting details to ${o.email}.`
          : "No email was given, so no invitation email goes to the lead."
        : "This calendar does not email the lead; the team will share the meeting details.";
    return [
      `${verb}: the meeting now exists in the calendar for ${when}.`,
      mail,
      o.meetingUrl
        ? `Meeting link: ${o.meetingUrl}
Your reply MUST include this exact meeting link for the lead, on its own line.`
        : "No meeting link was returned by the calendar. Do not invent one; tell the lead the team will send the joining details.",
      "The team has been notified and the lead is now in the scheduled-meeting stage.",
      "Tell the lead the date and time (naming the time zone), where the details are going, and the single next step. Include the meeting link when one is provided. Do not ask them to book anything.",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (o.kind === "unavailable") {
    const alt = o.alternatives.length ? availabilityLines(o.alternatives, tz) : "";
    return [
      `NOT BOOKED: ${when} is not free in the calendar.`,
      alt
        ? `Free times you can offer instead (${tz} time):\n${alt}\nApologise briefly and offer two of them.`
        : "No other free time is available right now. Tell the lead the team will contact them to agree a time.",
      "Do not say anything is booked.",
    ].join("\n");
  }
  if (o.kind === "already_booked") {
    return [
      `NOT BOOKED: this lead already has an upcoming meeting on ${when}. A lead can hold only one upcoming meeting; a new one is possible only after that meeting is cancelled or its date has passed.`,
      o.meetingUrl ? `Meeting link: ${o.meetingUrl}` : "",
      "Remind the lead of that existing date and time (naming the time zone) and its link when one is given. If they want a different time, tell them the team will arrange the change. Do not say a new meeting is booked and do not offer other times.",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (o.kind === "failed") {
    return `NOT BOOKED: the calendar could not create the meeting for ${when}. The request was passed to the team. Tell the lead the team will confirm the time shortly. Do not say it is booked.`;
  }
  return null;
}


/** Guarantee the outgoing confirmation carries the real calendar link, even if the model omits it. */
export function bookingReplyWithMeetingLink(reply: string, outcome: BookingOutcome | null): string {
  if (!outcome || !["booked", "rescheduled", "already_booked"].includes(outcome.kind) || !outcome.meetingUrl) return reply;
  if (reply.includes(outcome.meetingUrl)) return reply;
  const label = outcome.meetingUrl.includes("meet.google.com") ? "Google Meet" : "Meeting link";
  const text = reply.trim();
  return `${text}${text ? "\n\n" : ""}${label}: ${outcome.meetingUrl}`;
}

export interface StageRow {
  stage_keys: string[] | null;
  funnel_step: string | null;
  stage_type: string | null;
  position: number | null;
  pipeline_id: string | null;
}

export const LEGACY_ORDER = [
  "NEW_LEAD", "NAME_CAPTURED", "STRUCTURAL_CONFIRMATION", "COURSE_IDENTIFIED", "DESTINATION_IDENTIFIED",
  "ACADEMIC_PROFILE_VERIFIED", "DOCUMENT_REQUESTED", "FINANCIAL_ALIGNMENT", "PARENT_CONTACT_RECEIVED",
  "QUALIFIED", "BOOKING_REQUEST_CREATED", "BOOKING_CONFIRMATION_CALL",
];

/**
 * The stage a record moves to once its meeting is booked: the Space's "appointment scheduled" stage,
 * and only when the record is still earlier in the same pipeline. Null means: leave the stage alone.
 */
export function stageAfterBooking(rows: StageRow[], currentKey: string | null | undefined): string | null {
  const current = currentKey ?? "";
  const target = rows.find((r) => r.funnel_step === "appointment_scheduled" && (r.stage_keys?.length ?? 0) > 0);
  if (!target) {
    const fallback = "BOOKING_CONFIRMATION_CALL";
    const at = LEGACY_ORDER.indexOf(current);
    return at >= 0 && at < LEGACY_ORDER.indexOf(fallback) ? fallback : null;
  }
  const here = rows.find((r) => r.stage_keys?.includes(current));
  if (!here || (here.stage_type ?? "open") !== "open") return null;
  if (here.pipeline_id !== target.pipeline_id) return null;
  if ((here.position ?? 0) >= (target.position ?? 0)) return null;
  return target.stage_keys![0]!;
}
