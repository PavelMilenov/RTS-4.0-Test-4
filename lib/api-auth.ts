import { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import { supabaseAdmin } from "@/lib/supabase-server";
import type { Profile } from "@/lib/types";
import { demoModeEnabled, demoProfileFromRequest, hasDemoStoreSnapshot, installPersistedDemoStore } from "@/lib/demo";
import { loadPersistedDemoStore } from "@/lib/demo-persistence";

export async function profileFromRequest(request: NextRequest) {
  if (demoModeEnabled) {
    try {
      const persistedStore = await loadPersistedDemoStore();
      if (persistedStore) installPersistedDemoStore(persistedStore);
    } catch (error) {
      if (!hasDemoStoreSnapshot()) {
        throw error;
      }
      console.error("[persistence:demo] load failed; keeping existing in-memory campaign state instead of reseeding", error);
    }
  }
  const demoProfile = demoProfileFromRequest(request);
  if (demoProfile) return demoProfile;

  const token = request.headers.get("authorization")?.replace("Bearer ", "");
  let userId: string | null = null;

  if (token) {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data.user) {
      throw new Error("Invalid auth token.");
    }
    userId = data.user.id;
  } else {
    const supabase = createRouteHandlerClient({ cookies });
    const {
      data: { user }
    } = await supabase.auth.getUser();
    userId = user?.id ?? null;
  }

  if (!userId) {
    throw new Error("Login required.");
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .single<Profile>();

  if (profileError || !profile) {
    throw new Error("Profile not found.");
  }

  return profile;
}

export async function adminFromRequest(request: NextRequest) {
  const profile = await profileFromRequest(request);
  if (profile.role !== "admin") {
    throw new Error("Admin access required.");
  }
  return profile;
}

export function errorResponse(error: unknown, status = 400) {
  return Response.json(
    { error: error instanceof Error ? error.message : "Something went wrong." },
    { status }
  );
}
