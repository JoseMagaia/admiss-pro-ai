import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getMyProfile, generateViewAsToken } from "@/lib/auth.functions";
import type { AppRole } from "@/lib/roles";

export interface AuthProfile {
  authenticated: boolean;
  role: AppRole | null;
  email: string | null;
  full_name: string | null;
  userId: string | null;
  permissions: string[];
  /** When viewing as another role, the original role is stored here */
  originalRole?: AppRole | null;
  /** The role currently being viewed as (if different from actual role) */
  viewAsRole?: AppRole | null;
}

const EMPTY: AuthProfile = {
  authenticated: false,
  role: null,
  email: null,
  full_name: null,
  userId: null,
  permissions: [],
  originalRole: null,
  viewAsRole: null,
};

/**
 * Client-side auth state. Tracks the Supabase session and resolves the user's
 * role from the server (which validates the bearer token).
 * Super admins can temporarily view as another role via generateViewAsToken.
 */
export function useAuth() {
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<AuthProfile>(EMPTY);

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      setProfile(EMPTY);
      setLoading(false);
      return;
    }
    try {
      const p = (await getMyProfile()) as AuthProfile;
      // Preserve viewAsRole if already set
      const current = profile as AuthProfile;
      if (current.viewAsRole) {
        p.viewAsRole = current.viewAsRole;
        p.originalRole = current.originalRole ?? current.role;
      }
      setProfile(p);
    } catch {
      setProfile(EMPTY);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    refresh();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      if (active) refresh();
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [refresh]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setProfile(EMPTY);
  }, []);

  /** Super admin only: switch to viewing as another role */
  const viewAs = useCallback(async (targetRole: AppRole) => {
    try {
      const res = await generateViewAsToken({ data: { targetRole } });
      if (!res.ok || !res.token) throw new Error(res.error ?? "Failed to generate token");
      // Set the new token as the session
      await supabase.auth.setSession({
        access_token: res.token,
        refresh_token: "", // short-lived token, no refresh
      });
      // Refresh profile to pick up new role
      await refresh();
      return { ok: true, error: null };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }, [refresh]);

  /** Exit view-as mode and return to original role */
  const exitViewAs = useCallback(async () => {
    if (!profile.originalRole) return { ok: false, error: "Not in view-as mode" };
    try {
      // Refresh to get back the original session/role
      await refresh();
      return { ok: true, error: null };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }, [profile.originalRole, refresh]);

  return { loading, profile, refresh, signOut, viewAs, exitViewAs };
}
