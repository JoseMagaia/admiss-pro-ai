import type { ReactNode } from "react";
import { AlertTriangle, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatAge, slaState, type StageDef } from "@/lib/space/config";
import { useSpace } from "./SpaceProvider";

/** Tap-friendly selectable chip (single choice groups). */
export function Chip({ selected, onClick, children, className }: { selected: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "min-h-10 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:bg-muted",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

const STAGE_TONE: Record<string, string> = {
  open: "bg-primary/10 text-primary",
  won: "bg-success/15 text-success",
  lost: "bg-destructive/15 text-destructive",
  paused: "bg-muted text-muted-foreground",
};

export function StagePill({ stageKey, className }: { stageKey: string | null | undefined; className?: string }) {
  const { stageOf, stageName } = useSpace();
  const st = stageOf(stageKey);
  return (
    <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", STAGE_TONE[st?.type ?? "open"], className)}>
      {stageName(stageKey)}
    </span>
  );
}

/** Time in stage plus an SLA badge when the stage has a target. */
export function SlaBadge({ stage, enteredAt, className }: { stage: StageDef | null; enteredAt: string | null | undefined; className?: string }) {
  const { t } = useSpace();
  if (!enteredAt) return null;
  const state = slaState(stage, enteredAt);
  const tone =
    state === "breached" ? "bg-destructive/15 text-destructive"
      : state === "at_risk" ? "bg-warning/25 text-warning-foreground"
        : "bg-muted text-muted-foreground";
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", tone, className)} title={t("f.in_stage")}>
      {state === "breached" || state === "at_risk" ? <AlertTriangle className="h-3 w-3" aria-hidden /> : <Clock className="h-3 w-3" aria-hidden />}
      {formatAge(enteredAt)}
      {state === "breached" && <span>· {t("sla.breached")}</span>}
      {state === "at_risk" && <span>· {t("sla.at_risk")}</span>}
    </span>
  );
}

export function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="truncate text-sm">{children}</div>
    </div>
  );
}
