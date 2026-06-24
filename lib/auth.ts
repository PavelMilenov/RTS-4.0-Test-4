import { cookies } from "next/headers";
import { createServerComponentClient } from "@supabase/auth-helpers-nextjs";
import type { Profile } from "@/lib/types";

export async function getCurrentProfile() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return { user: null, profile: null };
  }

  const cookieStore = await cookies();
  const supabase = createServerComponentClient({ cookies: () => Promise.resolve(cookieStore) });
  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) {
    return { user: null, profile: null };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single<Profile>();

  return { user, profile };
}

export async function requireAdmin() {
  const session = await getCurrentProfile();
  if (session.profile?.role !== "admin") {
    throw new Error("Admin access required.");
  }
  return session;
}
