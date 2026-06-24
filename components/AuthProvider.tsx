"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase-browser";
import type { Profile } from "@/lib/types";
import { demoModeEnabled, demoProfileFromRole } from "@/lib/demo";

type AuthContextValue = {
  session: Session | null;
  profile: Profile | null;
  token: string | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue>({
  session: null,
  profile: null,
  token: null,
  loading: true,
  refreshProfile: async () => undefined
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  async function refreshProfile(nextSession = session) {
    if (demoModeEnabled) {
      const cookies = Object.fromEntries(
        document.cookie
          .split("; ")
          .filter(Boolean)
          .map((cookie) => {
            const [key, ...value] = cookie.split("=");
            return [key, decodeURIComponent(value.join("="))];
          })
      );
      const role = cookies.rts_demo_role || window.localStorage.getItem("rts_demo_role") || undefined;
      const nationId = cookies.rts_demo_nation_id || window.localStorage.getItem("rts_demo_nation_id") || undefined;
      setProfile(demoProfileFromRole(role, nationId));
      return;
    }

    if (!nextSession?.user) {
      setProfile(null);
      return;
    }
    const { data } = await supabaseBrowser
      .from("profiles")
      .select("*")
      .eq("id", nextSession.user.id)
      .maybeSingle<Profile>();
    setProfile(data ?? null);
  }

  useEffect(() => {
    if (demoModeEnabled) {
      void refreshProfile(null);
      setLoading(false);
      return;
    }

    supabaseBrowser.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await refreshProfile(data.session);
      setLoading(false);
    });

    const { data } = supabaseBrowser.auth.onAuthStateChange(async (_event, nextSession) => {
      setSession(nextSession);
      await refreshProfile(nextSession);
    });

    return () => data.subscription.unsubscribe();
  }, []);

  const value = useMemo(
    () => ({
      session,
      profile,
      token: demoModeEnabled
        ? `Demo ${profile?.role ?? ""} ${profile?.nation_id ?? ""}`.trim()
        : session?.access_token ?? null,
      loading,
      refreshProfile: () => refreshProfile(session)
    }),
    [session, profile, loading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
