import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { type AppRole } from "@/lib/roles";
import { spaceCtx, scopedDb, activeSpaceId, guard, isTeamMember, ANY_ROLE } from "@/lib/dashboard-helpers";


/* ----------------------------- LEADS ----------------------------- */

export const listLeads = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { leads: [], total: 0, error: "Unauthorized" };
  const db = await scopedDb();
  const { data, error, count } = await db
    .from("leads")
    .select("*", { count: "exact" })
    .order("updated_at", { ascending: false })
    .limit(1000);
  if (error) return { leads: [], total: 0, error: error.message };
  // `total` lets the screens say when more records exist than the 1,000 most recent shown.
  return { leads: data ?? [], total: count ?? (data ?? []).length, error: null };
});

export const updateLeadStage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), stage: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(ANY_ROLE);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    // Space rule: a record cannot leave an appointment stage while an outcome is still due.
    const ctx = await spaceCtx();
    if (ctx) {
      const { loadSpaceConfig } = await import("./space/config.server");
      const { stageExitBlocked, actorTag } = await import("./space/workspace.server");
      const { translate } = await import("./space/i18n");
      const cfg = await loadSpaceConfig(db, ctx, me.userId);
      const { data: lead } = await db.from("leads").select("id, qualification_status").eq("id", data.id).maybeSingle();
      if (lead && (await stageExitBlocked(db, cfg, lead as { id: string; qualification_status: string | null }, data.stage))) {
        return { ok: false, error: translate(cfg.locale, cfg.terminology[cfg.locale], "out.blocked") };
      }
      const { error } = await db
        .from("leads")
        .update({ qualification_status: data.stage, change_actor: actorTag(me) } as never)
        .eq("id", data.id);
      if (!error) {
        const { emitQualifiedForLead } = await import("./conversion-tracking.server");
        await emitQualifiedForLead({ db, leadId: data.id, stageKey: data.stage, actor: "manual" });
      }
      return { ok: !error, error: error?.message ?? null };
    }
    const { error } = await db.from("leads").update({ qualification_status: data.stage } as never).eq("id", data.id);
    if (!error) {
      const { emitQualifiedForLead } = await import("./conversion-tracking.server");
      await emitQualifiedForLead({ db, leadId: data.id, stageKey: data.stage, actor: "manual" });
    }
    return { ok: !error, error: error?.message ?? null };
  });

export const toggleHumanTakeover = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ phone: z.string().min(1), enabled: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(ANY_ROLE);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db
      .from("conversations")
      .update({
        human_takeover: data.enabled,
        status: data.enabled ? "pending" : "open",
        assigned_agent: data.enabled ? "Admissions Team" : null,
        // When AI is switched back on (enabled=false), mark the conversation
        // as resumed so the AI replies again even after the booking stop.
        ai_resumed: !data.enabled,
      } as never)
      .eq("phone_number", data.phone);
    return { ok: !error, error: error?.message ?? null };
  });

/* Delete a lead and all of its conversation history so the phone number is
   treated as a brand-new lead the next time it messages. Admins only. */
export const deleteLead = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin", "admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { data: lead } = await db.from("leads").select("phone_number").eq("id", data.id).maybeSingle();
    const phone = (lead as { phone_number?: string } | null)?.phone_number;
    if (!phone) return { ok: false, error: "Lead not found" };

    // Remove all related records so the number starts fresh.
    await Promise.all([
      db.from("conversations").delete().eq("phone_number", phone),
      db.from("whatsapp_messages").delete().eq("phone_number", phone),
      db.from("appointments").delete().eq("phone_number", phone),
      db.from("scheduled_messages").delete().eq("phone_number", phone),
    ]);
    const { error } = await db.from("leads").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

/* ------------------------- CONVERSATIONS ------------------------- */

type MessageRow = {
  id: string;
  phone_number: string;
  message_content: string;
  sender: string;
  received_at: string;
  attachment_url?: string | null;
  attachment_path?: string | null;
  attachment_mime?: string | null;
  attachment_kind?: string | null;
  /** Delivery lifecycle for outbound messages ("sent" | "delivered" | "read" | "failed"). */
  delivery_status?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
  /** Provider reason when delivery failed (shown on the failed tick). */
  delivery_error?: string | null;
};

type ConversationRow = {
  phone_number: string;
  human_takeover: boolean;
  status: string;
  updated_at?: string | null;
};

type LeadIdentityRow = {
  id: string;
  phone_number: string;
  lead_name: string | null;
  qualification_status?: string | null;
  source?: string | null;
  tags?: string[] | null;
};

type MessageThread = {
  lead_id: string | null;
  phone_number: string;
  lead_name: string | null;
  human_takeover: boolean | null;
  status: string | null;
  conversation_updated_at: string | null;
  last_message_content: string | null;
  last_message_at: string | null;
  last_sender: string | null;
  match_message_content: string | null;
  match_message_at: string | null;
  match_sender: string | null;
  /** Stage key of the lead (chip in the conversation list). */
  stage: string | null;
  /** Lead origin (chip in the list + side panel). */
  source: string | null;
  /** Existing lead tags, shown with a compact overflow count. */
  tags: string[];
  /** Next upcoming appointment for this conversation (booking chip). */
  next_appointment_at: string | null;
};

function phoneCandidates(phone: string): string[] {
  const raw = phone.trim();
  const digits = raw.replace(/\D/g, "");
  return Array.from(
    new Set(
      [raw, digits, digits ? `+${digits}` : "", digits.startsWith("00") ? `+${digits.slice(2)}` : ""].filter(Boolean),
    ),
  );
}

function mergeThread(
  threads: Map<string, MessageThread>,
  phone: string,
  patch: Partial<MessageThread>,
) {
  const existing = threads.get(phone) ?? {
    phone_number: phone,
    lead_id: null,
    lead_name: null,
    human_takeover: null,
    status: null,
    conversation_updated_at: null,
    last_message_content: null,
    last_message_at: null,
    last_sender: null,
    match_message_content: null,
    match_message_at: null,
    match_sender: null,
    stage: null,
    source: null,
    tags: [],
    next_appointment_at: null,
  };
  threads.set(phone, { ...existing, ...patch });
}

// Pull message history from the connected inboxes (Chatwoot REST API) into the
// app timeline. WhatsApp Cloud / Evolution report status instead, since those
// providers only deliver through webhooks.
export const syncInbox = createServerFn({ method: "POST" }).handler(async () => {
  if (!(await isTeamMember())) return { reports: [], imported: 0, error: "Unauthorized" };
  try {
    const db = await scopedDb();
    const { syncInboxes } = await import("@/lib/inbox-sync.server");
    const result = await syncInboxes(db);
    return { ...result, error: null };
  } catch (e) {
    console.error("syncInbox failed", e);
    return { reports: [], imported: 0, error: "Inbox sync failed." };
  }
});

export const listConversations = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { conversations: [] };
  const db = await scopedDb();
  const { data } = await db.from("conversations").select("*").order("updated_at", { ascending: false }).limit(1000);
  return { conversations: data ?? [] };
});


export const listMessages = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { messages: [] };
  const db = await scopedDb();
  const { data } = await db.from("whatsapp_messages").select("*").order("received_at", { ascending: true }).limit(1000);
  return { messages: data ?? [] };
});

export const listMessageThreads = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        search: z.string().max(200).optional(),
        limit: z.number().int().min(10).max(50).optional(),
        offset: z.number().int().min(0).max(10000).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data }) => {
    if (!(await isTeamMember())) return { threads: [], hasMore: false };
    const db = await scopedDb();
    const search = (data.search ?? "").trim();
    const limit = data.limit ?? 30;
    const offset = data.offset ?? 0;
    const needed = offset + limit + 1;
    const threads = new Map<string, MessageThread>();

    if (search) {
      let start = 0;
      while (threads.size < needed && start < 10000) {
        const { data: matches } = await db
          .from("whatsapp_messages")
          .select("id, phone_number, message_content, sender, received_at")
          .ilike("message_content", `%${search}%`)
          .order("received_at", { ascending: false })
          .range(start, start + 999);
        const rows = ((matches as MessageRow[] | null) ?? []) as MessageRow[];
        for (const msg of rows) {
          const existing = threads.get(msg.phone_number);
          if (!existing) {
            mergeThread(threads, msg.phone_number, {
              last_message_content: msg.message_content,
              last_message_at: msg.received_at,
              last_sender: msg.sender,
              match_message_content: msg.message_content,
              match_message_at: msg.received_at,
              match_sender: msg.sender,
            });
          } else if (msg.sender === "lead" && existing.match_sender !== "lead") {
            // Surface the student's (incoming) matching message instead of an
            // outgoing AI/agent reply so inbound matches are visible in results.
            mergeThread(threads, msg.phone_number, {
              match_message_content: msg.message_content,
              match_message_at: msg.received_at,
              match_sender: "lead",
            });
          }
        }
        if (rows.length < 1000) break;
        start += 1000;
      }

      const [{ data: phoneLeads }, { data: nameLeads }, { data: phoneConvs }] = await Promise.all([
        db.from("leads").select("id, phone_number, lead_name, qualification_status, source, tags").ilike("phone_number", `%${search}%`).limit(200),
        db.from("leads").select("id, phone_number, lead_name, qualification_status, source, tags").ilike("lead_name", `%${search}%`).limit(200),
        db.from("conversations").select("phone_number, human_takeover, status, updated_at").ilike("phone_number", `%${search}%`).limit(200),
      ]);

      for (const lead of ([...(phoneLeads ?? []), ...(nameLeads ?? [])] as LeadIdentityRow[])) {
        mergeThread(threads, lead.phone_number, {
          lead_id: lead.id,
          lead_name: lead.lead_name ?? null,
          stage: lead.qualification_status ?? null,
          source: lead.source ?? null,
          tags: lead.tags ?? [],
        });
      }
      for (const conv of ((phoneConvs as ConversationRow[] | null) ?? []) as ConversationRow[]) {
        mergeThread(threads, conv.phone_number, {
          human_takeover: conv.human_takeover,
          status: conv.status,
          conversation_updated_at: conv.updated_at ?? null,
        });
      }
    } else {
      let start = 0;
      while (threads.size < needed && start < 20000) {
        const { data: recent } = await db
          .from("whatsapp_messages")
          .select("id, phone_number, message_content, sender, received_at")
          .order("received_at", { ascending: false })
          .range(start, start + 999);
        const rows = ((recent as MessageRow[] | null) ?? []) as MessageRow[];
        for (const msg of rows) {
          if (!threads.has(msg.phone_number)) {
            mergeThread(threads, msg.phone_number, {
              last_message_content: msg.message_content,
              last_message_at: msg.received_at,
              last_sender: msg.sender,
              match_message_content: null,
              match_message_at: null,
            });
          }
        }
        if (rows.length < 1000) break;
        start += 1000;
      }

      const { data: convs } = await db
        .from("conversations")
        .select("phone_number, human_takeover, status, updated_at")
        .order("updated_at", { ascending: false })
        .limit(needed + 200);
      for (const conv of ((convs as ConversationRow[] | null) ?? []) as ConversationRow[]) {
        mergeThread(threads, conv.phone_number, {
          human_takeover: conv.human_takeover,
          status: conv.status,
          conversation_updated_at: conv.updated_at ?? null,
        });
      }
    }

    const phones = Array.from(threads.keys());
    if (phones.length) {
      const [{ data: convRows }, { data: leadRows }, { data: apptRows }] = await Promise.all([
        db.from("conversations").select("phone_number, human_takeover, status, updated_at").in("phone_number", phones),
        db
          .from("leads")
          .select("id, phone_number, lead_name, qualification_status, source, tags")
          .in("phone_number", phones),
        db
          .from("appointments")
          .select("phone_number, appointment_date, status")
          .in("phone_number", phones)
          .in("status", ["pending", "confirmed"])
          .gte("appointment_date", new Date().toISOString())
          .order("appointment_date", { ascending: true })
          .limit(phones.length * 4),
      ]);
      for (const conv of ((convRows as ConversationRow[] | null) ?? []) as ConversationRow[]) {
        mergeThread(threads, conv.phone_number, {
          human_takeover: conv.human_takeover,
          status: conv.status,
          conversation_updated_at: conv.updated_at ?? null,
        });
      }
      for (const lead of ((leadRows as LeadIdentityRow[] | null) ?? [])) {
        mergeThread(threads, lead.phone_number, {
          lead_id: lead.id,
          lead_name: lead.lead_name ?? null,
          stage: lead.qualification_status ?? null,
          source: lead.source ?? null,
          tags: lead.tags ?? [],
        });
      }
      // Booking chip: the soonest upcoming appointment per conversation.
      for (const appt of ((apptRows as Array<{ phone_number: string; appointment_date: string }> | null) ?? [])) {
        const t = threads.get(appt.phone_number);
        if (t && (!t.next_appointment_at || appt.appointment_date < t.next_appointment_at)) {
          mergeThread(threads, appt.phone_number, { next_appointment_at: appt.appointment_date });
        }
      }

      const missingLatest = phones.filter((phone) => !threads.get(phone)?.last_message_at);
      await Promise.all(
        missingLatest.map(async (phone) => {
          const { data: latest } = await db
            .from("whatsapp_messages")
            .select("id, phone_number, message_content, sender, received_at")
            .eq("phone_number", phone)
            .order("received_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          const msg = latest as MessageRow | null;
          if (msg) {
            mergeThread(threads, phone, {
              last_message_content: msg.message_content,
              last_message_at: msg.received_at,
              last_sender: msg.sender,
            });
          }
        }),
      );
    }

    const ordered = Array.from(threads.values()).sort((a, b) => {
      const aTime = String(a.last_message_at ?? a.match_message_at ?? a.conversation_updated_at ?? "");
      const bTime = String(b.last_message_at ?? b.match_message_at ?? b.conversation_updated_at ?? "");
      return new Date(bTime).getTime() - new Date(aTime).getTime();
    });

    return {
      threads: ordered.slice(offset, offset + limit),
      hasMore: ordered.length > offset + limit,
    };
  });

