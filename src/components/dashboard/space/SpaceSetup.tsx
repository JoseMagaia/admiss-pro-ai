import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { applySpaceBlueprint, saveSpaceSetup } from "@/lib/space/workspace.functions";
import { DEFAULT_TIMEZONE, FUNNEL_STEPS, STAGE_TYPES, type StageType } from "@/lib/space/config";
import { BLUEPRINTS, findBlueprint } from "@/lib/space/blueprints";
import { DEFAULT_TERMS, LOCALES, TERM_KEYS, pickLabel, type Locale } from "@/lib/space/i18n";
import { useSpace } from "./SpaceProvider";

const NO_STEP = "__none";
const TIMEZONES = [DEFAULT_TIMEZONE, "UTC", "Africa/Johannesburg", "Africa/Lagos", "Africa/Nairobi", "Europe/Lisbon", "Europe/London", "Europe/Madrid", "Europe/Paris", "America/Sao_Paulo", "America/New_York", "America/Chicago", "America/Los_Angeles", "Asia/Dubai", "Asia/Kolkata", "Asia/Singapore", "Australia/Sydney"];
const CURRENCIES = ["USD", "EUR", "GBP", "MZN", "ZAR", "BRL", "AOA", "NGN", "KES", "AED", "INR", "AUD", "CAD"];

