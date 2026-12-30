import { useMemo, useState } from "react";
import {
  addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, startOfDay, startOfMonth, startOfWeek,
} from "date-fns";
import { ChevronLeft, ChevronRight, ExternalLink, MessageSquare, PanelRightOpen, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { usePersistentState } from "@/hooks/usePersistentState";
import { StatusBadge } from "../StageBadge";
import { useSpace } from "../space/SpaceProvider";
import { toZonedDate, zoneOffsetLabel } from "@/lib/zoned-time";

export interface CalendarBooking {
  id: string;
  phone_number: string | null;
  lead_name: string | null;
  appointment_date: string | null;
  status: string;
  duration_minutes?: number | null;
  meeting_url?: string | null;
  attendee_email?: string | null;
  lead_id?: string | null;
  source?: string | null;
  external_provider?: string | null;
}

export type BookingSource = "calcom" | "chat" | "app";
export const SOURCE_LABELS: Record<BookingSource, string> = { calcom: "Cal.com", chat: "In-chat", app: "In-app" };

/** Where a booking came from: booked directly on Cal.com, agreed in chat, or made in the app. */
export function bookingSource(b: Pick<CalendarBooking, "source" | "external_provider">): BookingSource {
  if (b.source === "calcom") return "calcom";
  if (b.source === "chat" || b.external_provider === "calcom") return "chat";
  return "app";
}

const TONE: Record<string, string> = {
  pending: "border-warning/60 bg-warning/20 text-warning-foreground",
  confirmed: "border-primary/40 bg-primary/10 text-primary",
  completed: "border-success/40 bg-success/15 text-success",
  cancelled: "border-destructive/30 bg-destructive/10 text-destructive line-through",
};
const HOURS = Array.from({ length: 15 }, (_, i) => i + 7); // 07:00 – 21:00
const HOUR_PX = 52;
type Mode = "day" | "week" | "month";

export function SourceBadge({ booking }: { booking: Pick<CalendarBooking, "source" | "external_provider"> }) {
  const s = bookingSource(booking);
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium", s === "calcom" ? "bg-accent/20 text-accent-foreground" : s === "chat" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
      {SOURCE_LABELS[s]}
    </span>
  );
}

interface Props {
  bookings: CalendarBooking[];
  onOpenChat: (phone: string) => void;
  onOpenRecord: (b: CalendarBooking) => void;
  onRecordOutcome: (b: CalendarBooking) => void;
  onSetStatus: (id: string, status: "pending" | "confirmed" | "completed" | "cancelled") => void;
}