export const listConversationMessages = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ phone: z.string().min(1).max(60), limit: z.number().int().min(1).max(1000).optional() }).parse(d),
  )
  .handler(async ({ data }) => {
    if (!(await isTeamMember())) return { phone: data.phone, messages: [], conversation: null };
    const db = await scopedDb();
    const candidates = phoneCandidates(data.phone);
    const { data: conv } = await db
      .from("conversations")
      .select("phone_number, human_takeover, status, updated_at, workspace_id")
      .in("phone_number", candidates)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const canonicalPhone = (conv as ConversationRow | null)?.phone_number ?? data.phone;
    const messagePhones = Array.from(new Set([canonicalPhone, ...candidates]));
    const { data: rows } = await db
      .from("whatsapp_messages")
      .select("*")
      .in("phone_number", messagePhones)
      .order("received_at", { ascending: false })
      .limit(data.limit ?? 1000);
    const messages = (((rows as MessageRow[] | null) ?? []) as MessageRow[]).reverse();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const paths = messages.map((message) => message.attachment_path).filter((path): path is string => Boolean(path));
    const signedByPath = new Map<string, string>();
    if (paths.length > 0) {
      const { data: signed } = await supabaseAdmin.storage.from("message-media").createSignedUrls(paths, 60 * 60);
      for (const item of signed ?? []) {
        if (item.path && item.signedUrl) signedByPath.set(item.path, item.signedUrl);
      }
    }
    const hydratedMessages = messages.map((message) => ({
      ...message,
      attachment_url: message.attachment_path
        ? (signedByPath.get(message.attachment_path) ?? message.attachment_url)
        : message.attachment_url,
    }));
    return {
      phone: hydratedMessages.at(-1)?.phone_number ?? canonicalPhone,
      messages: hydratedMessages,
      conversation: conv ?? null,
    };
  });

/* -------------------------- APPOINTMENTS ------------------------- */

export const listAppointments = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { appointments: [] };
  const db = await scopedDb();
  const { data } = await db.from("appointments").select("*").neq("status", "archived").order("created_at", { ascending: false }).limit(1000);
  return { appointments: data ?? [] };
});

export const updateAppointmentStatus = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(["pending", "confirmed", "completed", "cancelled"]),
        appointment_date: z.string().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(ANY_ROLE);
    } catch (e) {
      return { ok: false, error: (e as Error).message, warning: null as string | null };
    }
    const db = await scopedDb();
    const { data: current } = await db
      .from("appointments")
      .select("status, appointment_date, external_provider, external_booking_uid")
      .eq("id", data.id)
      .maybeSingle();
    const cur = current as {
      status: string;
      appointment_date: string | null;
      external_provider: string | null;
      external_booking_uid: string | null;
    } | null;
    if (!cur) return { ok: false, error: "Booking not found", warning: null };

    const update: Record<string, unknown> = { status: data.status };
    if (data.appointment_date !== undefined) update.appointment_date = data.appointment_date;
    let warning: string | null = null;

    // Keep Cal.com in step: cancelling or moving a Cal.com booking here does the same there.
    if (cur.external_provider === "calcom" && cur.external_booking_uid) {
      const { loadCalcomConfig, cancelCalcomBooking, rescheduleCalcomBooking } = await import("./calcom.server");
      const cfg = await loadCalcomConfig(db);
      const cancelling = data.status === "cancelled" && cur.status !== "cancelled";
      const moving =
        !!data.appointment_date &&
        (!cur.appointment_date || new Date(cur.appointment_date).getTime() !== new Date(data.appointment_date).getTime());
      if (cancelling) {
        const ok = cfg ? await cancelCalcomBooking(cfg, cur.external_booking_uid, "Cancelled by the team") : false;
        if (!ok) warning = "Cancelled here, but Cal.com could not be updated. Please cancel it on Cal.com too.";
      } else if (moving) {
        const res = cfg
          ? await rescheduleCalcomBooking(cfg, cur.external_booking_uid, data.appointment_date as string)
          : { ok: false, uid: null, error: "Cal.com is switched off." };
        if (!res.ok) {
          return { ok: false, error: `Cal.com did not accept the new time, so nothing was changed. ${res.error ?? ""}`.trim(), warning: null };
        }
        if (res.uid) update.external_booking_uid = res.uid;
      }
    }
    const { error } = await db.from("appointments").update(update as never).eq("id", data.id);
    if (!error) {
      try {
        const { emitMeetingBooked, recordBookingCancelled } = await import("./conversion-tracking.server");
        if (data.status === "cancelled") {
          await recordBookingCancelled({ db, appointmentId: data.id, reason: "cancelled_in_app" });
        } else if (data.status === "confirmed") {
          await emitMeetingBooked({ db, appointmentId: data.id, actor: "manual" });
        }
      } catch (e) {
        console.error("Conversion booking status sync failed:", (e as Error)?.message ?? e);
      }
    }
    return { ok: !error, error: error?.message ?? null, warning };
  });

/* ---------------------------- SETTINGS --------------------------- */

export const getSettings = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { settings: null };
  const db = await scopedDb();
  const { data } = await db.from("education_settings").select("*").limit(1).maybeSingle();
  return { settings: data ?? null };
});

const settingsSchema = z.object({
  id: z.string().uuid().optional(),
  company_name: z.string().max(200).optional(),
  company_phone: z.string().max(60).nullable().optional(),
  company_email: z.string().max(200).nullable().optional(),
  office_address: z.string().max(500).nullable().optional(),
  working_hours: z.string().max(200).nullable().optional(),
  active_destinations: z.string().max(2000).nullable().optional(),
  active_programs: z.string().max(2000).nullable().optional(),
  scholarship_information: z.string().max(4000).nullable().optional(),
  whatsapp_webhook_url: z.string().max(500).nullable().optional(),
  chatwoot_url: z.string().max(500).nullable().optional(),
  chatwoot_account_id: z.string().max(100).nullable().optional(),
  chatwoot_inbox_id: z.string().max(100).nullable().optional(),
  chatwoot_api_token: z.string().max(500).nullable().optional(),
  // White-label branding (per-space)
  brand_name: z.string().max(120).nullable().optional(),
  brand_tagline: z.string().max(300).nullable().optional(),
  logo_light_url: z.string().max(3_000_000).nullable().optional(),
  logo_dark_url: z.string().max(3_000_000).nullable().optional(),
  logo_scale: z.coerce.number().int().min(50).max(300).nullable().optional(),
  // Audio delivery format (super admin only)
  audio_delivery_format: z.enum(["mp3_document", "mp3_audio", "ogg_voice", "m4a_audio"]).optional(),
});

// Chatwoot fields are super-admin only; company/program fields allow admin too.
const CHATWOOT_FIELDS = [
  "chatwoot_url",
  "chatwoot_account_id",
  "chatwoot_inbox_id",
  "chatwoot_api_token",
  "audio_delivery_format",
];

export const updateSettings = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => settingsSchema.parse(d))
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(["super_admin", "admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const { id, ...rest } = data;
    // Admins cannot modify Chatwoot credentials.
    if (me.role !== "super_admin") {
      for (const f of CHATWOOT_FIELDS) delete (rest as Record<string, unknown>)[f];
    }
    const db = await scopedDb();
    if (id) {
      const { error } = await db.from("education_settings").update(rest as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    const { error } = await db.from("education_settings").insert(rest as never);
    return { ok: !error, error: error?.message ?? null };
  });

/* --------------------------- AI CONFIG --------------------------- */

export const getAiConfig = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { config: null };
  const db = await scopedDb();
  const { data } = await db
    .from("ai_configuration")
    .select("*")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return { config: data ?? null };
});

export const saveAiConfig = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        system_prompt: z.string().max(50000),
        model: z.string().min(1).max(100),
        temperature: z.number().min(0).max(2),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { id, ...rest } = data;
    if (id) {
      await db.from("ai_configuration").update(rest as never).eq("id", id);
    } else {
      await db.from("ai_configuration").insert(rest as never);
    }
    // Save a prompt version snapshot.
    const { data: versions } = await db
      .from("prompt_versions")
      .select("version_number")
      .order("version_number", { ascending: false })
      .limit(1);
    const nextVersion = (versions?.[0]?.version_number ?? 0) + 1;
    await db.from("prompt_versions").insert({
      version_number: nextVersion,
      system_prompt: data.system_prompt,
      created_by: "admin",
    } as never);
    return { ok: true, version: nextVersion };
  });

/* ------------------------- AI PROVIDER -------------------------- */

export const saveAiProvider = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        provider_mode: z.enum(["built_in", "custom"]),
        custom_provider: z.string().max(100).nullable().optional(),
        custom_base_url: z.string().max(500).nullable().optional(),
        custom_model: z.string().max(200).nullable().optional(),
        custom_api_key: z.string().max(500).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { id, ...rest } = data;
    // Don't overwrite a stored key with an empty value (the UI sends "" when unchanged).
    if (rest.custom_api_key === "" || rest.custom_api_key === undefined) {
      delete (rest as Record<string, unknown>).custom_api_key;
    }
    if (id) {
      const { error } = await db.from("ai_configuration").update(rest as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    const { error } = await db.from("ai_configuration").insert(rest as never);
    return { ok: !error, error: error?.message ?? null };
  });

