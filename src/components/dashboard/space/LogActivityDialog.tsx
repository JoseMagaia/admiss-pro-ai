import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { logActivity } from "@/lib/space/workspace.functions";
import { LOG_TYPES, taxValues, type LogType } from "@/lib/space/config";
import { pickLabel } from "@/lib/space/i18n";
import { useSpace } from "./SpaceProvider";
import { Chip, ChipGroup } from "./bits";
import type { ActionTarget } from "./actions";

const PRESETS: { id: string; key: string; hours: number | null }[] = [
  { id: "none", key: "log.none", hours: null },
  { id: "1h", key: "log.in_1h", hours: 1 },
  { id: "1d", key: "log.tomorrow", hours: 24 },
  { id: "3d", key: "log.in_3d", hours: 72 },
  { id: "7d", key: "log.next_week", hours: 168 },
];

/** One action to register what just happened: type -> result chips -> next action/date -> optional note. */
export function LogActivityDialog({ target, initialType, onClose }: { target: ActionTarget | null; initialType?: string; onClose: () => void }) {
  const { t, cfg } = useSpace();
  const qc = useQueryClient();
  const fn = useServerFn(logActivity);
  const [type, setType] = useState<LogType>("call");
  const [disposition, setDisposition] = useState<string | null>(null);
  const [preset, setPreset] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!target) return;
    setType((LOG_TYPES as readonly string[]).includes(initialType ?? "") ? (initialType as LogType) : "call");
    setDisposition(null); setPreset(null); setCustom(""); setNextAction(""); setNote("");
  }, [target, initialType]);

  const dispositions = taxValues(cfg, "call_disposition");
  const hours = PRESETS.find((p) => p.id === preset)?.hours ?? null;
  const nextAt = preset === "custom" ? (custom ? new Date(custom).toISOString() : null) : hours ? new Date(Date.now() + hours * 3600_000).toISOString() : null;

  const save = useMutation({
    mutationFn: () =>
      fn({
        data: {
          leadId: target!.leadId, type, disposition: type === "call" ? disposition : null, note: note.trim() || null,
          nextAction: nextAt ? nextAction.trim() || t(`type.${type === "note" ? "call" : type}`) : null,
          nextActionAt: nextAt, clearNext: preset === "none",
        },
      }),
    onSuccess: (r) => {
      if (!r.ok) return toast.error(t(r.error === "forbidden" ? "err.forbidden" : "err.generic"));
      toast.success(t("log.saved"));
      void qc.invalidateQueries({ queryKey: ["today"] });
      void qc.invalidateQueries({ queryKey: ["record"] });
      void qc.invalidateQueries({ queryKey: ["lead-histories"] });
      onClose();
    },
    onError: () => toast.error(t("err.generic")),
  });

  const canSave = !!target && (type !== "call" || !!disposition || dispositions.length === 0) && (type !== "note" || !!note.trim()) && (preset !== "custom" || !!custom);

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("log.title")}</DialogTitle>
          <DialogDescription>{target?.name ?? ""}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <ChipGroup label={t("log.type")}>
            {LOG_TYPES.map((x) => (
              <Chip key={x} selected={type === x} onClick={() => setType(x)}>{t(`type.${x}`)}</Chip>
            ))}
          </ChipGroup>
          {type === "call" && dispositions.length > 0 && (
            <ChipGroup label={t("log.result")}>
              {dispositions.map((d) => (
                <Chip key={d.code} selected={disposition === d.code} onClick={() => setDisposition(d.code)}>
                  {pickLabel(d.labels, cfg.locale, d.code)}
                </Chip>
              ))}
            </ChipGroup>
          )}
          <ChipGroup label={`${t("log.next")} · ${t("log.when")}`}>
            {PRESETS.map((p) => (
              <Chip key={p.id} selected={preset === p.id} onClick={() => setPreset(p.id)}>{t(p.key)}</Chip>
            ))}
            <Chip selected={preset === "custom"} onClick={() => setPreset("custom")}>{t("log.custom")}</Chip>
          </ChipGroup>
          {preset === "custom" && (
            <Input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label={t("log.when")} />
          )}
          {nextAt && (
            <div className="space-y-1.5">
              <Label htmlFor="log-next">{t("log.next")}</Label>
              <Input id="log-next" value={nextAction} onChange={(e) => setNextAction(e.target.value)} placeholder={t("log.next_placeholder")} maxLength={200} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="log-note">{t("log.note")}</Label>
            <Textarea id="log-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} />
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
