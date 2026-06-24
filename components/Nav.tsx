"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BookOpen, Crosshair, Factory, Flag, FlaskConical, Gauge, Hammer, Info, LogOut, Mail, Map, Megaphone, Shield, Users, Wrench } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { useAuth } from "@/components/AuthProvider";
import { demoModeEnabled } from "@/lib/demo";

const links = [
  { href: "/dashboard", label: "Dashboard", icon: Gauge },
  { href: "/map", label: "Map", icon: Map },
  { href: "/info", label: "Info", icon: Info },
  { href: "/rules", label: "Rules", icon: BookOpen },
  { href: "/tech", label: "Tech", icon: FlaskConical },
  { href: "/tank-building", label: "Produce", icon: Hammer },
  { href: "/construction", label: "Construct", icon: Factory },
  { href: "/divisions", label: "Divisions", icon: Users },
  { href: "/artillery", label: "Artillery", icon: Crosshair },
  { href: "/mail", label: "Mail", icon: Mail },
  { href: "/politics", label: "Politics", icon: Megaphone },
  { href: "/nation-profile", label: "Nation Profile", icon: Flag },
  { href: "/events", label: "Events", icon: Shield },
  { href: "/admin", label: "Admin", icon: Wrench, admin: true }
];

export function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const { profile, token } = useAuth();
  const [pendingMailCount, setPendingMailCount] = useState(0);

  useEffect(() => {
    if (!profile) {
      setPendingMailCount(0);
      return;
    }
    const currentProfile = profile;
    let cancelled = false;
    async function loadMailCount() {
      try {
        const response = await fetch("/api/mail", { headers: token ? { Authorization: `Bearer ${token}` } : undefined });
        const data = await response.json();
        if (!cancelled && Array.isArray(data)) {
          setPendingMailCount(data.filter((item) => !item.read && (currentProfile.role === "admin" || item.to_nation_id === currentProfile.nation_id || item.from_nation_id === currentProfile.nation_id)).length);
        }
      } catch {
        if (!cancelled) setPendingMailCount(0);
      }
    }
    void loadMailCount();
    const timer = window.setInterval(loadMailCount, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [profile, token, pathname]);

  async function signOut() {
    if (demoModeEnabled) {
      document.cookie = "rts_demo_role=; path=/; max-age=0";
      document.cookie = "rts_demo_nation_id=; path=/; max-age=0";
      window.localStorage.removeItem("rts_demo_role");
      window.localStorage.removeItem("rts_demo_nation_id");
      window.location.assign("/login");
      return;
    }
    await supabaseBrowser.auth.signOut();
    router.push("/login");
  }

  return (
    <header className="sticky top-0 z-30 border-b border-emerald-500/25 bg-[#070a08]/95 text-zinc-100 shadow-[0_8px_30px_rgba(0,0,0,0.35)] backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <Link href="/" className="text-sm font-black uppercase tracking-[0.22em] text-emerald-400">
          RTS Command
        </Link>
        <nav className="rts-scrollbar flex max-w-full items-center gap-1 overflow-x-auto pb-1">
          {links
            .filter((link) => !link.admin || profile?.role === "admin")
            .map((link) => {
              const Icon = link.icon;
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`flex h-10 items-center gap-2 rounded px-3 text-sm ${
                    active ? "border border-emerald-400/70 bg-emerald-500 text-black shadow-[0_0_16px_rgba(16,185,129,0.22)]" : "border border-transparent text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900"
                  }`}
                >
                  <Icon size={17} />
                  {link.label}
                  {link.href === "/mail" && pendingMailCount ? (
                    <span className="ml-1 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-black text-black">{pendingMailCount}</span>
                  ) : null}
                </Link>
              );
            })}
          {profile ? (
            <button
              onClick={signOut}
              className="ml-2 flex h-10 shrink-0 items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-200 hover:border-red-400 hover:bg-red-950/60"
            >
              <LogOut size={17} />
              Sign out
            </button>
          ) : (
            <Link href="/login" className="ml-2 shrink-0 rounded border border-amber-500/60 bg-amber-950/70 px-3 py-2 text-sm font-bold text-amber-100 hover:bg-amber-900">
              Login
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
