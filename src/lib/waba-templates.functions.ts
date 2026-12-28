import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { AppRole } from "./roles";
import { readExamples, usesNamedParams, withExamples, type TplComponent } from "./waba-template-vars";

export type WabaTemplateComponent = {
  type: "HEADER" | "BODY" | "FOOTER" | "BUTTONS";
  format?: "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT";
  text?: string;
  buttons?: Array<{
    type: "QUICK_REPLY" | "URL" | "PHONE_NUMBER";
    text: string;
    url?: string;
    phone_number?: string;
    example?: string[];
  }>;
  example?: {
    header_text?: string[];
    header_handle?: string[];
    body_text?: string[][];
    body_text_named_params?: Array<{ param_name: string; example: string }>;
  };
};

export type WabaTemplateRow = {
  id: string;
  workspace_id: string;
  meta_template_id: string | null;
  name: string;
  language: string;
  category: "MARKETING" | "UTILITY" | "AUTHENTICATION";
  status: string;
  rejection_reason: string | null;
  components: WabaTemplateComponent[];
  submitted_at: string | null;
  last_synced_at: string | null;
  created_at: string;
};

/** A WhatsApp inbox and what it still needs before templates work on it. */
export type WabaInbox = {
  id: string;
  name: string;
  /** Can load and submit templates (business account ID + access token). */
  can_sync: boolean;
  /** Can send templates (phone number ID + access token). */
  can_send: boolean;
  missing: string[];
};

const ADMIN_ROLES: AppRole[] = ["super_admin", "admin"];
const ANY_ROLE: AppRole[] = ["super_admin", "admin", "agent"];
const GRAPH = "https://graph.facebook.com/v21.0";

async function scoped(roles: AppRole[]) {
  const { assertRole } = await import("@/integrations/supabase/role-guard.server");
  const user = await assertRole(roles);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { resolveSpaceContext, makeScopedClient, NO_SPACE } = await import("./space-context.server");
  const context = await resolveSpaceContext();
  const spaceId = context?.spaceId ?? NO_SPACE;
  return { user, db: makeScopedClient(supabaseAdmin, spaceId), spaceId };
}

type InboxSecrets = {
  id: string;
  name: string;
  wa_phone_number_id: string | null;
  wa_business_account_id: string | null;
  wa_access_token: string | null;
};

function describeInbox(w: InboxSecrets): WabaInbox {
  const has = (v: string | null) => String(v ?? "").trim().length > 0;
  const missing: string[] = [];
  if (!has(w.wa_business_account_id)) missing.push("Business account ID");
  if (!has(w.wa_access_token)) missing.push("Access token");
  if (!has(w.wa_phone_number_id)) missing.push("Phone number ID");
  return {
    id: w.id,
    name: w.name,
    can_sync: has(w.wa_business_account_id) && has(w.wa_access_token),
    can_send: has(w.wa_phone_number_id) && has(w.wa_access_token),
    missing,
  };
}

async function loadInboxes(db: Awaited<ReturnType<typeof scoped>>["db"]): Promise<WabaInbox[]> {
  const { data } = await db
    .from("chatwoot_workspaces")
    .select("id, name, wa_phone_number_id, wa_business_account_id, wa_access_token")
    .eq("provider_type", "whatsapp_cloud")
    .eq("enabled", true)
    .order("name");
  return ((data as InboxSecrets[] | null) ?? []).map(describeInbox);
}

/** Meta's most useful explanation of a failure, for showing to the user. */
function metaError(result: unknown, fallback: string): string {
  const e = (result as { error?: { error_user_msg?: string; error_user_title?: string; message?: string } } | null)
    ?.error;
  const detail = e?.error_user_msg || e?.message;
  if (!detail) return fallback;
  return e?.error_user_title && e.error_user_title !== detail ? `${e.error_user_title}: ${detail}` : detail;
}

