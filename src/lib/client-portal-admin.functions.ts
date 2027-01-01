// Team-side management of a Space's client portal: configuration, the
// delivered-outcomes ledger and dispute resolution. Admin-only; the client role
// has no access to anything here.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { scopedDb, guard } from "@/lib/dashboard-helpers";

const MANAGE_ROLES = ["super_admin", "admin"] as const;

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Portal configuration + full ledger + client attendance marks, for the team. */
export const getPortalAdmin = createServerFn({ method: "GET" }).handler(async () => {
  try {
    await guard([...MANAGE_ROLES]);
  } catch {
    return { ok: false, error: "forbidden", settings: null, outcomes: [], attendance: [] };
  }
  const db = await scopedDb();
  const [{ data: settings }, { data: outcomes }, { data: attendance }] = await Promise.all([
    db.from("space_client_portal").select("*").maybeSingle(),
    db.from("client_outcomes").select("*").order("delivered_at", { ascending: false }).limit(500),
    db.from("client_attendance").select("*").order("marked_at", { ascending: false }).limit(200),
  ]);
  return {
    ok: true,
    error: null,
    settings: (settings ?? null) as Record<string, any> | null,
    outcomes: (outcomes ?? []) as Array<Record<string, any>>,
    attendance: (attendance ?? []) as Array<Record<string, any>>,
  };
});

const saveSchema = z.object({
  monthly_goal: z.number().int().min(0).max(100000).optional(),
  dispute_window_days: z.number().int().min(0).max(90).optional(),
  plan_flags: z.record(z.string().max(40), z.boolean()).optional(),
  branding: z
    .object({
      name: z.string().max(120).nullable().optional(),
      logo_url: z.string().max(400).nullable().optional(),
      primary_color: z.string().max(9).nullable().optional(),
    })
    .optional(),
});

export const savePortalSettings = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => saveSchema.parse(d))
  .handler(async ({ data }) => {
    try {
      await guard([...MANAGE_ROLES]);
    } catch {
      return { ok: false, error: "forbidden" };
    }
    const { planFlags } = await import("@/lib/client-portal");
    const db = await scopedDb();
    const patch: Record<string, unknown> = {};
    if (data.monthly_goal !== undefined) patch["monthly_goal"] = data.monthly_goal;
    if (data.dispute_window_days !== undefined) patch["dispute_window_days"] = data.dispute_window_days;
    if (data.plan_flags !== undefined) patch["plan_flags"] = planFlags(data.plan_flags);
    if (data.branding !== undefined) patch["branding"] = data.branding;
    if (Object.keys(patch).length === 0) return { ok: true, error: null };
    const { error } = await db.from("space_client_portal").upsert(patch as never, { onConflict: "space_id" });
    return { ok: !error, error: error ? error.message : null };
  });

const outcomeSchema = z.object({
  client_name: z.string().trim().min(1).max(160),
  service_label: z.string().trim().max(160).nullable().optional(),
  amount: z.number().min(0).max(1e9),
  currency: z.string().trim().max(8).nullable().optional(),
  status: z.enum(["delivered", "confirmed", "invoiced", "paid"]).default("delivered"),
  delivered_at: z.string().datetime().optional(),
  lead_phone: z.string().trim().max(40).nullable().optional(),
});

/** Register a delivered outcome for the Space's client ledger. */
export const addPortalOutcome = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => outcomeSchema.parse(d))
  .handler(async ({ data }) => {
    try {
      await guard([...MANAGE_ROLES]);
    } catch {
      return { ok: false, error: "forbidden" };
    }
    const db = await scopedDb();
    let leadId: string | null = null;
    if (data.lead_phone) {
      const digits = data.lead_phone.replace(/\D/g, "");
      const { data: lead } = await db
        .from("leads")
        .select("id")
        .ilike("phone_number", `%${digits}%`)
        .limit(1)
        .maybeSingle();
      leadId = (lead as { id?: string } | null)?.id ?? null;
    }
    const { data: created, error } = await db
      .from("client_outcomes")
      .insert({
        lead_id: leadId,
        client_name: data.client_name,
        service_label: data.service_label ?? null,
        amount: data.amount,
        currency: data.currency ?? null,
        status: data.status,
        delivered_at: data.delivered_at ?? new Date().toISOString(),
        paid_at: data.status === "paid" ? new Date().toISOString() : null,
      } as never)
      .select("id")
      .maybeSingle();
    return { ok: !error && !!created, error: error ? error.message : null, id: (created as { id?: string } | null)?.id ?? null };
  });

const resolveSchema = z.object({
  outcomeId: z.string().uuid(),
  status: z.enum(["delivered", "confirmed", "invoiced", "paid", "no_show"]),
});

/** Resolve a dispute / change the ledger status. Client-visible, team-owned. */
export const resolvePortalOutcome = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => resolveSchema.parse(d))
  .handler(async ({ data }) => {
    try {
      await guard([...MANAGE_ROLES]);
    } catch {
      return { ok: false, error: "forbidden" };
    }
    const db = await scopedDb();
    const patch: Record<string, unknown> = {
      status: data.status,
      paid_at: data.status === "paid" ? new Date().toISOString() : null,
      // The dispute reason stays for the team; the client just sees the new status.
      resolved_at: new Date().toISOString(),
    };
    const { error } = await db.from("client_outcomes").update(patch as never).eq("id", data.outcomeId);
    return { ok: !error, error: error ? error.message : null };
  });
/* eslint-enable @typescript-eslint/no-explicit-any */
