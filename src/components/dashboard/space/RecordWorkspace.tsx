import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Bot, CalendarClock, ClipboardCheck, CreditCard, FileText, Link2, Loader2, MessageSquare, NotebookPen, Phone, Pin, PinOff,
  Sparkles, UserRound, AlertTriangle,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { assignOwner, changeStage, getRecord, logActivity, pinActivity } from "@/lib/space/workspace.functions";
import { CALL_EVENTS, PAYMENT_EVENTS, fieldDisplay, hasOutcome, missingRequired, type ApptLite, type OutcomeLite } from "@/lib/space/config";
import { pickLabel } from "@/lib/space/i18n";
import { useDashboardNav } from "@/lib/dashboard-nav";
import { useSpace } from "./SpaceProvider";
import { useRecordActions } from "./actions";
import { Meta, SlaBadge, StagePill } from "./bits";

type Activity = NonNullable<Awaited<ReturnType<typeof getRecord>>>["activities"][number];
const TABS = ["timeline", "conversation", "calls", "appointments", "payments", "files", "notes"] as const;
type Tab = (typeof TABS)[number];
const UNASSIGNED = "__none";

function parse(meta: string): Record<string, unknown> {
  try { return JSON.parse(meta) as Record<string, unknown>; } catch { return {}; }
}

