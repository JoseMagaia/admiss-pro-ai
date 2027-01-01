import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { List, CalendarDays, Workflow, Zap, ArrowUpDown, CalendarCog, CalendarClock, RefreshCw, Link2, Video, PanelRightOpen, ClipboardCheck } from "lucide-react";
import { BookingsCalendar, SourceBadge, bookingSource, SOURCE_LABELS, type CalendarBooking } from "./bookings/BookingsCalendar";
import { syncCalcomBookings, getCalcomBookingLink } from "@/lib/calcom.functions";
import { useRecordActions } from "./space/actions";
import { useAuth } from "@/hooks/useAuth";
import { useSpace } from "./space/SpaceProvider";
import { zonedInputToIso, zonedInputValue, zoneOffsetLabel } from "@/lib/zoned-time";
import { toast } from "sonner";
import { StatusBadge } from "./StageBadge";
import { CalendarManager } from "./bookings/CalendarManager";
import { SlotPicker } from "./bookings/SlotPicker";
import { BulkStageMover } from "./bookings/BulkStageMover";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  listAppointments,
  updateAppointmentStatus,
  listActiveWorkflows,
  triggerLeadWorkflow,
} from "@/lib/dashboard.functions";
import { APPOINTMENT_STATUSES } from "@/lib/pipeline";
import { cn } from "@/lib/utils";
import { usePersistentState } from "@/hooks/usePersistentState";
import { useDashboardNav, matchesQuery } from "@/lib/dashboard-nav";
import { listLeadHistories } from "@/lib/lead-panel.functions";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { TouchpointButton, type HistNote } from "./bookings/TouchpointButton";

interface Appointment {
  id: string;
  phone_number: string | null;
  lead_name: string | null;
  appointment_date: string | null;
  appointment_type: string;
  status: string;
  notes: string | null;
  created_at?: string | null;
  duration_minutes?: number | null;
  meeting_url?: string | null;
  attendee_email?: string | null;
  lead_id?: string | null;
  source?: string | null;
  external_provider?: string | null;
}