// Test a custom AI provider connection before saving. When the api key is left
// blank the stored key is used, so an existing connection can be re-verified.
export const testAiProvider = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        provider_mode: z.enum(["built_in", "custom"]),
        custom_provider: z.string().max(100).nullable().optional(),
        custom_base_url: z.string().max(500).nullable().optional(),
        custom_model: z.string().max(200).nullable().optional(),
        custom_api_key: z.string().max(500).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }

    if (data.provider_mode === "built_in") {
      if (!process.env.LOVABLE_API_KEY) return { ok: false, error: "Built-in AI key is not configured." };
      return { ok: true, error: null };
    }

    // Use the saved key when the form leaves it blank.
    let apiKey = (data.custom_api_key ?? "").trim();
    const baseUrl = (data.custom_base_url ?? "").trim();
    const model = (data.custom_model ?? "").trim();
    const provider = (data.custom_provider ?? "").toLowerCase();

    if (!apiKey) {
      const db = await scopedDb();
      const { data: cfg } = await db
        .from("ai_configuration")
        .select("custom_api_key")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      apiKey = String((cfg as { custom_api_key?: string } | null)?.custom_api_key ?? "").trim();
    }

    if (!apiKey) return { ok: false, error: "No API key provided or saved." };
    if (!model) return { ok: false, error: "Select a model first." };

    try {
      if (provider === "anthropic") {
        const url = (baseUrl.replace(/\/+$/, "") || "https://api.anthropic.com") + "/v1/messages";
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({ model, max_tokens: 8, messages: [{ role: "user", content: "ping" }] }),
        });
        if (!res.ok) {
          const t = await res.text().catch(() => "");
          return { ok: false, error: `Provider error ${res.status}: ${t.slice(0, 200)}` };
        }
        return { ok: true, error: null };
      }
      if (!baseUrl) return { ok: false, error: "Base URL is required for this provider." };
      const url = baseUrl.replace(/\/+$/, "") + "/chat/completions";
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, max_tokens: 8, messages: [{ role: "user", content: "ping" }] }),
      });
      if (!res.ok) {
        const t = await res.text().catch(() => "");
        return { ok: false, error: `Provider error ${res.status}: ${t.slice(0, 200)}` };
      }
      return { ok: true, error: null };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Connection failed" };
    }
  });

/* --------------- AI PROVIDER FALLBACK POOL (rotation) --------------- */

// List the prioritized provider pool. API keys are never returned to the
// browser — only a boolean indicating whether a key is stored.
export const listAiProviders = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { providers: [], fallbackEnabled: false };
  const db = await scopedDb();
  const [{ data: pool }, { data: cfg }] = await Promise.all([
    db.from("ai_provider_pool").select("*").order("priority", { ascending: true }),
    db.from("ai_configuration").select("fallback_enabled").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const providers = ((pool as Array<Record<string, unknown>>) ?? []).map((p) => ({
    id: p.id as string,
    priority: Number(p.priority ?? 0),
    label: (p.label as string) ?? "",
    provider: (p.provider as string) ?? "openai",
    base_url: (p.base_url as string) ?? "",
    models: Array.isArray(p.models) ? (p.models as string[]) : [],
    enabled: Boolean(p.enabled),
    has_key: Boolean(p.api_key),
  }));
  return { providers, fallbackEnabled: Boolean((cfg as { fallback_enabled?: boolean } | null)?.fallback_enabled) };
});

const providerPoolSchema = z.object({
  id: z.string().uuid().optional(),
  label: z.string().max(120).optional(),
  provider: z.string().min(1).max(100),
  base_url: z.string().max(500).nullable().optional(),
  models: z.array(z.string().min(1).max(200)).max(25),
  api_key: z.string().max(2000).nullable().optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(1000).optional(),
});

export const saveAiProviderPool = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => providerPoolSchema.parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { id, ...rest } = data;
    const row: Record<string, unknown> = {
      label: rest.label ?? "",
      provider: rest.provider,
      base_url: rest.base_url ?? null,
      models: rest.models ?? [],
      enabled: rest.enabled ?? true,
    };
    if (rest.priority !== undefined) row.priority = rest.priority;
    // Don't overwrite a stored key with a blank value (UI sends "" when unchanged).
    if (rest.api_key && rest.api_key.trim()) row.api_key = rest.api_key.trim();

    if (id) {
      const { error } = await db.from("ai_provider_pool").update(row as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    // New rows append to the end of the priority order.
    if (row.priority === undefined) {
      const { data: last } = await db
        .from("ai_provider_pool")
        .select("priority")
        .order("priority", { ascending: false })
        .limit(1)
        .maybeSingle();
      row.priority = (Number((last as { priority?: number } | null)?.priority ?? -1) || 0) + 1;
    }
    const { error } = await db.from("ai_provider_pool").insert(row as never);
    return { ok: !error, error: error?.message ?? null };
  });

export const deleteAiProvider = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db.from("ai_provider_pool").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

export const reorderAiProviders = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ order: z.array(z.string().uuid()).max(50) }).parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    await Promise.all(
      data.order.map((id, idx) => db.from("ai_provider_pool").update({ priority: idx } as never).eq("id", id)),
    );
    return { ok: true, error: null };
  });

export const setFallbackEnabled = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ enabled: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { data: cfg } = await db
      .from("ai_configuration")
      .select("id")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const id = (cfg as { id?: string } | null)?.id;
    if (id) {
      const { error } = await db.from("ai_configuration").update({ fallback_enabled: data.enabled } as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    const { error } = await db.from("ai_configuration").insert({ fallback_enabled: data.enabled } as never);
    return { ok: !error, error: error?.message ?? null };
  });

// Test one pooled provider/model. Uses the stored key when api_key is blank.
export const testAiProviderPool = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        provider: z.string().min(1).max(100),
        base_url: z.string().max(500).nullable().optional(),
        model: z.string().min(1).max(200),
        api_key: z.string().max(2000).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const provider = (data.provider ?? "").toLowerCase();
    const baseUrl = (data.base_url ?? "").trim();
    const model = (data.model ?? "").trim();
    let apiKey = (data.api_key ?? "").trim();

    if (provider === "built_in") {
      if (!process.env.LOVABLE_API_KEY) return { ok: false, error: "Built-in AI key is not configured." };
      return { ok: true, error: null };
    }

    if (!apiKey && data.id) {
      const db = await scopedDb();
      const { data: row } = await db.from("ai_provider_pool").select("api_key").eq("id", data.id).maybeSingle();
      apiKey = String((row as { api_key?: string } | null)?.api_key ?? "").trim();
    }
    if (!apiKey) return { ok: false, error: "No API key provided or saved." };
    if (!model) return { ok: false, error: "Add at least one model first." };

    try {
      if (provider === "anthropic") {
        const url = (baseUrl.replace(/\/+$/, "") || "https://api.anthropic.com") + "/v1/messages";
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
          body: JSON.stringify({ model, max_tokens: 8, messages: [{ role: "user", content: "ping" }] }),
        });
        if (!res.ok) {
          const t = await res.text().catch(() => "");
          return { ok: false, error: `Provider error ${res.status}: ${t.slice(0, 200)}` };
        }
        return { ok: true, error: null };
      }
      if (!baseUrl) return { ok: false, error: "Base URL is required for this provider." };
      const url = baseUrl.replace(/\/+$/, "") + "/chat/completions";
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, max_tokens: 8, messages: [{ role: "user", content: "ping" }] }),
      });
      if (!res.ok) {
        const t = await res.text().catch(() => "");
        return { ok: false, error: `Provider error ${res.status}: ${t.slice(0, 200)}` };
      }
      return { ok: true, error: null };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Connection failed" };
    }
  });



export const listPromptVersions = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { versions: [] };
  const db = await scopedDb();
  const { data } = await db
    .from("prompt_versions")
    .select("*")
    .order("version_number", { ascending: false })
    .limit(100);
  return { versions: data ?? [] };
});

/* -------------------------- AI VARIABLES ------------------------- */

export const listAiVariables = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { variables: [] };
  const db = await scopedDb();
  const { data } = await db.from("ai_variables").select("*").order("variable_name", { ascending: true });
  return { variables: data ?? [] };
});

export const upsertAiVariable = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        variable_name: z.string().min(1).max(100).regex(/^[A-Z0-9_]+$/),
        variable_value: z.string().max(2000),
        description: z.string().max(500).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { id, ...rest } = data;
    if (id) {
      const { error } = await db.from("ai_variables").update(rest as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    const { error } = await db.from("ai_variables").insert(rest as never);
    return { ok: !error, error: error?.message ?? null };
  });

export const deleteAiVariable = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db.from("ai_variables").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

/* -------------------------- HTTP ACTIONS ------------------------- */

export const listHttpActions = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { actions: [] };
  const db = await scopedDb();
  const { data } = await db.from("http_actions").select("*").order("created_at", { ascending: false });
  return { actions: data ?? [] };
});

export const upsertHttpAction = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        name: z.string().min(1).max(200),
        trigger_stage: z.string().min(1).max(100),
        url: z.string().url().max(1000),
        method: z.enum(["POST", "GET", "PUT", "PATCH"]),
        headers: z.record(z.string(), z.string()).optional(),
        payload_template: z.string().max(10000),
        enabled: z.boolean(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { id, ...rest } = data;
    if (id) {
      const { error } = await db.from("http_actions").update(rest as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    const { error } = await db.from("http_actions").insert(rest as never);
    return { ok: !error, error: error?.message ?? null };
  });

export const deleteHttpAction = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db.from("http_actions").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

/* --------------------------- DASHBOARD STATS --------------------- */

export const getDashboardStats = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ from: z.string().nullable().optional(), to: z.string().nullable().optional() }).parse(d ?? {}),
  )
  .handler(async ({ data }) => {
  const zero = { leads: 0, qualified: 0, bookings: 0, messages: 0, onboarding: 0, disqualified: 0 };
  if (!(await isTeamMember())) return zero;
  const db = await scopedDb();
  // Definitions follow the Space's stage configuration instead of fixed stage names:
  //   qualified  = records now at the "qualified" funnel step or further (not lost)
  //   bookings   = appointments that are not cleared (same rows as the Bookings list)
  //   onboarding = records in a stage of type "won"; disqualified = stage of type "lost"
  const { loadStages } = await import("./space/config.server");
  const { stepOrder } = await import("./space/config");
  const stages = await loadStages(db);
  const keysOf = (pred: (s: (typeof stages)[number]) => boolean) => stages.filter(pred).flatMap((s) => s.keys);
  const qualifiedKeys = keysOf((s) => s.type !== "lost" && stepOrder(s.funnelStep) >= stepOrder("qualified"));
  const wonKeys = keysOf((s) => s.type === "won");
  const lostKeys = keysOf((s) => s.type === "lost");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = (table: "leads" | "appointments" | "whatsapp_messages"): any => {
    let x = db.from(table).select("*", { count: "exact", head: true });
    const col = table === "whatsapp_messages" ? "received_at" : "created_at";
    if (data.from) x = x.gte(col, data.from);
    if (data.to) x = x.lte(col, data.to);
    return x;
  };
  const inKeys = async (keys: string[]) => (keys.length ? ((await q("leads").in("qualification_status", keys)).count ?? 0) : 0);
  const [leadsRes, qualified, bookingsRes, msgRes, onboarding, disqualified] = await Promise.all([
    q("leads"),
    inKeys(qualifiedKeys),
    q("appointments").neq("status", "archived"),
    q("whatsapp_messages"),
    inKeys(wonKeys),
    inKeys(lostKeys),
  ]);
  return {
    leads: leadsRes.count ?? 0,
    qualified,
    bookings: bookingsRes.count ?? 0,
    messages: msgRes.count ?? 0,
    onboarding,
    disqualified,
  };
});

/* ----------------------- BULK LEAD CLEANUP ---------------------- */

const digits = (p: string | null | undefined) => (p ?? "").replace(/\D/g, "");