/** One place to understand a record: stage, owner, next action, qualification, history, conversation, appointments, payments, files. */
export function RecordWorkspace({ leadId, onClose }: { leadId: string | null; onClose: () => void }) {
  const sp = useSpace();
  const { t, cfg } = sp;
  const qc = useQueryClient();
  const actions = useRecordActions();
  const nav = useDashboardNav();
  const [tab, setTab] = useState<Tab>("timeline");
  const [typeFilter, setTypeFilter] = useState("all");
  const [actorFilter, setActorFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [note, setNote] = useState("");
  const [pendingStage, setPendingStage] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const getFn = useServerFn(getRecord);
  const stageFn = useServerFn(changeStage);
  const ownerFn = useServerFn(assignOwner);
  const pinFn = useServerFn(pinActivity);
  const logFn = useServerFn(logActivity);

  const { data, isLoading } = useQuery({
    queryKey: ["record", leadId],
    queryFn: () => getFn({ data: { id: leadId! } }),
    enabled: !!leadId,
  });
  const refresh = () => {
    for (const k of ["record", "today", "leads", "dashboard-stats", "funnel"]) void qc.invalidateQueries({ queryKey: [k] });
  };

  const stageMut = useMutation({
    mutationFn: (v: { stage: string; overrideReason?: string }) => stageFn({ data: { leadId: leadId!, ...v } }),
    onSuccess: (r, v) => {
      if (r.ok) { setPendingStage(null); setReason(""); refresh(); return; }
      if (r.error === "outcome_required") { setPendingStage(v.stage); toast.error(t("out.blocked")); return; }
      toast.error(t(r.error === "forbidden" ? "err.forbidden" : "err.generic"));
    },
  });
  const ownerMut = useMutation({
    mutationFn: (ownerId: string | null) => ownerFn({ data: { leadId: leadId!, ownerId } }),
    onSuccess: (r) => (r.ok ? refresh() : toast.error(t(r.error === "forbidden" ? "err.forbidden" : "err.generic"))),
  });
  const pinMut = useMutation({ mutationFn: (v: { id: string; pinned: boolean }) => pinFn({ data: v }), onSuccess: refresh });
  const noteMut = useMutation({
    mutationFn: () => logFn({ data: { leadId: leadId!, type: "note", note: note.trim() } }),
    onSuccess: (r) => { if (r.ok) { setNote(""); refresh(); } else toast.error(t("err.generic")); },
  });

  const row = data?.row ?? null;
  const record = row?.record ?? {};
  const stage = sp.stageOf(row?.stageKey);
  const target = row?.leadId ? { leadId: row.leadId, name: row.name ?? row.phone, appointmentId: row.outcomeDue ? row.appointment?.id ?? null : null, appointmentDate: row.outcomeDue ? row.appointment?.date ?? null : null } : null;

  const activities = useMemo(() => data?.activities ?? [], [data]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activities
      .filter((a) => typeFilter === "all" || a.type === typeFilter)
      .filter((a) => actorFilter === "all" || a.actorType === actorFilter)
      .filter((a) => !q || `${a.summary ?? ""} ${a.actorLabel ?? ""} ${sp.t(`ev.${a.type}`)} ${a.disposition ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (a.at < b.at ? 1 : -1));
  }, [activities, typeFilter, actorFilter, search, sp]);

  const detail = (a: Activity): string => {
    const m = parse(a.metadata);
    if (a.type === "stage_changed") return [m["from"], m["to"]].filter(Boolean).map((k) => sp.stageName(String(k))).join(" → ");
    if (a.type === "owner_changed") return sp.ownerName((m["to"] as string | null) ?? null);
    if (CALL_EVENTS.includes(a.type)) return sp.tax("call_disposition", a.disposition);
    if (a.type === "outcome_recorded") return [sp.tax("appointment_outcome", a.disposition), sp.tax("next_step", (m["next_step"] as string | null) ?? null)].filter(Boolean).join(" · ");
    if (a.type.startsWith("appointment_")) return m["appointment_date"] ? sp.date(String(m["appointment_date"])) : "";
    return "";
  };

  const ActivityItem = ({ a }: { a: Activity }) => (
    <li className="relative border-l pl-4">
      <span className={cn("absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full", a.pinned ? "bg-warning" : "bg-primary")} aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">
            {t(`ev.${a.type}`)}
            {detail(a) && <span className="font-normal text-muted-foreground"> · {detail(a)}</span>}
          </p>
          {a.summary && <p className="mt-0.5 whitespace-pre-wrap text-sm text-foreground/90">{a.summary}</p>}
          <p className="mt-0.5 text-xs text-muted-foreground">
            {sp.date(a.at)} · {a.actorType === "user" ? (a.actorId ? sp.ownerName(a.actorId) : a.actorLabel ?? t("actor.user")) : t(`actor.${a.actorType}`)}
            {a.backfilled && <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px]">{t("ws.imported")}</span>}
          </p>
        </div>
        <button
          type="button"
          onClick={() => pinMut.mutate({ id: a.id, pinned: !a.pinned })}
          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t(a.pinned ? "a.unpin" : "a.pin")}
        >
          {a.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
        </button>
      </div>
    </li>
  );
  const Empty = ({ k }: { k: string }) => <p className="py-8 text-center text-sm text-muted-foreground">{t(k)}</p>;

  const groups = useMemo(() => {
    const out: { code: string; label: string; fields: typeof cfg.fields }[] = [];
    for (const f of cfg.fields.filter((x) => x.showInWorkspace)) {
      let g = out.find((x) => x.code === f.group);
      if (!g) { g = { code: f.group, label: pickLabel(f.groupLabels, cfg.locale, f.group), fields: [] }; out.push(g); }
      g.fields.push(f);
    }
    return out;
  }, [cfg]);
  const missing = row ? missingRequired(cfg, record) : [];
  const outcomes = (data?.outcomes ?? []) as unknown as (OutcomeLite & Record<string, string | null>)[];
  const tabIcon: Record<Tab, typeof Phone> = { timeline: ClipboardCheck, conversation: MessageSquare, calls: Phone, appointments: CalendarClock, payments: CreditCard, files: FileText, notes: NotebookPen };
  const files = (data?.messages ?? []).filter((m) => m["attachment_url"]);

  return (
    <Sheet open={!!leadId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <SheetHeader className="space-y-3 border-b px-5 py-4 text-left">
          {isLoading || !data ? (
            <>
              <SheetTitle className="sr-only">{t("a.open_record")}</SheetTitle>
              <SheetDescription className="sr-only">{t("common.loading")}</SheetDescription>
              {isLoading ? <Skeleton className="h-16 w-full" /> : <p className="py-6 text-sm text-muted-foreground">{t("ws.not_found")}</p>}
            </>
          ) : row && (
            <>
              <div className="flex flex-wrap items-center gap-2 pr-8">
                <SheetTitle className="font-display text-xl">{row.name ?? row.phone}</SheetTitle>
                <StagePill stageKey={row.stageKey} />
                <SlaBadge stage={stage} enteredAt={row.stageEnteredAt} />
                <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", data.humanTakeover ? "bg-accent/20 text-accent-foreground" : "bg-primary/10 text-primary")}>
                  {data.humanTakeover ? <UserRound className="h-3 w-3" aria-hidden /> : <Bot className="h-3 w-3" aria-hidden />}
                  {t(data.humanTakeover ? "ws.human_mode" : "ws.ai_mode")}
                </span>
                {row.outcomeDue && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-medium text-destructive">
                    <AlertTriangle className="h-3 w-3" aria-hidden /> {t("ws.outcome_due")}
                  </span>
                )}
              </div>
              <SheetDescription className="sr-only">{row.phone}</SheetDescription>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Meta label={t("f.phone")}>{row.phone}</Meta>
                <Meta label={t("f.next_action")}>
                  {row.nextActionAt ? (
                    <span className={cn(new Date(row.nextActionAt).getTime() < Date.now() && "font-semibold text-destructive")}>
                      {row.nextAction ?? t("f.next_action")} · {sp.rel(row.nextActionAt)}
                    </span>
                  ) : <span className="text-muted-foreground">{t("f.no_next_action")}</span>}
                </Meta>
                <Meta label={t("f.attempts")}>{row.attempts}{row.lastDisposition ? ` · ${sp.tax("call_disposition", row.lastDisposition)}` : ""}</Meta>
                <Meta label={t("f.source")}>{row.source ? row.source : "—"}{row.score !== null ? ` · ${t("f.score")} ${row.score}` : ""}</Meta>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button asChild size="sm" variant="outline"><a href={`tel:${row.phone ?? ""}`}><Phone className="mr-1.5 h-3.5 w-3.5" />{t("a.call")}</a></Button>
                <Button size="sm" variant="outline" onClick={() => { if (row.phone) { onClose(); nav.openConversation(row.phone); } }}>
                  <MessageSquare className="mr-1.5 h-3.5 w-3.5" />{t("a.message")}
                </Button>
                <Button size="sm" onClick={() => target && actions.logActivity(target)}>{t("a.log_activity")}</Button>
                <Button size="sm" variant={row.outcomeDue ? "default" : "outline"} onClick={() => target && actions.recordOutcome(target)}>{t("a.record_outcome")}</Button>
                <Button size="sm" variant="outline" onClick={() => target && actions.logActivity(target, "payment_requested")}>
                  <CreditCard className="mr-1.5 h-3.5 w-3.5" />{t("a.payment_request")}
                </Button>
                <Select value={row.stageKey} onValueChange={(v) => stageMut.mutate({ stage: v })}>
                  <SelectTrigger className="h-9 w-[190px] text-xs" aria-label={t("a.change_stage")}><SelectValue placeholder={t("a.change_stage")} /></SelectTrigger>
                  <SelectContent>
                    {cfg.stages.flatMap((s) => s.keys.map((k) => (
                      <SelectItem key={k} value={k}>
                        {sp.stageName(k)}{s.keys.length > 1 ? ` · ${sp.stepName(k)}` : ""}
                      </SelectItem>
                    )))}
                    {!cfg.stages.some((s) => s.keys.includes(row.stageKey)) && <SelectItem value={row.stageKey}>{sp.stageName(row.stageKey)}</SelectItem>}
                  </SelectContent>
                </Select>
                <Select value={row.ownerId ?? UNASSIGNED} onValueChange={(v) => ownerMut.mutate(v === UNASSIGNED ? null : v)}>
                  <SelectTrigger className="h-9 w-[170px] text-xs" aria-label={t("a.assign")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={UNASSIGNED}>{t("f.unassigned")}</SelectItem>
                    {cfg.team.filter((m) => sp.isManager || m.userId === cfg.userId || m.userId === row.ownerId).map((m) => (
                      <SelectItem key={m.userId} value={m.userId}>{m.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="sm" variant="ghost"
                  onClick={() => { void navigator.clipboard?.writeText(window.location.href); toast.success(t("a.link_copied")); }}
                >
                  <Link2 className="mr-1.5 h-3.5 w-3.5" />{t("a.copy_link")}
                </Button>
              </div>
              {pendingStage && sp.isManager && (
                <div className="flex flex-wrap items-end gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-medium">{t("out.override")}</p>
                    <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("out.override_reason")} aria-label={t("out.override_reason")} maxLength={500} />
                  </div>
                  <Button size="sm" variant="destructive" disabled={!reason.trim() || stageMut.isPending} onClick={() => stageMut.mutate({ stage: pendingStage, overrideReason: reason })}>{t("a.confirm")}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setPendingStage(null)}>{t("a.cancel")}</Button>
                </div>
              )}
            </>
          )}
        </SheetHeader>

        {row && data && (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[280px_minmax(0,1fr)] lg:overflow-hidden">
            <aside className="space-y-4 border-b p-5 lg:overflow-y-auto lg:border-b-0 lg:border-r">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("ws.summary")}</h3>
              {missing.length > 0 && (
                <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-xs">
                  <p className="mb-1 font-semibold">{t("ws.missing")}</p>
                  <p>{missing.map((f) => pickLabel(f.labels, cfg.locale, f.code)).join(", ")}</p>
                </div>
              )}
              <div className="space-y-1">
                <Meta label={t("f.stage")}>{sp.stageName(row.stageKey)}{stage && stage.keys.length > 1 ? ` · ${sp.stepName(row.stageKey)}` : ""}</Meta>
                <Meta label={t("f.owner")}>{sp.ownerName(row.ownerId)}</Meta>
                <Meta label={t("f.created")}>{sp.date(String(record["created_at"] ?? ""), false)}</Meta>
              </div>
              {groups.map((g) => (
                <div key={g.code}>
                  <h4 className="mb-1 text-xs font-semibold text-muted-foreground">{g.label}</h4>
                  <dl className="divide-y text-sm">
                    {g.fields.map((f) => {
                      const v = fieldDisplay(cfg, f, record, t("common.yes"), t("common.no"));
                      return (
                        <div key={f.code} className="flex justify-between gap-3 py-1.5">
                          <dt className="text-muted-foreground">{pickLabel(f.labels, cfg.locale, f.code)}</dt>
                          <dd className={cn("max-w-[60%] text-right font-medium", !v && "font-normal text-muted-foreground")}>{v || "—"}</dd>
                        </div>
                      );
                    })}
                  </dl>
                </div>
              ))}
              {record["notes"] && (
                <div className="rounded-lg bg-muted/50 p-3 text-sm">
                  <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
                    <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden /> {t("ws.ai_summary")}
                    <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">{t("ws.ai_generated")}</span>
                  </p>
                  <p className="whitespace-pre-wrap text-foreground/90">{String(record["notes"])}</p>
                </div>
              )}
            </aside>

            <section className="flex min-h-0 flex-col">
              <div role="tablist" className="flex shrink-0 gap-1 overflow-x-auto border-b px-3 py-2">
                {TABS.map((id) => {
                  const Icon = tabIcon[id];
                  return (
                    <button
                      key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                      className={cn("flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                        tab === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden />{t(`ws.${id}`)}
                    </button>
                  );
                })}
              </div>
              <div className="flex-1 p-5 lg:overflow-y-auto">
                {tab === "timeline" && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap gap-2">
                      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("ws.search_timeline")} aria-label={t("ws.search_timeline")} className="h-9 w-48" />
                      <Select value={typeFilter} onValueChange={setTypeFilter}>
                        <SelectTrigger className="h-9 w-[190px] text-xs" aria-label={t("ws.all_events")}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t("ws.all_events")}</SelectItem>
                          {[...new Set(activities.map((a) => a.type))].map((x) => <SelectItem key={x} value={x}>{t(`ev.${x}`)}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={actorFilter} onValueChange={setActorFilter}>
                        <SelectTrigger className="h-9 w-[140px] text-xs" aria-label={t("ws.all_actors")}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">{t("ws.all_actors")}</SelectItem>
                          {["user", "ai", "system", "integration"].map((x) => <SelectItem key={x} value={x}>{t(`actor.${x}`)}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    {filtered.length === 0 ? <Empty k="ws.empty_timeline" /> : <ul className="space-y-4">{filtered.map((a) => <ActivityItem key={a.id} a={a} />)}</ul>}
                  </div>
                )}
                {tab === "conversation" && (
                  data.messages.length === 0 ? <Empty k="ws.empty_conversation" /> : (
                    <div className="space-y-2">
                      {data.messages.length >= 60 && <p className="text-xs text-muted-foreground">{t("ws.older_messages", { n: 60 })}</p>}
                      {[...data.messages].reverse().map((m) => {
                        const mine = String(m["sender"] ?? "") !== "lead" && String(m["sender"] ?? "") !== "user";
                        return (
                          <div key={String(m["id"])} className={cn("max-w-[85%] rounded-2xl px-3 py-2 text-sm", mine ? "ml-auto bg-primary/10" : "bg-muted")}>
                            <p className="whitespace-pre-wrap break-words">{String(m["message_content"] ?? "")}</p>
                            <p className="mt-1 text-[10px] text-muted-foreground">{mine ? t("ws.you") : t("ws.contact")} · {sp.date(String(m["received_at"] ?? ""))}</p>
                          </div>
                        );
                      })}
                    </div>
                  )
                )}
                {tab === "calls" && (() => {
                  const calls = activities.filter((a) => CALL_EVENTS.includes(a.type));
                  return calls.length === 0 ? <Empty k="ws.empty_calls" /> : <ul className="space-y-4">{calls.map((a) => <ActivityItem key={a.id} a={a} />)}</ul>;
                })()}
                {tab === "appointments" && (
                  data.appointments.length === 0 ? <Empty k="ws.empty_appointments" /> : (
                    <ul className="space-y-2">
                      {data.appointments.map((a) => {
                        const ap = a as unknown as ApptLite & Record<string, string | null>;
                        const past = !!ap.appointment_date && new Date(ap.appointment_date).getTime() < Date.now();
                        const done = hasOutcome(ap, outcomes);
                        const needs = past && !done && !["cancelled", "archived"].includes(ap.status);
                        return (
                          <li key={ap.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
                            <div>
                              <p className="text-sm font-medium">{sp.date(ap.appointment_date)}</p>
                              <p className="text-xs text-muted-foreground">
                                {t(`status.${ap.status}`)}
                                {done && ` · ${sp.tax("appointment_outcome", outcomes.find((o) => o.appointment_id === ap.id || o.lead_id === ap.lead_id)?.["outcome"] ?? null)}`}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              {ap["meeting_url"] && <Button asChild size="sm" variant="outline"><a href={String(ap["meeting_url"])} target="_blank" rel="noreferrer">Link</a></Button>}
                              {needs && (
                                <Button size="sm" onClick={() => actions.recordOutcome({ leadId: row.leadId!, name: row.name, appointmentId: ap.id, appointmentDate: ap.appointment_date })}>
                                  {t("a.record_outcome")}
                                </Button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )
                )}
                {tab === "payments" && (() => {
                  const pays = activities.filter((a) => PAYMENT_EVENTS.includes(a.type));
                  return pays.length === 0 ? <Empty k="ws.empty_payments" /> : <ul className="space-y-4">{pays.map((a) => <ActivityItem key={a.id} a={a} />)}</ul>;
                })()}
                {tab === "files" && (
                  files.length === 0 ? <Empty k="ws.empty_files" /> : (
                    <ul className="space-y-2">
                      {files.map((m) => (
                        <li key={String(m["id"])} className="flex items-center justify-between gap-3 rounded-xl border p-3 text-sm">
                          <span className="flex min-w-0 items-center gap-2">
                            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                            <a className="truncate font-medium text-primary underline-offset-2 hover:underline" href={String(m["attachment_url"])} target="_blank" rel="noreferrer">
                              {String(m["attachment_kind"] ?? m["attachment_mime"] ?? t("ws.files"))}
                            </a>
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">{sp.date(String(m["received_at"] ?? ""))}</span>
                        </li>
                      ))}
                    </ul>
                  )
                )}
                {tab === "notes" && (() => {
                  const notes = activities.filter((a) => a.type === "note_added");
                  return (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("ws.note_placeholder")} aria-label={t("a.add_note")} />
                        <Button size="sm" disabled={!note.trim() || noteMut.isPending} onClick={() => noteMut.mutate()}>
                          {noteMut.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}{t("a.add_note")}
                        </Button>
                      </div>
                      {notes.length === 0 ? <Empty k="ws.empty_notes" /> : <ul className="space-y-4">{notes.map((a) => <ActivityItem key={a.id} a={a} />)}</ul>}
                    </div>
                  );
                })()}
              </div>
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
