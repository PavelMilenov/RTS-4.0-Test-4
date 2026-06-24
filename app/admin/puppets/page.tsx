"use client";

import { useEffect, useState } from "react";
import { Link2 } from "lucide-react";
import type { Nation } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { CommandPanel, CommandShell, SectionHeader, StatusBadge, TacticalButton } from "@/components/command";

type PuppetRow = {
  id: string;
  puppeteer_nation_id: string;
  puppet_nation_id: string;
  active: boolean;
  notes?: string;
  puppeteer?: Nation | null;
  puppet?: Nation | null;
};

export default function PuppetsPage() {
  const { token } = useAuth();
  const [nations, setNations] = useState<Nation[]>([]);
  const [relations, setRelations] = useState<PuppetRow[]>([]);
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState({ puppeteer_nation_id: "", puppet_nation_id: "", active: true, notes: "", publicAnnouncement: false });
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

  async function load() {
    const [nationData, puppetData] = await Promise.all([
      fetch("/api/nations", { headers }).then((res) => res.json()),
      fetch("/api/puppets", { headers }).then((res) => res.json())
    ]);
    setNations(Array.isArray(nationData) ? nationData : []);
    setRelations(Array.isArray(puppetData) ? puppetData : []);
  }

  useEffect(() => {
    void load();
  }, [token]);

  async function save() {
    const response = await fetch("/api/puppets", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers ?? {}) },
      body: JSON.stringify(draft)
    });
    const payload = await response.json().catch(() => ({}));
    setMessage(response.ok ? "Puppet relation saved." : payload.error ?? "Could not save puppet relation.");
    await load();
  }

  return (
    <CommandShell>
      <main className="mx-auto max-w-6xl">
        <SectionHeader eyebrow="pavel console" title="Puppet System">
          <StatusBadge tone="warn">private permissions</StatusBadge>
        </SectionHeader>
        {message ? <p className="mt-4 rounded border border-emerald-500/40 bg-emerald-950 p-3 text-sm text-emerald-200">{message}</p> : null}
        <CommandPanel className="mt-5 p-5">
          <h2 className="flex items-center gap-2 text-xl font-black"><Link2 size={20} className="text-amber-300" /> Assign Puppet Access</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <select value={draft.puppeteer_nation_id} onChange={(event) => setDraft({ ...draft, puppeteer_nation_id: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="">Puppeteer nation</option>
              {nations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
            </select>
            <select value={draft.puppet_nation_id} onChange={(event) => setDraft({ ...draft, puppet_nation_id: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="">Puppet nation</option>
              {nations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
            </select>
          </div>
          <textarea value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} className="mt-3 h-24 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Private Pavel notes" />
          <div className="mt-3 flex flex-wrap gap-3">
            <label className="flex items-center gap-2 text-sm text-zinc-200"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /> Active</label>
            <label className="flex items-center gap-2 text-sm text-zinc-200"><input type="checkbox" checked={draft.publicAnnouncement} onChange={(event) => setDraft({ ...draft, publicAnnouncement: event.target.checked })} /> Public global event</label>
          </div>
          <TacticalButton onClick={save} className="mt-4">Save Puppet Relation</TacticalButton>
        </CommandPanel>

        <div className="mt-5 grid gap-3">
          {relations.map((row) => (
            <CommandPanel key={row.id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-black text-zinc-100">{row.puppeteer?.name ?? row.puppeteer_nation_id} controls {row.puppet?.name ?? row.puppet_nation_id}</p>
                  <p className="mt-1 text-sm text-zinc-400">{row.notes || "No notes"}</p>
                </div>
                <StatusBadge tone={row.active ? "ok" : "neutral"}>{row.active ? "active" : "inactive"}</StatusBadge>
              </div>
            </CommandPanel>
          ))}
          {!relations.length ? <CommandPanel className="p-5 text-sm text-zinc-400">No puppet relations yet.</CommandPanel> : null}
        </div>
      </main>
    </CommandShell>
  );
}
