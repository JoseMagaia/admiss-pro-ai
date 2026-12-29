import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowRight, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { recordOutcome } from "@/lib/space/workspace.functions";
import { DEFAULT_OUTCOME_FIELDS, taxValues } from "@/lib/space/config";
import { pickLabel } from "@/lib/space/i18n";
import { useSpace } from "./SpaceProvider";
import { Chip, ChipGroup } from "./bits";
import type { ActionTarget } from "./actions";

const FOLLOW_UPS = [
  { id: "1d", key: "log.tomorrow", days: 1 },
  { id: "3d", key: "log.in_3d", days: 3 },
  { id: "7d", key: "log.next_week", days: 7 },
];
const isoDay = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);

/** Appointment outcome as an action: opens pre-filled wherever the work happens; every option is a Space picklist. */
export function OutcomeDialog({ target, onClose }: { target: ActionTarget | null; onClose: () => void }) {
  const { t, cfg, stageName, date } = useSpace();
  const qc = useQueryClient();
  const fn = useServerFn(recordOutcome);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [followUp, setFollowUp] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (target) { setOutcome(null); setValues({}); setFollowUp(""); setNotes(""); }
  }, [target]);

  const outcomes = taxValues(cfg, "appointment_outcome");
  const groups = (cfg.rules.outcomeFields ?? DEFAULT_OUTCOME_FIELDS)
    .map((tax) => ({ tax, values: taxValues(cfg, tax) }))
    .filter((g) => g.values.length > 0);
  const needsNext = groups.some((g) => g.tax === "next_step");
  const picked = outcomes.find((o) => o.code === outcome);
  const targetStage = typeof picked?.meta["target_stage"] === "string" ? (picked.meta["target_stage"] as string) : null;
  const heading = (tax: string) => pickLabel(cfg.rules.taxonomyLabels?.[tax], cfg.locale) || t(`out.${tax}`);

  const save = useMutation({
    mutationFn: () =>
      fn({ data: { leadId: target!.leadId, appointmentId: target!.appointmentId ?? null, outcome: outcome!, values, followUpDate: followUp || null, notes: notes.trim() || null } }),
    onSuccess: (r) => {
      if (!r.ok) return toast.error(t(r.error === "forbidden" ? "err.forbidden" : r.error === "next_step_required" ? "out.required" : "err.generic"));
      toast.success(r.stage ? `${t("out.saved")} · ${t("out.moves_to", { stage: stageName(r.stage) })}` : t("out.saved"));
      for (const key of ["today", "record", "leads", "appointments", "meeting-outcomes", "dashboard-stats", "funnel"]) void qc.invalidateQueries({ queryKey: [key] });
      onClose();
    },
    onError: () => toast.error(t("err.generic")),
  });

  const canSave = !!target && !!outcome && (!needsNext || !!values["next_step"]);

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("out.title")}</DialogTitle>
          <DialogDescription>
            {target?.name ? `${target.name} · ` : ""}
            {target?.appointmentDate ? t("out.for", { date: date(target.appointmentDate) }) : t("out.no_appointment")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <ChipGroup label={t("out.outcome")}>
            {outcomes.map((o) => (
              <Chip key={o.code} selected={outcome === o.code} onClick={() => setOutcome(o.code)}>{pickLabel(o.labels, cfg.locale, o.code)}</Chip>
            ))}
          </ChipGroup>
          {targetStage && cfg.stages.some((s) => s.keys.includes(targetStage)) && (
            <p className="flex items-center gap-1.5 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              <ArrowRight className="h-3.5 w-3.5" aria-hidden /> {t("out.moves_to", { stage: stageName(targetStage) })}
            </p>
          )}
          {groups.map((g) => (
            <ChipGroup key={g.tax} label={heading(g.tax)}>
              {g.values.map((v) => (
                <Chip
                  key={v.code}
                  selected={values[g.tax] === v.code}
                  onClick={() => setValues((p) => {
                    const n = { ...p };
                    if (n[g.tax] === v.code) delete n[g.tax]; else n[g.tax] = v.code;
                    return n;
                  })}
                >
                  {pickLabel(v.labels, cfg.locale, v.code)}
                </Chip>
              ))}
            </ChipGroup>
          ))}
          <ChipGroup label={t("out.follow_up")}>
            {FOLLOW_UPS.map((f) => (
              <Chip key={f.id} selected={followUp === isoDay(f.days)} onClick={() => setFollowUp(isoDay(f.days))}>{t(f.key)}</Chip>
            ))}
            <Input type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} className="h-10 w-40" aria-label={t("out.follow_up")} />
          </ChipGroup>
          <div className="space-y-1.5">
            <Label htmlFor="out-notes">{t("out.notes")}</Label>
            <Textarea id="out-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("a.cancel")}</Button>
          <Button disabled={!canSave || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {t("a.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
