import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Info, ArrowRight, CheckCircle, AlertTriangle, Loader2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { usePersistentState } from "@/hooks/usePersistentState";
import { getFunnelData } from "@/lib/space/workspace.functions";
import { getConversionReportData } from "@/lib/conversions.functions";
import {
  computeFunnel, fieldDisplay, formatNumber, hasOutcome, outcomesDue, pct, rangeForPeriod, stageForKey, type ApptLite,
} from "@/lib/space/config";
import { pickLabel } from "@/lib/space/i18n";
import { useSpace } from "./SpaceProvider";
import { useRecordActions } from "./actions";
import { StagePill } from "./bits";

const PERIODS = ["today", "7d", "30d", "90d", "all"];
type Rec = Record<string, string | number | boolean | null>;
interface Drill { title: string; ids: string[] }

/** Manager dashboard. Every number is computed from the rows returned for the period, so it always drills down to records. */
export function FunnelDashboard() {
  const sp = useSpace();
  const { t, cfg } = sp;
  const actions = useRecordActions();
  const [period, setPeriod] = usePersistentState<string>("dashboard.period", "30d");
  const [drill, setDrill] = useState<Drill | null>(null);
  const fn = useServerFn(getFunnelData);
  const range = useMemo(() => rangeForPeriod(period, cfg.timezone), [period, cfg.timezone]);
  const { data, isLoading } = useQuery({
    queryKey: ["funnel", cfg.spaceId, period, range.from],
    queryFn: () => fn({ data: range }),
    enabled: sp.ready,
    staleTime: 60_000,
  });

  // Conversion tracking for Meta ads optimization
  const convFn = useServerFn(getConversionReportData);
  const { data: convData, isLoading: convLoading } = useQuery({
    queryKey: ["conversion-report", cfg.spaceId, range.from, range.to],
    queryFn: () => convFn({ data: { from: range.from, to: range.to } }),
    enabled: sp.ready,
    staleTime: 60_000,
  });

  const convReport = convData?.report ?? null;

  const m = useMemo(() => {
    const records = (data?.records ?? []) as Rec[];
    const appts = (data?.appointments ?? []) as unknown as (ApptLite & Rec)[];
    const outcomes = data?.outcomes ?? [];
    const byId = new Map(records.map((r) => [String(r["id"]), r]));
    const funnel = computeFunnel(records.map((r) => ({ id: String(r["id"]), stageKey: String(r["qualification_status"] ?? "") })), cfg);
    const wonIds = records.filter((r) => stageForKey(cfg.stages, String(r["qualification_status"] ?? ""))?.type === "won").map((r) => String(r["id"]));
    const leadIdsOf = (list: (ApptLite & Rec)[]) => [...new Set(list.map((a) => a.lead_id).filter((x): x is string => !!x))];
    const withAppt = new Set(appts.map((a) => a.lead_id));
    const bookedRecs = records.filter((r) => withAppt.has(String(r["id"]))).map((r) => String(r["id"]));
    const cancelled = appts.filter((a) => a.status === "cancelled");
    const active = appts.filter((a) => a.status !== "archived");
    const past = appts.filter((a) => !!a.appointment_date && new Date(a.appointment_date).getTime() < Date.now() && !["cancelled", "archived"].includes(a.status));
    const due = outcomesDue(appts, outcomes);
    const done = past.filter((a) => hasOutcome(a, outcomes));
    const calls = (data?.callsAttempted ?? 0) + (data?.callsCompleted ?? 0);
    const group = (keyOf: (r: Rec) => string) => {
      const g = new Map<string, string[]>();
      for (const r of records) { const k = keyOf(r) || t("dash.unknown"); g.set(k, [...(g.get(k) ?? []), String(r["id"])]); }
      return [...g.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8);
    };
    return { records, byId, funnel, wonIds, bookedRecs, appts, cancelled, active, past, due, done, calls, group, leadIdsOf };
  }, [data, cfg, t]);

  const n = (x: number) => formatNumber(cfg, x);
  const rate = (a: number, b: number) => { const p = pct(a, b); return p === null ? "—" : `${Math.round(p * 100)}%`; };
  const stepLabel = (step: string, own: string) => own || t(`step.${step}`);

  const kpis: { key: string; value: string; ids: string[] | null }[] = [
    { key: "created", value: n(m.records.length), ids: m.records.map((r) => String(r["id"])) },
    { key: "booked", value: n(m.appts.length), ids: m.leadIdsOf(m.appts) },
    { key: "booking_rate", value: rate(m.bookedRecs.length, m.records.length), ids: m.bookedRecs },
    { key: "cancel_rate", value: rate(m.cancelled.length, m.appts.length), ids: m.leadIdsOf(m.cancelled) },
    { key: "outcome_rate", value: rate(m.done.length, m.past.length), ids: m.leadIdsOf(m.done) },
    { key: "outcomes_due", value: n(m.due.length), ids: m.leadIdsOf(m.due) },
    { key: "calls", value: n(m.calls), ids: null },
    { key: "contact_rate", value: rate(data?.callsCompleted ?? 0, m.calls), ids: null },
    { key: "won", value: n(m.wonIds.length), ids: m.wonIds },
    { key: "lost", value: n(m.funnel.lostIds.length), ids: m.funnel.lostIds },
  ];
  const breakdowns: { title: string; rows: [string, string[]][] }[] = [
    { title: t("dash.by_source"), rows: m.group((r) => String(r["source"] ?? "")) },
    { title: t("dash.by_owner"), rows: m.group((r) => (r["owner_user_id"] ? sp.ownerName(String(r["owner_user_id"])) : "")) },
    ...cfg.fields.filter((f) => f.reportable).map((f) => ({
      title: t("dash.by_field", { field: pickLabel(f.labels, cfg.locale, f.code) }),
      rows: m.group((r) => fieldDisplay(cfg, f, r, t("common.yes"), t("common.no"))),
    })),
  ];
  const max = Math.max(1, m.funnel.steps[0]?.ids.length ?? 1);

  return (
    <TooltipProvider delayDuration={150}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{t("dash.tz", { tz: cfg.timezone })}</p>
          <Select value={period} onValueChange={(v) => { setPeriod(v); setDrill(null); }}>
            <SelectTrigger className="h-9 w-[170px] text-sm" aria-label={t("dash.range")}><SelectValue /></SelectTrigger>
            <SelectContent>{PERIODS.map((p) => <SelectItem key={p} value={p}>{t(`range.${p}`)}</SelectItem>)}</SelectContent>
          </Select>
        </div>

        {isLoading || !data ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {kpis.map((k) => (
                <div key={k.key} className="rounded-2xl border bg-card p-4 shadow-card">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium text-muted-foreground">{t(`kpi.${k.key}`)}</p>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button type="button" className="rounded text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring" aria-label={t(`kpi.${k.key}.def`)}>
                          <Info className="h-3.5 w-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs text-xs">{t(`kpi.${k.key}.def`)}</TooltipContent>
                    </Tooltip>
                  </div>
                  {k.ids ? (
                    <button type="button" onClick={() => setDrill({ title: t(`kpi.${k.key}`), ids: k.ids! })} className="mt-1 font-display text-2xl font-bold hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                      {k.value}
                    </button>
                  ) : <p className="mt-1 font-display text-2xl font-bold">{k.value}</p>}
                </div>
              ))}
            </div>

            <section className="rounded-2xl border bg-card p-5 shadow-card">
              <h2 className="font-display text-lg font-semibold">{t("dash.funnel")}</h2>
              <p className="mb-4 text-xs text-muted-foreground">{t("dash.funnel_def")}</p>
              {m.records.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">{t("dash.no_data")}</p> : (
                <ul className="space-y-2">
                  {m.funnel.steps.map((s) => (
                    <li key={s.step}>
                      <button
                        type="button" onClick={() => setDrill({ title: stepLabel(s.step, s.label), ids: s.ids })}
                        className="grid w-full grid-cols-[minmax(0,180px)_minmax(0,1fr)_auto] items-center gap-3 rounded-lg p-1.5 text-left hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="truncate text-sm font-medium">{stepLabel(s.step, s.label)}</span>
                        <span className="h-6 overflow-hidden rounded-md bg-muted"><span className="block h-full rounded-md bg-primary/70" style={{ width: `${Math.max(1.5, (s.ids.length / max) * 100)}%` }} /></span>
                        <span className="w-28 text-right text-sm tabular-nums">
                          <strong>{n(s.ids.length)}</strong>
                          {s.conversion !== null && <span className="ml-1.5 text-xs text-muted-foreground">{Math.round(s.conversion * 100)}% {t("dash.conversion")}</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                  <li>
                    <button type="button" onClick={() => setDrill({ title: t("step.lost"), ids: m.funnel.lostIds })} className="grid w-full grid-cols-[minmax(0,180px)_minmax(0,1fr)_auto] items-center gap-3 rounded-lg p-1.5 text-left hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="truncate text-sm font-medium text-destructive">{t("step.lost")}</span>
                      <span className="h-6 overflow-hidden rounded-md bg-muted"><span className="block h-full rounded-md bg-destructive/50" style={{ width: `${Math.max(1.5, (m.funnel.lostIds.length / max) * 100)}%` }} /></span>
                      <span className="w-28 text-right text-sm tabular-nums"><strong>{n(m.funnel.lostIds.length)}</strong></span>
                    </button>
                  </li>
                </ul>
              )}
              {m.funnel.unmappedIds.length > 0 && (
                <button type="button" onClick={() => setDrill({ title: t("setup.no_step"), ids: m.funnel.unmappedIds })} className="mt-3 text-left text-xs text-muted-foreground underline-offset-2 hover:underline">
                  {t("dash.unmapped", { n: m.funnel.unmappedIds.length })}
                </button>
              )}
            </section>

            {/* Conversion Tracking for Meta Ads Optimization */}
            <section className="rounded-2xl border bg-card p-5 shadow-card">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="flex items-center gap-2">
                  <ArrowRight className="h-4 w-4 text-primary" />
                  Meta Ads Conversion Tracking
                </CardTitle>
                {convLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                ) : convReport ? (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    {convReport.rows.length > 0 ? (
                      <>
                        <CheckCircle className="h-3 w-3 text-emerald-500" />
                        <span>Tracking active — {convReport.rows.length} sources</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-3 w-3 text-amber-500" />
                        <span>No tracked conversations yet</span>
                      </>
                    )}
                  </span>
                ) : null}
              </CardHeader>
              <CardContent>
                {!convLoading && convReport ? (
                  <>
                    <div className="grid gap-2 sm:grid-cols-3 mb-4">
                      <div className="rounded-xl border bg-muted/50 p-3 text-center">
                        <p className="text-xs text-muted-foreground">Conversations (tracked)</p>
                        <p className="font-display text-xl font-semibold">{convReport.totals.conversations}</p>
                      </div>
                      <div className="rounded-xl border bg-muted/50 p-3 text-center">
                        <p className="text-xs text-muted-foreground">Qualified</p>
                        <p className="font-display text-xl font-semibold">{convReport.totals.qualified}</p>
                      </div>
                      <div className="rounded-xl border bg-muted/50 p-3 text-center">
                        <p className="text-xs text-muted-foreground">Booked</p>
                        <p className="font-display text-xl font-semibold">{convReport.totals.booked}</p>
                      </div>
                    </div>
                    <div className="rounded-lg border bg-muted/30 p-3 mb-3">
                      <p className="text-xs font-medium mb-2">Meta Event Mapping</p>
                      <div className="grid gap-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Conversation Started</span>
                          <code className="px-1.5 py-0.5 rounded bg-muted text-primary">LeadSubmitted</code>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Lead Qualified</span>
                          <code className="px-1.5 py-0.5 rounded bg-muted text-primary">QualifiedLead</code>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Meeting Booked</span>
                          <code className="px-1.5 py-0.5 rounded bg-muted text-primary">OrderCreated</code>
                        </div>
                      </div>
                    </div>
                    <div className="rounded-lg border bg-muted/30 p-3">
                      <p className="text-xs font-medium mb-2">Top Sources</p>
                      <div className="space-y-1 max-h-40 overflow-y-auto">
                        {convReport.rows.slice(0, 5).map((row, i) => (
                          <div key={i} className="flex items-center justify-between gap-2 text-xs p-1.5 rounded hover:bg-muted/50">
                            <span className="truncate font-medium">{row.ad_id ? `Ad ${row.ad_id}` : row.keyword || row.source_method}</span>
                            <span className="text-muted-foreground">{row.leads} leads → {row.qualified} qualified → {row.booked} booked</span>
                            <span className="tabular-nums font-semibold">{row.qualified_rate ? `${Math.round(row.qualified_rate * 100)}%` : "—"}</span>
                          </div>
                        ))}
                        {convReport.rows.length === 0 && <p className="text-xs text-muted-foreground text-center py-2">No attributed conversations yet. Run ads with click-to-WhatsApp.</p>}
                      </div>
                    </div>
                    <p className="mt-3 text-xs text-muted-foreground text-center">
                      Events sent to Meta via Conversions API for Business Messaging.{' '}
                      <a href="#" className="underline hover:text-primary">Configure in Settings → Conversions</a>
                    </p>
                  </>
                ) : convLoading ? (
                  <div className="space-y-3">
                    <Skeleton className="h-8 w-full" />
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-20 w-full" />
                  </div>
                ) : (
                  <p className="text-center text-sm text-muted-foreground py-4">
                    Conversion tracking not configured. <a href="#" className="underline hover:text-primary">Enable in Settings → Conversions</a>
                  </p>
                )}
              </CardContent>
            </section>

            <div className="grid gap-4 lg:grid-cols-2">
              {breakdowns.filter((b) => b.rows.length > 0).map((b) => (
                <section key={b.title} className="rounded-2xl border bg-card p-5 shadow-card">
                  <h2 className="mb-3 text-sm font-semibold">{b.title}</h2>
                  <ul className="space-y-1">
                    {b.rows.map(([label, ids]) => (
                      <li key={label}>
                        <button type="button" onClick={() => setDrill({ title: `${b.title}: ${label}`, ids })} className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                          <span className="truncate">{label}</span>
                          <span className="tabular-nums font-semibold">{n(ids.length)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            <section className="rounded-2xl border bg-card p-5 shadow-card" aria-live="polite">
              {!drill ? <p className="text-sm text-muted-foreground">{t("dash.drill_hint")}</p> : (
                <>
                  <h2 className="text-sm font-semibold">{drill.title}</h2>
                  <p className="mb-3 text-xs text-muted-foreground">{t("dash.drill", { n: drill.ids.length })}</p>
                  <ul className="divide-y">
                    {drill.ids.slice(0, 100).map((id) => {
                      const r = m.byId.get(id);
                      return (
                        <li key={id}>
                          <button type="button" onClick={() => actions.openRecord(id)} className={cn("flex w-full items-center justify-between gap-3 py-2 text-left text-sm hover:bg-muted/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring")}>
                            <span className="min-w-0 truncate"><strong className="font-medium">{String(r?.["lead_name"] ?? r?.["phone_number"] ?? t("a.open_record"))}</strong>{r?.["lead_name"] ? <span className="ml-2 text-muted-foreground">{String(r["phone_number"] ?? "")}</span> : null}</span>
                            {r && <StagePill stageKey={String(r["qualification_status"] ?? "")} />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {drill.ids.length > 100 && <p className="mt-2 text-xs text-muted-foreground">{t("today.page", { from: 1, to: 100, total: drill.ids.length })}</p>}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </TooltipProvider>
  );
}
