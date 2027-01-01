import { useCallback, useState, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { writeViewAs } from "@/lib/view-as";
import {
  CalendarClock,
  Check,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Home,
  Inbox,
  ListChecks,
  Lock,
  MessageCircle,
  PackageCheck,
  Sparkles,
  TrendingUp,
  Wallet,
  X,
  History,
  FileText,
  AlertCircle,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { translate, type Terms } from "@/lib/space/i18n";
import type { PortalBranding } from "@/lib/client-portal";
import {
  getPortalActions,
  getPortalAppointments,
  getPortalContext,
  getPortalFunnel,
  getPortalHome,
  getPortalOutcomes,
  getPortalConversationHistory,
  getPortalLeadHistory,
  disputePortalOutcome,
  markPortalAttendance,
  markPortalOutcomePaid,
} from "@/lib/client-portal.functions";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Section = "home" | "appointments" | "outcomes" | "history";

const UPGRADE_KEYS = [
  "growth_insights",
  "revenue_view",
  "crm_lite",
  "team_access",
  "custom_reports",
  "priority_capacity",
  "reactivation",
  "reviews_referrals",
] as const;

const STATUS_STYLES: Record<string, string> = {
  delivered: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  confirmed: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  invoiced: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  paid: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  disputed: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  no_show: "bg-muted text-muted-foreground",
};

// The portal stays current on its own: new bookings, outcomes and balances appear
// within seconds, and immediately when the client returns to the tab or reconnects.
const LIVE = { refetchInterval: 10_000, refetchOnWindowFocus: "always", refetchOnReconnect: "always", staleTime: 0 } as const;

/**
 * The client's results area. Shows only delivered outcomes, upcoming
 * commitments, the client's own actions and money state — never process, AI or
 * internal operations. All labels come from the Space's configuration.
 */
export function PortalApp() {
  const qc = useQueryClient();
  const [section, setSection] = useState<Section>("home");
  const ctxFn = useServerFn(getPortalContext);
  const homeFn = useServerFn(getPortalHome);
  const apptsFn = useServerFn(getPortalAppointments);
  const outcomesFn = useServerFn(getPortalOutcomes);
  const actionsFn = useServerFn(getPortalActions);
  const funnelFn = useServerFn(getPortalFunnel);
  const convHistoryFn = useServerFn(getPortalConversationHistory);
  const leadHistoryFn = useServerFn(getPortalLeadHistory);

  const { data: ctxData } = useQuery({ queryKey: ["portal-context"], queryFn: () => ctxFn(), ...LIVE, refetchInterval: 60000 });
  const { data: homeData } = useQuery({ queryKey: ["portal-home"], queryFn: () => homeFn(), ...LIVE });
  const { data: apptsData } = useQuery({ queryKey: ["portal-appointments"], queryFn: () => apptsFn(), ...LIVE });
  const { data: outcomesData } = useQuery({ queryKey: ["portal-outcomes"], queryFn: () => outcomesFn(), ...LIVE });
  const { data: actionsData } = useQuery({ queryKey: ["portal-actions"], queryFn: () => actionsFn(), ...LIVE });
  const { data: funnelData } = useQuery({ queryKey: ["portal-funnel"], queryFn: () => funnelFn(), ...LIVE, refetchInterval: 30_000 });
  const { data: convHistoryData } = useQuery({ queryKey: ["portal-conv-history"], queryFn: () => convHistoryFn({ data: { limit: 100 } }), ...LIVE, refetchInterval: 30_000 });

  const ctx = ctxData?.context ?? null;
  const locale = (ctx?.locale ?? "en") as "en" | "pt" | "es";
  const terms = (ctx?.terms ?? {}) as Terms;
  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(locale, terms, key, vars),
    [locale, terms],
  );
  const branding: PortalBranding = ctx?.branding ?? { name: null, logo_url: null, primary_color: null };
  const money = (v: number, currency: string) => {
    try {
      return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }).format(v);
    } catch {
      return `${currency} ${v}`;
    }
  };
  const when = (iso: string | null) => {
    if (!iso) return "—";
    try {
      return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
    } catch {
      return new Date(iso).toLocaleString();
    }
  };

  const invalidate = () => {
    for (const key of ["portal-home", "portal-appointments", "portal-outcomes", "portal-actions", "portal-funnel"]) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
  };

  const attendanceFn = useServerFn(markPortalAttendance);
  const disputeFn = useServerFn(disputePortalOutcome);
  const paidFn = useServerFn(markPortalOutcomePaid);
  const attendance = useMutation({
    mutationFn: (vars: { id: string; attended: boolean }) =>
      attendanceFn({ data: { appointmentId: vars.id, attended: vars.attended } }),
    onSuccess: (r) => {
      if (r.ok) {
        toast.success(t("portal.attended"));
        invalidate();
      } else toast.error(t(r.error === "preview" ? "viewas.read_only" : "err.generic"));
    },
  });

  const home = homeData?.home ?? null;
  const appointments = (apptsData?.appointments ?? []) as Array<any>;
  const outcomes = (outcomesData?.outcomes ?? []) as Array<any>;
  const actions = (actionsData?.actions ?? []) as Array<any>;
  const funnel = (funnelData?.funnel ?? []) as Array<{ key: string; count: number }>;
  const flags = ctx?.plan_flags ?? {};
  const currency = ctx?.currency ?? "USD";

  if (ctxData && !ctxData.ok) {
    return <div className="flex min-h-screen items-center justify-center p-8 text-center text-muted-foreground">{t("portal.no_access")}</div>;
  }

  const ring = home?.goal_ratio ?? null;

  return (
    <div className="min-h-screen bg-gradient-to-b from-background to-muted/30 pb-20 md:pb-6">
      {ctx?.preview && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-amber-500/15 px-4 py-2 text-center text-xs font-medium text-amber-900 dark:text-amber-200">
          <span>{t("viewas.banner", { role: "Client" })} · {t("viewas.read_only")}</span>
          <button
            type="button"
            className="rounded-md border border-current px-2 py-0.5 hover:bg-amber-500/20"
            onClick={() => { writeViewAs(null); window.location.assign("/dashboard"); }}
          >
            {t("viewas.exit")}
          </button>
        </div>
      )}
      {/* Client-facing header: the client's own brand first, FLIQ as the operator. */}
      <header className="border-b bg-card/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-4">
          {branding.logo_url ? (
            <img src={branding.logo_url} alt="" className="h-10 w-10 rounded-xl object-cover" />
          ) : (
            <div
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-lg font-bold text-primary"
              style={branding.primary_color ? { backgroundColor: `${branding.primary_color}22`, color: branding.primary_color } : undefined}
            >
              {(branding.name ?? "F").charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-lg font-semibold">{branding.name ?? "FLIQ"}</p>
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Sparkles className="h-3 w-3" /> {t("portal.operated_by")}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={async () => {
              writeViewAs(null);
              await supabase.auth.signOut();
              window.location.href = "/auth";
            }}
          >
            {t("portal.logout")}
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 px-4 py-5">
        {section === "home" && (
          <>
            {/* Result cards */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Card
                icon={<Check className="h-4 w-4 text-emerald-600" />}
                label={t("portal.month_delivered")}
                value={String(home?.month_delivered ?? 0)}
                tone="good"
              />
              <Card
                icon={<CalendarClock className="h-4 w-4 text-sky-600" />}
                label={t("portal.today")}
                value={String(home?.today_count ?? 0)}
              />
              <Card
                icon={<CalendarClock className="h-4 w-4 text-sky-600" />}
                label={t("portal.tomorrow")}
                value={String(home?.tomorrow_count ?? 0)}
              />
              <Card
                icon={<CircleAlert className="h-4 w-4 text-amber-600" />}
                label={t("portal.needs_you")}
                value={String(home?.needs_you ?? 0)}
                tone={(home?.needs_you ?? 0) > 0 ? "warn" : "neutral"}
                onClick={() => setSection("appointments")}
              />
            </div>

            {/* Goal + balance */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="flex items-center gap-5 rounded-2xl border bg-card p-5 shadow-card">
                <GoalRing ratio={ring} label={t("portal.goal_progress", { n: home?.month_delivered ?? 0, total: home?.month_goal ?? 0 })} />
                <div>
                  <p className="text-sm font-medium">{t("portal.month_goal")}</p>
                  <p className="mt-1 text-2xl font-semibold">
                    {home?.month_delivered ?? 0}
                    <span className="text-muted-foreground"> / {home?.month_goal ?? 0}</span>
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Money label={t("portal.value_delivered")} value={money(home?.balance?.delivered_value ?? 0, currency)} icon={<PackageCheck className="h-4 w-4 text-emerald-600" />} />
                <Money label={t("portal.value_paid")} value={money(home?.balance?.paid_value ?? 0, currency)} icon={<Wallet className="h-4 w-4 text-emerald-600" />} />
                <Money label={t("portal.value_pending")} value={money(home?.balance?.invoiced_value ?? 0, currency)} icon={<Wallet className="h-4 w-4 text-amber-600" />} />
                <Money label={t("portal.value_disputed")} value={money(home?.balance?.disputed_value ?? 0, currency)} icon={<CircleAlert className="h-4 w-4 text-red-600" />} />
              </div>
            </div>

            {/* Needs-you actions */}
            <SectionCard title={t("portal.actions")} icon={<ListChecks className="h-4 w-4" />}>
              {actions.length === 0 && <p className="p-4 text-sm text-muted-foreground">{t("portal.empty_actions")}</p>}
              {actions.slice(0, 6).map((a) => (
                <div key={a.id} className="flex items-center gap-3 border-b p-4 last:border-0">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {a.kind === "attendance"
                        ? t("portal.action.attendance", { name: a.title })
                        : a.kind === "pay"
                          ? t("portal.action.pay", { name: a.title })
                          : t("portal.action.dispute_review")}
                    </p>
                    {a.when && <p className="text-xs text-muted-foreground">{when(a.when)}</p>}
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </div>
              ))}
            </SectionCard>

            {/* Results funnel in the client's own words */}
            {funnel.length === 4 && (
              <SectionCard title={t("portal.funnel")} icon={<TrendingUp className="h-4 w-4" />}>
                <FunnelBars
                  steps={funnel.map((f) => ({
                    label:
                      t(`portal.funnel.${f.key}`),
                    count: f.count,
                  }))}
                />
              </SectionCard>
            )}

            {/* Commercial upgrades: one card each, no data revealed when off. */}
            <SectionCard title={t("portal.upgrades")} icon={<Lock className="h-4 w-4" />}>
              <div className="grid gap-3 p-4 sm:grid-cols-2">
                {UPGRADE_KEYS.filter((k) => !flags[k]).map((k) => (
                  <div key={k} className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
                    <Sparkles className="h-4 w-4 shrink-0 text-primary" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{t(`portal.upgrade.${k}`)}</p>
                      <p className="text-xs text-muted-foreground">{t("portal.upgrade.available_on", { plan: t("portal.plan.growth") })}</p>
                    </div>
                  </div>
                ))}
              </div>
            </SectionCard>
          </>
        )}

        {section === "appointments" && (
          <SectionCard title={t("portal.appointments")} icon={<CalendarClock className="h-4 w-4" />}>
            {appointments.length === 0 && <p className="p-4 text-sm text-muted-foreground">{t("portal.empty_appointments")}</p>}
            {appointments.map((a) => (
              <div key={a.id} className="space-y-2 border-b p-4 last:border-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{a.person_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {when(a.when)}
                      {a.service_label ? ` · ${a.service_label}` : ""}
                    </p>
                  </div>
                  {a.whatsapp && (
                    <a
                      href={`https://wa.me/${a.whatsapp.replace(/\D/g, "")}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> {t("portal.contact_whatsapp")}
                    </a>
                  )}
                </div>
                {a.attended === null && a.can_mark ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" className="gap-1.5" onClick={() => attendance.mutate({ id: a.id, attended: true })}>
                      <Check className="h-4 w-4" /> {t("portal.attended")}
                    </Button>
                    <Button size="sm" variant="outline" className="gap-1.5" onClick={() => attendance.mutate({ id: a.id, attended: false })}>
                      <X className="h-4 w-4" /> {t("portal.no_show")}
                    </Button>
                    <span className="flex items-center text-xs text-muted-foreground">{t("portal.reschedule_hint")}</span>
                  </div>
                ) : (
                  <span
                    className={cn(
                      "inline-flex w-fit rounded-full px-2.5 py-1 text-xs font-medium",
                      a.attended
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {a.attended === null ? t("portal.reschedule_hint") : a.attended ? t("portal.attended") : t("portal.no_show")}
                  </span>
                )}
              </div>
            ))}
          </SectionCard>
        )}

        {section === "outcomes" && (
          <OutcomesSection
            outcomes={outcomes}
            t={t}
            locale={locale}
            money={money}
            when={when}
            onDispute={(id, reason) =>
              disputeFn({ data: { outcomeId: id, reason } }).then((r) => {
                if (r.ok) toast.success(t("portal.dispute_sent"));
                else toast.error(t(r.error === "preview" ? "viewas.read_only" : "err.generic"));
                invalidate();
              })
            }
            onPaid={(id) =>
              paidFn({ data: { outcomeId: id } }).then((r) => {
                if (r.ok) toast.success(t("portal.status.paid"));
                else toast.error(t(r.error === "preview" ? "viewas.read_only" : "err.generic"));
                invalidate();
              })
            }
          />
        )}

        {section === "history" && (
          <HistorySection
            messages={convHistoryData?.messages ?? []}
            t={t}
            locale={locale}
            when={when}
            leadHistoryFn={leadHistoryFn}
          />
        )}
      </main>

      {/* Mobile bottom navigation: large targets, short labels. */}
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t bg-card/95 backdrop-blur md:hidden">
        <div className="mx-auto flex max-w-md items-stretch">
          {(
            [
              ["home", t("portal.home"), Home],
              ["appointments", t("portal.appointments"), CalendarClock],
              ["outcomes", t("portal.outcomes"), PackageCheck],
              ["history", t("portal.history"), History],
            ] as Array<[Section, string, typeof Home]>
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setSection(id)}
              className={cn(
                "flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-medium",
                section === id ? "text-primary" : "text-muted-foreground",
              )}
            >
              <Icon className="h-5 w-5" />
              <span className="max-w-[72px] truncate">{label}</span>
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function Card({
  icon,
  label,
  value,
  tone = "neutral",
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone?: "good" | "warn" | "neutral";
  onClick?: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className={cn(
        "rounded-2xl border bg-card p-4 text-left shadow-card",
        tone === "good" && "border-emerald-200 dark:border-emerald-900",
        tone === "warn" && "border-amber-300 bg-amber-50/60 dark:bg-amber-950/30 dark:border-amber-900",
        onClick && "hover:bg-muted/50",
      )}
    >
      <div className="flex items-center gap-1.5 text-muted-foreground">
        {icon}
        <span className="truncate text-xs font-medium">{label}</span>
      </div>
      <p className="mt-1.5 text-2xl font-semibold">{value}</p>
    </button>
  );
}

function Money({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="rounded-2xl border bg-card p-4 shadow-card">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon} <span className="truncate">{label}</span>
      </p>
      <p className="mt-1 text-xl font-semibold">{value}</p>
    </div>
  );
}

function GoalRing({ ratio, label }: { ratio: number | null; label: string }) {
  const pct = Math.round((ratio ?? 0) * 100);
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-20 w-20 shrink-0">
      <svg viewBox="0 0 80 80" className="h-20 w-20 -rotate-90">
        <circle cx="40" cy="40" r={r} fill="none" strokeWidth="8" className="stroke-muted" />
        {ratio !== null && (
          <circle
            cx="40"
            cy="40"
            r={r}
            fill="none"
            strokeWidth="8"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - Math.min(1, ratio))}
            className="stroke-primary transition-all"
            strokeLinecap="round"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center text-sm font-semibold">{ratio === null ? "—" : `${pct}%`}</div>
      <span className="sr-only">{label}</span>
    </div>
  );
}

function FunnelBars({ steps }: { steps: Array<{ label: string; count: number }> }) {
  const max = Math.max(1, ...steps.map((s) => s.count));
  return (
    <div className="space-y-2 p-4">
      {steps.map((s, i) => (
        <div key={s.label} className="flex items-center gap-3">
          <span className="w-24 shrink-0 truncate text-xs text-muted-foreground">{s.label}</span>
          <div className="h-7 flex-1 overflow-hidden rounded-lg bg-muted">
            <div
              className={cn("flex h-full items-center justify-end rounded-lg px-2 text-xs font-semibold text-white", i === steps.length - 1 ? "bg-emerald-500" : "bg-primary")}
              style={{ width: `${Math.max(6, (s.count / max) * 100)}%` }}
            >
              {s.count}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function SectionCard({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-card">
      <p className="flex items-center gap-2 border-b px-4 py-3 font-display font-semibold">
        {icon} {title}
      </p>
      {children}
    </div>
  );
}

function OutcomesSection({
  outcomes,
  t,
  money,
  when,
  onDispute,
  onPaid,
}: {
  outcomes: Array<any>;
  t: (k: string, v?: Record<string, string | number>) => string;
  locale: string;
  money: (v: number, c: string) => string;
  when: (iso: string | null) => string;
  onDispute: (id: string, reason: string) => void;
  onPaid: (id: string) => void;
}) {
  const [disputeFor, setDisputeFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  return (
    <SectionCard title={t("portal.outcomes")} icon={<Inbox className="h-4 w-4" />}>
      {outcomes.length === 0 && <p className="p-4 text-sm text-muted-foreground">{t("portal.empty_outcomes")}</p>}
      {outcomes.map((o) => (
        <div key={o.id} className="flex flex-wrap items-center gap-3 border-b p-4 last:border-0">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{o.client_name}</p>
            <p className="text-xs text-muted-foreground">
              {when(o.delivered_at)}
              {o.service_label ? ` · ${o.service_label}` : ""}
            </p>
          </div>
          <p className="text-sm font-semibold">{money(o.amount, o.currency)}</p>
          <span className={cn("rounded-full px-2.5 py-1 text-xs font-medium", STATUS_STYLES[o.status] ?? STATUS_STYLES.delivered)}>
            {t(`portal.status.${o.status}`)}
          </span>
          <div className="flex w-full gap-2 sm:w-auto">
            {o.can_dispute && (
              <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => setDisputeFor(o.id)}>
                {t("portal.dispute")}
              </Button>
            )}
            {o.can_pay && (
              <Button size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => onPaid(o.id)}>
                <Check className="h-3.5 w-3.5" /> {t("portal.mark_paid")}
              </Button>
            )}
          </div>
        </div>
      ))}
      {disputeFor && (
        <div className="space-y-2 border-t bg-muted/30 p-4">
          <p className="text-sm font-medium">{t("portal.dispute_reason")}</p>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="…" />
          <div className="flex gap-2">
            <Button size="sm" disabled={reason.trim().length < 3} onClick={() => { onDispute(disputeFor, reason.trim()); setDisputeFor(null); setReason(""); }}>
              {t("portal.dispute")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDisputeFor(null)}>
              {t("a.cancel")}
            </Button>
          </div>
        </div>
      )}
    </SectionCard>
  );
}

/** History section: conversation messages + lead timeline for delivered leads. */
function HistorySection({
  messages,
  t,
  locale,
  when,
  leadHistoryFn,
}: {
  messages: Array<Record<string, any>>;
  t: (k: string, v?: Record<string, string | number>) => string;
  locale: string;
  when: (iso: string | null) => string;
  leadHistoryFn: any;
}) {
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [leadHistory, setLeadHistory] = useState<Array<Record<string, any>>>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const loadLeadHistory = async (leadId: string) => {
    setSelectedLeadId(leadId);
    setLoadingHistory(true);
    try {
      const res = await leadHistoryFn({ data: { leadId, limit: 50 } });
      if (res.ok) setLeadHistory(res.history ?? []);
    } finally {
      setLoadingHistory(false);
    }
  };

  // Group messages by lead (via lead_id lookup would be ideal, but we only have phone_number)
  // For now, group by phone_number as a proxy
  const messagesByPhone = useMemo(() => {
    const groups: Record<string, Array<Record<string, any>>> = {};
    for (const m of messages) {
      const phone = String(m.phone_number ?? "");
      if (!groups[phone]) groups[phone] = [];
      groups[phone].push(m);
    }
    return groups;
  }, [messages]);

  const phoneNumbers = Object.keys(messagesByPhone);

  return (
    <SectionCard title={t("portal.history")} icon={<History className="h-4 w-4" />}>
      {phoneNumbers.length === 0 && (
        <p className="p-4 text-sm text-muted-foreground">{t("portal.no_history")}</p>
      )}
      {phoneNumbers.map((phone) => {
        const msgs = messagesByPhone[phone];
        return (
          <div key={phone} className="space-y-2 border-b p-4 last:border-0">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                  {(phone || "?").slice(-4)}
                </div>
                <div>
                  <p className="truncate text-sm font-semibold">{phone}</p>
                  <p className="text-xs text-muted-foreground">{msgs.length} messages</p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="gap-1 px-2 text-xs"
                onClick={() => {
                  // Find a lead_id for this phone
                  // We'd need to look up the lead_id, but for now just show messages
                }}
              >
                <History className="h-3.5 w-3.5" /> {t("portal.view_history")}
              </Button>
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {(() => {
                const rendered = msgs.slice(0, 20).map((m: Record<string, any>) => (
                  <div key={m.id} className="flex gap-2">
                    <div className={cn(
                      "max-w-[75%] rounded-2xl px-3 py-2 text-sm",
                      m.sender === "lead"
                        ? "ml-auto rounded-br-none bg-primary text-primary-foreground"
                        : "mr-auto rounded-bl-none bg-muted"
                    )}>
                      {m.attachment_url && (
                        <div className="mb-1">
                          {m.attachment_kind === "image" ? (
                            <img src={m.attachment_url} alt="attachment" className="max-h-40 rounded-lg" />
                          ) : m.attachment_kind === "audio" ? (
                            <audio controls src={m.attachment_url} className="w-full" />
                          ) : m.attachment_kind === "video" ? (
                            <video controls src={m.attachment_url} className="max-h-40 rounded-lg" />
                          ) : (
                            <a href={m.attachment_url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-xs underline">
                              <FileText className="h-3.5 w-3.5" /> {t("portal.attachment")}
                            </a>
                          )}
                        </div>
                      )}
                      {m.message_content && <p className="whitespace-pre-wrap">{m.message_content}</p>}
                      <div className="mt-1 flex items-end justify-end gap-1 text-[10px] opacity-60">
                        <span>{when(m.received_at)}</span>
                        {m.sender !== "lead" && m.delivery_status && (
                          <span className="flex items-center gap-1">
                            {m.delivery_status === "read" && <CheckCheck className="h-3 w-3 text-sky-400" />}
                            {m.delivery_status === "delivered" && <CheckCheck className="h-3 w-3" />}
                            {m.delivery_status === "sent" && <Check className="h-3 w-3" />}
                            {m.delivery_status === "failed" && <AlertCircle className="h-3 w-3 text-destructive" />}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )
              );
                return <>{rendered}</>;
              })()}
              </div>
            </div>
          );
        })}
    </SectionCard>
  );
}

export default PortalApp;
