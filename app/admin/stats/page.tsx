"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, Save, Shield } from "lucide-react";
import type { Nation, TechTree } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { CommandPanel, CommandShell, SectionHeader, TacticalButton } from "@/components/command";
import { bonusResourceKeys, cleanResourceBonus, emptyCapitalBonusSets, parseCapitalBonusSets, type BonusResourceKey, type CapitalBonusSets, type ResourceBonus } from "@/lib/resource-bonuses";

type StatsRow = Record<string, unknown> & { nation_id: string; nations?: { name?: string } };
type BlankTemplate = {
  id?: string;
  name: string;
  strength: "weak" | "medium" | "strong";
  manpower: number;
  vehicle_composition: Record<string, number>;
  notes?: string;
};

const numericFields = ["bp", "rp", "gold", "fuel", "currency", "morale", "tungsten", "uranium", "industry", "money"] as const;

export default function StatsAdminPage() {
  const { token, loading } = useAuth();
  const [nations, setNations] = useState<Nation[]>([]);
  const [techTrees, setTechTrees] = useState<TechTree[]>([]);
  const [statsRows, setStatsRows] = useState<StatsRow[]>([]);
  const [draft, setDraft] = useState({
    nation_id: "",
    bp: 0,
    rp: 0,
    gold: 0,
    fuel: 0,
    currency: 0,
    morale: 0,
    tungsten: 0,
    uranium: 0,
    industry: 0,
    money: 0,
    capital_bonuses: emptyCapitalBonusSets() as CapitalBonusSets,
    raw_private_json: "{}"
  });
  const [ideologyDraft, setIdeologyDraft] = useState({ ideology: "", noPenalty: false });
  const [message, setMessage] = useState("");
  const [blankTemplates, setBlankTemplates] = useState<BlankTemplate[]>([]);
  const [blankMode, setBlankMode] = useState<"weak" | "medium" | "strong" | "random">("random");
  const [blankMessage, setBlankMessage] = useState("");
  const queryNationSelected = useRef(false);

  async function load() {
    if (loading) return;
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    const [nationPayload, statsPayload, blankPayload, techPayload] = await Promise.all([
      fetch("/api/nations", { headers }).then((res) => res.json()),
      fetch("/api/stats", { headers }).then((res) => res.json()),
      fetch("/api/blank-defense", { headers }).then((res) => res.json()).catch(() => null),
      fetch("/api/tech", { headers }).then((res) => res.json()).catch(() => null)
    ]);
    setNations(Array.isArray(nationPayload) ? nationPayload : []);
    setStatsRows(Array.isArray(statsPayload) ? statsPayload : []);
    setTechTrees(Array.isArray(techPayload?.trees) ? techPayload.trees : []);
    if (blankPayload) {
      setBlankTemplates(Array.isArray(blankPayload.templates) ? blankPayload.templates : []);
      setBlankMode(["weak", "medium", "strong", "random"].includes(blankPayload.mode) ? blankPayload.mode : "random");
    }
  }

  useEffect(() => {
    void load();
  }, [loading, token]);

  useEffect(() => {
    if (queryNationSelected.current || !statsRows.length || typeof window === "undefined") return;
    const nationId = new URLSearchParams(window.location.search).get("nation");
    if (!nationId || !statsRows.some((row) => row.nation_id === nationId)) return;
    queryNationSelected.current = true;
    selectNation(nationId);
  }, [statsRows]);

  const selectedStats = useMemo(
    () => statsRows.find((row) => row.nation_id === draft.nation_id) ?? null,
    [draft.nation_id, statsRows]
  );

  function selectNation(nationId: string) {
    const row = statsRows.find((item) => item.nation_id === nationId);
    const raw = row?.raw_private_json && typeof row.raw_private_json === "object" ? row.raw_private_json as Record<string, unknown> : {};
    const ideology = String(row?.ideology ?? raw.ideology ?? "");
    setDraft({
      nation_id: nationId,
      bp: Number(row?.bp ?? raw.bp ?? 0),
      rp: Number(row?.rp ?? raw.rp ?? 0),
      gold: Number(row?.gold ?? raw.gold ?? 0),
      fuel: Number(row?.fuel ?? raw.fuel ?? 0),
      currency: Number(row?.currency ?? row?.money ?? raw.currency ?? 0),
      morale: Number(row?.morale ?? raw.morale ?? 0),
      tungsten: Number(row?.tungsten ?? raw.tungsten ?? 0),
      uranium: Number(row?.uranium ?? raw.uranium ?? 0),
      industry: Number(row?.industry ?? raw.industry ?? 0),
      money: Number(row?.money ?? raw.money ?? 0),
      capital_bonuses: parseCapitalBonusSets(raw),
      raw_private_json: JSON.stringify(raw, null, 2)
    });
    setIdeologyDraft({ ideology, noPenalty: false });
  }

  function updateCapitalBonus(level: 1 | 2 | 3 | 4, resource: BonusResourceKey, amount: number) {
    setDraft((current) => ({
      ...current,
      capital_bonuses: {
        ...current.capital_bonuses,
        [level]: cleanResourceBonus({ ...current.capital_bonuses[level], [resource]: amount })
      }
    }));
  }

  function addCapitalBonusRow(level: 1 | 2 | 3 | 4) {
    const used = new Set(Object.keys(draft.capital_bonuses[level]));
    const next = bonusResourceKeys.find((key) => !used.has(key));
    if (!next) return;
    updateCapitalBonus(level, next, 1);
  }

  function removeCapitalBonusRow(level: 1 | 2 | 3 | 4, resource: BonusResourceKey) {
    setDraft((current) => {
      const next = { ...current.capital_bonuses[level] };
      delete next[resource];
      return {
        ...current,
        capital_bonuses: {
          ...current.capital_bonuses,
          [level]: cleanResourceBonus(next)
        }
      };
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    let raw: Record<string, unknown> = {};
    try {
      raw = JSON.parse(draft.raw_private_json || "{}");
    } catch {
      setMessage("Private JSON is invalid.");
      return;
    }
    raw.capital_bonuses = draft.capital_bonuses;
    raw.ideology_bonus = draft.capital_bonuses[1] ?? {};
    const response = await fetch("/api/stats", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ ...draft, raw_private_json: raw })
    });
    const payload = await response.json().catch(() => ({}));
    setMessage(response.ok ? "Stats saved privately." : payload.error ?? "Could not save stats.");
    if (response.ok) await load();
  }

  async function changeIdeology() {
    if (!draft.nation_id) {
      setMessage("Select a nation first.");
      return;
    }
    if (!ideologyDraft.ideology) {
      setMessage("Choose a valid ideology.");
      return;
    }
    const response = await fetch("/api/stats", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        action: "change-ideology",
        nation_id: draft.nation_id,
        ideology: ideologyDraft.ideology,
        no_penalty: ideologyDraft.noPenalty
      })
    });
    const payload = await response.json().catch(() => ({}));
    const refund = payload.refund && typeof payload.refund === "object"
      ? Object.entries(payload.refund as Record<string, number>).filter(([, amount]) => Number(amount) > 0).map(([key, amount]) => `${key.toUpperCase()} +${amount}`).join(" / ")
      : "";
    setMessage(response.ok ? `Ideology changed to ${payload.ideology ?? ideologyDraft.ideology}. Researched techs reset.${refund ? ` Refund: ${refund}.` : ""}` : payload.error ?? "Could not change ideology.");
    if (response.ok) {
      let nextRaw: Record<string, unknown> = {};
      try {
        nextRaw = JSON.parse(draft.raw_private_json || "{}") as Record<string, unknown>;
      } catch {
        nextRaw = {};
      }
      nextRaw.ideology = payload.ideology ?? ideologyDraft.ideology;
      nextRaw.ideology_bonus = {};
      nextRaw.capital_bonuses = emptyCapitalBonusSets();
      setDraft((current) => ({ ...current, raw_private_json: JSON.stringify(nextRaw, null, 2) }));
      setIdeologyDraft((current) => ({ ...current, ideology: String(payload.ideology ?? current.ideology) }));
      await load();
    }
  }

  function updateBlankTemplate(index: number, patch: Partial<BlankTemplate>) {
    setBlankTemplates((current) => current.map((template, itemIndex) => itemIndex === index ? { ...template, ...patch } : template));
  }

  function parseComposition(text: string) {
    return Object.fromEntries(
      text
        .split(/\n|,/)
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((chunk) => {
          const match = chunk.match(/^(\d+)\s*x?\s+(.+)$/i) ?? chunk.match(/^(.+?):\s*(\d+)$/);
          if (!match) return [chunk, 1];
          return Number.isFinite(Number(match[1])) ? [match[2].trim(), Number(match[1])] : [match[1].trim(), Number(match[2])];
        })
        .filter(([, count]) => Number(count) > 0)
    ) as Record<string, number>;
  }

  function compositionText(composition: Record<string, number>) {
    return Object.entries(composition ?? {}).map(([name, count]) => `${count}x ${name}`).join("\n");
  }

  async function saveBlankDefense() {
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    const response = await fetch("/api/blank-defense", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers ?? {}) },
      body: JSON.stringify({ action: "save-templates", templates: blankTemplates, mode: blankMode })
    });
    const payload = await response.json().catch(() => ({}));
    setBlankMessage(response.ok ? "Blank defender pool saved." : payload.error ?? "Could not save blank defender pool.");
    if (response.ok) await load();
  }

  async function regenerateBlankDefenders() {
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    const response = await fetch("/api/blank-defense", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers ?? {}) },
      body: JSON.stringify({ action: "regenerate", mode: blankMode })
    });
    const payload = await response.json().catch(() => ({}));
    setBlankMessage(response.ok ? `Blank defenders regenerated. Created ${payload.created ?? 0}.` : payload.error ?? "Could not regenerate blank defenders.");
    if (response.ok) await load();
  }

  return (
    <CommandShell>
      <main className="mx-auto max-w-6xl">
        <CommandPanel className="p-5">
          <form onSubmit={save}>
            <SectionHeader eyebrow="pavel only" title="Private Nation Stats" />
            <label className="mt-5 block text-sm font-semibold text-zinc-300">Nation</label>
            <select value={draft.nation_id} onChange={(event) => selectNation(event.target.value)} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required>
              <option value="">Select nation</option>
              {nations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
            </select>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {numericFields.map((key) => (
                <label key={key} className="text-sm font-semibold capitalize text-zinc-300">
                  {key}
                  <input type="number" min={key === "morale" ? undefined : 0} step="0.5" value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: Number(event.target.value) })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" />
                </label>
              ))}
            </div>
            <label className="mt-4 block text-sm font-semibold text-zinc-300">Raw private JSON, vehicles, notes</label>
            <textarea value={draft.raw_private_json} onChange={(event) => setDraft({ ...draft, raw_private_json: event.target.value })} className="mt-1 h-72 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100" placeholder='{"tank_models":{"T-34":{"count":20,"class":"medium","speed_kph":50,"fuel_per_second":0.02}}}' />
            <div className="mt-4 rounded border border-cyan-500/40 bg-cyan-950/20 p-3">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.18em] text-cyan-300">Capital / Ideology Bonus</p>
                <p className="mt-1 text-xs text-zinc-400">Recurring per-session resources. A Capital Level III applies Level I, II, and III bonuses; Level IV applies all four.</p>
              </div>
              <div className="mt-3 grid gap-3 xl:grid-cols-2">
                {([1, 2, 3, 4] as const).map((level) => (
                  <div key={level} className="rounded border border-zinc-700 bg-black/30 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-black uppercase tracking-wide text-cyan-200">Capital Level {["I", "II", "III", "IV"][level - 1]} Bonus</p>
                      <button type="button" onClick={() => addCapitalBonusRow(level)} className="rounded border border-cyan-400/70 bg-cyan-500 px-2 py-1 text-xs font-black uppercase text-black">
                        Add resource
                      </button>
                    </div>
                    <div className="mt-3 space-y-2">
                      {(Object.entries(draft.capital_bonuses[level]) as Array<[BonusResourceKey, number]>).map(([resource, amount]) => (
                        <div key={resource} className="grid gap-2 rounded border border-zinc-800 bg-zinc-950/80 p-2 sm:grid-cols-[1fr_120px_auto] sm:items-center">
                          <select
                            value={resource}
                            onChange={(event) => {
                              const nextResource = event.target.value as BonusResourceKey;
                              setDraft((current) => {
                                const next = { ...current.capital_bonuses[level] };
                                delete next[resource];
                                next[nextResource] = amount;
                                return {
                                  ...current,
                                  capital_bonuses: {
                                    ...current.capital_bonuses,
                                    [level]: cleanResourceBonus(next)
                                  }
                                };
                              });
                            }}
                            className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                          >
                            {bonusResourceKeys.map((key) => (
                              <option key={key} value={key} disabled={key !== resource && Object.prototype.hasOwnProperty.call(draft.capital_bonuses[level], key)}>
                                {key.toUpperCase()}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            step="0.5"
                            value={amount}
                            onChange={(event) => updateCapitalBonus(level, resource, Number(event.target.value))}
                            className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                          />
                          <button type="button" onClick={() => removeCapitalBonusRow(level, resource)} className="rounded border border-red-500/60 bg-red-950 px-3 py-2 text-xs font-black uppercase text-red-100">
                            Remove
                          </button>
                        </div>
                      ))}
                      {!Object.keys(draft.capital_bonuses[level]).length ? <p className="rounded border border-zinc-800 bg-black/20 px-3 py-2 text-xs text-zinc-500">No Level {["I", "II", "III", "IV"][level - 1]} bonus assigned.</p> : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-4 rounded border border-amber-500/40 bg-amber-950/20 p-3">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-300">Ideology Change</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                <label className="text-sm font-semibold text-zinc-300">
                  New ideology
                  <select value={ideologyDraft.ideology} onChange={(event) => setIdeologyDraft((current) => ({ ...current, ideology: event.target.value }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                    <option value="">Select ideology</option>
                    {techTrees.map((tree) => <option key={tree.id} value={tree.id}>{tree.name}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-2 rounded border border-zinc-700 bg-black/30 px-3 py-2 text-sm font-bold text-zinc-200">
                  <input type="checkbox" checked={ideologyDraft.noPenalty} onChange={(event) => setIdeologyDraft((current) => ({ ...current, noPenalty: event.target.checked }))} />
                  No Penalty
                </label>
                <button type="button" onClick={changeIdeology} className="rounded border border-amber-400/70 bg-amber-500 px-3 py-2 text-sm font-black uppercase text-black">
                  Change Ideology
                </button>
              </div>
              <p className="mt-2 text-xs text-zinc-400">Changing ideology resets researched techs and refunds spent research resources at 50%, or 100% with No Penalty.</p>
            </div>
            <TacticalButton className="mt-5">
              <Save size={17} /> Save stats
            </TacticalButton>
            {message ? <p className="mt-3 rounded border border-emerald-500/40 bg-emerald-950 px-3 py-2 text-sm text-emerald-300">{message}</p> : null}
          </form>
        </CommandPanel>
        <CommandPanel className="mt-5 p-5">
          <SectionHeader eyebrow="neutral defense" title="Blank Tile Defense Pool" />
          <p className="mt-3 text-sm text-zinc-400">
            Blank tiles do not require war declarations. Pavel controls the neutral defender pool, and blank-owned tiles can receive one random defender from this pool.
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="text-sm font-semibold text-zinc-300">
              Defender strength mode
              <select value={blankMode} onChange={(event) => setBlankMode(event.target.value as typeof blankMode)} className="mt-1 block rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                <option value="random">Random</option>
                <option value="weak">Weak</option>
                <option value="medium">Medium</option>
                <option value="strong">Strong</option>
              </select>
            </label>
            <TacticalButton type="button" onClick={() => setBlankTemplates((current) => [...current, { name: "Neutral Defender", strength: "medium", manpower: 40, vehicle_composition: { "Neutral Militia": 16 } }])} variant="ghost">
              <Shield size={17} /> Add template
            </TacticalButton>
            <TacticalButton type="button" onClick={saveBlankDefense}>
              <Save size={17} /> Save pool
            </TacticalButton>
            <TacticalButton type="button" onClick={regenerateBlankDefenders} variant="amber">
              <RefreshCw size={17} /> Regenerate blank defenders
            </TacticalButton>
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {blankTemplates.map((template, index) => (
              <div key={template.id ?? index} className="rounded border border-zinc-700 bg-zinc-950 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-semibold text-zinc-300">
                    Template name
                    <input value={template.name} onChange={(event) => updateBlankTemplate(index, { name: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100" />
                  </label>
                  <label className="text-sm font-semibold text-zinc-300">
                    Strength
                    <select value={template.strength} onChange={(event) => updateBlankTemplate(index, { strength: event.target.value as BlankTemplate["strength"] })} className="mt-1 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100">
                      <option value="weak">Weak</option>
                      <option value="medium">Medium</option>
                      <option value="strong">Strong</option>
                    </select>
                  </label>
                  <label className="text-sm font-semibold text-zinc-300">
                    Morale/manpower
                    <input type="number" min={1} value={template.manpower} onChange={(event) => updateBlankTemplate(index, { manpower: Number(event.target.value) })} className="mt-1 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100" />
                  </label>
                  <button type="button" onClick={() => setBlankTemplates((current) => current.filter((_, itemIndex) => itemIndex !== index))} className="self-end rounded border border-red-500/60 bg-red-950 px-3 py-2 text-sm font-bold text-red-100">
                    Remove template
                  </button>
                </div>
                <label className="mt-3 block text-sm font-semibold text-zinc-300">
                  Division composition
                  <textarea value={compositionText(template.vehicle_composition)} onChange={(event) => updateBlankTemplate(index, { vehicle_composition: parseComposition(event.target.value) })} className="mt-1 h-28 w-full rounded border border-zinc-700 bg-black px-3 py-2 font-mono text-sm text-zinc-100" placeholder={"16x Neutral Militia\n2x Field Gun"} />
                </label>
                <label className="mt-3 block text-sm font-semibold text-zinc-300">
                  Notes
                  <textarea value={template.notes ?? ""} onChange={(event) => updateBlankTemplate(index, { notes: event.target.value })} className="mt-1 h-20 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-sm text-zinc-100" />
                </label>
              </div>
            ))}
          </div>
          {blankMessage ? <p className="mt-3 rounded border border-amber-500/40 bg-amber-950 px-3 py-2 text-sm text-amber-200">{blankMessage}</p> : null}
        </CommandPanel>
        <CommandPanel className="mt-5 p-5">
          <h2 className="font-black text-amber-300">Selected Nation Preview</h2>
          {selectedStats ? (
            <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap rounded border border-zinc-800 bg-black/30 p-3 text-xs text-zinc-200">{JSON.stringify(selectedStats, null, 2)}</pre>
          ) : (
            <p className="mt-2 text-sm text-zinc-400">Choose a nation to edit resources and private inventory.</p>
          )}
        </CommandPanel>
      </main>
    </CommandShell>
  );
}
