import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Bot, CalendarClock, FlaskConical, Loader2, RotateCcw, Send, ShieldCheck, User, UserRoundCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { StageBadge } from "../StageBadge";
import { QUALIFICATION_STAGES, stageLabel } from "@/lib/pipeline";
import { listLabAgents, simulateAgentTurn, type LabTurnResult } from "@/lib/prompt-lab.functions";
import { LAB_LEAD_FIELDS, emptyLabLead, mergeLabLead, type LabLead } from "@/lib/prompt-lab";

interface LabAgent {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  enabled: boolean;
  isMain: boolean;
}

type Entry =
  | { id: number; kind: "lead"; text: string }
  | { id: number; kind: "ai"; text: string; agentName: string; isMain: boolean; draft: boolean; result: LabTurnResult }
  | { id: number; kind: "notice"; text: string; tone: "info" | "error" };

type NewEntry = Entry extends infer T ? (T extends Entry ? Omit<T, "id"> : never) : never;

const SILENT_TEXT = {
  human:
    "In a real chat this message asks for a person: the AI would stay silent and hand the conversation to your team.",
  stage:
    "In a real chat the main agent stays silent at this stage: the meeting is booked (or there is no calendar to book into) and the lead is with your team. Change the stage on the right to keep testing.",
} as const;

