import { useEffect, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowUpDown, CalendarClock, ExternalLink, Inbox, MessageSquare, Phone, PhoneCall } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { usePersistentState } from "@/hooks/usePersistentState";
import { bulkUpdateRecords, getToday } from "@/lib/space/workspace.functions";
import { fieldDisplay, TODAY_SORTS, type TodaySort } from "@/lib/space/config";
import { pickLabel } from "@/lib/space/i18n";
import { useDashboardNav } from "@/lib/dashboard-nav";
import { useSpace } from "./SpaceProvider";
import { useRecordActions } from "./actions";
import { Meta, SlaBadge, StagePill } from "./bits";

const UNASSIGNED = "__none";

/** Landing surface: role-based work queues answering "what do I do next?". */
export function TodayTab() {
  const sp = useSpace();
  const { t, cfg } = sp;
  const qc = useQueryClient();
  const nav = useDashboardNav();
  const actions = useRecordActions();
  const [queue, setQueue] = usePersistentState<string | null>("today.queue", null);
  const [sort, setSort] = usePersistentState<TodaySort>("today.sort", "recommended");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulk, setBulk] = useState<{ ownerId?: string | null; stage?: string } | null>(null);

  const fn = useServerFn(getToday);
  const bulkFn = useServerFn(bulkUpdateRecords);
  const { data, isLoading } = useQuery({
    queryKey: ["today", cfg.spaceId, queue, page, sort],
    queryFn: () => fn({ data: { queue, page, sort } }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  useEffect(() => { setPage(0); setSelected([]); }, [queue, sort]);

  const bulkMut = useMutation({
    mutationFn: () => bulkFn({ data: { ids: selected, ...bulk } }),
    onSuccess: (r) => {
      setBulk(null);
      if (!r.ok) return toast.error(t(r.error === "forbidden" ? "err.forbidden" : "err.generic"));
      toast.success(t("bulk.done", { n: r.updated }));
      setSelected([]);
      for (const k of ["today", "leads", "record"]) void qc.invalidateQueries({ queryKey: [k] });
    },
  });

  const queues = data?.queues ?? [];
  const active = data?.active ?? null;
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const size = data?.pageSize ?? 25;
  const listFields = cfg.fields.filter((f) => f.showInList);
  const activeMapped = queues.find((q) => q.code === active)?.mapped ?? true;
  const toggle = (id: string) => setSelected((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const selectable = rows.map((r) => r.leadId).filter((x): x is string => !!x);

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("nav.today")} className="flex gap-2 overflow-x-auto pb-1">
        {isLoading && queues.length === 0 && [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11 w-36 shrink-0 rounded-full" />)}
        {queues.map((q) => (
          <button
            key={q.code} role="tab" aria-selected={active === q.code} onClick={() => setQueue(q.code)}
            className={cn(
              "flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
              active === q.code ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
            )}
          >
            {t(`queue.${q.code}`)}
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", active === q.code ? "bg-primary-foreground/20" : q.count > 0 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
              {q.count}
            </span>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-sm text-muted-foreground">
          {total > 0 ? t("today.page", { from: page * size + 1, to: Math.min(total, (page + 1) * size), total }) : ""}
        </span>
        <Select value={sort} onValueChange={(v) => setSort(v as TodaySort)}>
          <SelectTrigger className="h-9 w-[210px] shrink-0 gap-1.5 text-xs" aria-label={t("today.sort")}>
            <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {TODAY_SORTS.map((s) => <SelectItem key={s} value={s}>{t(`today.sort.${s}`)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {sp.isManager && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 shadow-card">
          <span className="text-sm font-medium">{t("a.selected", { n: selected.length })}</span>
          <Select value="" onValueChange={(v) => setBulk({ ownerId: v === UNASSIGNED ? null : v })}>
            <SelectTrigger className="h-9 w-[190px] text-xs" aria-label={t("a.assign")}><SelectValue placeholder={t("a.assign")} /></SelectTrigger>
            <SelectContent>
              <SelectItem value={UNASSIGNED}>{t("f.unassigned")}</SelectItem>
              {cfg.team.map((m) => <SelectItem key={m.userId} value={m.userId}>{m.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value="" onValueChange={(v) => setBulk({ stage: v })}>
            <SelectTrigger className="h-9 w-[190px] text-xs" aria-label={t("a.change_stage")}><SelectValue placeholder={t("a.change_stage")} /></SelectTrigger>
            <SelectContent>
              {cfg.stages.filter((s) => s.keys[0]).map((s) => <SelectItem key={s.id} value={s.keys[0] as string}>{sp.stageName(s.keys[0])}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>{t("a.clear")}</Button>
        </div>
      )}

      {isLoading && rows.length === 0 ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 w-full rounded-2xl" />)}</div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border bg-card p-10 text-center shadow-card">
          <Inbox className="mx-auto mb-3 h-8 w-8 text-muted-foreground" aria-hidden />
          <p className="font-medium">{t("today.empty")}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{t(activeMapped ? "today.empty_hint" : "today.setup_hint")}</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {sp.isManager && selectable.length > 0 && (
            <li className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
              <Checkbox
                id="today-all"
                checked={selectable.every((id) => selected.includes(id))}
                onCheckedChange={(c) => setSelected(c ? [...new Set([...selected, ...selectable])] : selected.filter((x) => !selectable.includes(x)))}
              />
              <label htmlFor="today-all">{t("common.all")}</label>
            </li>
          )}
          {rows.map((r, i) => {
            const stage = sp.stageOf(r.stageKey);
            const target = r.leadId ? { leadId: r.leadId, name: r.name ?? r.phone, appointmentId: r.appointment?.id ?? null, appointmentDate: r.appointment?.date ?? null } : null;
            const overdue = !!r.nextActionAt && new Date(r.nextActionAt).getTime() < Date.now();
            return (
              <li key={`${r.leadId ?? "a"}-${r.appointment?.id ?? i}`} className="rounded-2xl border bg-card p-4 shadow-card">
                <div className="flex items-start gap-3">
                  {sp.isManager && r.leadId && (
                    <Checkbox className="mt-1" checked={selected.includes(r.leadId)} onCheckedChange={() => toggle(r.leadId!)} aria-label={t("a.select_row", { name: r.name ?? r.phone ?? "" })} />
                  )}
                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button" disabled={!r.leadId} onClick={() => r.leadId && actions.openRecord(r.leadId)}
                        className="truncate text-left font-display text-base font-semibold hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {r.name ?? r.phone ?? "—"}
                      </button>
                      {r.stageKey && <StagePill stageKey={r.stageKey} />}
                      <SlaBadge stage={stage} enteredAt={r.stageEnteredAt} />
                      {r.outcomeDue && <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-medium text-destructive">{t("ws.outcome_due")}</span>}
                      {r.appointment?.date && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-accent/20 px-2 py-0.5 text-xs font-medium text-accent-foreground">
                          <CalendarClock className="h-3 w-3" aria-hidden /> {sp.date(r.appointment.date)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
                      <Meta label={t("f.phone")}>{r.phone ?? "—"}</Meta>
                      <Meta label={t("f.owner")}>{sp.ownerName(r.ownerId)}</Meta>
                      <Meta label={t("f.next_action")}>
                        {r.nextActionAt
                          ? <span className={cn(overdue && "font-semibold text-destructive")}>{r.nextAction ?? "—"} · {sp.rel(r.nextActionAt)}</span>
                          : <span className="text-muted-foreground">{t("f.no_next_action")}</span>}
                      </Meta>
                      <Meta label={t("f.attempts")}>{r.attempts}{r.lastDisposition ? ` · ${sp.tax("call_disposition", r.lastDisposition)}` : ""}</Meta>
                      <Meta label={t("f.last_activity")}>{r.lastActivityAt ? sp.rel(r.lastActivityAt) : "—"}</Meta>
                      {listFields.map((f) => {
                        const v = fieldDisplay(cfg, f, r.record, t("common.yes"), t("common.no"));
                        return v ? <Meta key={f.code} label={pickLabel(f.labels, cfg.locale, f.code)}>{v}</Meta> : null;
                      })}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {r.phone && <Button asChild size="sm" variant="outline" className="min-h-10"><a href={`tel:${r.phone}`}><Phone className="mr-1.5 h-3.5 w-3.5" />{t("a.call")}</a></Button>}
                      {r.phone && <Button size="sm" variant="outline" className="min-h-10" onClick={() => nav.openConversation(r.phone!)}><MessageSquare className="mr-1.5 h-3.5 w-3.5" />{t("a.message")}</Button>}
                      {target && <Button size="sm" variant="outline" className="min-h-10" onClick={() => actions.logActivity(target)}><PhoneCall className="mr-1.5 h-3.5 w-3.5" />{t("a.log_call")}</Button>}
                      {target && (r.outcomeDue || r.appointment) && (
                        <Button size="sm" className="min-h-10" variant={r.outcomeDue ? "default" : "outline"} onClick={() => actions.recordOutcome(target)}>{t("a.record_outcome")}</Button>
                      )}
                      {r.leadId && <Button size="sm" variant="ghost" className="min-h-10" onClick={() => actions.openRecord(r.leadId!)}><ExternalLink className="mr-1.5 h-3.5 w-3.5" />{t("a.open_record")}</Button>}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {total > size && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{t("today.page", { from: page * size + 1, to: Math.min(total, (page + 1) * size), total })}</span>
          <span className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>{t("today.prev")}</Button>
            <Button size="sm" variant="outline" disabled={(page + 1) * size >= total} onClick={() => setPage((p) => p + 1)}>{t("today.next")}</Button>
          </span>
        </div>
      )}

      <AlertDialog open={!!bulk} onOpenChange={(o) => !o && setBulk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("bulk.confirm_title", { n: selected.length })}</AlertDialogTitle>
            <AlertDialogDescription>
              {bulk?.stage
                ? t("bulk.confirm_stage", { n: selected.length, stage: sp.stageName(bulk.stage) })
                : t("bulk.confirm_owner", { n: selected.length, owner: sp.ownerName(bulk?.ownerId ?? null) })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("a.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); bulkMut.mutate(); }}>{t("a.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