// Move every lead that has a booking in a given status to a target pipeline stage.
export const bulkMoveLeadsByBookingStatus = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ rules: z.array(z.object({ status: z.string().min(1), stage: z.string().min(1) })).min(1).max(20) }).parse(d),
  )
  .handler(async ({ data }) => {
    const { getRequestUser } = await import("@/integrations/supabase/role-guard.server");
    const me = await getRequestUser();
    if (!me?.role) return { ok: false, moved: 0, alreadyInStage: 0, error: "Not signed in" };
    if (me.role !== "admin" && me.role !== "super_admin") {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: perm } = await supabaseAdmin
        .from("user_permissions")
        .select("id")
        .eq("user_id", me.userId)
        .eq("permission", "clean_leads")
        .maybeSingle();
      if (!perm) return { ok: false, moved: 0, alreadyInStage: 0, error: "You don't have permission to clean up leads. Ask an admin to grant it." };
    }
    const db = await scopedDb();
    const key = (p: string | null | undefined) => digits(p).slice(-9);
    const PAGE = 1000;
    // Load every appointment in the chosen statuses (paginated past the 1000-row cap).
    const statuses = [...new Set(data.rules.map((r) => r.status))];
    const appts: { id: string; phone_number: string | null; status: string }[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data: rows, error } = await db
        .from("appointments")
        .select("id,phone_number,status")
        .in("status", statuses)
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) return { ok: false, moved: 0, alreadyInStage: 0, error: error.message };
      appts.push(...((rows ?? []) as typeof appts));
      if (!rows || rows.length < PAGE) break;
    }
    // Load every lead (paginated) and index by last 9 digits of the phone.
    const byPhone = new Map<string, { id: string; qualification_status: string | null }[]>();
    for (let from = 0; ; from += PAGE) {
      const { data: rows, error } = await db
        .from("leads")
        .select("id,phone_number,qualification_status")
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) return { ok: false, moved: 0, alreadyInStage: 0, error: error.message };
      for (const l of (rows ?? []) as { id: string; phone_number: string | null; qualification_status: string | null }[]) {
        const k = key(l.phone_number);
        if (!k) continue;
        if (!byPhone.has(k)) byPhone.set(k, []);
        byPhone.get(k)!.push(l);
      }
      if (!rows || rows.length < PAGE) break;
    }
    let moved = 0;
    let alreadyInStage = 0;
    let archived = 0;
    const details: { status: string; stage: string; moved: number; already: number }[] = [];
    for (const rule of data.rules) {
      const ids = new Set<string>();
      const already = new Set<string>();
      for (const a of appts) {
        if (a.status !== rule.status) continue;
        const k = key(a.phone_number);
        if (!k) continue;
        for (const l of byPhone.get(k) ?? []) {
          if (l.qualification_status !== rule.stage) ids.add(l.id);
          else already.add(l.id);
        }
      }
      alreadyInStage += already.size;
      const list = [...ids];
      for (let i = 0; i < list.length; i += 200) {
        const { error } = await db
          .from("leads")
          .update({ qualification_status: rule.stage } as never)
          .in("id", list.slice(i, i + 200));
        if (error) return { ok: false, moved, alreadyInStage, error: error.message };
        try {
          const { emitQualifiedForLead } = await import("./conversion-tracking.server");
          for (const id of list.slice(i, i + 200)) await emitQualifiedForLead({ db, leadId: id, stageKey: rule.stage, actor: "bulk" });
        } catch (e) {
          console.error("Conversion qualified emit failed:", (e as Error)?.message ?? e);
        }
      }
      moved += list.length;
      // Remove the processed bookings from the Bookings list (archived, kept for history).
      const apptIds = appts.filter((a) => a.status === rule.status && key(a.phone_number)).map((a) => a.id);
      for (let i = 0; i < apptIds.length; i += 200) {
        const { error } = await db
          .from("appointments")
          .update({ status: "archived" } as never)
          .in("id", apptIds.slice(i, i + 200));
        if (error) return { ok: false, moved, alreadyInStage, error: error.message };
        try {
          const { recordBookingCancelled } = await import("./conversion-tracking.server");
          for (const id of apptIds.slice(i, i + 200)) await recordBookingCancelled({ db, appointmentId: id, reason: "archived" });
        } catch (e) {
          console.error("Conversion cancellation update failed:", (e as Error)?.message ?? e);
        }
      }
      archived += apptIds.length;
      details.push({ status: rule.status, stage: rule.stage, moved: list.length, already: already.size });
    }
    return { ok: true, moved, alreadyInStage, archived, details, error: null };
  });

/* ------------------------- QUICK SEARCH ------------------------- */

export const quickSearchLeads = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ q: z.string().trim().min(1).max(100) }).parse(d))
  .handler(async ({ data }) => {
    if (!(await isTeamMember())) return { results: [] };
    const db = await scopedDb();
    const term = data.q.replace(/[%,()]/g, " ").trim();
    const num = digits(term);
    const ors = [`lead_name.ilike.%${term}%`];
    if (num.length >= 3) ors.push(`phone_number.ilike.%${num}%`);
    const { data: rows } = await db
      .from("leads")
      .select("id,lead_name,phone_number,qualification_status,updated_at")
      .or(ors.join(","))
      .order("updated_at", { ascending: false })
      .limit(15);
    return { results: (rows ?? []) as { id: string; lead_name: string | null; phone_number: string | null; qualification_status: string | null }[] };
  });

/* ----------------------- HUMAN MESSAGING ------------------------ */

// Send a manual reply from an agent. Sending pauses the AI (human takeover).
export const sendHumanMessage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        phone: z.string().min(1).max(60),
        message: z.string().max(4000).optional().default(""),
        workspaceId: z.string().uuid().optional(),
        attachment: z
          .object({
            url: z.string().url().max(2000),
            path: z.string().min(1).max(1000).nullable().optional(),
            mime: z.string().min(1).max(200),
            kind: z.enum(["image", "audio", "video", "document", "sticker"]),
            filename: z.string().max(300).nullable().optional(),
            caption: z.string().max(2000).nullable().optional(),
          })
          .nullable()
          .optional(),
      })
      .refine((v) => v.message.trim().length > 0 || v.attachment, {
        message: "Message text or attachment is required.",
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(ANY_ROLE);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const { deliverHumanMessage, runInSpace } = await import("./admissions.server");
    const sid = await activeSpaceId();
    if (!sid) return { ok: false, error: "No active space." };
    const db = await scopedDb();
    // Pause AI for this conversation when an agent steps in.
    await db
      .from("conversations")
      .update({ human_takeover: true, status: "pending", assigned_agent: me.email ?? "Agent", ai_resumed: false } as never)
      .eq("phone_number", data.phone);
    const result = await runInSpace(sid, () =>
      deliverHumanMessage({
        phone: data.phone,
        message: data.message,
        workspaceId: data.workspaceId ?? null,
        actor: me.email ?? "Agent",
        attachment: data.attachment ?? null,
      }),
    );
    return { ok: result.ok, error: result.error ?? null };
  });

// Upload a chat attachment (image, voice note, document…) to the private
// `message-media` bucket and return a clean, stable public URL served by
// `/api/public/media/*`. WhatsApp providers fetch that URL themselves, so raw
// file bytes never travel through the message body and the recipient sees a
// normal media bubble instead of a long signed link.
export const uploadMessageAttachment = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        filename: z.string().min(1).max(300),
        mime: z.string().min(1).max(200),
        // Base64 (no data: prefix). Cap at ~15 MB base64 (~11 MB raw).
        base64: z.string().min(1).max(20_000_000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(ANY_ROLE);
    } catch (e) {
      return { ok: false, error: (e as Error).message } as const;
    }
    // Decode base64 into a Uint8Array.
    const raw = typeof atob === "function" ? atob(data.base64) : Buffer.from(data.base64, "base64").toString("binary");
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    try {
      const { storeMessageMedia } = await import("./message-media.server");
      const stored = await storeMessageMedia({ bytes: bytes.buffer, mime: data.mime, filename: data.filename });
      return { ok: true, url: stored.url, path: stored.path, mime: data.mime, filename: stored.filename } as const;
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Upload failed" } as const;
    }
  });



/* Start a brand-new conversation with an unregistered lead. Creates the lead +
   conversation just like an inbound lead, then sends the first message through
   the selected Chatwoot workspace. AI stays paused (human-started thread). */
export const startConversation = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        phone: z.string().min(3).max(60),
        name: z.string().min(1).max(200).optional(),
        workspaceId: z.string().uuid().optional(),
        message: z.string().min(1).max(4000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(ANY_ROLE);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }

    const phone = data.phone.trim();
    const db = await scopedDb();

    // Don't clobber an existing lead/conversation.
    const { data: existing } = await db
      .from("leads")
      .select("id")
      .eq("phone_number", phone)
      .maybeSingle();
    if (existing) {
      return { ok: false, error: "A lead with this number already exists. Open it from the list." };
    }

    const {
      resolveWorkspace,
      resolveCreds,
      createChatwootConversation,
      getOrCreateLead,
      deliverHumanMessage,
    } = await import("./admissions.server");

    const workspace = await resolveWorkspace({ workspaceId: data.workspaceId ?? null });
    const creds = await resolveCreds(workspace);

    // Best-effort: create the Chatwoot contact + conversation so replies thread.
    const conversationId = await createChatwootConversation({
      creds,
      inboxId: workspace?.chatwoot_inbox_id ?? null,
      phone,
      name: data.name ?? null,
    });

    // Create the lead so it shows up across Leads / Pipeline / Contacts.
    const lead = await getOrCreateLead(phone, conversationId, null, workspace?.id ?? null);
    if (data.name) {
      await db.from("leads").update({ lead_name: data.name } as never).eq("id", lead.id!);
    }

    // Create the conversation row with AI paused (agent-started thread).
    const { data: existingConv } = await db
      .from("conversations")
      .select("id")
      .eq("phone_number", phone)
      .maybeSingle();
    if (!existingConv) {
      await db.from("conversations").insert({
        phone_number: phone,
        lead_id: lead.id ?? null,
        chatwoot_conversation_id: conversationId,
        workspace_id: workspace?.id ?? null,
        status: "pending",
        human_takeover: true,
        assigned_agent: me.email ?? "Agent",
        ai_resumed: false,
      } as never);
    }

    // Send + log the first message.
    const result = await deliverHumanMessage({ phone, message: data.message });

    await db.from("audit_logs").insert({
      actor_email: me.email ?? null,
      actor_role: me.role ?? null,
      action: "conversation_started",
      entity_type: "lead",
      entity_id: lead.id ?? null,
      details: { phone, workspace_id: workspace?.id ?? null, delivered: result.ok },
    } as never);

    return { ok: true, error: result.ok ? null : result.error ?? null };
  });



export const listScheduledMessages = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { scheduled: [] };
  const db = await scopedDb();
  const { data } = await db
    .from("scheduled_messages")
    .select("*")
    .order("scheduled_for", { ascending: true })
    .limit(500);
  return { scheduled: data ?? [] };
});

export const scheduleMessage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        phone: z.string().min(1).max(60),
        message: z.string().min(1).max(4000),
        scheduledFor: z.string().min(1),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(ANY_ROLE);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const when = new Date(data.scheduledFor);
    if (isNaN(when.getTime())) return { ok: false, error: "Invalid date" };
    if (when.getTime() < Date.now() - 60_000) return { ok: false, error: "Scheduled time must be in the future" };
    const db = await scopedDb();
    const { error } = await db.from("scheduled_messages").insert({
      phone_number: data.phone,
      message_content: data.message,
      scheduled_for: when.toISOString(),
      status: "pending",
      created_by: me.email ?? "Agent",
    } as never);
    return { ok: !error, error: error?.message ?? null };
  });

export const cancelScheduledMessage = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(ANY_ROLE);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db
      .from("scheduled_messages")
      .update({ status: "cancelled" } as never)
      .eq("id", data.id)
      .eq("status", "pending");
    return { ok: !error, error: error?.message ?? null };
  });

/* ----------------------- CHATWOOT WORKSPACES -------------------- */

export const listWorkspaces = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { workspaces: [] };
  const db = await scopedDb();
  const { data } = await db
    .from("chatwoot_workspaces")
    .select("*")
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true });
  // Never expose API tokens / keys to the browser.
  const workspaces = (data ?? []).map((w: Record<string, unknown>) => ({
    ...w,
    chatwoot_api_token: w.chatwoot_api_token ? "********" : null,
    evolution_api_key: w.evolution_api_key ? "********" : null,
    wa_access_token: w.wa_access_token ? "********" : null,
    wa_app_secret: w.wa_app_secret ? "********" : null,
  }));
  return { workspaces };
});

const workspaceSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(200),
  provider_type: z.enum(["chatwoot", "evolution", "whatsapp_cloud"]).optional(),
  chatwoot_url: z.string().max(500).nullable().optional(),
  chatwoot_account_id: z.string().max(100).nullable().optional(),
  chatwoot_inbox_id: z.string().max(100).nullable().optional(),
  chatwoot_api_token: z.string().max(500).nullable().optional(),
  evolution_url: z.string().max(500).nullable().optional(),
  evolution_api_key: z.string().max(500).nullable().optional(),
  evolution_instance: z.string().max(200).nullable().optional(),
  // WhatsApp Business Cloud API (Meta / Facebook).
  wa_phone_number_id: z.string().max(100).nullable().optional(),
  wa_business_account_id: z.string().max(100).nullable().optional(),
  wa_access_token: z.string().max(2000).nullable().optional(),
  wa_verify_token: z.string().max(200).nullable().optional(),
  wa_app_secret: z.string().max(500).nullable().optional(),
  wa_default_template: z.string().max(200).nullable().optional(),
  wa_template_language: z.string().max(20).nullable().optional(),

  enabled: z.boolean().optional(),
  is_default: z.boolean().optional(),
  use_shared_ai: z.boolean().optional(),
});

export const upsertWorkspace = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => workspaceSchema.parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { id, ...rest } = data;
    // Don't overwrite a stored token/key with the masked placeholder or empty value.
    const maskFields = ["chatwoot_api_token", "evolution_api_key", "wa_access_token", "wa_app_secret"] as const;
    for (const field of maskFields) {
      const v = (rest as Record<string, unknown>)[field];
      if (v === "" || v === "********" || v === undefined) {
        delete (rest as Record<string, unknown>)[field];
      } else if (typeof v === "string") {
        (rest as Record<string, unknown>)[field] = v.trim();
      }
    }
    // Trim URL/instance to avoid stray whitespace producing 404 "instance not found".
    for (const field of [
      "evolution_url",
      "evolution_instance",
      "chatwoot_url",
      "wa_phone_number_id",
      "wa_business_account_id",
      "wa_verify_token",
    ] as const) {
      const v = (rest as Record<string, unknown>)[field];
      if (typeof v === "string") (rest as Record<string, unknown>)[field] = v.trim();
    }
    // Ensure only one default workspace.
    if (rest.is_default) {
      await db
        .from("chatwoot_workspaces")
        .update({ is_default: false } as never)
        .neq("id", id ?? "00000000-0000-0000-0000-000000000000");
    }
    if (id) {
      const { error } = await db.from("chatwoot_workspaces").update(rest as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    const { error } = await db.from("chatwoot_workspaces").insert(rest as never);
    return { ok: !error, error: error?.message ?? null };
  });

export const deleteWorkspace = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db.from("chatwoot_workspaces").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

// Register the platform webhook URL on an Evolution API instance so inbound
// WhatsApp messages are delivered to /api/public/evolution-webhook. Uses the
// stored API key when the form sends the masked placeholder.
export const setEvolutionWebhook = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        evolution_url: z.string().min(1).max(500),
        evolution_api_key: z.string().max(500).optional(),
        evolution_instance: z.string().min(1).max(200),
        webhookUrl: z.string().url().max(500),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }

    // Resolve the API key: use the submitted one, otherwise the stored value.
    let apiKey = data.evolution_api_key;
    if (!apiKey || apiKey === "********") {
      if (!data.id) return { ok: false, error: "Save the workspace first, then set the webhook." };
      const db = await scopedDb();
      const { data: row } = await db
        .from("chatwoot_workspaces")
        .select("evolution_api_key")
        .eq("id", data.id)
        .maybeSingle();
      apiKey = (row as { evolution_api_key?: string } | null)?.evolution_api_key ?? "";
    }
    if (!apiKey) return { ok: false, error: "Missing Evolution API key." };
    apiKey = apiKey.trim();

    const base = data.evolution_url.trim().replace(/\/+$/, "");
    const url = `${base}/webhook/set/${encodeURIComponent(data.evolution_instance.trim())}`;

    // Webhook config payload. Older Evolution v2 builds accept a flat body while
    // newer ones require it wrapped in a `webhook` object — try flat first, then
    // retry wrapped so this works across versions.
    const config = {
      enabled: true,
      url: data.webhookUrl,
      webhookByEvents: false,
      webhookBase64: false,
      events: ["MESSAGES_UPSERT"],
    };
    const post = (body: unknown) =>
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: apiKey },
        body: JSON.stringify(body),
      });
    try {
      let res = await post(config);
      if (!res.ok && (res.status === 400 || res.status === 404)) {
        res = await post({ webhook: config });
      }
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return { ok: false, error: `Evolution returned ${res.status}. ${text.slice(0, 200)}` };
      }
      return { ok: true, error: null };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });

// Test connectivity to a workspace's connection provider (Chatwoot or
// Evolution API) without sending a real message. Mirrors the AI provider test:
// returns { ok, error } with a short, end-user-friendly reason on failure.
// Uses the stored credential when the form sends the masked placeholder.
export const testWorkspaceConnection = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        provider_type: z.enum(["chatwoot", "evolution", "whatsapp_cloud"]),
        chatwoot_url: z.string().max(500).nullable().optional(),
        chatwoot_account_id: z.string().max(100).nullable().optional(),
        chatwoot_api_token: z.string().max(500).nullable().optional(),
        evolution_url: z.string().max(500).nullable().optional(),
        evolution_api_key: z.string().max(500).nullable().optional(),
        evolution_instance: z.string().max(200).nullable().optional(),
        wa_phone_number_id: z.string().max(100).nullable().optional(),
        wa_access_token: z.string().max(2000).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }

    const resolveSavedKey = async (
      field: "chatwoot_api_token" | "evolution_api_key" | "wa_access_token",
    ) => {
      if (!data.id) return "";
      const db = await scopedDb();
      const { data: row } = await db
        .from("chatwoot_workspaces")
        .select(field)
        .eq("id", data.id)
        .maybeSingle();
      return String((row as Record<string, string> | null)?.[field] ?? "");
    };

    try {
      if (data.provider_type === "whatsapp_cloud") {
        const phoneId = (data.wa_phone_number_id ?? "").trim();
        let token = (data.wa_access_token ?? "").trim();
        if (!token || token === "********") token = (await resolveSavedKey("wa_access_token")).trim();
        if (!phoneId) return { ok: false, error: "Enter the WhatsApp Phone Number ID first." };
        if (!token) return { ok: false, error: "Enter the Meta access token first." };
        const url = `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}?fields=display_phone_number,verified_name`;
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) {
          if (res.status === 401 || res.status === 403)
            return { ok: false, error: "Meta rejected the access token. Regenerate it in Meta Business." };
          if (res.status === 404)
            return { ok: false, error: "Phone Number ID not found in Meta." };
          return { ok: false, error: `Meta returned an error (${res.status}).` };
        }
        return { ok: true, error: null };
      }
      if (data.provider_type === "evolution") {
        const base = (data.evolution_url ?? "").trim().replace(/\/+$/, "");
        const instance = (data.evolution_instance ?? "").trim();
        let apiKey = (data.evolution_api_key ?? "").trim();
        if (!apiKey || apiKey === "********") apiKey = (await resolveSavedKey("evolution_api_key")).trim();
        if (!base) return { ok: false, error: "Enter the Evolution API base URL first." };
        if (!instance) return { ok: false, error: "Enter the instance name first." };
        if (!apiKey) return { ok: false, error: "Enter the Evolution API key first." };

        const url = `${base}/instance/connectionState/${encodeURIComponent(instance)}`;
        const res = await fetch(url, { headers: { apikey: apiKey } });
        if (!res.ok) {
          if (res.status === 401 || res.status === 403)
            return { ok: false, error: "The API key was rejected. Double-check it." };
          if (res.status === 404)
            return { ok: false, error: "Instance not found. Check the instance name." };
          return { ok: false, error: `Evolution returned an error (${res.status}).` };
        }
        const json = (await res.json().catch(() => null)) as
          | { instance?: { state?: string }; state?: string }
          | null;
        const state = json?.instance?.state ?? json?.state ?? "";
        if (state && state !== "open") {
          return { ok: false, error: `Connected, but the WhatsApp instance is "${state}" (not open).` };
        }
        return { ok: true, error: null };
      }

      // Chatwoot
      const base = (data.chatwoot_url ?? "").trim().replace(/\/+$/, "");
      const accountId = (data.chatwoot_account_id ?? "").trim();
      let token = (data.chatwoot_api_token ?? "").trim();
      if (!token || token === "********") token = (await resolveSavedKey("chatwoot_api_token")).trim();
      if (!base) return { ok: false, error: "Enter the Chatwoot base URL first." };
      if (!accountId) return { ok: false, error: "Enter the account ID first." };
      if (!token) return { ok: false, error: "Enter the API token first." };

      const url = `${base}/api/v1/accounts/${encodeURIComponent(accountId)}/inboxes`;
      const res = await fetch(url, { headers: { api_access_token: token } });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403)
          return { ok: false, error: "The API token was rejected. Double-check it." };
        if (res.status === 404)
          return { ok: false, error: "Account not found. Check the account ID and URL." };
        return { ok: false, error: `Chatwoot returned an error (${res.status}).` };
      }
      return { ok: true, error: null };
    } catch {
      return { ok: false, error: "Couldn't reach the server. Check the base URL." };
    }
  });

// ---------------------------------------------------------------------------
// Meta Embedded Signup (One-Click WhatsApp Business API onboarding).
//
// The browser runs Meta's Embedded Signup dialog (FB.login with a `config_id`),
// which returns a short-lived authorization `code` plus the freshly created
// WABA id / phone number id via a postMessage event. This function exchanges
// that code for a business access token, subscribes our app to the WABA so
// webhooks start flowing, and registers the phone number on Cloud API.
export const exchangeWhatsappSignupCode = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        code: z.string().min(10).max(2000),
        waba_id: z.string().max(100).nullable().optional(),
        phone_number_id: z.string().max(100).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false as const, error: (e as Error).message, access_token: null, warnings: [] as string[] };
    }

    const appId = process.env["META_APP_ID"];
    const appSecret = process.env["META_APP_SECRET"];
    if (!appId || !appSecret) {
      return {
        ok: false as const,
        error:
          "Meta app credentials are not configured on the server. Add META_APP_ID and META_APP_SECRET, then retry.",
        access_token: null,
        warnings: [] as string[],
      };
    }

    const GRAPH = "https://graph.facebook.com/v21.0";
    try {
      const tokenRes = await fetch(
        `${GRAPH}/oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(
          appSecret,
        )}&code=${encodeURIComponent(data.code)}`,
      );
      const tokenJson = (await tokenRes.json().catch(() => null)) as
        | { access_token?: string; error?: { message?: string } }
        | null;
      if (!tokenRes.ok || !tokenJson?.access_token) {
        return {
          ok: false as const,
          error: tokenJson?.error?.message ?? `Meta rejected the signup code (${tokenRes.status}).`,
          access_token: null,
          warnings: [] as string[],
        };
      }
      const accessToken = tokenJson.access_token;

      const warnings: string[] = [];
      if (data.waba_id) {
        const sub = await fetch(`${GRAPH}/${encodeURIComponent(data.waba_id)}/subscribed_apps`, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!sub.ok) {
          const body = (await sub.json().catch(() => null)) as { error?: { message?: string } } | null;
          return {
            ok: false as const,
            error:
              body?.error?.message ??
              "The WhatsApp account connected, but Meta did not enable inbound message webhooks. Reconnect after granting webhook access.",
            access_token: null,
            warnings,
          };
        }
      }
      if (data.phone_number_id) {
        const reg = await fetch(`${GRAPH}/${encodeURIComponent(data.phone_number_id)}/register`, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", pin: "000000" }),
        });
        if (!reg.ok) warnings.push("The phone number may already be registered on Cloud API.");
      }

      return { ok: true as const, error: null, access_token: accessToken, warnings };
    } catch {
      return {
        ok: false as const,
        error: "Couldn't reach Meta. Try again.",
        access_token: null,
        warnings: [] as string[],
      };
    }
  });

