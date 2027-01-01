// Client-safe "view as" preview for super admins. The chosen role is kept for
// the browser session and sent as a hint with every server call; the server
// honours it only for real super admins and only ever to reduce access.
import type { AppRole } from "@/lib/roles";

export const VIEW_AS_KEY = "viewAsRole";
export const VIEW_AS_HEADER = "x-view-as-role";
export const VIEW_AS_ROLES = ["admin", "agent", "client"] as const;
export type ViewAsRole = (typeof VIEW_AS_ROLES)[number];

export function parseViewAs(value: string | null | undefined): ViewAsRole | null {
  return (VIEW_AS_ROLES as readonly string[]).includes(value ?? "") ? (value as ViewAsRole) : null;
}

/** The role a request runs as: only a real super admin can preview, and only a lower role. */
export function effectiveRole(realRole: AppRole | null, requested: string | null | undefined): AppRole | null {
  if (realRole !== "super_admin") return realRole;
  return parseViewAs(requested) ?? realRole;
}

export function readViewAs(): ViewAsRole | null {
  try {
    return typeof window === "undefined" ? null : parseViewAs(window.sessionStorage.getItem(VIEW_AS_KEY));
  } catch {
    return null;
  }
}

export function writeViewAs(role: ViewAsRole | null) {
  try {
    if (role) window.sessionStorage.setItem(VIEW_AS_KEY, role);
    else window.sessionStorage.removeItem(VIEW_AS_KEY);
  } catch {
    /* storage unavailable: the preview simply does not start */
  }
}
