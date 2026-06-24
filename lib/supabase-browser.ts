"use client";

import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";

export const missingSupabaseBrowserEnv =
  !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const supabaseBrowser = createClientComponentClient({
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://localhost:54321",
  supabaseKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "missing-anon-key"
});