// Public (non-secret) Meta app configuration the browser needs to launch the
// Embedded Signup dialog.
export const getMetaSignupConfig = createServerFn({ method: "GET" }).handler(async () => {
  try {
    await guard(["super_admin"]);
  } catch {
    return { appId: null as string | null, configId: null as string | null };
  }
  return {
    appId: process.env["META_APP_ID"] ?? null,
    configId: process.env["META_EMBEDDED_SIGNUP_CONFIG_ID"] ?? null,
  };
});

const SUPER = ["super_admin"] as AppRole[];

async function isSuper(): Promise<boolean> {
  const { getRequestUser } = await import("@/integrations/supabase/role-guard.server");
  const u = await getRequestUser();
  return u?.role === "super_admin";
}

export const listResponderAgents = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isSuper())) return { agents: [] };
  const db = await scopedDb();
  const { DEFAULT_AGENT_ID } = await import("./orchestration");

  // Synthesize the built-in default qualification agent so it appears and can be
  // routed alongside custom responder agents. It is managed in AI Settings.
  const { data: cfg } = await db
    .from("ai_configuration")
    .select("*")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const c = cfg as Record<string, unknown> | null;
  const defaultAgent = {
    id: DEFAULT_AGENT_ID,
    name: "Default Qualification Agent",
    description: "The main admissions agent configured in AI Settings.",
    workspace_id: null,
    system_prompt: String(c?.system_prompt ?? ""),
    model: String(c?.model ?? "google/gemini-3-flash-preview"),
    temperature: Number(c?.temperature ?? 0.7),
    provider_mode: "inherit",
    custom_provider: null,
    custom_base_url: null,
    custom_model: null,
    custom_api_key: null,
    inherit_variables: true,
    enabled: true,
    is_default: true,
  };

  const { data } = await db.from("responder_agents").select("*").order("created_at", { ascending: true });
  // Never expose stored API keys to the browser.
  const agents = (data ?? []).map((a: Record<string, unknown>) => ({
    ...a,
    is_default: false,
    custom_api_key: a.custom_api_key ? "********" : null,
  }));
  return { agents: [defaultAgent, ...agents] };
});


const responderAgentSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(200),
  description: z.string().max(1000).nullable().optional(),
  workspace_id: z.string().uuid().nullable().optional(),
  system_prompt: z.string().max(50000),
  model: z.string().min(1).max(100),
  temperature: z.number().min(0).max(2),
  provider_mode: z.enum(["inherit", "built_in", "custom"]),
  custom_provider: z.string().max(100).nullable().optional(),
  custom_base_url: z.string().max(500).nullable().optional(),
  custom_model: z.string().max(200).nullable().optional(),
  custom_api_key: z.string().max(500).nullable().optional(),
  inherit_variables: z.boolean(),
  enabled: z.boolean(),
});

export const upsertResponderAgent = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => responderAgentSchema.parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(SUPER);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const { DEFAULT_AGENT_ID } = await import("./orchestration");
    if (data.id === DEFAULT_AGENT_ID) {
      return { ok: false, error: "The default agent is managed in AI Settings." };
    }
    const db = await scopedDb();
    const { id, ...rest } = data;
    const key = rest.custom_api_key;
    if (key === "" || key === "********" || key === undefined) {
      delete (rest as Record<string, unknown>).custom_api_key;
    }
    if (id) {
      const { error } = await db.from("responder_agents").update(rest as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    const { data: created, error } = await db.from("responder_agents").insert(rest as never).select("id").single();
    return { ok: !error, error: error?.message ?? null, id: (created as { id?: string } | null)?.id };
  });

export const deleteResponderAgent = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(SUPER);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const { DEFAULT_AGENT_ID } = await import("./orchestration");
    if (data.id === DEFAULT_AGENT_ID) {
      return { ok: false, error: "The default agent cannot be deleted." };
    }
    const db = await scopedDb();
    // Workflows that used this agent fall back to "None" instead of pointing at a missing agent.
    await db.from("workflows").update({ agent_id: null } as never).eq("agent_id", data.id);
    const { error } = await db.from("responder_agents").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

/* ----------------- responder agent variables ----------------- */

export const listResponderAgentVariables = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ agentId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    if (!(await isSuper())) return { variables: [] };
    const db = await scopedDb();
    const { data: rows } = await db
      .from("responder_agent_variables")
      .select("*")
      .eq("agent_id", data.agentId)
      .order("variable_name", { ascending: true });
    return { variables: rows ?? [] };
  });

export const upsertResponderAgentVariable = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        agent_id: z.string().uuid(),
        variable_name: z.string().min(1).max(100).regex(/^[A-Z0-9_]+$/),
        variable_value: z.string().max(2000),
        description: z.string().max(500).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(SUPER);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { id, ...rest } = data;
    if (id) {
      const { error } = await db.from("responder_agent_variables").update(rest as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    const { error } = await db.from("responder_agent_variables").insert(rest as never);
    return { ok: !error, error: error?.message ?? null };
  });

export const deleteResponderAgentVariable = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(SUPER);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db.from("responder_agent_variables").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

/* ===================== ORCHESTRATION: WORKFLOWS ===================== */

export const listWorkflows = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isSuper())) return { workflows: [] };
  const db = await scopedDb();
  const { data } = await db.from("workflows").select("*").order("created_at", { ascending: true });
  return { workflows: data ?? [] };
});

export const listWorkflowEnrollments = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isSuper())) return { enrollments: [] };
  const db = await scopedDb();
  const { data } = await db
    .from("workflow_enrollments")
    .select("*")
    .order("updated_at", { ascending: false })
    .limit(500);
  return { enrollments: data ?? [] };
});

const workflowSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(200),
  description: z.string().max(1000).nullable().optional(),
  workspace_id: z.string().uuid().nullable().optional(),
  agent_id: z.string().uuid().nullable().optional(),
  trigger_type: z
    .enum([
      "manual",
      "pipeline_stage",
      "time_since_first_message",
      "time_since_last_message",
      "booking_status",
    ])
    .optional(),
  trigger_config: z
    .object({
      segment: z.string().max(100).optional(),
      amount: z.number().min(0).max(100000).optional(),
      unit: z.enum(["seconds", "minutes", "hours", "days"]).optional(),
      status: z.enum(["pending", "confirmed", "completed", "cancelled"]).optional(),
    })
    .optional(),
  trigger_segment: z.string().min(1).max(100).optional(),
  enabled: z.boolean(),
  graph: z.any().optional(),
});

export const upsertWorkflow = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => workflowSchema.parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(SUPER);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { id, ...rest } = data;
    if (rest.agent_id) {
      const { DEFAULT_AGENT_ID } = await import("./orchestration");
      if (rest.agent_id !== DEFAULT_AGENT_ID) {
        const { data: agent } = await db.from("responder_agents").select("id").eq("id", rest.agent_id).maybeSingle();
        if (!agent) return { ok: false, error: "That responder agent no longer exists. Pick another one." };
      }
    }
    const triggerType = rest.trigger_type ?? "manual";
    // Keep the legacy trigger_segment column in sync for backward compatibility.
    rest.trigger_segment =
      triggerType === "pipeline_stage" ? rest.trigger_config?.segment ?? "manual" : "manual";
    if (!rest.trigger_type) rest.trigger_type = triggerType;
    if (!rest.trigger_config) rest.trigger_config = {};
    if (id) {
      const { error } = await db.from("workflows").update(rest as never).eq("id", id);
      return { ok: !error, error: error?.message ?? null };
    }
    const { data: created, error } = await db.from("workflows").insert(rest as never).select("id").single();
    return { ok: !error, error: error?.message ?? null, id: (created as { id?: string } | null)?.id };
  });

export const seedMeetingOutcomeWorkflows = createServerFn({ method: "POST" }).handler(async () => {
  try {
    await guard(["super_admin", "admin"]);
  } catch (e) {
    return { ok: false, error: (e as Error).message, created: 0 };
  }
  const { ensureMeetingOutcomeWorkflows } = await import("./admissions.server");
  const res = await ensureMeetingOutcomeWorkflows();
  return { ok: true, error: null, created: res.created };
});


export const deleteWorkflow = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    try {
      await guard(SUPER);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db.from("workflows").delete().eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

/* Lightweight list of enabled workflows (id + name) usable by any role so
   agents can assign a workflow to a lead from the Bookings tab. */
export const listActiveWorkflows = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { workflows: [] };
  const db = await scopedDb();
  const { data } = await db
    .from("workflows")
    .select("id, name, enabled")
    .eq("enabled", true)
    .order("name", { ascending: true });
  return { workflows: (data ?? []) as Array<{ id: string; name: string }> };
});

/* Assign and immediately trigger a workflow for a lead by phone. Agents, admins
   and super admins may do this from the Bookings tab. Sends the first message now. */
export const triggerLeadWorkflow = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        workflowId: z.string().uuid(),
        phone: z.string().min(1).max(60),
        workspaceId: z.string().uuid().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(ANY_ROLE);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { data: wf } = await db
      .from("workflows")
      .select("id, name, enabled")
      .eq("id", data.workflowId)
      .maybeSingle();
    const workflow = wf as { id: string; name: string; enabled: boolean } | null;
    if (!workflow) return { ok: false, error: "Workflow not found" };
    if (!workflow.enabled) return { ok: false, error: "This workflow is disabled" };

    const { data: lead } = await db
      .from("leads")
      .select("id")
      .eq("phone_number", data.phone)
      .maybeSingle();

    const { enrollLeadInWorkflowByName } = await import("./admissions.server");
    let status: string;
    try {
      const res = await enrollLeadInWorkflowByName({
        workflowName: workflow.name,
        phone: data.phone,
        leadId: (lead as { id?: string } | null)?.id ?? null,
        workspaceId: data.workspaceId ?? null,
        sendNow: true,
      });
      status = res.status;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Failed to trigger workflow" };
    }

    if (status === "no_workflow") return { ok: false, error: "Workflow has no message steps configured" };
    if (status === "already_enrolled") return { ok: false, error: "Lead is already enrolled in this workflow" };

    await db.from("audit_logs").insert({
      actor_email: me.email ?? null,
      actor_role: me.role ?? null,
      action: "workflow_triggered",
      entity_type: "lead",
      entity_id: (lead as { id?: string } | null)?.id ?? null,
      details: { phone: data.phone, workflow: workflow.name },
    } as never);

    return { ok: true, error: null, status };
  });

/* ===================== MEETING OUTCOMES ===================== */

const MEETING_ROLES = ["super_admin", "admin"] as AppRole[];

async function isAdminOrSuper(): Promise<boolean> {
  const { getRequestUser } = await import("@/integrations/supabase/role-guard.server");
  const u = await getRequestUser();
  return u?.role === "super_admin" || u?.role === "admin";
}

export const listMeetingOutcomes = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isAdminOrSuper())) return { outcomes: [] };
  const db = await scopedDb();
  const { data } = await db
    .from("meeting_outcomes")
    .select("*")
    .order("meeting_date", { ascending: false })
    .limit(500);
  return { outcomes: data ?? [] };
});

const meetingOutcomeSchema = z.object({
  lead_id: z.string().uuid(),
  meeting_date: z.string().min(1).optional(),
  outcome: z.enum([
    "ready_to_pay",
    "parent_discussion",
    "financial_delay",
    "future_applicant",
    "not_qualified",
  ]),
  commitment_level: z.enum(["high", "medium", "low"]).nullable().optional(),
  main_obstacle: z.string().max(100).nullable().optional(),
  next_action: z.string().max(100).nullable().optional(),
  follow_up_date: z.string().max(40).nullable().optional(),
  internal_notes: z.string().max(5000).nullable().optional(),
  workspace_id: z.string().uuid().nullable().optional(),
});

