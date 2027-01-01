// Server-only helper to validate the requesting user's role from the bearer token.
import { getRequest } from "@tanstack/react-start/server";
import type { AppRole } from "@/lib/roles";
import { VIEW_AS_HEADER, effectiveRole } from "@/lib/view-as";

export interface RequestUser {
  userId: string;
  email: string | null;
  /** The role this request runs as. Equals realRole unless a super admin is previewing a lower role. */
  role: AppRole | null;
  /** The role stored for the account. */
  realRole: AppRole | null;
}

export async function getRequestUser(): Promise<RequestUser | null> {
  const request = getRequest();
  const authHeader = request?.headers?.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return null;

  const { supabaseAdmin } = await import("./client.server");
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) return null;

  const { data: roleRow } = await supabaseAdmin
    .from("user_roles")
    .select("role")
    .eq("user_id", data.user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  const realRole = (roleRow?.role as AppRole) ?? null;
  return {
    userId: data.user.id,
    email: data.user.email ?? null,
    role: effectiveRole(realRole, request?.headers?.get(VIEW_AS_HEADER)),
    realRole,
  };
}

// Throws if the requester is not authenticated or lacks one of the allowed roles.
export async function assertRole(allowed: AppRole[]): Promise<RequestUser> {
  const user = await getRequestUser();
  if (!user) throw new Error("Unauthorized: please sign in");
  if (!user.role || !allowed.includes(user.role)) {
    throw new Error("Forbidden: insufficient permissions");
  }
  return user;
}