// Everyone on the team can read templates (agents use them in chat); only
// admins can create, submit, sync or delete them.
export const listWabaTemplates = createServerFn({ method: "GET" }).handler(async () => {
  const { db } = await scoped(ANY_ROLE);
  const [{ data: templates, error }, workspaces, { data: customVars }, { data: recent }] = await Promise.all([
    db.from("waba_templates").select("*").order("name", { ascending: true }).limit(1000),
    loadInboxes(db),
    db.from("ai_variables").select("variable_name, variable_value").order("variable_name", { ascending: true }).limit(300),
    db
      .from("leads")
      .select("lead_name, course_interest, country_interest, phone_number")
      .not("lead_name", "is", null)
      .order("created_at", { ascending: false })
      .limit(1),
  ]);
  // Details captured for the latest lead, used to preview a template with real values.
  const sample: Record<string, string> = {};
  const custom = (customVars as Array<{ variable_name: string; variable_value: string | null }> | null) ?? [];
  for (const v of custom) sample[v.variable_name] = String(v.variable_value ?? "");
  const lead = ((recent as Array<Record<string, string | null>> | null) ?? [])[0];
  if (lead) {
    const leadName = String(lead["lead_name"] ?? "").trim();
    sample["lead_name"] = leadName;
    sample["name"] = leadName;
    sample["full_name"] = leadName;
    sample["first_name"] = leadName.split(/\s+/)[0] ?? "";
    sample["course_interest"] = String(lead["course_interest"] ?? "");
    sample["country_interest"] = String(lead["country_interest"] ?? "");
    sample["phone_number"] = String(lead["phone_number"] ?? "");
    sample["phone"] = String(lead["phone_number"] ?? "");
  }
  return {
    templates: (templates ?? []) as unknown as WabaTemplateRow[],
    workspaces,
    customVariables: custom.map((v) => v.variable_name),
    sample,
    error: error?.message ?? null,
  };
});

export const saveWabaTemplate = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        workspaceId: z.string().uuid(),
        name: z.string().trim().regex(/^[a-z0-9_]+$/).max(512),
        language: z.string().trim().min(2).max(20),
        category: z.enum(["MARKETING", "UTILITY", "AUTHENTICATION"]),
        components: z.array(z.record(z.string(), z.unknown())).min(1).max(10),
        /** Sample value for each placeholder; Meta requires them for review. */
        samples: z.record(z.string(), z.string().max(1024)).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { user, db, spaceId } = await scoped(ADMIN_ROLES);
    const components = withExamples(data.components as TplComponent[], data.samples ?? {});
    const payload = {
      workspace_id: data.workspaceId,
      space_id: spaceId,
      name: data.name,
      language: data.language,
      category: data.category,
      components,
      status: "DRAFT",
      created_by: user.userId,
      rejection_reason: null,
    };
    const query = data.id
      ? db.from("waba_templates").update(payload as never).eq("id", data.id)
      : db.from("waba_templates").insert(payload as never);
    const { data: row, error } = await query.select("*").single();
    if (error) {
      const duplicate = /duplicate key|unique/i.test(error.message);
      return {
        ok: false,
        template: null,
        error: duplicate
          ? "This inbox already has a template with that name and language. Edit it or choose another name."
          : error.message,
      };
    }
    return { ok: true, template: row ?? null, error: null };
  });

export const submitWabaTemplate = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { db } = await scoped(ADMIN_ROLES);
    const { data: template, error: readError } = await db.from("waba_templates").select("*").eq("id", data.id).single();
    if (readError || !template) return { ok: false, status: null, error: readError?.message ?? "Template not found." };
    const { data: workspace } = await db
      .from("chatwoot_workspaces")
      .select("wa_business_account_id, wa_access_token")
      .eq("id", template.workspace_id)
      .single();
    const accountId = String(workspace?.wa_business_account_id ?? "").trim();
    const token = String(workspace?.wa_access_token ?? "").trim();
    if (!accountId || !token)
      return { ok: false, status: null, error: "This WhatsApp inbox is missing its business account ID or access token." };

    // Make sure every placeholder carries a sample value, or Meta rejects it.
    const stored = (Array.isArray(template.components) ? template.components : []) as TplComponent[];
    const components = withExamples(stored, readExamples(stored));
    const metaId = String(template.meta_template_id ?? "").trim();
    // A template WhatsApp already knows is edited in place; a new one is created.
    const url = metaId
      ? `${GRAPH}/${encodeURIComponent(metaId)}`
      : `${GRAPH}/${encodeURIComponent(accountId)}/message_templates`;
    const body = metaId
      ? { category: template.category, components }
      : {
          name: template.name,
          language: template.language,
          category: template.category,
          ...(usesNamedParams(components) ? { parameter_format: "NAMED" } : {}),
          components,
        };
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      return { ok: false, status: null, error: "Couldn't reach WhatsApp. Try again in a moment." };
    }
    const result = (await response.json().catch(() => ({}))) as { id?: string; status?: string };
    if (!response.ok) {
      console.error(`Template submit failed [${response.status}]`, JSON.stringify(result).slice(0, 800));
      return { ok: false, status: null, error: metaError(result, `WhatsApp rejected the template (${response.status}).`) };
    }
    const now = new Date().toISOString();
    const status = String(result.status ?? "PENDING").toUpperCase();
    const { error: updateError } = await db
      .from("waba_templates")
      .update({
        meta_template_id: result.id ?? (metaId || null),
        status,
        components,
        rejection_reason: null,
        submitted_at: now,
        last_synced_at: now,
      } as never)
      .eq("id", data.id);
    if (updateError)
      return { ok: false, status, error: `WhatsApp accepted it, but saving the status here failed: ${updateError.message}` };
    return { ok: true, status, error: null };
  });