/** Space Admin: language, formats, terminology, stage rules and blueprint clone — no developer needed. */
export function SpaceSetup() {
  const sp = useSpace();
  const { t, cfg } = sp;
  const qc = useQueryClient();
  const saveFn = useServerFn(saveSpaceSetup);
  const bpFn = useServerFn(applySpaceBlueprint);
  const [locale, setLocale] = useState<Locale>(cfg.locale);
  const [timezone, setTimezone] = useState(cfg.timezone);
  const [currency, setCurrency] = useState(cfg.currency);
  const [terminology, setTerminology] = useState(cfg.terminology);
  const [requireOutcome, setRequireOutcome] = useState(!!cfg.rules.requireOutcomeBeforeStageExit);
  const [staleDays, setStaleDays] = useState(cfg.rules.staleDays ?? 7);
  const [stages, setStages] = useState(cfg.stages.map((s) => ({ id: s.id, type: s.type, slaHours: s.slaHours, funnelStep: s.funnelStep })));
  const [bp, setBp] = useState(cfg.blueprint ?? BLUEPRINTS[0]?.code ?? "");
  const [confirmBp, setConfirmBp] = useState(false);

  useEffect(() => {
    setLocale(cfg.locale); setTimezone(cfg.timezone); setCurrency(cfg.currency); setTerminology(cfg.terminology);
    setRequireOutcome(!!cfg.rules.requireOutcomeBeforeStageExit); setStaleDays(cfg.rules.staleDays ?? 7);
    setStages(cfg.stages.map((s) => ({ id: s.id, type: s.type, slaHours: s.slaHours, funnelStep: s.funnelStep })));
  }, [cfg]);

  const done = (r: { ok: boolean; error: string | null }) => {
    if (!r.ok) return toast.error(t(r.error === "forbidden" ? "err.forbidden" : "err.generic"));
    toast.success(t("setup.saved"));
    void qc.invalidateQueries();
  };
  const save = useMutation({
    mutationFn: () => saveFn({ data: { locale, timezone, currency, terminology, requireOutcomeBeforeStageExit: requireOutcome, staleDays, stages } }),
    onSuccess: done,
    onError: () => toast.error(t("err.generic")),
  });
  const apply = useMutation({ mutationFn: () => bpFn({ data: { code: bp } }), onSuccess: (r) => { setConfirmBp(false); done(r); } });

  const terms = terminology[locale] ?? {};
  const setTerm = (key: string, value: string) => setTerminology((p) => ({ ...p, [locale]: { ...(p[locale] ?? {}), [key]: value } }));
  const patchStage = (id: string, patch: Partial<(typeof stages)[number]>) => setStages((p) => p.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const current = findBlueprint(cfg.blueprint);
  const zones = TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES];
  const monies = CURRENCIES.includes(currency) ? CURRENCIES : [currency, ...CURRENCIES];

  if (!sp.ready) return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;

  return (
    <div className="space-y-6">
      <header>
        <h2 className="font-display text-lg font-semibold">{t("setup.title")} · {cfg.spaceName}</h2>
        <p className="text-sm text-muted-foreground">{t("setup.subtitle")}</p>
      </header>

      <section className="grid gap-4 rounded-2xl border bg-card p-5 shadow-card sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="setup-locale">{t("setup.language")}</Label>
          <Select value={locale} onValueChange={(v) => setLocale(v as Locale)}>
            <SelectTrigger id="setup-locale"><SelectValue /></SelectTrigger>
            <SelectContent>{LOCALES.map((l) => <SelectItem key={l.code} value={l.code}>{l.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="setup-tz">{t("setup.timezone")}</Label>
          <Select value={timezone} onValueChange={setTimezone}>
            <SelectTrigger id="setup-tz"><SelectValue /></SelectTrigger>
            <SelectContent>{zones.map((z) => <SelectItem key={z} value={z}>{z === DEFAULT_TIMEZONE ? `${z} (GMT+2)` : z}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="setup-cur">{t("setup.currency")}</Label>
          <Select value={currency} onValueChange={setCurrency}>
            <SelectTrigger id="setup-cur"><SelectValue /></SelectTrigger>
            <SelectContent>{monies.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </section>

      <section className="rounded-2xl border bg-card p-5 shadow-card">
        <h3 className="font-semibold">{t("setup.terminology")}</h3>
        <p className="mb-4 text-xs text-muted-foreground">{t("setup.terminology_hint")}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {TERM_KEYS.map((k) => (
            <div key={k} className="space-y-1.5">
              <Label htmlFor={`term-${k}`}>{t(`setup.term.${k}`)}</Label>
              <Input id={`term-${k}`} value={terms[k] ?? ""} placeholder={DEFAULT_TERMS[locale][k]} onChange={(e) => setTerm(k, e.target.value)} maxLength={60} />
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border bg-card p-5 shadow-card">
        <h3 className="font-semibold">{t("setup.stages")}</h3>
        <p className="mb-4 text-xs text-muted-foreground">{t("setup.stages_hint")}</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-3 font-semibold">{t("f.stage")}</th>
                <th className="py-2 pr-3 font-semibold">{t("setup.stage_type")}</th>
                <th className="py-2 pr-3 font-semibold">{t("setup.sla_hours")}</th>
                <th className="py-2 font-semibold">{t("setup.funnel_step")}</th>
              </tr>
            </thead>
            <tbody>
              {cfg.stages.map((def) => {
                const s = stages.find((x) => x.id === def.id);
                if (!s) return null;
                const name = pickLabel(def.labels, locale, def.label);
                return (
                  <tr key={def.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">
                      <span className="font-medium">{name}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{def.pipelineName}</span>
                    </td>
                    <td className="py-2 pr-3">
                      <Select value={s.type} onValueChange={(v) => patchStage(s.id, { type: v as StageType })}>
                        <SelectTrigger className="h-9 w-32" aria-label={`${t("setup.stage_type")} — ${name}`}><SelectValue /></SelectTrigger>
                        <SelectContent>{STAGE_TYPES.map((x) => <SelectItem key={x} value={x}>{t(`stype.${x}`)}</SelectItem>)}</SelectContent>
                      </Select>
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        type="number" min={1} className="h-9 w-24" aria-label={`${t("setup.sla_hours")} — ${name}`}
                        value={s.slaHours ?? ""} onChange={(e) => patchStage(s.id, { slaHours: e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : null })}
                      />
                    </td>
                    <td className="py-2">
                      <Select value={s.funnelStep ?? NO_STEP} onValueChange={(v) => patchStage(s.id, { funnelStep: v === NO_STEP ? null : v })}>
                        <SelectTrigger className="h-9 w-52" aria-label={`${t("setup.funnel_step")} — ${name}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_STEP}>{t("setup.no_step")}</SelectItem>
                          {FUNNEL_STEPS.map((x) => <SelectItem key={x} value={x}>{t(`step.${x}`)}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-card">
        <h3 className="font-semibold">{t("setup.rules")}</h3>
        <div className="flex items-start gap-3">
          <Switch id="rule-outcome" checked={requireOutcome} onCheckedChange={setRequireOutcome} />
          <Label htmlFor="rule-outcome" className="font-normal leading-snug">{t("setup.require_outcome")}</Label>
        </div>
        <div className="flex items-center gap-3">
          <Input id="rule-stale" type="number" min={1} max={365} className="h-9 w-24" value={staleDays} onChange={(e) => setStaleDays(Math.min(365, Math.max(1, Math.round(Number(e.target.value) || 1))))} />
          <Label htmlFor="rule-stale" className="font-normal">{t("setup.stale_days")}</Label>
        </div>
      </section>

      <div className="flex justify-end">
        <Button onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{t("a.save")}
        </Button>
      </div>

      <section className="rounded-2xl border bg-card p-5 shadow-card">
        <h3 className="font-semibold">{t("setup.blueprint")}</h3>
        <p className="text-xs text-muted-foreground">{t("setup.blueprint_hint")}</p>
        <p className="mt-2 text-sm">{current ? t("setup.blueprint_current", { name: pickLabel(current.name, cfg.locale) }) : t("setup.blueprint_none")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Select value={bp} onValueChange={setBp}>
            <SelectTrigger className="h-9 w-64" aria-label={t("setup.blueprint")}><SelectValue /></SelectTrigger>
            <SelectContent>{BLUEPRINTS.map((b) => <SelectItem key={b.code} value={b.code}>{pickLabel(b.name, cfg.locale)}</SelectItem>)}</SelectContent>
          </Select>
          <Button variant="outline" onClick={() => setConfirmBp(true)} disabled={!bp}>{t("setup.apply_blueprint")}</Button>
        </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("setup.fields")} ({cfg.fields.length})</h4>
            <p className="text-sm">{cfg.fields.map((f) => pickLabel(f.labels, cfg.locale, f.code)).join(" · ") || "—"}</p>
          </div>
          <div>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("setup.taxonomies")} ({cfg.taxonomies.length})</h4>
            <p className="text-sm">{[...new Set(cfg.taxonomies.map((v) => v.taxonomy))].map((x) => pickLabel(cfg.rules.taxonomyLabels?.[x], cfg.locale) || (t(`out.${x}`) === `out.${x}` ? x.replace(/_/g, " ") : t(`out.${x}`))).join(" · ")}</p>
          </div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{t("setup.readonly_hint")}</p>
      </section>

      <AlertDialog open={confirmBp} onOpenChange={setConfirmBp}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("setup.apply_blueprint")}</AlertDialogTitle>
            <AlertDialogDescription>{t("setup.apply_confirm", { name: pickLabel(findBlueprint(bp)?.name, cfg.locale) })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("a.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); apply.mutate(); }}>{t("a.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