/** Day / Week / Month calendar of bookings (times shown in the Space's time zone, GMT+2 by default). */
export function BookingsCalendar({ bookings, onOpenChat, onOpenRecord, onRecordOutcome, onSetStatus }: Props) {
  const [mode, setMode] = usePersistentState<Mode>("bookings.calendar.mode", "week");
  const tz = useSpace().cfg.timezone;
  const today = toZonedDate(new Date(), tz);
  const [anchor, setAnchor] = useState(() => startOfDay(toZonedDate(new Date(), tz)));
  const [openId, setOpenId] = useState<string | null>(null);
  const [dayList, setDayList] = useState<Date | null>(null);

  const dated = useMemo(
    () => bookings.filter((b) => b.appointment_date).map((b) => ({ b, at: toZonedDate(b.appointment_date as string, tz) })).sort((x, y) => x.at.getTime() - y.at.getTime()),
    [bookings, tz],
  );
  const onDay = (d: Date) => dated.filter((x) => isSameDay(x.at, d));
  const open = bookings.find((b) => b.id === openId) ?? null;
  const unscheduled = bookings.filter((b) => !b.appointment_date).length;

  const shift = (dir: 1 | -1) => setAnchor((a) => (mode === "day" ? addDays(a, dir) : mode === "week" ? addWeeks(a, dir) : addMonths(a, dir)));
  const weekStart = startOfWeek(anchor, { weekStartsOn: 1 });
  const days = mode === "day" ? [anchor] : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const title =
    mode === "day" ? format(anchor, "EEEE, d MMM yyyy")
      : mode === "week" ? `${format(weekStart, "d MMM")} – ${format(addDays(weekStart, 6), "d MMM yyyy")}`
        : format(anchor, "MMMM yyyy");

  const monthCells = useMemo(() => {
    const first = startOfWeek(startOfMonth(anchor), { weekStartsOn: 1 });
    const last = endOfWeek(endOfMonth(anchor), { weekStartsOn: 1 });
    const out: Date[] = [];
    for (let d = first; d <= last; d = addDays(d, 1)) out.push(d);
    return out;
  }, [anchor]);

  const Chip = ({ b, at, compact }: { b: CalendarBooking; at: Date; compact?: boolean }) => (
    <button
      type="button"
      onClick={() => setOpenId(b.id)}
      className={cn("w-full truncate rounded-md border px-1.5 py-0.5 text-left text-[11px] font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring", TONE[b.status] ?? "bg-muted")}
      title={`${format(at, "HH:mm")} · ${b.lead_name ?? b.phone_number ?? "Booking"}`}
    >
      {format(at, "HH:mm")} {compact ? "" : "· "}{b.lead_name ?? b.phone_number ?? "Booking"}
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border bg-card p-0.5">
          {(["day", "week", "month"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={cn("rounded-md px-3 py-1.5 text-sm font-medium capitalize", mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}>
              {m}
            </button>
          ))}
        </div>
        <Button size="sm" variant="outline" onClick={() => setAnchor(startOfDay(today))}>Today</Button>
        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => shift(-1)} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></Button>
        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => shift(1)} aria-label="Next"><ChevronRight className="h-4 w-4" /></Button>
        <h2 className="font-display text-base font-semibold">{title}</h2>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">Times in {zoneOffsetLabel(tz)} · {tz}</span>
        {unscheduled > 0 && <span className="ml-auto text-xs text-muted-foreground">{unscheduled} without a date — see List</span>}
      </div>

      {mode === "month" ? (
        <div className="overflow-hidden rounded-2xl border bg-card shadow-card">
          <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {Array.from({ length: 7 }, (_, i) => <div key={i} className="py-2">{format(addDays(weekStart, i), "EEE")}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {monthCells.map((d) => {
              const items = onDay(d);
              return (
                <div key={d.toISOString()} className={cn("min-h-24 space-y-1 border-b border-r p-1.5", !isSameMonth(d, anchor) && "bg-muted/30 text-muted-foreground")}>
                  <button type="button" onClick={() => { setAnchor(d); setMode("day"); }} className={cn("flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium hover:bg-muted", isSameDay(d, today) && "bg-primary text-primary-foreground hover:bg-primary")}>
                    {format(d, "d")}
                  </button>
                  {items.slice(0, 3).map(({ b, at }) => <Chip key={b.id} b={b} at={at} compact />)}
                  {items.length > 3 && (
                    <button type="button" onClick={() => setDayList(d)} className="text-[11px] font-medium text-primary hover:underline">+{items.length - 3} more</button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-card shadow-card">
          <div className={cn("grid", mode === "day" ? "min-w-[320px] grid-cols-[56px_1fr]" : "min-w-[840px] grid-cols-[56px_repeat(7,minmax(0,1fr))]")}>
            <div className="border-b bg-muted/40" />
            {days.map((d) => (
              <div key={d.toISOString()} className={cn("border-b border-l bg-muted/40 py-2 text-center text-xs font-semibold", isSameDay(d, today) && "text-primary")}>
                {format(d, "EEE d")}
              </div>
            ))}
            <div>
              {HOURS.map((h) => <div key={h} style={{ height: HOUR_PX }} className="border-b pr-1.5 pt-0.5 text-right text-[10px] text-muted-foreground">{String(h).padStart(2, "0")}:00</div>)}
            </div>
            {days.map((d) => {
              const items = onDay(d);
              const early = items.filter(({ at }) => at.getHours() < HOURS[0]! || at.getHours() > HOURS[HOURS.length - 1]!);
              return (
                <div key={d.toISOString()} className="relative border-l" style={{ height: HOUR_PX * HOURS.length }}>
                  {HOURS.map((h) => <div key={h} style={{ height: HOUR_PX }} className="border-b border-dashed border-border/60" />)}
                  {items.filter((x) => !early.includes(x)).map(({ b, at }) => {
                    const top = (at.getHours() - HOURS[0]! + at.getMinutes() / 60) * HOUR_PX;
                    const height = Math.max(22, ((b.duration_minutes ?? 30) / 60) * HOUR_PX - 2);
                    return (
                      <button
                        key={b.id} type="button" onClick={() => setOpenId(b.id)}
                        style={{ top, height }}
                        className={cn("absolute inset-x-1 overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-[11px] leading-tight focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring", TONE[b.status] ?? "bg-muted")}
                      >
                        <span className="font-semibold">{format(at, "HH:mm")}</span> {b.lead_name ?? b.phone_number ?? "Booking"}
                      </button>
                    );
                  })}
                  {early.length > 0 && (
                    <button type="button" onClick={() => setDayList(d)} className="absolute inset-x-1 bottom-1 rounded bg-muted px-1 text-[10px] font-medium text-muted-foreground hover:text-foreground">
                      +{early.length} outside 07–21h
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {dated.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No bookings match these filters. Change the filters, or use “Book a slot” to add one.</p>}

      <Dialog open={!!dayList} onOpenChange={(o) => !o && setDayList(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{dayList ? format(dayList, "EEEE, d MMM yyyy") : ""}</DialogTitle>
            <DialogDescription>{dayList ? `${onDay(dayList).length} bookings` : ""}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">{dayList && onDay(dayList).map(({ b, at }) => <Chip key={b.id} b={b} at={at} />)}</div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpenId(null)}>
        <DialogContent className="sm:max-w-md">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle>{open.lead_name ?? open.phone_number ?? "Booking"}</DialogTitle>
                <DialogDescription>
                  {open.appointment_date ? `${format(toZonedDate(open.appointment_date, tz), "EEEE, d MMM yyyy · HH:mm")} (${zoneOffsetLabel(tz)})` : "No date"} · {open.duration_minutes ?? 30} min
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={open.status} />
                  <SourceBadge booking={open} />
                </div>
                <dl className="space-y-1 text-sm">
                  {open.phone_number && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Phone</dt><dd>{open.phone_number}</dd></div>}
                  {open.attendee_email && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Email</dt><dd className="truncate">{open.attendee_email}</dd></div>}
                </dl>
                <div className="flex flex-wrap gap-1.5">
                  {(["pending", "confirmed", "completed", "cancelled"] as const).map((s) => (
                    <button key={s} type="button" onClick={() => onSetStatus(open.id, s)} className={cn("rounded-full px-2.5 py-1 text-xs font-medium capitalize", open.status === s ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/70")}>
                      {s}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  {open.meeting_url && (
                    <Button asChild size="sm"><a href={open.meeting_url} target="_blank" rel="noreferrer"><Video className="mr-1.5 h-3.5 w-3.5" />Join meeting<ExternalLink className="ml-1.5 h-3 w-3" /></a></Button>
                  )}
                  {open.phone_number && (
                    <Button size="sm" variant="outline" onClick={() => { setOpenId(null); onOpenChat(open.phone_number as string); }}><MessageSquare className="mr-1.5 h-3.5 w-3.5" />Open chat</Button>
                  )}
                  {(open.lead_id || open.phone_number) && (
                    <Button size="sm" variant="outline" onClick={() => { setOpenId(null); onOpenRecord(open); }}><PanelRightOpen className="mr-1.5 h-3.5 w-3.5" />Open record</Button>
                  )}
                  {open.lead_id && open.status !== "cancelled" && (
                    <Button size="sm" variant="outline" onClick={() => { setOpenId(null); onRecordOutcome(open); }}>Record outcome</Button>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
