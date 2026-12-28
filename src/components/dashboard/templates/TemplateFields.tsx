import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  renderTemplateText,
  resolveSlotValues,
  templateSlots,
  type SlotValues,
  type TplComponent,
} from "@/lib/waba-template-vars";

export function templateStatusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "APPROVED") return "default";
  if (status === "REJECTED" || status === "DISABLED" || status === "PAUSED") return "destructive";
  if (status === "PENDING" || status === "IN_APPEAL") return "secondary";
  return "outline";
}

const STATUS_LABELS: Record<string, string> = {
  APPROVED: "Approved",
  PENDING: "In review",
  REJECTED: "Rejected",
  DRAFT: "Draft",
  PAUSED: "Paused",
  DISABLED: "Disabled",
  IN_APPEAL: "In appeal",
};

export function TemplateStatusBadge({ status }: { status: string }) {
  return <Badge variant={templateStatusVariant(status)}>{STATUS_LABELS[status] ?? status}</Badge>;
}

/** WhatsApp-style bubble showing the template with the current values. */
export function TemplatePreview({
  components,
  values: rawValues,
  className,
  sample,
}: {
  components: TplComponent[];
  values: SlotValues;
  className?: string;
  /** Details of a real lead; when given, linked lead details show that lead's values. */
  sample?: Record<string, string>;
}) {
  const values = sample ? resolveSlotValues(rawValues, sample) : rawValues;
  const header = components.find((c) => String(c.type).toUpperCase() === "HEADER");
  const footer = components.find((c) => String(c.type).toUpperCase() === "FOOTER");
  const buttons = components.find((c) => String(c.type).toUpperCase() === "BUTTONS")?.buttons ?? [];
  const headerFormat = String(header?.format ?? "TEXT").toUpperCase();
  const body = renderTemplateText(
    components.filter((c) => String(c.type).toUpperCase() === "BODY"),
    values,
  );
  const headerText =
    header && headerFormat === "TEXT" ? renderTemplateText([header], values) : "";
  return (
    <div className={cn("rounded-lg border bg-muted p-3", className)}>
      <div className="ml-auto max-w-[95%] rounded-lg rounded-tr-sm bg-card p-3 shadow-xs">
        {header && headerFormat !== "TEXT" ? (
          <div className="mb-2 flex h-16 items-center justify-center rounded bg-muted text-[11px] uppercase text-muted-foreground">
            {headerFormat.toLowerCase()}
          </div>
        ) : null}
        {headerText ? <p className="text-sm font-semibold">{headerText}</p> : null}
        <p className="mt-1 whitespace-pre-wrap break-words text-sm">{body || "This template has no body text."}</p>
        {footer?.text ? <p className="mt-2 text-xs text-muted-foreground">{footer.text}</p> : null}
        {buttons
          .filter((b) => b.text)
          .map((b, i) => (
            <div key={i} className="mt-2 border-t pt-2 text-center text-sm font-medium text-primary">
              {b.text}
            </div>
          ))}
      </div>
      {sample?.["lead_name"] ? (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Shown with the details captured for {sample["lead_name"]}. Each recipient gets their own.
        </p>
      ) : null}
    </div>
  );
}

/**
 * One input per template placeholder. When `variables` is given, each field
 * also offers a list of lead details to drop in (stored as {{variable}} and
 * filled per recipient at send time).
 */
export function TemplateVariableFields({
  components,
  values,
  onChange,
  variables,
  disabled,
  mediaHint,
}: {
  components: TplComponent[];
  values: SlotValues;
  onChange: (next: SlotValues) => void;
  variables?: string[];
  disabled?: boolean;
  mediaHint?: string;
}) {
  const slots = templateSlots(components);
  if (slots.length === 0) {
    return <p className="text-xs text-muted-foreground">This template has no placeholders to fill in.</p>;
  }
  return (
    <div className="space-y-2">
      {slots.map((slot) => {
        const inputId = `tpl-slot-${slot.key}`;
        return (
          <div key={slot.key} className="space-y-1">
            <Label htmlFor={inputId} className="text-xs">
              {slot.label}
            </Label>
            <div className="flex flex-wrap gap-1.5">
              <Input
                id={inputId}
                className="h-8 min-w-40 flex-1 text-xs"
                value={values[slot.key] ?? ""}
                disabled={disabled}
                onChange={(e) => onChange({ ...values, [slot.key]: e.target.value })}
                placeholder={
                  slot.kind === "media"
                    ? "https://… public link to the file"
                    : variables
                      ? "Fixed text, or pick a lead detail →"
                      : "Value shown to the lead"
                }
              />
              {variables && slot.kind === "text" ? (
                <Select
                  value=""
                  disabled={disabled}
                  onValueChange={(name) =>
                    onChange({ ...values, [slot.key]: `${values[slot.key] ?? ""}{{${name}}}` })
                  }
                >
                  <SelectTrigger className="h-8 w-[130px] text-xs" aria-label={`Insert lead detail into ${slot.label}`}>
                    <SelectValue placeholder="Lead detail" />
                  </SelectTrigger>
                  <SelectContent>
                    {variables.map((v) => (
                      <SelectItem key={v} value={v}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
            </div>
            {slot.kind === "media" && mediaHint ? (
              <p className="text-[11px] text-muted-foreground">{mediaHint}</p>
            ) : null}
          </div>
        );
      })}
      {variables ? (
        <p className="text-[11px] text-muted-foreground">
          Lead details are linked automatically where the template makes them clear; edit any field to change it. Add a fallback after a bar for leads with no value, e.g. <code>{"{{lead_name|there}}"}</code>.
        </p>
      ) : null}
    </div>
  );
}