export const saveMeetingOutcome = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => meetingOutcomeSchema.parse(d))
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(MEETING_ROLES);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }

    const { findOutcome } = await import("./meeting-outcomes");
    const mapping = findOutcome(data.outcome);
    if (!mapping) return { ok: false, error: "Unknown outcome" };

    const db = await scopedDb();

    // Look up the lead so name/phone are authoritative (read-only on the client).
    const { data: lead } = await db
      .from("leads")
      .select("id, phone_number, lead_name")
      .eq("id", data.lead_id)
      .maybeSingle();
    const leadRow = lead as { id: string; phone_number: string; lead_name: string | null } | null;
    if (!leadRow) return { ok: false, error: "Lead not found" };

    // 1. Enroll the lead into the corresponding follow-up workflow (best-effort).
    // The first message is deferred until the 1-minute edit window ends so staff
    // can correct the outcome before anything is sent. The pending enrollment is
    // advanced by the workflow processor (triggered client-side at the end of the
    // countdown and by the cron job as a fallback).
    const { enrollLeadInWorkflowByName, ensureMeetingOutcomeWorkflows } = await import("./admissions.server");
    let workflowStatus = "no_workflow";
    try {
      await ensureMeetingOutcomeWorkflows();
      const res = await enrollLeadInWorkflowByName({
        workflowName: mapping.workflow,
        phone: leadRow.phone_number,
        leadId: leadRow.id,
        workspaceId: data.workspace_id ?? null,
        sendNow: false,
        startDelayMs: OUTCOME_EDIT_WINDOW_MS,
      });
      workflowStatus = res.status;
    } catch (e) {
      console.error("Workflow enrollment failed:", e);
    }


    // 2. Store the meeting outcome.
    const meetingDate = data.meeting_date ? new Date(data.meeting_date) : new Date();
    const { data: inserted, error: insertErr } = await db
      .from("meeting_outcomes")
      .insert({
        lead_id: leadRow.id,
        phone_number: leadRow.phone_number,
        lead_name: leadRow.lead_name,
        meeting_date: isNaN(meetingDate.getTime()) ? new Date().toISOString() : meetingDate.toISOString(),
        outcome: data.outcome,
        commitment_level: data.commitment_level ?? null,
        main_obstacle: data.main_obstacle ?? null,
        next_action: data.next_action ?? null,
        follow_up_date: data.follow_up_date || null,
        internal_notes: data.internal_notes ?? null,
        workflow_triggered: mapping.workflow,
        recorded_by: me.email ?? "Admissions Team",
      } as never)
      .select("id")
      .single();
    if (insertErr) return { ok: false, error: insertErr.message };

    // 3. Update the lead's stage automatically.
    await db
      .from("leads")
      .update({ qualification_status: mapping.stage } as never)
      .eq("id", leadRow.id);
    try {
      const { emitQualifiedForLead } = await import("./conversion-tracking.server");
      await emitQualifiedForLead({ db, leadId: leadRow.id, stageKey: mapping.stage, actor: "outcome" });
    } catch (e) {
      console.error("Conversion qualified emit failed:", (e as Error)?.message ?? e);
    }

    // 4. Log the action in the audit trail.
    await db.from("audit_logs").insert({
      actor_email: me.email ?? null,
      actor_role: me.role ?? null,
      action: "meeting_outcome_recorded",
      entity_type: "lead",
      entity_id: leadRow.id,
      details: {
        outcome: data.outcome,
        outcome_label: mapping.label,
        new_stage: mapping.stage,
        workflow: mapping.workflow,
        workflow_status: workflowStatus,
        commitment_level: data.commitment_level ?? null,
        main_obstacle: data.main_obstacle ?? null,
        next_action: data.next_action ?? null,
        follow_up_date: data.follow_up_date ?? null,
        outcome_id: (inserted as { id?: string } | null)?.id ?? null,
      },
    } as never);

    return { ok: true, error: null, workflowStatus, stage: mapping.stage };
  });

// Window (ms) during which a recorded outcome can still be edited after submission.
const OUTCOME_EDIT_WINDOW_MS = 60_000;

const updateMeetingOutcomeSchema = z.object({
  id: z.string().uuid(),
  outcome: z.enum([
    "ready_to_pay",
    "parent_discussion",
    "financial_delay",
    "future_applicant",
    "not_qualified",
  ]),
  commitment_level: z.enum(["high", "medium", "low"]).nullable().optional(),
  main_obstacle: z.string().max(100).nullable().optional(),
  next_action: z.string().max(100).nullable().optional(),
  follow_up_date: z.string().max(40).nullable().optional(),
  internal_notes: z.string().max(5000).nullable().optional(),
});

export const updateMeetingOutcome = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => updateMeetingOutcomeSchema.parse(d))
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(MEETING_ROLES);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }

    const db = await scopedDb();
    const { data: existing } = await db
      .from("meeting_outcomes")
      .select("id, lead_id, phone_number, outcome, workflow_triggered, created_at")
      .eq("id", data.id)
      .maybeSingle();
    const row = existing as
      | {
          id: string;
          lead_id: string | null;
          phone_number: string;
          outcome: string;
          workflow_triggered: string | null;
          created_at: string;
        }
      | null;
    if (!row) return { ok: false, error: "Outcome not found" };

    // Enforce the 1-minute edit window.
    const age = Date.now() - new Date(row.created_at).getTime();
    if (age > OUTCOME_EDIT_WINDOW_MS) {
      return { ok: false, error: "This outcome can no longer be edited (1 minute window passed)." };
    }

    const { findOutcome } = await import("./meeting-outcomes");
    const mapping = findOutcome(data.outcome);
    if (!mapping) return { ok: false, error: "Unknown outcome" };

    const { error: updErr } = await db
      .from("meeting_outcomes")
      .update({
        outcome: data.outcome,
        commitment_level: data.commitment_level ?? null,
        main_obstacle: data.main_obstacle ?? null,
        next_action: data.next_action ?? null,
        follow_up_date: data.follow_up_date || null,
        internal_notes: data.internal_notes ?? null,
        workflow_triggered: mapping.workflow,
      } as never)
      .eq("id", data.id);
    if (updErr) return { ok: false, error: updErr.message };

    // Keep the lead stage in sync with the (possibly changed) outcome.
    if (row.lead_id) {
      await db
        .from("leads")
        .update({ qualification_status: mapping.stage } as never)
        .eq("id", row.lead_id);
      try {
        const { emitQualifiedForLead } = await import("./conversion-tracking.server");
        await emitQualifiedForLead({ db, leadId: row.lead_id, stageKey: mapping.stage, actor: "outcome" });
      } catch (e) {
        console.error("Conversion qualified emit failed:", (e as Error)?.message ?? e);
      }
    }

    // If the outcome changed, re-point the still-pending follow-up workflow so the
    // correct sequence fires when the edit window ends. The enrollment is only
    // re-created when the original message has not been sent yet (current_step 0).
    if (row.workflow_triggered !== mapping.workflow && row.phone_number) {
      try {
        const { enrollLeadInWorkflowByName } = await import("./admissions.server");
        await db
          .from("workflow_enrollments")
          .delete()
          .eq("phone_number", row.phone_number)
          .eq("current_step", 0)
          .eq("status", "active");
        const remaining = Math.max(0, OUTCOME_EDIT_WINDOW_MS - age);
        await enrollLeadInWorkflowByName({
          workflowName: mapping.workflow,
          phone: row.phone_number,
          leadId: row.lead_id ?? null,
          sendNow: false,
          startDelayMs: remaining,
        });
      } catch (e) {
        console.error("Re-enrollment after outcome edit failed:", e);
      }
    }

    await db.from("audit_logs").insert({
      actor_email: me.email ?? null,
      actor_role: me.role ?? null,
      action: "meeting_outcome_edited",
      entity_type: "meeting_outcome",
      entity_id: data.id,
      details: {
        previous_outcome: row.outcome,
        outcome: data.outcome,
        new_stage: mapping.stage,
      },
    } as never);

    return { ok: true, error: null };
  });


export const getMeetingOutcomeStats = createServerFn({ method: "GET" }).handler(async () => {
  const empty = {
    meetingsThisWeek: 0,
    readyToPay: 0,
    parentDiscussion: 0,
    financialDelay: 0,
    futureApplicants: 0,
    conversionForecast: 0,
  };
  if (!(await isAdminOrSuper())) return empty;

  const db = await scopedDb();
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data } = await db
    .from("meeting_outcomes")
    .select("outcome, commitment_level, meeting_date")
    .gte("meeting_date", weekAgo)
    .limit(2000);

  const rows = (data ?? []) as Array<{ outcome: string; commitment_level: string | null }>;
  const { MEETING_OUTCOMES, COMMITMENT_WEIGHTS } = await import("./meeting-outcomes");

  let forecast = 0;
  const counts: Record<string, number> = {};
  for (const r of rows) {
    counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
    const base = MEETING_OUTCOMES.find((o) => o.value === r.outcome)?.weight ?? 0;
    const mult = r.commitment_level ? COMMITMENT_WEIGHTS[r.commitment_level] ?? 0.7 : 0.7;
    forecast += base * mult;
  }

  return {
    meetingsThisWeek: rows.length,
    readyToPay: counts["ready_to_pay"] ?? 0,
    parentDiscussion: counts["parent_discussion"] ?? 0,
    financialDelay: counts["financial_delay"] ?? 0,
    futureApplicants: counts["future_applicant"] ?? 0,
    conversionForecast: Math.round(forecast),
  };
});

/* Delete a recorded meeting outcome. Super-admin only. */
export const deleteMeetingOutcome = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db.from("meeting_outcomes").delete().eq("id", data.id);
    if (error) return { ok: false, error: error.message };
    await db.from("audit_logs").insert({
      actor_email: me.email ?? null,
      actor_role: me.role ?? null,
      action: "meeting_outcome_deleted",
      entity_type: "meeting_outcome",
      entity_id: data.id,
      details: {},
    } as never);
    return { ok: true, error: null };
  });

/* Run the workflow processor on demand. Used to fire a meeting-outcome follow-up
   the moment the 1-minute edit countdown ends, instead of waiting for the cron. */
export const processDueWorkflows = createServerFn({ method: "POST" }).handler(async () => {
  try {
    await guard(["super_admin", "admin"]);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  try {
    const { processWorkflows } = await import("./admissions.server");
    const res = await processWorkflows();
    return { ok: true, error: null, ...res };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
});

/* Per-phone workflow state used to show pause/resume controls. Returns a list of
   phone numbers that currently have an active or paused workflow enrollment. */
export const listWorkflowStates = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isAdminOrSuper())) return { states: [] };
  const db = await scopedDb();
  const { data } = await db
    .from("workflow_enrollments")
    .select("phone_number, status")
    .in("status", ["active", "paused"])
    .limit(2000);
  const byPhone = new Map<string, "active" | "paused">();
  for (const r of (data as Array<{ phone_number: string; status: string }>) ?? []) {
    const cur = byPhone.get(r.phone_number);
    // Active wins over paused so resuming any sequence is reflected.
    if (r.status === "active" || cur !== "active") {
      byPhone.set(r.phone_number, r.status === "active" ? "active" : "paused");
    }
  }
  return { states: Array.from(byPhone.entries()).map(([phone_number, status]) => ({ phone_number, status })) };
});

/* Pause or resume every active/paused workflow enrollment for a lead. Admin + super. */
export const pauseLeadWorkflow = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ phone: z.string().min(1).max(60), paused: z.boolean() }).parse(d),
  )
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(["super_admin", "admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const from = data.paused ? "active" : "paused";
    const to = data.paused ? "paused" : "active";
    const { error } = await db
      .from("workflow_enrollments")
      .update({ status: to } as never)
      .eq("phone_number", data.phone)
      .eq("status", from);
    if (error) return { ok: false, error: error.message };
    await db.from("audit_logs").insert({
      actor_email: me.email ?? null,
      actor_role: me.role ?? null,
      action: data.paused ? "workflow_paused" : "workflow_resumed",
      entity_type: "lead",
      details: { phone: data.phone },
    } as never);
    return { ok: true, error: null };
  });

/* Contacts directory — everyone who has been contacted (name + phone). Any role. */
export const listContacts = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await isTeamMember())) return { contacts: [] };
  const db = await scopedDb();
  const { data } = await db
    .from("leads")
    .select("id, lead_name, phone_number, course_interest, country_interest, created_at")
    .order("created_at", { ascending: false })
    .limit(2000);
  return { contacts: data ?? [] };
});

/* ===================== LEAD ↔ WORKFLOW ASSIGNMENTS ===================== */