function fieldLabel(key: string) {
  const s = key.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatWhen(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function PromptTestingLab() {
  const listFn = useServerFn(listLabAgents);
  const turnFn = useServerFn(simulateAgentTurn);
  const agentsQuery = useQuery({ queryKey: ["prompt-lab-agents"], queryFn: () => listFn() });
  const agents = useMemo(() => (agentsQuery.data?.agents ?? []) as LabAgent[], [agentsQuery.data]);

  const [agentId, setAgentId] = useState<string | null>(null);
  const agent = agents.find((a) => a.id === agentId) ?? agents[0] ?? null;

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [entries, setEntries] = useState<Entry[]>([]);
  const [lead, setLead] = useState<LabLead>(emptyLabLead);
  const [text, setText] = useState("");
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement | null>(null);

  const savedPrompt = agent?.systemPrompt ?? "";
  const prompt = agent ? (drafts[agent.id] ?? savedPrompt) : "";
  const isDraft = prompt !== savedPrompt;
  const stage = String(lead["qualification_status"] ?? "NEW_LEAD");

  const push = (e: NewEntry) =>
    setEntries((list) => [...list, { ...e, id: nextId.current++ } as Entry]);

  const turn = useMutation({
    mutationFn: (vars: { agent: LabAgent; message: string; draft: boolean; prompt: string }) =>
      turnFn({
        data: {
          agentId: vars.agent.id,
          message: vars.message,
          history: entries.flatMap((e) =>
            e.kind === "notice" ? [] : [{ sender: e.kind, text: e.text }],
          ),
          lead,
          ...(vars.draft ? { promptOverride: vars.prompt } : {}),
        },
      }),
    onSuccess: (res, vars) => {
      if (res.silent) {
        push({ kind: "notice", text: SILENT_TEXT[res.silent], tone: "info" });
        return;
      }
      if (res.error && !res.reply) {
        push({ kind: "notice", text: `The agent could not reply: ${res.error}`, tone: "error" });
        return;
      }
      push({ kind: "ai", text: res.reply, agentName: vars.agent.name, isMain: vars.agent.isMain, draft: vars.draft, result: res });
      if (vars.agent.isMain) setLead((l) => mergeLabLead(l, res.updates, res.stage));
    },
    onError: () => push({ kind: "notice", text: "The simulation could not run. Please try again.", tone: "error" }),
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [entries.length, turn.isPending]);

  const send = () => {
    const message = text.trim();
    if (!message || !agent || turn.isPending) return;
    push({ kind: "lead", text: message });
    setText("");
    turn.mutate({ agent, message, draft: isDraft, prompt });
  };

  const reset = () => {
    setEntries([]);
    setLead(emptyLabLead());
    turn.reset();
  };

  const known = LAB_LEAD_FIELDS.filter((k) => k !== "lead_name" && lead[k] !== undefined && lead[k] !== null && lead[k] !== "");

  return (
    <div className="rounded-2xl border bg-card p-6 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold">Prompt Lab</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Chat with any of your agents as if you were a lead and see exactly how each one answers.
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-success/15 px-3 py-1 text-xs font-semibold text-success">
          <ShieldCheck className="h-3.5 w-3.5" /> Sandbox — nothing is sent or saved
        </span>
      </div>

      {agentsQuery.data?.error && (
        <p className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{agentsQuery.data.error}</p>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/* Conversation */}
        <div className="flex min-w-0 flex-col rounded-xl border">
          <div className="flex flex-wrap items-center gap-2 border-b p-3">
            <Label htmlFor="lab-agent" className="shrink-0 text-xs text-muted-foreground">
              Agent
            </Label>
            <Select value={agent?.id ?? ""} onValueChange={setAgentId} disabled={agents.length === 0}>
              <SelectTrigger id="lab-agent" className="h-9 min-w-0 flex-1 sm:max-w-xs" aria-label="Agent">
                <SelectValue placeholder={agentsQuery.isLoading ? "Loading agents…" : "Choose an agent"} />
              </SelectTrigger>
              <SelectContent>
                {agents.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                    {a.enabled ? "" : " (switched off)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="ghost" size="sm" className="ml-auto" onClick={reset} disabled={entries.length === 0 && !turn.isPending}>
              <RotateCcw className="mr-1 h-4 w-4" /> New conversation
            </Button>
          </div>

          <div className="h-[420px] space-y-3 overflow-y-auto bg-muted/30 p-4" aria-live="polite" data-testid="lab-thread">
            {entries.length === 0 && !turn.isPending && (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                <FlaskConical className="h-8 w-8 text-primary/60" />
                <p className="max-w-sm">
                  Write a message as the lead would. Switch agent at any point to see how another one continues the same
                  conversation.
                </p>
              </div>
            )}
            {entries.map((e) =>
              e.kind === "lead" ? (
                <div key={e.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground">
                    {e.text}
                  </div>
                </div>
              ) : e.kind === "notice" ? (
                <div
                  key={e.id}
                  className={cn(
                    "flex items-start gap-2 rounded-lg px-3 py-2 text-xs",
                    e.tone === "error" ? "bg-destructive/10 text-destructive" : "bg-warning/15 text-foreground",
                  )}
                >
                  <UserRoundCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{e.text}</span>
                </div>
              ) : (
                <AiBubble key={e.id} entry={e} />
              ),
            )}
            {turn.isPending && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> {agent?.name ?? "Agent"} is writing…
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="flex items-end gap-2 border-t p-3">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={2}
              aria-label="Message as the lead"
              placeholder="Write as the lead… (Enter to send)"
              className="min-h-0 flex-1 resize-none"
            />
            <Button onClick={send} disabled={!text.trim() || !agent || turn.isPending}>
              <Send className="mr-1 h-4 w-4" /> Send
            </Button>
          </div>
        </div>

        {/* Simulated lead */}
        <div className="space-y-4">
          <div className="rounded-xl border p-4">
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold">Test lead</h3>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              A pretend lead that exists only on this screen. Set where the conversation starts.
            </p>
            <div className="mt-3 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="lab-name">Name</Label>
                <Input
                  id="lab-name"
                  value={typeof lead["lead_name"] === "string" ? lead["lead_name"] : ""}
                  onChange={(e) => setLead((l) => ({ ...l, lead_name: e.target.value || null }))}
                  placeholder="Not known yet"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lab-stage">Stage</Label>
                <Select value={stage} onValueChange={(v) => setLead((l) => ({ ...l, qualification_status: v }))}>
                  <SelectTrigger id="lab-stage" aria-label="Stage">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {QUALIFICATION_STAGES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {stageLabel(s)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="mt-4 border-t pt-3">
              <p className="text-xs font-semibold text-muted-foreground">Captured so far</p>
              {known.length === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">Nothing yet.</p>
              ) : (
                <dl className="mt-2 space-y-1.5 text-xs">
                  {known.map((k) => (
                    <div key={k} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-2">
                      <dt className="truncate text-muted-foreground">{fieldLabel(k)}</dt>
                      <dd className="min-w-0 break-words font-medium">{String(lead[k])}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Prompt being tested */}
      {agent && (
        <details className="mt-5 rounded-xl border p-4">
          <summary className="cursor-pointer text-sm font-semibold">
            Prompt being tested — {agent.name}
            {isDraft && (
              <span className="ml-2 rounded-full bg-warning/20 px-2 py-0.5 text-xs font-semibold text-warning-foreground">
                Edited, not saved
              </span>
            )}
          </summary>
          <p className="mt-2 text-xs text-muted-foreground">
            Change the wording here to try it out. Edits apply only to this sandbox; the live agent keeps its saved
            prompt until you change it in its own settings.
          </p>
          <Textarea
            value={prompt}
            onChange={(e) => setDrafts((d) => ({ ...d, [agent.id]: e.target.value }))}
            rows={12}
            aria-label="Prompt being tested"
            className="mt-3 font-mono text-xs"
          />
          {isDraft && (
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() =>
                setDrafts((d) => {
                  const next = { ...d };
                  delete next[agent.id];
                  return next;
                })
              }
            >
              Back to saved prompt
            </Button>
          )}
        </details>
      )}
    </div>
  );
}

function AiBubble({ entry }: { entry: Extract<Entry, { kind: "ai" }> }) {
  const r = entry.result;
  const updates = Object.entries(r.updates);
  return (
    <div className="flex justify-start">
      <div className="max-w-[90%] min-w-0 rounded-2xl rounded-bl-sm border bg-card px-3.5 py-2.5 text-sm shadow-xs">
        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Bot className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="font-semibold text-foreground">{entry.agentName}</span>
          {entry.draft && <span className="rounded-full bg-warning/20 px-1.5 py-0.5 text-warning-foreground">edited prompt</span>}
          {entry.isMain && <StageBadge stage={r.stage} />}
        </div>
        <p className="whitespace-pre-wrap break-words">{entry.text}</p>
        {r.error && <p className="mt-2 text-xs text-destructive">Fallback reply used: {r.error}</p>}
        {r.booking && (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs text-primary">
            <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {r.booking.summary ??
                `${r.booking.date ? `Would book ${formatWhen(r.booking.date)} (${r.booking.status})` : "Would create a booking request for your team"} — not booked in the sandbox.`}
            </span>
          </p>
        )}
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer">Why it answered this way</summary>
          <div className="mt-2 space-y-2">
            {r.reasoning && <p className="italic">{r.reasoning}</p>}
            {updates.length > 0 && (
              <p>
                <span className="font-semibold">Captured:</span>{" "}
                {updates.map(([k, v]) => `${fieldLabel(k)}: ${String(v)}`).join(" · ")}
              </p>
            )}
            {r.usedCalendar && <p>Offered times came from your live booking calendar.</p>}
            <p>
              <span className="font-semibold">Model:</span> {r.modelUsed || "—"}
            </p>
            {r.promptUsed && (
              <details>
                <summary className="cursor-pointer">Full instructions sent to the model</summary>
                <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-2 font-mono text-[11px]">
                  {r.promptUsed}
                </pre>
              </details>
            )}
          </div>
        </details>
      </div>
    </div>
  );
}
