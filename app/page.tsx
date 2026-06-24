import Link from "next/link";
import { ArrowRight, Map, Shield, Swords } from "lucide-react";
import { CommandPanel, CommandShell } from "@/components/command";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <CommandShell>
    <div className="mx-auto grid max-w-7xl gap-8 lg:grid-cols-[1fr_360px]">
      <section className="flex flex-col justify-center">
        <p className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-amber-400">Playable MVP</p>
        <h1 className="max-w-3xl text-5xl font-black leading-tight text-zinc-100 md:text-7xl">
          RTS Command
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-8 text-zinc-400">
          A browser strategy prototype focused on the map editor: nations, clickable territories,
          neighbor links, unit movement, fuel costs, active battles, politics, and global events.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/map" className="flex items-center gap-2 rounded border border-emerald-400/60 bg-emerald-500 px-5 py-3 font-semibold text-black hover:bg-emerald-300">
            Open map <ArrowRight size={18} />
          </Link>
          <Link href="/admin" className="flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-5 py-3 font-semibold text-zinc-100 hover:border-amber-400">
            Admin dashboard
          </Link>
        </div>
      </section>
      <CommandPanel className="self-center p-5">
        {[
          { icon: Map, title: "Map editor", body: "Place nodes, edit ownership, add icons, connect neighbors." },
          { icon: Swords, title: "Battle lock", body: "Enemy units meeting on a tile create an admin-resolved battle." },
          { icon: Shield, title: "Roles", body: "Pavel administers; nation accounts play without direct stat edits." }
        ].map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.title} className="flex gap-3 border-b border-zinc-700 py-4 last:border-0">
              <Icon className="mt-1 text-emerald-400" size={22} />
              <div>
                <h2 className="font-bold text-zinc-100">{item.title}</h2>
                <p className="text-sm leading-6 text-zinc-400">{item.body}</p>
              </div>
            </div>
          );
        })}
      </CommandPanel>
    </div>
    </CommandShell>
  );
}
