// What an agent knows about a lead before it answers: meetings, team activity and the rules that
// follow from them. Pure and client-safe: no database, no network.
import { formatInZone, LEGACY_ORDER, type StageRow } from "./chat-booking";

export interface LeadAppointment {
  id: string;
  status: string;
  appointment_date: string | null;
  appointment_type?: string | null;
  meeting_url?: string | null;
  external_booking_uid?: string | null;
  attendee_email?: string | null;
  source?: string | null;
  created_at?: string | null;
}

export interface LeadActivity {
  event_type: string;
  occurred_at: string;
  actor_label?: string | null;
  disposition_code?: string | null;
  summary?: string | null;
  metadata?: Record<string, unknown> | null;
}

const OPEN_STATUSES = ["pending", "confirmed"];

/**
 * The meeting that blocks a new booking: not cancelled, not finished, and still in the future.
 * A lead may hold one at a time; a cancelled meeting or one whose date has passed frees them.
 */
export function activeBooking<T extends LeadAppointment>(appointments: T[], now = new Date()): T | null {
  const upcoming = appointments
    .filter((a) => OPEN_STATUSES.includes(a.status) && a.appointment_date && Date.parse(a.appointment_date) > now.getTime())
    .sort((a, b) => Date.parse(a.appointment_date!) - Date.parse(b.appointment_date!));
  return upcoming[0] ?? null;
}

/** An open booking request that has no time yet: the row a new booking fills in instead of adding another. */
export function openBookingRequest<T extends LeadAppointment>(appointments: T[]): T | null {
  return (
    appointments.find(
      (a) => a.status === "pending" && !a.appointment_date && !a.external_booking_uid && (a.appointment_type ?? "booking") === "booking",
    ) ?? null
  );
}

/**
 * A lead never goes back to a stage it already passed. Returns the stage to save: the proposed one,
 * or the current one when the proposal is an earlier step of the same pipeline.
 */
export function keepStageProgress(rows: StageRow[], current: string | null | undefined, proposed: string): string {
  if (!current || current === proposed) return proposed;
  const here = rows.find((r) => r.stage_keys?.includes(current));
  const there = rows.find((r) => r.stage_keys?.includes(proposed));
  if (here && there) {
    if (here.pipeline_id !== there.pipeline_id) return proposed;
    // Leaving for a closed stage (won, lost, disqualified) is a decision, not a step back.
    if ((there.stage_type ?? "open") !== "open") return proposed;
    return (there.position ?? 0) < (here.position ?? 0) ? current : proposed;
  }
  const a = LEGACY_ORDER.indexOf(current);
  const b = LEGACY_ORDER.indexOf(proposed);
  return a >= 0 && b >= 0 && b < a ? current : proposed;
}

function day(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const words = (s: unknown) => String(s ?? "").replace(/_/g, " ").toLowerCase();

function meetingLine(a: LeadAppointment, timeZone: string, now: Date): string {
  if (!a.appointment_date) return `- Meeting request without a time yet (${a.status}).`;
  const when = `${formatInZone(a.appointment_date, timeZone)} (${timeZone} time)`;
  const future = Date.parse(a.appointment_date) > now.getTime();
  const state =
    a.status === "cancelled" ? "CANCELLED" : future && OPEN_STATUSES.includes(a.status) ? `UPCOMING, ${a.status}` : `PAST, ${a.status}`;
  const link = a.meeting_url && state.startsWith("UPCOMING") ? ` Link: ${a.meeting_url}` : "";
  return `- ${state}: ${when}.${link}`;
}

function activityLine(a: LeadActivity, timeZone: string, stageLabel: (key: string) => string): string | null {
  const who = a.actor_label ? ` (${a.actor_label})` : "";
  const note = a.summary ? ` — "${clip(a.summary)}"` : "";
  const m = a.metadata ?? {};
  const at = day(a.occurred_at, timeZone);
  switch (a.event_type) {
    case "stage_changed":
      return m["to"] ? `- ${at}: stage moved ${m["from"] ? `from ${stageLabel(String(m["from"]))} ` : ""}to ${stageLabel(String(m["to"]))}${who}.` : null;
    case "call_attempted":
    case "call_completed":
      return `- ${at}: phone call by the team, result: ${words(a.disposition_code) || (a.event_type === "call_completed" ? "answered" : "no answer")}${who}${note}.`;
    case "outcome_recorded":
      return `- ${at}: meeting outcome recorded: ${words(a.disposition_code) || "see note"}${m["next_step"] ? `, next step: ${words(m["next_step"])}` : ""}${who}${note}.`;
    case "note_added":
      return a.summary ? `- ${at}: team note${who}${note}.` : null;
    case "appointment_booked":
    case "appointment_rescheduled":
    case "appointment_cancelled":
    case "record_created":
    case "message":
      return null; // meetings are listed above from the live Bookings list; messages are in the conversation
    default:
      return a.summary ? `- ${at}: ${words(a.event_type)}${who}${note}.` : null;
  }
}

export interface LeadHistoryInput {
  appointments: LeadAppointment[];
  activities: LeadActivity[];
  timeZone: string;
  /** Total messages exchanged with this lead so far. */
  messageCount?: number;
  stageLabel?: (key: string) => string;
  now?: Date;
}

/** The "what happened so far" block every agent reads before it replies. */
export function leadHistoryBrief(input: LeadHistoryInput): string {
  const now = input.now ?? new Date();
  const label = input.stageLabel ?? ((k: string) => k);
  const active = activeBooking(input.appointments, now);
  const meetings = [...input.appointments]
    .sort((a, b) => Date.parse(b.appointment_date ?? b.created_at ?? "") - Date.parse(a.appointment_date ?? a.created_at ?? ""))
    .slice(0, 5)
    .map((a) => meetingLine(a, input.timeZone, now));
  const events = input.activities
    .map((a) => activityLine(a, input.timeZone, label))
    .filter((l): l is string => Boolean(l))
    .slice(0, 12);

  const lines = [
    "=== LEAD HISTORY IN THE APP (recorded by the system and the team — treat as facts) ===",
    typeof input.messageCount === "number"
      ? input.messageCount > 1
        ? `This is an ongoing conversation: ${input.messageCount} messages exchanged so far. Do not greet or introduce yourself again.`
        : "This is the lead's first message."
      : "",
    "Meetings:",
    meetings.length ? meetings.join("\n") : "- none",
    "Team activity, most recent first:",
    events.length ? events.join("\n") : "- none",
    "\n=== HOW TO USE THE HISTORY ===",
    "- Read the lead memory, this history and the conversation before you reply.",
    "- Never ask again for something that is already in the lead memory or that the lead already answered in the conversation. Acknowledge it and move to the next missing item.",
    "- Never restart the conversation and never move the lead back to a stage it already passed.",
    "- One upcoming meeting per lead. A new meeting may be booked only when the previous one was cancelled or its date has passed.",
    active
      ? `- THIS LEAD ALREADY HAS AN UPCOMING MEETING: ${formatInZone(active.appointment_date!, input.timeZone)} (${input.timeZone} time)${
          active.meeting_url ? `, link ${active.meeting_url}` : ""
        }. Do not offer times and do not book or request another meeting. If asked, remind them of this date, time and link. If they want another time or to cancel, tell them the team will arrange it.`
      : "",
  ];
  return lines.filter(Boolean).join("\n");
}
