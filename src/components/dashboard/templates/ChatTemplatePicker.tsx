import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, FileText, Loader2, Search, Send, TextCursorInput } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { listChatTemplates, sendChatTemplate, type WabaTemplateRow } from "@/lib/waba-templates.functions";
import {
  missingSlots,
  renderTemplateText,
  templateSlots,
  type SlotValues,
  type TplComponent,
} from "@/lib/waba-template-vars";
import { TemplatePreview, TemplateStatusBadge, TemplateVariableFields } from "./TemplateFields";

type ChatTemplate = WabaTemplateRow & { sends_from: string | null };
type LeadDetails = Record<string, string>;

// Best first guess for each placeholder from what we know about the lead.
function prefill(components: TplComponent[], lead: LeadDetails): SlotValues {
  const out: SlotValues = {};
  for (const slot of templateSlots(components)) {
    if (slot.kind !== "text" || slot.part === "button") continue;
    if (lead[slot.token]) out[slot.key] = lead[slot.token] ?? "";
    else if (slot.token === "1") out[slot.key] = lead["first_name"] || lead["lead_name"] || "";
  }
  return out;
}

export function ChatTemplatePicker({
  phone,
  workspaceId,
  disabled,
  onInsert,
}: {
  phone: string;
  /** Inbox picked in "Send from"; used when it can send the template. */
  workspaceId?: string;
  disabled?: boolean;
  /** Put the template wording into the reply box for editing. */
  onInsert: (text: string) => void;
}) {
  const qc = useQueryClient();
  const listFn = useServerFn(listChatTemplates);
  const sendFn = useServerFn(sendChatTemplate);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<ChatTemplate | null>(null);
  const [values, setValues] = useState<SlotValues>({});

  const { data, isPending } = useQuery({
    queryKey: ["chat-templates", phone, workspaceId ?? ""],
    queryFn: () => listFn({ data: { phone, ...(workspaceId ? { workspaceId } : {}) } }),
    enabled: open,
  });
  const lead = (data?.lead ?? {}) as LeadDetails;
  const templates = useMemo(() => {
    const all = (data?.templates ?? []) as ChatTemplate[];
    const q = search.trim().toLowerCase();
    const filtered = q
      ? all.filter((t) => t.name.toLowerCase().includes(q) || renderTemplateText(t.components).toLowerCase().includes(q))
      : all;
    // Approved templates first: they are the only ones WhatsApp will deliver.
    return [...filtered].sort((a, b) => Number(b.status === "APPROVED") - Number(a.status === "APPROVED"));
  }, [data?.templates, search]);

  const close = () => {
    setOpen(false);
    setChosen(null);
    setValues({});
    setSearch("");
  };

  const send = useMutation({
    mutationFn: () => sendFn({ data: { phone, templateId: chosen!.id, values, ...(workspaceId ? { workspaceId } : {}) } }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["message-threads"] });
      qc.invalidateQueries({ queryKey: ["conversation-messages"] });
      if (!result.ok) {
        toast.error(result.error ?? "WhatsApp did not accept the template");
        return;
      }
      toast.success("Template sent");
      close();
    },
    onError: () => toast.error("Could not send the template"),
  });

  const missing = chosen ? missingSlots(chosen.components, values) : [];

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        disabled={disabled}
        onClick={() => setOpen(true)}
        title="WhatsApp templates"
        aria-label="WhatsApp templates"
      >
        <FileText className="h-4 w-4" />
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          {chosen ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setChosen(null)} aria-label="Back to templates">
                    <ArrowLeft className="h-4 w-4" />
                  </Button>
                  <span className="truncate">{chosen.name}</span>
                </DialogTitle>
                <DialogDescription>
                  Sent as an official WhatsApp template{chosen.sends_from ? ` from ${chosen.sends_from}` : ""}, so it
                  arrives even if the lead hasn&apos;t replied in the last 24 hours.
                </DialogDescription>
              </DialogHeader>
              <TemplateVariableFields components={chosen.components} values={values} onChange={setValues} />
              <TemplatePreview components={chosen.components} values={values} />
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {missing.length > 0 ? `Fill in ${missing.length} more value${missing.length > 1 ? "s" : ""} to send.` : ""}
                </p>
                <Button onClick={() => send.mutate()} disabled={missing.length > 0 || send.isPending}>
                  {send.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
                  Send template
                </Button>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>WhatsApp templates</DialogTitle>
                <DialogDescription>
                  Insert the wording to edit it, or send the official template to reach leads outside the 24-hour window.
                </DialogDescription>
              </DialogHeader>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search templates"
                  aria-label="Search templates"
                  className="pl-8"
                />
              </div>
              {isPending ? <p className="text-sm text-muted-foreground">Loading templates…</p> : null}
              {!isPending && templates.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {search
                    ? "No templates match your search."
                    : "No templates yet. An admin can sync them from WhatsApp under Orchestration → Templates."}
                </p>
              ) : null}
              <ul className="space-y-2">
                {templates.map((t) => {
                  const official = t.status === "APPROVED" && Boolean(t.sends_from);
                  return (
                    <li key={t.id} className="rounded-lg border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 truncate text-sm font-semibold">{t.name}</span>
                        <TemplateStatusBadge status={t.status} />
                        <span className="text-xs text-muted-foreground">
                          {t.category.toLowerCase()} · {t.language}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">
                        {renderTemplateText(t.components, {}, { buttons: false })}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            onInsert(renderTemplateText(t.components, prefill(t.components, lead), { buttons: false }));
                            close();
                          }}
                        >
                          <TextCursorInput className="mr-1.5 h-3.5 w-3.5" /> Insert as text
                        </Button>
                        <Button
                          size="sm"
                          disabled={!official}
                          title={
                            official
                              ? undefined
                              : t.status !== "APPROVED"
                                ? "WhatsApp only delivers approved templates"
                                : "The inbox that owns this template can't send yet"
                          }
                          onClick={() => {
                            setChosen(t);
                            setValues(prefill(t.components, lead));
                          }}
                        >
                          <Send className="mr-1.5 h-3.5 w-3.5" /> Send official
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