// Pull every template from the inbox's WhatsApp Business account and report
// exactly how many were added, refreshed or could not be saved.
export const syncWabaTemplates = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ workspaceId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const empty = { created: 0, updated: 0, failed: 0, total: 0 };
    const { db, spaceId } = await scoped(ADMIN_ROLES);
    const { data: workspace } = await db
      .from("chatwoot_workspaces")
      .select("wa_business_account_id, wa_access_token")
      .eq("id", data.workspaceId)
      .single();
    const accountId = String(workspace?.wa_business_account_id ?? "").trim();
    const token = String(workspace?.wa_access_token ?? "").trim();
    if (!accountId || !token)
      return { ok: false, ...empty, error: "This WhatsApp inbox is missing its business account ID or access token." };

    const items: Array<Record<string, unknown>> = [];
    let after: string | null = null;
    for (let page = 0; page < 20; page++) {
      const query = new URLSearchParams({
        fields: "id,name,language,category,status,rejected_reason,components",
        limit: "100",
      });
      if (after) query.set("after", after);
      let response: Response;
      try {
        response = await fetch(`${GRAPH}/${encodeURIComponent(accountId)}/message_templates?${query.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        return { ok: false, ...empty, error: "Couldn't reach WhatsApp. Try again in a moment." };
      }
      const result = (await response.json().catch(() => ({}))) as {
        data?: Array<Record<string, unknown>>;
        paging?: { cursors?: { after?: string }; next?: string };
      };
      if (!response.ok) {
        console.error(`Template sync failed [${response.status}]`, JSON.stringify(result).slice(0, 800));
        return { ok: false, ...empty, error: metaError(result, `WhatsApp returned an error (${response.status}).`) };
      }
      items.push(...(result.data ?? []));
      after = result.paging?.next ? (result.paging.cursors?.after ?? null) : null;
      if (!after) break;
    }

    const { data: existingRows } = await db
      .from("waba_templates")
      .select("name, language")
      .eq("workspace_id", data.workspaceId)
      .limit(5000);
    const existing = new Set(
      ((existingRows as Array<{ name: string; language: string }> | null) ?? []).map((r) => `${r.name}|${r.language}`),
    );

    const now = new Date().toISOString();
    let created = 0;
    let updated = 0;
    let failed = 0;
    let firstError: string | null = null;
    for (const item of items) {
      const name = String(item["name"] ?? "");
      const language = String(item["language"] ?? "en_US");
      if (!name) continue;
      const reason = String(item["rejected_reason"] ?? "").trim();
      const { error } = await db.from("waba_templates").upsert(
        {
          workspace_id: data.workspaceId,
          space_id: spaceId,
          meta_template_id: item["id"] ? String(item["id"]) : null,
          name,
          language,
          category: String(item["category"] ?? "UTILITY").toUpperCase(),
          status: String(item["status"] ?? "PENDING").toUpperCase(),
          rejection_reason: reason && reason.toUpperCase() !== "NONE" ? reason : null,
          components: Array.isArray(item["components"]) ? item["components"] : [],
          last_synced_at: now,
        } as never,
        { onConflict: "workspace_id,name,language" },
      );
      if (error) {
        failed += 1;
        firstError ??= `${name}: ${error.message}`;
        console.error("Template save failed during sync:", name, error.message);
      } else if (existing.has(`${name}|${language}`)) {
        updated += 1;
      } else {
        created += 1;
      }
    }
    return {
      ok: failed === 0,
      created,
      updated,
      failed,
      total: items.length,
      error: failed > 0 ? `${failed} template(s) could not be saved. First problem — ${firstError}` : null,
    };
  });

export const deleteWabaTemplate = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { db } = await scoped(ADMIN_ROLES);
    const { data: template } = await db
      .from("waba_templates")
      .select("meta_template_id, workspace_id, name")
      .eq("id", data.id)
      .single();
    if (!template) return { ok: false, error: "Template not found." };
    if (template.meta_template_id) {
      const { data: workspace } = await db
        .from("chatwoot_workspaces")
        .select("wa_business_account_id, wa_access_token")
        .eq("id", template.workspace_id)
        .single();
      const accountId = String(workspace?.wa_business_account_id ?? "").trim();
      const token = String(workspace?.wa_access_token ?? "").trim();
      if (accountId && token) {
        const response = await fetch(
          `${GRAPH}/${encodeURIComponent(accountId)}/message_templates?name=${encodeURIComponent(template.name)}`,
          { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
        );
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          return { ok: false, error: metaError(result, "WhatsApp could not delete this template.") };
        }
      }
    }
    const { error } = await db.from("waba_templates").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

/** Templates an agent can use in one chat, plus the lead's details for pre-filling. */
export const listChatTemplates = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ phone: z.string().min(1).max(60), workspaceId: z.string().uuid().optional() }).parse(input),
  )
  .handler(async ({ data }) => {
    const { db } = await scoped(ANY_ROLE);
    const [{ data: templates }, { data: lead }, { data: conv }] = await Promise.all([
      db.from("waba_templates").select("*").order("name", { ascending: true }).limit(1000),
      db
        .from("leads")
        .select("lead_name, course_interest, country_interest, workspace_id")
        .eq("phone_number", data.phone)
        .maybeSingle(),
      db.from("conversations").select("workspace_id").eq("phone_number", data.phone).maybeSingle(),
    ]);
    const leadRow = (lead as Record<string, unknown> | null) ?? {};
    const preferred =
      data.workspaceId ??
      ((conv as Record<string, unknown> | null)?.["workspace_id"] as string | null) ??
      (leadRow["workspace_id"] as string | null) ??
      null;
    const { pickTemplateSender } = await import("./admissions.server");
    const rows = (templates ?? []) as unknown as WabaTemplateRow[];
    const senderByInbox = new Map<string, string | null>();
    for (const workspaceId of new Set(rows.map((t) => t.workspace_id))) {
      const sender = await pickTemplateSender(workspaceId, preferred);
      senderByInbox.set(workspaceId, sender?.name ?? null);
    }
    const leadName = String(leadRow["lead_name"] ?? "").trim();
    return {
      templates: rows.map((t) => ({ ...t, sends_from: senderByInbox.get(t.workspace_id) ?? null })),
      lead: {
        lead_name: leadName,
        first_name: leadName.split(/\s+/)[0] ?? "",
        course_interest: String(leadRow["course_interest"] ?? ""),
        country_interest: String(leadRow["country_interest"] ?? ""),
        phone_number: data.phone,
      },
    };
  });

/** Send an approved template to one lead from the chat. */
export const sendChatTemplate = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z
      .object({
        phone: z.string().min(1).max(60),
        templateId: z.string().uuid(),
        workspaceId: z.string().uuid().optional(),
        values: z.record(z.string().max(60), z.string().max(2000)).default({}),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { user, db, spaceId } = await scoped(ANY_ROLE);
    const { sendLeadTemplate, runInSpace } = await import("./admissions.server");
    const result = await runInSpace(spaceId, () =>
      sendLeadTemplate({
        phone: data.phone,
        templateId: data.templateId,
        bindings: data.values,
        preferredWorkspaceId: data.workspaceId ?? null,
        sender: "human",
      }),
    );
    if (result.ok) {
      // An agent stepped in, so the AI stays quiet on this conversation.
      await db
        .from("conversations")
        .update({
          human_takeover: true,
          status: "pending",
          assigned_agent: user.email ?? "Agent",
          ai_resumed: false,
          updated_at: new Date().toISOString(),
        } as never)
        .eq("phone_number", data.phone);
    }
    return { ok: result.ok, error: result.ok ? null : (result.error ?? "WhatsApp did not accept the message.") };
  });
