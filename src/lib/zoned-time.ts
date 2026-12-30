// Show and edit instants as wall-clock time in a Space's time zone, whatever the device's zone is.
// Pure and client-safe.
import { wallClockToUtc } from "./chat-booking";

function parts(d: Date, timeZone: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat("en-CA", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(d)) out[p.type] = p.value;
  return out;
}

/** "YYYY-MM-DDTHH:MM" of an instant in `timeZone` (the value a datetime-local input takes). */
export function zonedInputValue(iso: string | Date | null | undefined, timeZone: string): string {
  if (!iso) return "";
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    const p = parts(d, timeZone);
    return `${p["year"]}-${p["month"]}-${p["day"]}T${p["hour"]}:${p["minute"]}`;
  } catch {
    return d.toISOString().slice(0, 16);
  }
}

/** A datetime-local value typed as wall-clock time in `timeZone` -> ISO instant. */
export function zonedInputToIso(value: string, timeZone: string): string | null {
  return wallClockToUtc(value, timeZone);
}

/** A Date whose local fields (hours, day...) equal the wall clock in `timeZone`; for date-fns layout and formatting only. */
export function toZonedDate(iso: string | Date, timeZone: string): Date {
  const v = zonedInputValue(iso, timeZone);
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return iso instanceof Date ? iso : new Date(iso);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

/** "GMT+2" for a zone at a given instant. */
export function zoneOffsetLabel(timeZone: string, at: Date = new Date()): string {
  try {
    const name = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "shortOffset" })
      .formatToParts(at).find((p) => p.type === "timeZoneName")?.value;
    return name ?? timeZone;
  } catch {
    return timeZone;
  }
}
