import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { scopedDb, activeSpaceId, guard } from "@/lib/dashboard-helpers";

/* Prompt Lab: runs any agent against a simulated conversation. It only reads
   configuration — no lead, message, booking or ticket is created and nothing
   is sent to WhatsApp. The conversation itself is kept by the browser. */

const LAB_ROLES = ["super_admin", "admin"] as const;

export const listLabAgents = createServerFn({ method: "GET" }).handler(async () => {
  try {
    await guard([...LAB_ROLES]);
  } catch (e) {
    return { agents: [], error: (e as Error).message };
  }
  const db = await scopedDb();
  const { DEFAULT_AGENT_ID } = await import("./orchestration");
  const [{ data: cfg }, { data: rows }] = await Promise.all([
    db.from("ai_configuration").select("system_prompt").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    db
      .from("responder_agents")
      .select("id, name, description, system_prompt, enabled")
      .order("created_at", { ascending: true }),
  ]);
  const main = {
    id: DEFAULT_AGENT_ID,
    name: "Main qualification agent",
    description: "Replies to new conversations and moves leads through the pipeline.",
    systemPrompt: String((cfg as { system_prompt?: string | null } | null)?.system_prompt ?? ""),
    enabled: true,
    isMain: true,
  };
  const others = ((rows ?? []) as Array<Record<string, unknown>>).map((a) => ({
    id: String(a["id"]),
    name: String(a["name"] ?? "Agent"),
    description: String(a["description"] ?? ""),
    systemPrompt: String(a["system_prompt"] ?? ""),
    enabled: a["enabled"] !== false,
    isMain: false,
  }));
  return { agents: [main, ...others], error: null };
});

const turnSchema = z.object({
  agentId: z.string().uuid(),
  message: z.string().min(1).max(4000),
  history: z
    .array(z.object({ sender: z.enum(["lead", "ai"]), text: z.string().max(8000) }))
    .max(60),
  lead: z.record(z.string(), z.union([z.string().max(4000), z.boolean(), z.null()])),
  promptOverride: z.string().max(100000).optional(),
});

function plainUpdates(raw: Record<string, unknown>): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === null || v === undefined || v === "") continue;
    out[k] = typeof v === "boolean" ? v : typeof v === "string" ? v : JSON.stringify(v);
  }
  return out;
}

export interface LabTurnResult {
  error: string | null;
  /** Why the agent would stay quiet in a real chat, if it would. */
  silent: "human" | "stage" | null;
  reply: string;
  stage: string;
  updates: Record<string, string | boolean>;
  booking: { date: string | null; status: string; createsRequest: boolean } | null;
  reasoning: string | null;
  modelUsed: string;
  promptUsed: string;
  usedCalendar: boolean;
}

export const simulateAgentTurn = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => turnSchema.parse(d))
  .handler(async ({ data }): Promise<LabTurnResult> => {
    const stageNow = String(data.lead["qualification_status"] ?? "NEW_LEAD");
    const blank: LabTurnResult = {
      error: null,
      silent: null,
      reply: "",
      stage: stageNow,
      updates: {},
      booking: null,
      reasoning: null,
      modelUsed: "",
      promptUsed: "",
      usedCalendar: false,
    };
    try {
      await guard([...LAB_ROLES]);
    } catch (e) {
      return { ...blank, error: (e as Error).message };
    }

    const { DEFAULT_AGENT_ID } = await import("./orchestration");
    const {
      loadAiContext,
      loadResponderContext,
      buildAvailabilityBrief,
      extractBookingDirective,
      stageBeyondAi,
      runInSpace,
    } = await import("./admissions.server");
    const { runQualification, runResponderAgent, detectHumanTakeover } = await import("./ai-engine.server");
    const { AI_FINAL_STAGE } = await import("./pipeline");

    const isMain = data.agentId === DEFAULT_AGENT_ID;
    const sid = await activeSpaceId();
    const db = await scopedDb();

    const run = async (): Promise<LabTurnResult> => {
      // Same rules as a live chat: asking for a person hands over to the team.
      if (detectHumanTakeover(data.message)) return { ...blank, silent: "human" };
      // The main agent stops once a booking request exists or the team owns the stage.
      if (isMain && (stageNow === AI_FINAL_STAGE || stageBeyondAi(stageNow))) return { ...blank, silent: "stage" };

      let ctx;
      if (isMain) {
        ctx = await loadAiContext();
      } else {
        const { data: agent } = await db.from("responder_agents").select("*").eq("id", data.agentId).maybeSingle();
        if (!agent) return { ...blank, error: "This agent no longer exists." };
        ctx = await loadResponderContext(agent as Record<string, unknown>);
      }
      const systemPrompt = data.promptOverride?.trim() ? data.promptOverride : ctx.systemPrompt;

      const lead = { ...data.lead, phone_number: "prompt-lab", qualification_status: stageNow };
      // A live chat stores the incoming message before the agent reads the thread.
      const history = [...data.history, { sender: "lead" as const, text: data.message }].map((m) => ({
        sender: m.sender,
        message_content: m.text,
      }));

      if (isMain) {
        const out = await runQualification({
          lead,
          history,
          userMessage: data.message,
          systemPrompt,
          model: ctx.model,
          temperature: ctx.temperature,
          variables: ctx.variables,
          settings: ctx.settings,
          provider: ctx.provider,
        });
        const d = out.decision;
        const hasBooking = Boolean(d.appointment_date) || d.create_booking;
        return {
          ...blank,
          error: out.error ?? null,
          reply: d.reply,
          stage: d.qualification_status,
          updates: plainUpdates(d.updates as Record<string, unknown>),
          booking: hasBooking
            ? { date: d.appointment_date ?? null, status: d.appointment_status ?? "pending", createsRequest: d.create_booking }
            : null,
          reasoning: d.reasoning ?? null,
          modelUsed: out.modelUsed,
          promptUsed: out.promptUsed,
        };
      }

      let availability: string | null = null;
      try {
        availability = await buildAvailabilityBrief(db);
      } catch (e) {
        console.error("Prompt Lab: calendar availability failed", e);
      }
      const out = await runResponderAgent({
        systemPrompt,
        model: ctx.model,
        temperature: ctx.temperature,
        variables: ctx.variables,
        settings: ctx.settings,
        lead,
        history,
        userMessage: data.message,
        provider: ctx.provider,
        availability,
      });
      const booking = extractBookingDirective(out.reply);
      return {
        ...blank,
        error: out.error ?? null,
        reply: booking.clean || out.reply,
        booking: booking.date ? { date: booking.date, status: booking.status, createsRequest: false } : null,
        modelUsed: out.modelUsed,
        promptUsed: out.promptUsed ?? "",
        usedCalendar: Boolean(availability),
      };
    };

    try {
      return sid ? await runInSpace(sid, run) : await run();
    } catch (e) {
      console.error("Prompt Lab simulation failed", e);
      return { ...blank, error: "The simulation could not run. Please try again." };
    }
  });
