import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getMyProfile } from "@/lib/auth.functions";
import type { AppRole } from "@/lib/roles";
import { writeViewAs, type ViewAsRole } from "@/lib/view-as";

export interface AuthProfile {
  authenticated: boolean;
  /** The role the app is currently shown as. */
  role: AppRole | null;
  email: string | null;
  full_name: string | null;
  userId: string | null;
  permissions: string[];
  /** Set while a super admin previews another role: their own role. */
  originalRole?: AppRole | null;
  /** Set while a super admin previews another role: the previewed role. */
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
 * Client-side auth state. Tracks the session and resolves the user's role from
 * the server (which validates the bearer token). A super admin can preview the
 * app as another role: they stay signed in as themselves and the server answers
 * every call with that role's access until they exit.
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
      setProfile((await getMyProfile()) as AuthProfile);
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
    writeViewAs(null);
    await supabase.auth.signOut();
    setProfile(EMPTY);
  }, []);

  /** Super admin only: show the app as another role. Reloads so every screen refetches with that role. */
  const viewAs = useCallback((targetRole: ViewAsRole) => {
    writeViewAs(targetRole);
    window.location.assign(targetRole === "client" ? "/portal" : "/dashboard");
  }, []);

  /** Leave the preview and return to the super admin's own view. */
  const exitViewAs = useCallback(() => {
    writeViewAs(null);
    window.location.assign("/dashboard");
  }, []);

  return { loading, profile, refresh, signOut, viewAs, exitViewAs };
}
