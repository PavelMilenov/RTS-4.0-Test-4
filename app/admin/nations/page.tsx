"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { Save } from "lucide-react";
import { starterNations } from "@/lib/nations";
import type { Nation } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { CommandPanel, CommandShell, SectionHeader, TacticalButton, StatusBadge } from "@/components/command";

export default function NationsAdminPage() {
  const { token } = useAuth();
  const [nations, setNations] = useState<Nation[]>([]);
  const [draft, setDraft] = useState({ id: "", name: "", color: "#083F7F", description: "" });
  const [message, setMessage] = useState("");

  async function load() {
    const response = await fetch("/api/nations", {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined
    });
    const data = await response.json();
    setNations(Array.isArray(data) ? data : []);
  }

  useEffect(() => {
    void load();
  }, [token]);

  const duplicateColors = useMemo(() => {
    const counts = nations.reduce<Record<string, number>>((acc, nation) => {
      const color = nation.color.toUpperCase();
      acc[color] = (acc[color] ?? 0) + 1;
      return acc;
    }, {});
    return Object.entries(counts).filter(([, count]) => count > 1).map(([color]) => color);
  }, [nations]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/nations", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(draft.id ? draft : { name: draft.name, color: draft.color, description: draft.description })
    });
    setMessage(response.ok ? "Nation saved." : "Could not save nation.");
    await load();
  }

  return (
    <CommandShell>
      <main className="mx-auto grid max-w-7xl gap-6 lg:grid-cols-[380px_1fr]">
        <CommandPanel className="p-5">
          <form onSubmit={save}>
            <SectionHeader eyebrow="pavel console" title="Nation Colors" />
            <label className="mt-5 block text-sm font-semibold text-zinc-300">Name</label>
            <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required />
            <label className="mt-4 block text-sm font-semibold text-zinc-300">Map color</label>
            <div className="mt-1 flex gap-2">
              <input type="color" value={draft.color} onChange={(event) => setDraft({ ...draft, color: event.target.value })} className="h-10 w-14 rounded border border-zinc-700 bg-zinc-950" />
              <input value={draft.color} onChange={(event) => setDraft({ ...draft, color: event.target.value })} className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required />
            </div>
            <label className="mt-4 block text-sm font-semibold text-zinc-300">Description</label>
            <textarea value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} className="mt-1 h-28 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" />
            <TacticalButton className="mt-5">
              <Save size={17} /> Save nation
            </TacticalButton>
            {message ? <p className="mt-3 text-sm text-emerald-300">{message}</p> : null}
          </form>
        </CommandPanel>

        <section>
          <SectionHeader eyebrow="map legend" title="Current Nations">
            {duplicateColors.length ? <StatusBadge tone="warn">duplicate color warning</StatusBadge> : <StatusBadge tone="ok">distinct palette</StatusBadge>}
          </SectionHeader>
          {duplicateColors.length ? <p className="mt-3 rounded border border-amber-500/60 bg-amber-950 p-3 text-sm text-amber-200">Duplicate colors: {duplicateColors.join(", ")}</p> : null}
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {nations.map((nation) => (
              <button
                key={nation.id}
                onClick={() => setDraft({ id: nation.id, name: nation.name, color: nation.color, description: nation.description ?? "" })}
                className="flex items-center gap-3 rounded border border-zinc-700 bg-zinc-950 p-3 text-left shadow hover:border-emerald-400 hover:bg-zinc-900"
              >
                <span className="h-9 w-9 rounded border border-zinc-600 shadow-[0_0_18px_rgba(255,255,255,0.12)]" style={{ backgroundColor: nation.color }} />
                <span>
                  <span className="block font-semibold text-zinc-100">{nation.name}</span>
                  <span className="text-xs text-zinc-400">{nation.color}</span>
                </span>
              </button>
            ))}
          </div>
          <h2 className="mt-8 text-lg font-bold text-zinc-100">Starter palette</h2>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {starterNations.map((nation) => (
              <div key={nation.name} className="flex items-center gap-2 rounded border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-300">
                <span className="h-5 w-5 rounded border border-zinc-600" style={{ backgroundColor: nation.color }} />
                {nation.name} <span className="text-zinc-400">{nation.color}</span>
              </div>
            ))}
          </div>
        </section>
      </main>
    </CommandShell>
  );
}