/* List the workflows a single lead is enrolled in, plus the catalogue of
   enabled workflows available to assign. Admin + super. */
export const listLeadWorkflows = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ phone: z.string().min(1).max(60) }).parse(d))
  .handler(async ({ data }) => {
    if (!(await isAdminOrSuper())) return { assigned: [], available: [] };
    const db = await scopedDb();
    const { data: enr } = await db
      .from("workflow_enrollments")
      .select("id, workflow_id, status, current_step, goal_at, next_run_at, updated_at")
      .eq("phone_number", data.phone)
      .order("updated_at", { ascending: false })
      .limit(100);
    const enrollments = (enr ?? []) as Array<{
      id: string;
      workflow_id: string;
      status: string;
      current_step: number;
      goal_at: string | null;
      next_run_at: string | null;
    }>;
    const { data: wfRows } = await db
      .from("workflows")
      .select("id, name, enabled")
      .order("name", { ascending: true });
    const workflows = (wfRows ?? []) as Array<{ id: string; name: string; enabled: boolean }>;
    const nameById = new Map(workflows.map((w) => [w.id, w.name]));
    const assigned = enrollments.map((e) => ({
      ...e,
      name: nameById.get(e.workflow_id) ?? "Unknown workflow",
    }));
    const available = workflows.filter((w) => w.enabled).map((w) => ({ id: w.id, name: w.name }));
    return { assigned, available };
  });

/* Assign (enroll) a lead into a workflow with an optional goal/deadline date for
   countdown-anchored steps. Does NOT send immediately — the sequence is
   scheduled per its step timing. Admin + super. */
export const assignLeadWorkflow = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        phone: z.string().min(1).max(60),
        workflowId: z.string().uuid(),
        goalAt: z.string().min(1).max(40).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(["super_admin", "admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { data: wf } = await db
      .from("workflows")
      .select("id, name, enabled")
      .eq("id", data.workflowId)
      .maybeSingle();
    const workflow = wf as { id: string; name: string; enabled: boolean } | null;
    if (!workflow) return { ok: false, error: "Workflow not found" };
    if (!workflow.enabled) return { ok: false, error: "This workflow is disabled" };

    let goalIso: string | null = null;
    if (data.goalAt) {
      const g = new Date(data.goalAt);
      if (isNaN(g.getTime())) return { ok: false, error: "Invalid goal date" };
      goalIso = g.toISOString();
    }

    const { data: lead } = await db
      .from("leads")
      .select("id")
      .eq("phone_number", data.phone)
      .maybeSingle();

    const { enrollLeadInWorkflowByName } = await import("./admissions.server");
    let status: string;
    try {
      const res = await enrollLeadInWorkflowByName({
        workflowName: workflow.name,
        phone: data.phone,
        leadId: (lead as { id?: string } | null)?.id ?? null,
        sendNow: false,
        goalAt: goalIso,
      });
      status = res.status;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Failed to assign workflow" };
    }

    if (status === "no_workflow") return { ok: false, error: "Workflow has no message steps configured" };
    if (status === "already_enrolled") return { ok: false, error: "Lead is already enrolled in this workflow" };

    await db.from("audit_logs").insert({
      actor_email: me.email ?? null,
      actor_role: me.role ?? null,
      action: "workflow_assigned",
      entity_type: "lead",
      entity_id: (lead as { id?: string } | null)?.id ?? null,
      details: { phone: data.phone, workflow: workflow.name, goal_at: goalIso },
    } as never);

    return { ok: true, error: null, status };
  });

/* Remove a lead from a workflow (deletes that enrollment). Admin + super. */
export const removeLeadWorkflow = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ phone: z.string().min(1).max(60), workflowId: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data }) => {
    let me;
    try {
      me = await guard(["super_admin", "admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    const db = await scopedDb();
    const { error } = await db
      .from("workflow_enrollments")
      .delete()
      .eq("phone_number", data.phone)
      .eq("workflow_id", data.workflowId);
    if (error) return { ok: false, error: error.message };
    await db.from("audit_logs").insert({
      actor_email: me.email ?? null,
      actor_role: me.role ?? null,
      action: "workflow_unassigned",
      entity_type: "lead",
      details: { phone: data.phone, workflow_id: data.workflowId },
    } as never);
    return { ok: true, error: null };
  });





/* -------------------- WHATSAPP CLOUD DIAGNOSTICS -------------------- */

export interface WaCheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
}

/**
 * End-to-end health check for an official WhatsApp Cloud (Meta) inbox:
 *  1. the access token + phone number id are valid,
 *  2. the number is registered on the Cloud API,
 *  3. the WhatsApp Business Account is subscribed to this app (inbound + receipts),
 *  4. our public webhook URL answers Meta's verification handshake WITHOUT a redirect
 *     (Meta does not follow redirects — a 301/302 silently breaks inbound messages
 *      and delivery receipts, which is the classic "it says sent but nothing arrives").
 */
export const diagnoseWhatsappCloud = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), origin: z.string().url().max(300) }).parse(d),
  )
  .handler(async ({ data }) => {
    try {
      await guard(["super_admin"]);
    } catch (e) {
      return { ok: false, error: (e as Error).message, checks: [] as WaCheck[], callbackUrl: "" };
    }
    const db = await scopedDb();
    const { data: row } = await db
      .from("chatwoot_workspaces")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    const ws = row as Record<string, string | null> | null;
    if (!ws) return { ok: false, error: "Inbox connection not found.", checks: [] as WaCheck[], callbackUrl: "" };

    const phoneId = String(ws.wa_phone_number_id ?? "").trim();
    const wabaId = String(ws.wa_business_account_id ?? "").trim();
    const token = String(ws.wa_access_token ?? "").trim();
    const verifyToken = String(ws.wa_verify_token ?? "").trim();
    const checks: WaCheck[] = [];
    const G = "https://graph.facebook.com/v21.0";
    const configuredAppId = String(process.env["META_APP_ID"] ?? "").trim();

    // 1 + 2 — token / phone number health.
    if (!phoneId || !token) {
      checks.push({
        key: "number",
        label: "Access token & phone number",
        ok: false,
        detail: "Save the Phone Number ID and access token first.",
      });
    } else {
      try {
        const res = await fetch(
          `${G}/${encodeURIComponent(phoneId)}?fields=display_phone_number,verified_name,quality_rating,platform_type,code_verification_status`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const json = (await res.json().catch(() => ({}))) as Record<string, unknown> & {
          error?: { message?: string };
        };
        if (!res.ok) {
          checks.push({
            key: "number",
            label: "Access token & phone number",
            ok: false,
            detail: json.error?.message ?? `Meta returned ${res.status}.`,
          });
        } else {
          checks.push({
            key: "number",
            label: "Access token & phone number",
            ok: true,
            detail: `${String(json.display_phone_number ?? phoneId)} · ${String(json.verified_name ?? "")} · quality ${String(json.quality_rating ?? "n/a")}`,
          });
          const platform = String(json.platform_type ?? "");
          checks.push({
            key: "registration",
            label: "Number registered on Cloud API",
            ok: platform === "CLOUD_API" || platform === "",
            detail:
              platform === "CLOUD_API" || platform === ""
                ? "Ready to send from the Cloud API."
                : `Number is on "${platform}" — migrate it to the Cloud API in WhatsApp Manager, otherwise sends are accepted but never delivered.`,
          });
        }
      } catch {
        checks.push({
          key: "number",
          label: "Access token & phone number",
          ok: false,
          detail: "Couldn't reach Meta's Graph API.",
        });
      }
    }

    // 3 — WABA app subscription (required for inbound messages + delivery receipts).
    if (!wabaId || !token) {
      checks.push({
        key: "subscription",
        label: "App subscribed to the WhatsApp Business Account",
        ok: false,
        detail: "Save the WhatsApp Business Account ID to check (and enable) the webhook subscription.",
      });
    } else {
      try {
        const res = await fetch(`${G}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = (await res.json().catch(() => ({}))) as {
          data?: Array<Record<string, unknown>>;
          error?: { message?: string };
        };
        if (!res.ok) {
          checks.push({
            key: "subscription",
            label: "App subscribed to the WhatsApp Business Account",
            ok: false,
            detail: json.error?.message ?? `Meta returned ${res.status}.`,
          });
        } else if (
          configuredAppId &&
          (json.data ?? []).some((app) => String(app.id ?? "").trim() === configuredAppId)
        ) {
          checks.push({
            key: "subscription",
            label: "App subscribed to the WhatsApp Business Account",
            ok: true,
            detail: "This app is subscribed for inbound messages and delivery receipts.",
          });
        } else {
          // Auto-fix: subscribe the app represented by this access token now.
          const sub = await fetch(`${G}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
          });
          let confirmed = false;
          if (sub.ok && configuredAppId) {
            const confirmRes = await fetch(`${G}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            const confirmJson = (await confirmRes.json().catch(() => ({}))) as {
              data?: Array<Record<string, unknown>>;
            };
            confirmed =
              confirmRes.ok &&
              (confirmJson.data ?? []).some((app) => String(app.id ?? "").trim() === configuredAppId);
          }
          checks.push({
            key: "subscription",
            label: "App subscribed to the WhatsApp Business Account",
            ok: confirmed,
            detail: confirmed
              ? "The configured app was missing — it has now been subscribed and verified."
              : configuredAppId
                ? "Meta did not confirm this app's subscription. Reconnect with Facebook and make sure the same Meta app owns the webhook configuration."
                : "The server Meta App ID is missing, so the subscription cannot be matched to the app receiving this callback.",
          });
        }
      } catch {
        checks.push({
          key: "subscription",
          label: "App subscribed to the WhatsApp Business Account",
          ok: false,
          detail: "Couldn't reach Meta's Graph API.",
        });
      }
    }

    // 4 — webhook handshake, following redirects manually so we can flag them.
    const origin = data.origin.replace(/\/+$/, "");
    let callbackUrl = `${origin}/api/public/whatsapp-webhook`;
    if (!verifyToken) {
      checks.push({
        key: "webhook",
        label: "Webhook callback reachable",
        ok: false,
        detail: "Set a Verify Token on this inbox first.",
      });
    } else {
      const nonce = String(Math.floor(Math.random() * 1e9));
      let target = callbackUrl;
      let redirected = false;
      let detail = "";
      let ok = false;
      try {
        for (let hop = 0; hop < 3; hop++) {
          const probe = `${target}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(verifyToken)}&hub.challenge=${nonce}`;
          const res = await fetch(probe, { redirect: "manual" });
          if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get("location");
            if (!loc) {
              detail = `The callback URL redirects (${res.status}) and Meta does not follow redirects.`;
              break;
            }
            redirected = true;
            target = new URL(loc, target).toString().split("?")[0];
            continue;
          }
          const body = (await res.text().catch(() => "")).trim();
          if (res.ok && body === nonce) {
            ok = !redirected;
            callbackUrl = target;
            detail = redirected
              ? `Works, but only after a redirect. Use exactly this URL in Meta: ${target}`
              : "Meta's verification handshake succeeded.";
          } else if (res.status === 403) {
            detail = "Reachable, but the Verify Token didn't match the saved one.";
          } else {
            detail = `Callback returned ${res.status}${body ? `: ${body.slice(0, 120)}` : ""}.`;
          }
          break;
        }
      } catch {
        detail = "Couldn't reach the callback URL from the server.";
      }
      checks.push({
        key: "webhook",
        label: "Webhook callback reachable",
        ok,
        detail: detail || "No response from the callback URL.",
      });
    }

    // 5 — fallback template for the 24-hour rule.
    const template = String(ws.wa_default_template ?? "").trim();
    checks.push({
      key: "template",
      label: "Fallback template for the 24-hour window",
      ok: Boolean(template),
      detail: template
        ? `Using "${template}" (${String(ws.wa_template_language ?? "en_US")}) when the contact hasn't replied in 24h.`
        : "Not set. WhatsApp blocks free-form messages more than 24h after the contact's last reply, so those sends will fail.",
    });

    return { ok: checks.every((c) => c.ok), error: null, checks, callbackUrl };
  });
