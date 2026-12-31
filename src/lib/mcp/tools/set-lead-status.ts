import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, unauth, ok, err } from "./_shared";

export default defineTool({
  name: "set_lead_status",
  title: "Set lead status",
  description:
    "Change a lead's qualification_status (pipeline stage). Common values: new, contacted, engaged, qualified, unqualified, booked, enrolled, lost. Custom stages may exist — use list_pipeline_stages to discover them.",
  inputSchema: {
    lead_id: z.string().uuid(),
    status: z.string().min(1).describe("New qualification_status value."),
    note: z.string().optional().describe("Optional note appended to the lead explaining the change."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ lead_id, status, note }, ctx) => {
    if (!ctx.isAuthenticated()) return unauth();
    const db = supabaseForUser(ctx);
    const update: Record<string, unknown> = { qualification_status: status };
    if (note) {
      const { data: existing } = await db.from("leads").select("notes").eq("id", lead_id).maybeSingle();
      const prev = (existing?.notes as string | null) ?? "";
      const stamp = new Date().toISOString();
      update.notes = `${prev}${prev ? "\n" : ""}[${stamp}] status → ${status}: ${note}`;
    }
    const { data, error } = await db.from("leads").update(update).eq("id", lead_id).select().single();
    if (!error) {
      try {
        const spaceId = (data as { space_id?: string | null } | null)?.space_id ?? null;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { makeScopedClient, getDefaultSpaceId } = await import("@/lib/space-context.server");
        const { emitQualifiedForLead } = await import("@/lib/conversion-tracking.server");
        const scoped = makeScopedClient(supabaseAdmin, spaceId ?? (await getDefaultSpaceId()));
        await emitQualifiedForLead({ db: scoped, leadId: lead_id, stageKey: status, actor: "mcp" });
      } catch (e) {
        console.error("Conversion qualified emit failed:", (e as Error)?.message ?? e);
      }
    }
    return error ? err(error.message) : ok(data, "lead");
  },
});
