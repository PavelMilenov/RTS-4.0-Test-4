"use client";

import { FormEvent, useEffect, useState } from "react";
import { Crosshair, RotateCcw } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { CommandPanel, CommandShell, SectionHeader, TacticalButton } from "@/components/command";
import type { Tile, Unit } from "@/lib/types";

export default function ArtilleryPage() {
  const { token, profile, loading } = useAuth();
  const [units, setUnits] = useState<Unit[]>([]);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [draft, setDraft] = useState({ attacker_unit_id: "", target_tile_id: "", howitzer_class: "normal" });
  const [message, setMessage] = useState("");

  async function load() {
    if (loading) return;
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    const [unitPayload, tilePayload] = await Promise.all([
      fetch("/api/units", { headers }).then((res) => res.json()),
      fetch("/api/tiles", { headers }).then((res) => res.json())
    ]);
    setUnits(Array.isArray(unitPayload) ? unitPayload : []);
    setTiles(Array.isArray(tilePayload) ? tilePayload : []);
  }

  useEffect(() => {
    void load();
  }, [loading, token]);

  const artilleryUnits = units.filter((unit) => /spg|artillery/i.test(unit.kind));

  async function fire(event: FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/artillery", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(draft)
    });
    const payload = await response.json().catch(() => ({}));
    setMessage(response.ok ? `Strike resolved. Damage ${payload.damage ?? "?"}, affected units ${payload.affectedUnits ?? 0}.` : payload.error ?? "Strike failed.");
    await load();
  }

  async function resetReload() {
    const response = await fetch("/api/artillery", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action: "reload-reset" })
    });
    setMessage(response.ok ? "Reload timers reset by Pavel." : "Reload reset failed.");
  }

  return (
    <CommandShell>
      <main className="mx-auto grid max-w-6xl gap-5 lg:grid-cols-[420px_1fr]">
        <CommandPanel className="p-5">
          <SectionHeader eyebrow="fire mission" title="Artillery Command" />
          {profile?.role !== "admin" ? (
            <p className="mt-5 rounded border border-amber-500/50 bg-amber-950 p-3 text-sm text-amber-100">
              Artillery is owned by nations, but Pavel/admin resolves firing and damage application.
            </p>
          ) : (
          <form onSubmit={fire}>
            <label className="mt-5 block text-sm font-semibold text-zinc-300">Artillery unit</label>
            <select value={draft.attacker_unit_id} onChange={(event) => setDraft({ ...draft, attacker_unit_id: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required>
              <option value="">Select unit</option>
              {artilleryUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.kind}</option>)}
            </select>
            <label className="mt-4 block text-sm font-semibold text-zinc-300">Target tile</label>
            <select value={draft.target_tile_id} onChange={(event) => setDraft({ ...draft, target_tile_id: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required>
              <option value="">Select target</option>
              {tiles.map((tile) => <option key={tile.id} value={tile.id}>{tile.label}</option>)}
            </select>
            <label className="mt-4 block text-sm font-semibold text-zinc-300">Howitzer class</label>
            <select value={draft.howitzer_class} onChange={(event) => setDraft({ ...draft, howitzer_class: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="normal">Normal SPG</option>
              <option value="superheavy-mobile">Mobile superheavy</option>
              <option value="superheavy-fixed">Fixed superheavy</option>
            </select>
            {message ? <p className="mt-4 rounded border border-amber-500/50 bg-amber-950 p-3 text-sm text-amber-200">{message}</p> : null}
            <TacticalButton className="mt-5 w-full"><Crosshair size={17} /> Fire</TacticalButton>
            {profile?.role === "admin" ? (
              <button type="button" onClick={resetReload} className="mt-3 flex w-full items-center justify-center gap-2 rounded border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm font-bold text-zinc-100 hover:border-amber-400">
                <RotateCcw size={16} /> Admin Reload Reset
              </button>
            ) : null}
          </form>
          )}
        </CommandPanel>
        <CommandPanel className="p-5">
          <SectionHeader eyebrow="available batteries" title="Artillery Units" />
          <div className="mt-4 space-y-3">
            {artilleryUnits.map((unit) => (
              <article key={unit.id} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm">
                <p className="font-bold text-zinc-100">{unit.kind}</p>
                <p className="text-zinc-400">Strength {unit.strength} / Tile {unit.tile_id}</p>
              </article>
            ))}
            {!artilleryUnits.length ? <p className="text-sm text-zinc-400">No artillery units available.</p> : null}
          </div>
        </CommandPanel>
      </main>
    </CommandShell>
  );
}
