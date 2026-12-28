import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, CheckCircle2, CloudUpload, FileText, Loader2, Plus, RefreshCw, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteWabaTemplate,
  listWabaTemplates,
  saveWabaTemplate,
  submitWabaTemplate,
  syncWabaTemplates,
  type WabaInbox,
  type WabaTemplateComponent,
  type WabaTemplateRow,
} from "@/lib/waba-templates.functions";
import { readExamples, renderTemplateText, templateSlots, type SlotValues } from "@/lib/waba-template-vars";
import { TemplatePreview, TemplateStatusBadge, TemplateVariableFields } from "../templates/TemplateFields";

type Workspace = WabaInbox;
type EditorButton = { type: "QUICK_REPLY" | "URL" | "PHONE_NUMBER"; text: string; value: string };

// Shows length against Meta's recommended limit without blocking typing.
function Counter({ value, limit }: { value: string; limit: number }) {
  const over = value.length > limit;
  return (
    <p className={over ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
      {value.length}/{limit}
      {over ? " — Meta may reject text longer than this" : ""}
    </p>
  );
}

export function TemplateManager({ onStartCampaign }: { onStartCampaign?: (template: WabaTemplateRow) => void }) {
  const qc = useQueryClient();
  const listFn = useServerFn(listWabaTemplates);
  const submitFn = useServerFn(submitWabaTemplate);
  const syncFn = useServerFn(syncWabaTemplates);
  const deleteFn = useServerFn(deleteWabaTemplate);
  const { data, isPending } = useQuery({ queryKey: ["waba-templates"], queryFn: () => listFn() });
  const templates = (data?.templates ?? []) as WabaTemplateRow[];
  const workspaces = (data?.workspaces ?? []) as Workspace[];
  const [editing, setEditing] = useState<WabaTemplateRow | "new" | null>(null);

  const submit = useMutation({
    mutationFn: (id: string) => submitFn({ data: { id } }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["waba-templates"] });
      if (!result.ok) return toast.error(result.error ?? "Submission failed");
      toast.success(
        result.status === "APPROVED"
          ? "WhatsApp approved the template"
          : "Sent to WhatsApp for review. Sync later to see the decision.",
      );
    },
    onError: () => toast.error("Submission failed"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: (result) => {
      if (!result.ok) return toast.error(result.error ?? "Delete failed");
      toast.success("Template deleted");
      qc.invalidateQueries({ queryKey: ["waba-templates"] });
    },
  });
  const sync = useMutation({
    mutationFn: (workspaceId: string) => syncFn({ data: { workspaceId } }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["waba-templates"] });
      qc.invalidateQueries({ queryKey: ["chat-templates"] });
      const summary = `${result.created} new, ${result.updated} refreshed`;
      if (!result.ok) return toast.error(result.total > 0 ? `${summary}. ${result.error}` : (result.error ?? "Sync failed"));
      toast.success(result.total === 0 ? "This WhatsApp account has no templates yet" : `Synced: ${summary}`);
    },
    onError: () => toast.error("Sync failed"),
  });

  if (editing) {
    return (
      <TemplateEditor
        initial={editing === "new" ? null : editing}
        workspaces={workspaces}
        onDone={() => {
          setEditing(null);
          qc.invalidateQueries({ queryKey: ["waba-templates"] });
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">WhatsApp templates</h2>
          <p className="text-sm text-muted-foreground">Create, preview, submit, and monitor official WABA templates.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {workspaces.map((workspace) => (
            <Button
              key={workspace.id}
              variant="outline"
              size="sm"
              onClick={() => sync.mutate(workspace.id)}
              disabled={sync.isPending || !workspace.can_sync}
              title={workspace.can_sync ? undefined : `Missing: ${workspace.missing.join(", ")}`}
            >
              {sync.isPending && sync.variables === workspace.id ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-1.5 h-4 w-4" />
              )}
              Sync {workspace.name}
            </Button>
          ))}
          <Button size="sm" onClick={() => setEditing("new")} disabled={workspaces.length === 0}>
            <Plus className="mr-1.5 h-4 w-4" /> New template
          </Button>
        </div>
      </div>

      {workspaces.length === 0 ? (
        <div className="border-l-4 border-warning bg-muted/30 p-4 text-sm">Connect and enable an official WhatsApp Cloud inbox before creating templates.</div>
      ) : null}
      {workspaces.some((w) => w.missing.length > 0) ? (
        <div className="space-y-1 rounded-lg border bg-muted/30 p-3 text-sm">
          <p className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-4 w-4 text-destructive" /> Some inboxes can&apos;t use templates yet
          </p>
          <ul className="space-y-0.5 text-muted-foreground">
            {workspaces
              .filter((w) => w.missing.length > 0)
              .map((w) => (
                <li key={w.id}>
                  <span className="font-medium text-foreground">{w.name}</span> is missing: {w.missing.join(", ")}. Add
                  {w.missing.length > 1 ? " them" : " it"} under Settings → Workspaces.
                </li>
              ))}
          </ul>
        </div>
      ) : null}
      {isPending ? <p className="text-sm text-muted-foreground">Loading templates…</p> : null}
      <div className="grid gap-3 xl:grid-cols-2">
        {templates.map((template) => (
          <article key={template.id} className="rounded-lg border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="h-4 w-4 text-primary" />
                  <h3 className="truncate font-semibold">{template.name}</h3>
                  <TemplateStatusBadge status={template.status} />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {template.category} · {template.language} ·{" "}
                  {workspaces.find((w) => w.id === template.workspace_id)?.name ?? "Unknown inbox"}
                </p>
                <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm text-foreground/80">
                  {renderTemplateText(template.components, {}, { buttons: false })}
                </p>
                {template.rejection_reason ? (
                  <p className="mt-2 text-sm text-destructive">Rejected by WhatsApp: {template.rejection_reason}</p>
                ) : null}
                {template.status === "DRAFT" ? (
                  <p className="mt-2 text-xs text-muted-foreground">Not sent to WhatsApp yet. Submit it for review to use it.</p>
                ) : null}
              </div>
              <div className="flex shrink-0 flex-wrap justify-end gap-1">
                {template.status === "APPROVED" && onStartCampaign ? (
                  <Button size="sm" onClick={() => onStartCampaign(template)}>
                    <Send className="mr-1.5 h-4 w-4" /> Start drip campaign
                  </Button>
                ) : null}
                <Button variant="outline" size="sm" onClick={() => setEditing(template)}>Edit</Button>
                {template.status === "DRAFT" || template.status === "REJECTED" ? (
                  <Button
                    size="sm"
                    disabled={submit.isPending}
                    onClick={() => submit.mutate(template.id)}
                  >
                    {submit.isPending && submit.variables === template.id ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <CloudUpload className="mr-1.5 h-4 w-4" />
                    )}
                    Submit
                  </Button>
                ) : null}
                <Button
                  size="icon"
                  variant="ghost"
                  title="Delete template"
                  aria-label={`Delete ${template.name}`}
                  onClick={() => {
                    if (confirm(`Delete "${template.name}"? It is also removed from WhatsApp.`)) remove.mutate(template.id);
                  }}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            </div>
          </article>
        ))}
      </div>
      {!isPending && templates.length === 0 ? <p className="text-sm text-muted-foreground">No templates in this repository yet.</p> : null}
    </div>
  );
}

