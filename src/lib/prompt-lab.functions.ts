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
  booking: {
    date: string | null;
    status: string;
    createsRequest: boolean;
    /** What a real chat would do with this time, checked against the live calendar. */
    summary?: string;
    wouldBook?: boolean;
  } | null;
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
      loadBookingAvailability,
      previewChatBooking,
      loadStageRows,
      extractBookingDirective,
      stageBeyondAi,
      runInSpace,
    } = await import("./admissions.server");
    const { runQualification, runResponderAgent, detectHumanTakeover } = await import("./ai-engine.server");
    const { AI_FINAL_STAGE } = await import("./pipeline");
    const { bookingPromptContext, bookingResultText, cleanEmail, formatInZone, stageAfterBooking } = await import("./chat-booking");
    const { keepStageProgress, leadHistoryBrief } = await import("./lead-history");
    const { DEFAULT_TIMEZONE } = await import("./space/config");

    const isMain = data.agentId === DEFAULT_AGENT_ID;
    const sid = await activeSpaceId();
    const db = await scopedDb();

    const run = async (): Promise<LabTurnResult> => {
      // Same rules as a live chat: asking for a person hands over to the team.
      if (detectHumanTakeover(data.message)) return { ...blank, silent: "human" };
      // The main agent stops once a booking request exists or the team owns the stage.
      // The main agent stops once the meeting exists; while a time is still being agreed it keeps talking.
      let availability = null;
      if (isMain && !stageBeyondAi(stageNow)) {
        try {
          availability = await loadBookingAvailability(db);
        } catch (e) {
          console.error("Prompt Lab: calendar availability failed", e);
        }
      }
      if (isMain && (stageBeyondAi(stageNow) || (stageNow === AI_FINAL_STAGE && !availability))) {
        return { ...blank, silent: "stage" };
      }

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

      // The sandbox lead has no meetings or team activity; the agent still gets the same history rules.
      const labContext = leadHistoryBrief({ appointments: [], activities: [], timeZone: availability?.timezone ?? DEFAULT_TIMEZONE, messageCount: history.length });

      if (isMain) {
        const knownEmail = cleanEmail(data.lead["email"]);
        const engineArgs = {
          history,
          userMessage: data.message,
          systemPrompt,
          model: ctx.model,
          temperature: ctx.temperature,
          variables: ctx.variables,
          settings: ctx.settings,
          provider: ctx.provider,
          booking: availability ? bookingPromptContext(availability, knownEmail) : null,
          leadContext: labContext,
        };
        const labLead = { ...lead, custom_values: knownEmail ? { email: knownEmail } : null };
        const stageRows = await loadStageRows(db);
        const out = await runQualification({ ...engineArgs, lead: labLead });
        const d = out.decision;
        const email = d.attendee_email ?? knownEmail;
        const updates = plainUpdates(d.updates as Record<string, unknown>);
        if (d.attendee_email) updates["email"] = d.attendee_email;
        let reply = d.reply;
        // As in a real chat, a lead never goes back to a stage it already passed.
        let stage: string = keepStageProgress(stageRows, stageNow, d.qualification_status);
        let booking: LabTurnResult["booking"] = d.create_booking
          ? { date: null, status: "pending", createsRequest: true, summary: "Would add a booking request for your team." }
          : null;

        // A time was agreed: check it against the live calendar (nothing is booked) and let the
        // agent write its message from that result, exactly as a real chat does.
        const requested = d.appointment_raw ?? d.appointment_date ?? null;
        if (requested) {
          const outcome = await previewChatBooking(db, requested, email ?? null);
          const where = outcome.provider === "calcom" ? "Cal.com" : "your calendar";
          const when = outcome.whenIso ? `${formatInZone(outcome.whenIso, outcome.timezone ?? "UTC")} (${outcome.timezone ?? "UTC"} time)` : requested;
          let summary = `Would save ${when} as a request for your team — no calendar is connected.`;
          if (outcome.kind === "booked") {
            const next = stageAfterBooking(stageRows, stage);
            if (next) stage = next;
            summary = `Would book ${when} on ${where}. ${
              outcome.provider === "calcom"
                ? email
                  ? `Cal.com would email the meeting details to ${email}.`
                  : "No email captured, so the lead would get no invitation email."
                : ""
            } The lead would move to the scheduled-meeting stage and your team would be notified. The time is free on the live calendar; nothing was booked in the sandbox.`;
          } else if (outcome.kind === "unavailable") {
            summary = `${when} is not free on ${where}, so nothing would be booked and the agent offers other times.`;
          }
          booking = { date: outcome.whenIso, status: outcome.kind === "booked" ? "confirmed" : "pending", createsRequest: false, summary, wouldBook: outcome.kind === "booked" };
          const resultText = bookingResultText(outcome);
          if (resultText) {
            const second = await runQualification({ ...engineArgs, lead: labLead, bookingResult: resultText });
            if (!second.error && second.decision.reply.trim()) reply = second.decision.reply;
          }
        }
        return {
          ...blank,
          error: out.error ?? null,
          reply,
          stage,
          updates,
          booking,
          reasoning: d.reasoning ?? null,
          modelUsed: out.modelUsed,
          promptUsed: out.promptUsed,
          usedCalendar: Boolean(availability),
        };
      }

      let brief: string | null = null;
      try {
        brief = await buildAvailabilityBrief(db);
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
        availability: brief,
        leadContext: labContext,
      });
      const booking = extractBookingDirective(out.reply);
      return {
        ...blank,
        error: out.error ?? null,
        reply: booking.clean || out.reply,
        booking: booking.date ? { date: booking.date, status: booking.status, createsRequest: false } : null,
        modelUsed: out.modelUsed,
        promptUsed: out.promptUsed ?? "",
        usedCalendar: Boolean(brief),
      };
    };

    try {
      return sid ? await runInSpace(sid, run) : await run();
    } catch (e) {
      console.error("Prompt Lab simulation failed", e);
      return { ...blank, error: "The simulation could not run. Please try again." };
    }
  });
