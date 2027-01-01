// Server-only: resolve and validate a client-portal caller (role + Space).
// Lives outside the .functions.ts file so the server-fn client splitter never
// bundles it (it touches supabaseAdmin and the scoped client).
import type { AppRole } from "@/lib/roles";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Db = any;

export interface ClientPortalSession {
  userId: string;
  spaceId: string;
  timezone: string;
  locale: string;
  currency: string;
  terms: Record<string, string>;
  monthlyGoal: number;
  disputeWindowDays: number;
  role: AppRole;
  /** True when a super admin is previewing the portal: everything is read-only. */
  preview: boolean;
}

/**
 * Resolve and validate the caller as a client of exactly their Space.
 * A super admin previewing the client role is let in read-only. Everything
 * else is denied — including team members (they use the internal
 * workspace, not the portal) and clients without a Space membership.
 */
export async function assertClientPortal(): Promise<{ me: ClientPortalSession; db: Db } | null> {
  const { getRequestUser } = await import("@/integrations/supabase/role-guard.server");
  const me = await getRequestUser();
  if (!me?.userId || me.role !== "client") return null;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { makeScopedClient } = await import("@/lib/space-context.server");
  const { data: memberships } = await supabaseAdmin
    .from("space_members")
    .select("space_id")
    .eq("user_id", me.userId)
    .limit(1);
  const preview = me.realRole === "super_admin";
  let spaceId = (memberships as Array<{ space_id: string }> | null)?.[0]?.space_id ?? null;
  if (preview) {
    // A super admin previewing the client view sees the Space they currently have open.
    const { resolveSpaceContext } = await import("@/lib/space-context.server");
    spaceId = (await resolveSpaceContext())?.spaceId ?? spaceId;
  }
  if (!spaceId) return null;

  const db = makeScopedClient(supabaseAdmin, spaceId);
  const [{ data: settings }, { data: portal }] = await Promise.all([
    db.from("space_settings").select("timezone, locale, currency, terminology").maybeSingle(),
    db.from("space_client_portal").select("*").maybeSingle(),
  ]);
  const s = (settings ?? {}) as Record<string, any>;
  const p = (portal ?? {}) as Record<string, any>;
  return {
    me: {
      userId: me.userId,
      spaceId,
      timezone: s.timezone ?? "UTC",
      locale: s.locale ?? "en",
      currency: s.currency ?? "USD",
      terms: (s.terminology ?? {}) as Record<string, string>,
      monthlyGoal: Number(p.monthly_goal ?? 0),
      disputeWindowDays: Number(p.dispute_window_days ?? 7),
      role: me.role,
      preview,
    },
    db,
  };
}