function TemplateEditor({
  initial,
  workspaces,
  onDone,
}: {
  initial: WabaTemplateRow | null;
  workspaces: Workspace[];
  onDone: () => void;
}) {
  const saveFn = useServerFn(saveWabaTemplate);
  const submitFn = useServerFn(submitWabaTemplate);
  // A photo, video or document header comes from WhatsApp and is kept as is.
  const mediaHeader = useMemo(
    () => (initial?.components ?? []).find((part) => part.type === "HEADER" && part.format && part.format !== "TEXT") ?? null,
    [initial],
  );
  const [samples, setSamples] = useState<SlotValues>(() => readExamples(initial?.components ?? []));
  const initialParts = useMemo(() => {
    const components = initial?.components ?? [];
    return {
      header: components.find((part) => part.type === "HEADER")?.text ?? "",
      body: components.find((part) => part.type === "BODY")?.text ?? "",
      footer: components.find((part) => part.type === "FOOTER")?.text ?? "",
      buttons: (components.find((part) => part.type === "BUTTONS")?.buttons ?? []).map((button) => ({
        type: button.type ?? "QUICK_REPLY",
        text: button.text ?? "",
        value: button.url ?? button.phone_number ?? "",
      })) as EditorButton[],
    };
  }, [initial]);
  const [workspaceId, setWorkspaceId] = useState(initial?.workspace_id ?? workspaces[0]?.id ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [language, setLanguage] = useState(initial?.language ?? "en_US");
  const [category, setCategory] = useState<WabaTemplateRow["category"]>(initial?.category ?? "UTILITY");
  const [header, setHeader] = useState(initialParts.header);
  const [body, setBody] = useState(initialParts.body);
  const [footer, setFooter] = useState(initialParts.footer);
  const [buttons, setButtons] = useState(initialParts.buttons);
  const draftComponents = useMemo(() => {
      const components: WabaTemplateComponent[] = [];
      if (mediaHeader) components.push(mediaHeader);
      else if (header.trim()) components.push({ type: "HEADER", format: "TEXT", text: header.trim() });
      components.push({ type: "BODY", text: body.trim() });
      if (footer.trim()) components.push({ type: "FOOTER", text: footer.trim() });
      const cleanButtons = buttons.filter((b) => b.text.trim());
      if (cleanButtons.length > 0)
        components.push({
          type: "BUTTONS",
          buttons: cleanButtons.map((b) =>
            b.type === "URL"
              ? { type: "URL", text: b.text.trim(), url: b.value.trim() }
              : b.type === "PHONE_NUMBER"
                ? { type: "PHONE_NUMBER", text: b.text.trim(), phone_number: b.value.trim() }
                : { type: "QUICK_REPLY", text: b.text.trim() },
          ),
        });
      return components;
  }, [mediaHeader, header, body, footer, buttons]);
  const slots = templateSlots(draftComponents).filter((s) => s.kind === "text");
  const missingSamples = slots.filter((s) => !String(samples[s.key] ?? "").trim());
  const save = useMutation({
    mutationFn: async (andSubmit: boolean) => {
      const saved = await saveFn({
        data: {
          ...(initial?.id ? { id: initial.id } : {}),
          workspaceId,
          name,
          language,
          category,
          components: draftComponents,
          samples,
        },
      });
      const savedId = (saved.template as { id?: string } | null)?.id;
      if (!saved.ok || !andSubmit || !savedId) return { ...saved, submitted: false, status: null as string | null };
      const submitted = await submitFn({ data: { id: savedId } });
      return { ok: submitted.ok, error: submitted.error, submitted: true, status: submitted.status };
    },
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(result.error ?? "Save failed");
        // The draft itself was saved when only the submission failed.
        if (result.submitted) onDone();
        return;
      }
      toast.success(
        result.submitted
          ? result.status === "APPROVED"
            ? "WhatsApp approved the template"
            : "Saved and sent to WhatsApp for review"
          : "Template saved as draft",
      );
      onDone();
    },
    onError: () => toast.error("Save failed"),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{initial ? "Edit template" : "New template"}</h2>
          <p className="text-sm text-muted-foreground">Draft changes locally, preview the message, then submit it for Meta review.</p>
        </div>
        <Button variant="outline" onClick={onDone}>Back</Button>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5"><Label>WABA inbox</Label><Select value={workspaceId} onValueChange={setWorkspaceId}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{workspaces.map((workspace) => <SelectItem key={workspace.id} value={workspace.id}>{workspace.name}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Template name</Label><Input value={name} onChange={(event) => setName(event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))} placeholder="appointment_confirmation" /></div>
            <div className="space-y-1.5"><Label>Category</Label><Select value={category} onValueChange={(value) => setCategory(value as WabaTemplateRow["category"])}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="MARKETING">Marketing</SelectItem><SelectItem value="UTILITY">Utility</SelectItem><SelectItem value="AUTHENTICATION">Authentication</SelectItem></SelectContent></Select></div>
            <div className="space-y-1.5"><Label>Language</Label><Input value={language} onChange={(event) => setLanguage(event.target.value)} placeholder="en_US" /></div>
          </div>
          <div className="space-y-1.5"><Label>Header</Label>{mediaHeader ? <p className="text-sm text-muted-foreground">This template has a {String(mediaHeader.format).toLowerCase()} header set in WhatsApp. It is kept unchanged.</p> : <><Input value={header} onChange={(event) => setHeader(event.target.value)} placeholder="Optional short heading" /><Counter value={header} limit={60} /></>}</div>
          <div className="space-y-1.5"><Label>Body</Label><Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={8} placeholder="Hello {{1}}, your appointment is confirmed for {{2}}." /><Counter value={body} limit={1024} /><p className="text-xs text-muted-foreground">Use numbered Meta variables such as {"{{1}}"} and {"{{2}}"}.</p></div>
          <div className="space-y-1.5"><Label>Footer</Label><Input value={footer} onChange={(event) => setFooter(event.target.value)} placeholder="Optional footer" /><Counter value={footer} limit={60} /></div>
          <div className="space-y-2">
            <div className="flex items-center justify-between"><Label>Buttons ({buttons.length}/10)</Label><Button variant="outline" size="sm" onClick={() => setButtons((current) => [...current, { type: "QUICK_REPLY" as const, text: "", value: "" }].slice(0, 10))} disabled={buttons.length >= 10}><Plus className="mr-1 h-3.5 w-3.5" /> Add</Button></div>
            {buttons.map((button, index) => {
              const update = (patch: Partial<EditorButton>) => setButtons((current) => current.map((value, i) => (i === index ? { ...value, ...patch } : value)));
              return (
                <div key={index} className="space-y-2 rounded-md border p-2">
                  <div className="flex gap-2">
                    <Select value={button.type} onValueChange={(value) => update({ type: value as EditorButton["type"] })}>
                      <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="QUICK_REPLY">Quick reply</SelectItem><SelectItem value="URL">Website link</SelectItem><SelectItem value="PHONE_NUMBER">Call phone</SelectItem></SelectContent>
                    </Select>
                    <Input value={button.text} onChange={(event) => update({ text: event.target.value })} placeholder={`Button ${index + 1} text`} />
                    <Button variant="ghost" size="icon" onClick={() => setButtons((current) => current.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                  {button.type !== "QUICK_REPLY" ? (
                    <Input value={button.value} onChange={(event) => update({ value: event.target.value })} placeholder={button.type === "URL" ? "https://cal.com/your-team/consultation" : "+258841234567"} />
                  ) : null}
                  <Counter value={button.text} limit={25} />
                </div>
              );
            })}
          </div>
          {slots.length > 0 ? (
            <div className="space-y-2 rounded-md border p-3">
              <div>
                <Label>Sample values</Label>
                <p className="text-xs text-muted-foreground">
                  WhatsApp needs a realistic example for every placeholder before it reviews a template.
                </p>
              </div>
              <TemplateVariableFields
                components={draftComponents}
                values={samples}
                onChange={setSamples}
              />
            </div>
          ) : null}
          {initial?.meta_template_id && initial.status === "APPROVED" ? (
            <p className="text-xs text-muted-foreground">
              Saving changes turns this approved template back into a draft until WhatsApp reviews it again.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => save.mutate(false)} disabled={!workspaceId || !name || !body.trim() || save.isPending}><CheckCircle2 className="mr-1.5 h-4 w-4" /> Save draft</Button>
            <Button onClick={() => save.mutate(true)} disabled={!workspaceId || !name || !body.trim() || missingSamples.length > 0 || save.isPending}>
              {save.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CloudUpload className="mr-1.5 h-4 w-4" />} Save and submit for review
            </Button>
            {missingSamples.length > 0 ? <p className="text-xs text-muted-foreground">Add a sample value for each placeholder to submit.</p> : null}
          </div>
        </div>
        <aside className="lg:sticky lg:top-4 lg:self-start">
          <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">WhatsApp preview</p>
          <TemplatePreview components={draftComponents} values={samples} className="min-h-64" />
        </aside>
      </div>
    </div>
  );
}