const TIME_FILTERS = [
  { id: "all", label: "All time" },
  { id: "today", label: "Today" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
] as const;

const SORTS = [
  { id: "date_desc", label: "Newest first" },
  { id: "date_asc", label: "Oldest first" },
  { id: "name_asc", label: "Name A–Z" },
  { id: "status", label: "Status" },
] as const;

function withinRange(iso: string | null | undefined, range: string, timeZone: string): boolean {
  if (range === "all") return true;
  if (!iso) return false;
  const t = new Date(iso).getTime();
  if (isNaN(t)) return false;
  const now = Date.now();
  const day = 86400000;
  if (range === "today") return zonedInputValue(iso, timeZone).slice(0, 10) === zonedInputValue(new Date(), timeZone).slice(0, 10);
  if (range === "7d") return now - t <= 7 * day;
  if (range === "30d") return now - t <= 30 * day;
  return true;
}

export function BookingsTab({ openSlots = false, onSlotsOpened }: { openSlots?: boolean; onSlotsOpened?: () => void } = {}) {
  const qc = useQueryClient();
  const fn = useServerFn(listAppointments);
  const updateFn = useServerFn(updateAppointmentStatus);
  const workflowsFn = useServerFn(listActiveWorkflows);
  const triggerFn = useServerFn(triggerLeadWorkflow);
  const { data } = useQuery({
    queryKey: ["appointments"],
    queryFn: () => fn(),
    refetchInterval: 5000,
  });
  const [view, setView] = usePersistentState<"list" | "calendar" | "slots" | "manage">("bookings.view", "list");
  useEffect(() => {
    if (!openSlots) return;
    setView("slots");
    onSlotsOpened?.();
  }, [openSlots, onSlotsOpened, setView]);
  const [statusFilter, setStatusFilter] = usePersistentState<string>("bookings.status", "all");
  const [timeFilter, setTimeFilter] = usePersistentState<string>("bookings.time", "all");
  const [sort, setSort] = usePersistentState<string>("bookings.sort", "date_desc");
  const [sourceFilter, setSourceFilter] = usePersistentState<string>("bookings.source", "all");
  const { openConversation, globalQuery = "" } = useDashboardNav();
  const recordActions = useRecordActions();
  const space = useSpace();
  const tz = space.cfg.timezone;
  const tzLabel = zoneOffsetLabel(tz);
  const { profile } = useAuth();
  const canSync = profile.role === "super_admin" || profile.role === "admin";
  const syncFn = useServerFn(syncCalcomBookings);
  const linkFn = useServerFn(getCalcomBookingLink);
  const { data: calLink } = useQuery({ queryKey: ["calcom-booking-link"], queryFn: () => linkFn(), staleTime: 300_000 });
  const sync = useMutation({
    mutationFn: () => syncFn(),
    onSuccess: (r) => {
      if (r.error && !r.ok) return toast.error(r.error);
      toast.success(`Cal.com synced: ${r.created} new, ${r.updated} refreshed`);
      qc.invalidateQueries({ queryKey: ["appointments"] });
    },
    onError: () => toast.error("Could not reach Cal.com"),
  });
  const openRecordFor = (a: { lead_id?: string | null; phone_number: string | null }) =>
    a.lead_id ? recordActions.openRecord(a.lead_id) : a.phone_number ? recordActions.openRecordByPhone(a.phone_number) : undefined;
  const outcomeFor = (a: Appointment) =>
    a.lead_id
      ? recordActions.recordOutcome({ leadId: a.lead_id, name: a.lead_name ?? a.phone_number, appointmentId: a.id, appointmentDate: a.appointment_date })
      : undefined;
  const historiesFn = useServerFn(listLeadHistories);
  const phones = useMemo(
    () => Array.from(new Set(((data?.appointments ?? []) as Appointment[]).map((a) => a.phone_number).filter(Boolean) as string[])),
    [data],
  );
  const { data: histData } = useQuery({
    queryKey: ["lead-histories", phones],
    queryFn: () => historiesFn({ data: { phones } }),
    enabled: phones.length > 0,
  });
  const historyByPhone = useMemo(() => {
    const m = new Map<string, HistNote[]>();
    for (const n of (histData?.notes ?? []) as unknown as HistNote[]) {
      const k = n.phone_number ?? "";
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(n);
    }
    return m;
  }, [histData]);
  const [pickedWorkflow, setPickedWorkflow] = useState<Record<string, string>>({});


  const { data: workflowsData } = useQuery({
    queryKey: ["active-workflows"],
    queryFn: () => workflowsFn(),
  });
  const workflows = (workflowsData?.workflows ?? []) as Array<{ id: string; name: string }>;

  const update = useMutation({
    mutationFn: (vars: { id: string; status: (typeof APPOINTMENT_STATUSES)[number]; appointment_date?: string | null }) =>
      updateFn({ data: vars }),
    onSuccess: (r) => {
      const res = r as { ok: boolean; error?: string | null; warning?: string | null };
      qc.invalidateQueries({ queryKey: ["appointments"] });
      if (!res.ok) return toast.error(res.error ?? "Update failed");
      if (res.warning) toast.warning(res.warning);
      else toast.success("Booking updated");
    },
    onError: () => toast.error("Update failed"),
  });

  const trigger = useMutation({
    mutationFn: (vars: { workflowId: string; phone: string }) => triggerFn({ data: vars }),
    onSuccess: (r) => {
      const res = r as { ok: boolean; error?: string };
      if (res.ok) {
        toast.success("Workflow triggered");
        qc.invalidateQueries({ queryKey: ["workflow-states"] });
      } else {
        toast.error(res.error ?? "Could not trigger workflow");
      }
    },
    onError: () => toast.error("Could not trigger workflow"),
  });

  const allAppointments = (data?.appointments ?? []) as Appointment[];

  const appointments = useMemo(() => {
    const filtered = allAppointments.filter((a) => {
      if (!matchesQuery(globalQuery, a.lead_name, a.phone_number)) return false;
      if (statusFilter !== "all" && a.status !== statusFilter) return false;
      if (sourceFilter !== "all" && bookingSource(a) !== sourceFilter) return false;
      if (!withinRange(a.appointment_date ?? a.created_at ?? null, timeFilter, tz)) return false;
      return true;
    });
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sort === "name_asc") return (a.lead_name ?? "").localeCompare(b.lead_name ?? "");
      if (sort === "status") return a.status.localeCompare(b.status);
      const at = new Date(a.appointment_date ?? a.created_at ?? 0).getTime();
      const bt = new Date(b.appointment_date ?? b.created_at ?? 0).getTime();
      return sort === "date_asc" ? at - bt : bt - at;
    });
    return sorted;
  }, [allAppointments, statusFilter, sourceFilter, timeFilter, sort, globalQuery]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={view === "list" ? "default" : "outline"}
          onClick={() => setView("list")}
        >
          <List className="mr-1 h-4 w-4" /> List
        </Button>
        <Button
          size="sm"
          variant={view === "calendar" ? "default" : "outline"}
          onClick={() => setView("calendar")}
        >
          <CalendarDays className="mr-1 h-4 w-4" /> Calendar
        </Button>
        <Button
          size="sm"
          variant={view === "slots" ? "default" : "outline"}
          onClick={() => setView("slots")}
        >
          <CalendarClock className="mr-1 h-4 w-4" /> Book a slot
        </Button>
        <Button
          size="sm"
          variant={view === "manage" ? "default" : "outline"}
          onClick={() => setView("manage")}
        >
          <CalendarCog className="mr-1 h-4 w-4" /> Calendars
        </Button>

        <div className={cn("ml-auto flex flex-wrap items-center gap-2", view !== "list" && view !== "calendar" && "hidden")}>
          {calLink?.url && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1 px-2 text-xs"
              onClick={() => {
                void navigator.clipboard?.writeText(calLink.url as string);
                toast.success("Booking link copied");
              }}
            >
              <Link2 className="h-3.5 w-3.5" /> Copy booking link
            </Button>
          )}
          {canSync && calLink?.enabled && (
            <Button size="sm" variant="outline" className="h-8 gap-1 px-2 text-xs" onClick={() => sync.mutate()} disabled={sync.isPending}>
              <RefreshCw className={cn("h-3.5 w-3.5", sync.isPending && "animate-spin")} /> Sync Cal.com
            </Button>
          )}
          <BulkStageMover />
          <Select value={sourceFilter} onValueChange={setSourceFilter}>
            <SelectTrigger className="h-8 w-[125px] text-xs" aria-label="Booking source">
              <SelectValue placeholder="Source" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sources</SelectItem>
              {(Object.keys(SOURCE_LABELS) as Array<keyof typeof SOURCE_LABELS>).map((k) => (
                <SelectItem key={k} value={k}>
                  {SOURCE_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="h-8 w-[130px] text-xs">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {APPOINTMENT_STATUSES.map((s) => (
                <SelectItem key={s} value={s} className="capitalize">
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={timeFilter} onValueChange={setTimeFilter}>
            <SelectTrigger className="h-8 w-[120px] text-xs">
              <SelectValue placeholder="Time" />
            </SelectTrigger>
            <SelectContent>
              {TIME_FILTERS.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger className="h-8 w-[140px] text-xs">
              <ArrowUpDown className="mr-1 h-3.5 w-3.5" />
              <SelectValue placeholder="Sort" />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {view === "manage" ? (
        <CalendarManager />
      ) : view === "slots" ? (
        <SlotPicker />
      ) : view === "list" ? (

        <div className="overflow-x-auto rounded-2xl border bg-card shadow-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3 font-semibold">Lead</th>
                <th className="px-4 py-3 font-semibold">Phone</th>
                <th className="px-4 py-3 font-semibold">Type</th>
                <th className="px-4 py-3 font-semibold">Date <span className="font-normal text-muted-foreground">({tzLabel})</span></th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Touchpoints</th>
                <th className="px-4 py-3 font-semibold">Actions</th>
                <th className="px-4 py-3 font-semibold">Workflow</th>
              </tr>
            </thead>
            <tbody>
              {appointments.map((a) => {
                const hist = historyByPhone.get(a.phone_number ?? "") ?? [];
                const tpCount = hist.filter((n) => n.body.startsWith("[Touchpoint]")).length;
                return (
                <HoverCard key={a.id} openDelay={400} closeDelay={100}>
                <HoverCardTrigger asChild>
                <tr
                  onClick={(e) => {
                    if (!a.phone_number) return;
                    if ((e.target as HTMLElement).closest("button,input,select,a,[role=combobox],[role=dialog]")) return;
                    openConversation(a.phone_number);
                  }}
                  className="cursor-pointer border-b last:border-0 hover:bg-muted/30"
                >
                  <td className="px-4 py-3 font-medium">
                    <div className="flex items-center gap-1.5">
                      <span>{a.lead_name ?? "—"}</span>
                      {(a.lead_id || a.phone_number) && (
                        <button
                          type="button"
                          onClick={() => openRecordFor(a)}
                          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-primary"
                          aria-label="Open record"
                          title="Open record"
                        >
                          <PanelRightOpen className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <SourceBadge booking={a} />
                      {a.meeting_url && (
                        <a
                          href={a.meeting_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                        >
                          <Video className="h-3 w-3" /> Join
                        </a>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {a.phone_number ? (
                      <button
                        type="button"
                        onClick={() => openConversation(a.phone_number!)}
                        className="hover:text-primary hover:underline"
                        title="Open conversation"
                      >
                        {a.phone_number}
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-3 capitalize">{a.appointment_type}</td>
                  <td className="px-4 py-3">
                    <Input
                      type="datetime-local"
                      key={a.appointment_date ?? "none"}
                      aria-label={`Date and time (${tzLabel})`}
                      defaultValue={zonedInputValue(a.appointment_date, tz)}
                      onBlur={(e) => {
                        const next = e.target.value ? zonedInputToIso(e.target.value, tz) : null;
                        if (!next || next === (a.appointment_date ? new Date(a.appointment_date).toISOString() : null)) return;
                        update.mutate({
                          id: a.id,
                          status: a.status as (typeof APPOINTMENT_STATUSES)[number],
                          appointment_date: next,
                        });
                      }}
                      className="h-8 w-44 text-xs"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={a.status} />
                  </td>
                  <td className="px-4 py-3">
                    {a.phone_number ? <TouchpointButton phone={a.phone_number} count={tpCount} /> : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {APPOINTMENT_STATUSES.map((s) => (
                        <button
                          key={s}
                          onClick={() => update.mutate({ id: a.id, status: s })}
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[11px] font-medium capitalize transition-colors",
                            a.status === s
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground hover:bg-muted/70",
                          )}
                        >
                          {s}
                        </button>
                      ))}
                      {a.lead_id && a.status !== "cancelled" && a.appointment_date && new Date(a.appointment_date).getTime() < Date.now() && (
                        <button
                          type="button"
                          onClick={() => outcomeFor(a)}
                          className="inline-flex items-center gap-1 rounded-full border border-primary/40 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10"
                        >
                          <ClipboardCheck className="h-3 w-3" /> Outcome
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {a.phone_number ? (
                      <div className="flex items-center gap-1.5">
                        <Select
                          value={pickedWorkflow[a.id] ?? ""}
                          onValueChange={(v) => setPickedWorkflow((m) => ({ ...m, [a.id]: v }))}
                        >
                          <SelectTrigger className="h-8 w-[160px] text-xs">
                            <Workflow className="mr-1 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <SelectValue placeholder="Assign…" />
                          </SelectTrigger>
                          <SelectContent>
                            {workflows.length === 0 ? (
                              <SelectItem value="__none" disabled>
                                No workflows
                              </SelectItem>
                            ) : (
                              workflows.map((w) => (
                                <SelectItem key={w.id} value={w.id}>
                                  {w.name}
                                </SelectItem>
                              ))
                            )}
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 px-2 text-xs"
                          disabled={!pickedWorkflow[a.id] || trigger.isPending}
                          onClick={() =>
                            trigger.mutate({ workflowId: pickedWorkflow[a.id], phone: a.phone_number! })
                          }
                        >
                          <Zap className="h-3.5 w-3.5" /> Trigger
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
                </HoverCardTrigger>
                <HoverCardContent side="top" align="start" className="w-96 max-h-80 overflow-y-auto">
                  <p className="mb-2 text-xs font-semibold">
                    Lead history · {tpCount} touchpoint{tpCount === 1 ? "" : "s"}
                  </p>
                  {hist.length === 0 && <p className="text-xs text-muted-foreground">No history logged yet.</p>}
                  <div className="space-y-2">
                    {hist.slice(0, 30).map((n) => (
                      <div key={n.id} className="rounded-md border bg-muted/30 p-2 text-xs">
                        <div className="mb-0.5 flex justify-between gap-2 text-[10px] text-muted-foreground">
                          <span>{n.author_label ?? "Agent"}</span>
                          <span>{space.date(n.created_at)}</span>
                        </div>
                        <p className="whitespace-pre-wrap">{n.body}</p>
                      </div>
                    ))}
                  </div>
                </HoverCardContent>
                </HoverCard>
                );
              })}
              {appointments.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">
                    No bookings found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <BookingsCalendar
          bookings={appointments as CalendarBooking[]}
          onOpenChat={openConversation}
          onOpenRecord={openRecordFor}
          onRecordOutcome={(b) => outcomeFor(b as Appointment)}
          onSetStatus={(id, status) => update.mutate({ id, status })}
        />
      )}
    </div>
  );
}
