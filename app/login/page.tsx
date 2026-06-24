"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LockKeyhole, LogIn, UserRound } from "lucide-react";
import { missingSupabaseBrowserEnv, supabaseBrowser } from "@/lib/supabase-browser";
import type { Profile } from "@/lib/types";
import { demoModeEnabled, validateDemoLogin } from "@/lib/demo";
import { CommandPanel, CommandShell, IconBadge, SectionHeader, TacticalButton } from "@/components/command";

function LoginForm() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [routeError, setRouteError] = useState("");

  useEffect(() => {
    setRouteError(new URLSearchParams(window.location.search).get("error") ?? "");
  }, []);

  const setupError =
    !demoModeEnabled && missingSupabaseBrowserEnv
      ? "Production auth is missing environment values. Add Supabase values to .env.local or enable local demo mode."
      : !demoModeEnabled && routeError === "missing-profile"
        ? "Login succeeded, but this username has no game profile row."
        : "";

  function setDemoSession(role: "admin" | "player", nationId?: string | null) {
    document.cookie = `rts_demo_role=${role}; path=/; SameSite=Lax`;
    document.cookie = `rts_demo_nation_id=${nationId ?? ""}; path=/; SameSite=Lax`;
    window.localStorage.setItem("rts_demo_role", role);
    window.localStorage.setItem("rts_demo_nation_id", nationId ?? "");
    window.location.assign(role === "admin" ? "/admin" : "/dashboard");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMessage("");

    const normalized = username.trim().toLowerCase();

    if (demoModeEnabled) {
      const account = validateDemoLogin(normalized, password);
      if (!account) {
        setMessage("Invalid command credentials.");
        return;
      }
      setDemoSession(account.role, account.nationId);
      return;
    }

    if (missingSupabaseBrowserEnv) {
      setMessage(setupError);
      return;
    }

    const domain = process.env.NEXT_PUBLIC_USERNAME_EMAIL_DOMAIN ?? "example.test";
    const { data, error } = await supabaseBrowser.auth.signInWithPassword({
      email: `${normalized}@${domain}`,
      password
    });
    if (error) {
      setMessage("Invalid username or password.");
      return;
    }

    const { data: profile, error: profileError } = await supabaseBrowser
      .from("profiles")
      .select("*")
      .eq("id", data.user.id)
      .single<Profile>();

    if (profileError || !profile) {
      setMessage("Login worked, but no game profile exists for this account.");
      await supabaseBrowser.auth.signOut();
      return;
    }

    router.push(profile.role === "admin" ? "/admin" : "/dashboard");
    router.refresh();
  }

  return (
    <CommandShell className="flex items-center justify-center">
      <CommandPanel className="grid w-full max-w-5xl overflow-hidden lg:grid-cols-[1fr_420px]">
        <section className="relative min-h-[520px] border-b border-zinc-700 bg-[url('/mapchart-map.png')] bg-cover bg-center lg:border-b-0 lg:border-r">
          <div className="absolute inset-0 bg-[#070a08]/75" />
          <div className="relative flex h-full flex-col justify-between p-8">
            <div>
              <IconBadge icon={LockKeyhole} label="secure command access" />
              <h1 className="mt-6 max-w-xl text-5xl font-black uppercase tracking-wide text-zinc-100">
                Nation Command Login
              </h1>
              <p className="mt-4 max-w-lg text-sm leading-7 text-zinc-300">
                Enter your command credentials. Local mode uses seeded username/password accounts; production keeps the same commander login flow.
              </p>
            </div>
            <div className="grid gap-2 text-xs uppercase tracking-[0.2em] text-zinc-400 sm:grid-cols-3">
              <span className="rounded border border-amber-500/50 bg-amber-950/60 px-3 py-2 text-amber-300">war room</span>
              <span className="rounded border border-red-500/50 bg-red-950/60 px-3 py-2 text-red-300">battle net</span>
              <span className="rounded border border-emerald-500/50 bg-emerald-950/60 px-3 py-2 text-emerald-300">live map</span>
            </div>
          </div>
        </section>

        <form onSubmit={submit} className="p-6">
          <SectionHeader eyebrow={demoModeEnabled ? "local demo mode" : "production"} title="Access Terminal" />
          {demoModeEnabled ? (
            <div className="mt-5 rounded border border-emerald-500/40 bg-emerald-950/40 p-3 text-sm text-emerald-100">
              Seeded demo examples: <b>pavel/admin123</b>, <b>ussr/ussr123</b>, <b>serbia/serbia123</b>.
            </div>
          ) : null}
          {setupError ? <p className="mt-4 rounded border border-amber-500/60 bg-amber-950 p-3 text-sm text-amber-200">{setupError}</p> : null}

          <label className="mt-6 block text-xs font-black uppercase tracking-[0.2em] text-zinc-400">Username</label>
          <div className="mt-2 flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 focus-within:border-emerald-400">
            <UserRound size={18} className="text-emerald-400" />
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="w-full bg-transparent text-zinc-100 outline-none placeholder:text-zinc-500"
              placeholder="pavel"
              autoComplete="username"
              required
            />
          </div>

          <label className="mt-4 block text-xs font-black uppercase tracking-[0.2em] text-zinc-400">Password</label>
          <div className="mt-2 flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 focus-within:border-emerald-400">
            <LockKeyhole size={18} className="text-amber-400" />
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full bg-transparent text-zinc-100 outline-none placeholder:text-zinc-500"
              type="password"
              placeholder="admin123"
              autoComplete="current-password"
              required
            />
          </div>

          {message ? <p className="mt-4 rounded border border-red-500/60 bg-red-950 p-3 text-sm text-red-200">{message}</p> : null}
          <TacticalButton className="mt-6 w-full" disabled={!demoModeEnabled && missingSupabaseBrowserEnv}>
            <LogIn size={18} />
            Enter Command
          </TacticalButton>
        </form>
      </CommandPanel>
    </CommandShell>
  );
}

export default function LoginPage() {
  return <LoginForm />;
}
