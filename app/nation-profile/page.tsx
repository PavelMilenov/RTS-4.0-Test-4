"use client";

import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import { Flag, Plus, Save, Search, UserRound } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { CommandPanel, CommandShell, LoadingSpinner, SectionHeader, TacticalButton } from "@/components/command";

type PublicNation = {
  id: string;
  name: string;
  color: string;
  ideology?: string;
  player_name?: string;
  canonical_leader?: string;
  flag_url?: string;
  lore?: string;
  relations?: {
    allyNationIds?: string[];
    warNationIds?: string[];
  };
};

type GeneralBonus = {
  id?: string;
  type: "speed_kph" | "view_range_pixels" | "fuel_consumption" | "production_price" | "ship_hp" | "ship_damage";
  target: "ground_all" | "ships_all" | "specific_model";
  value: number;
  modelName?: string | null;
  resource?: string | null;
};

type GeneralTemplate = {
  id: string;
  name: string;
  description: string;
  cost_currency: number;
  max_divisions: number;
  bonuses: GeneralBonus[];
};

type GeneralInstance = {
  id: string;
  template_id: string;
  template_name: string;
  name: string;
  portrait_url: string;
  assigned_unit_ids: string[];
};

type GeneralUnit = {
  id: string;
  kind: string;
  total: number;
  vehicle_composition?: Record<string, number>;
};

type GeneralsData = {
  nation_id: string;
  templates: GeneralTemplate[];
  generals: GeneralInstance[];
  units: GeneralUnit[];
  currency: number;
};

const emptyGeneralsData: GeneralsData = { nation_id: "", templates: [], generals: [], units: [], currency: 0 };

const generalBonusTypes = [
  { value: "speed_kph", label: "Speed (kph)" },
  { value: "view_range_pixels", label: "View Range (pixels)" },
  { value: "fuel_consumption", label: "Fuel Consumption" },
  { value: "ship_hp", label: "Ship HP" },
  { value: "ship_damage", label: "Ship Damage" }
] as const;

function relationToViewer(nation: PublicNation, viewerNationId: string | null | undefined) {
  if (!viewerNationId) return "Public";
  if (nation.id === viewerNationId) return "Your nation";
  if (nation.relations?.allyNationIds?.includes(viewerNationId)) return "Allied";
  if (nation.relations?.warNationIds?.includes(viewerNationId)) return "At war";
  return "Neutral";
}

function FlagPreview({ nation }: { nation: PublicNation }) {
  return nation.flag_url ? (
    <img src={nation.flag_url} alt={`${nation.name} flag`} className="h-14 w-20 rounded border border-zinc-700 object-cover" />
  ) : (
    <div className="flex h-14 w-20 items-center justify-center rounded border border-zinc-700 bg-zinc-950 text-zinc-500">
      <Flag size={22} />
    </div>
  );
}

function PortraitPreview({ src, name }: { src?: string; name: string }) {
  return src ? (
    <img src={src} alt={`${name} portrait`} className="h-16 w-16 rounded border border-zinc-700 object-cover" />
  ) : (
    <div className="flex h-16 w-16 items-center justify-center rounded border border-zinc-700 bg-zinc-950 text-zinc-500">
      <UserRound size={26} />
    </div>
  );
}

function bonusSummary(bonuses: GeneralBonus[]) {
  if (!bonuses.length) return "No bonuses assigned.";
  return bonuses.map((bonus) => {
    const label = generalBonusTypes.find((type) => type.value === bonus.type)?.label ?? bonus.type;
    const target = bonus.target === "ground_all" ? "ground units" : bonus.target === "ships_all" ? "ships" : bonus.modelName || "specific model";
    return `${label}: ${bonus.value > 0 ? "+" : ""}${bonus.value} (${target})`;
  }).join(" / ");
}

export default function NationProfilePage() {
  const { token, profile, loading: authLoading } = useAuth();
  const [nations, setNations] = useState<PublicNation[]>([]);
  const [selectedNationId, setSelectedNationId] = useState("");
  const [leader, setLeader] = useState("");
  const [flagUrl, setFlagUrl] = useState("");
  const [lore, setLore] = useState("");
  const [query, setQuery] = useState("");
  const [generalsData, setGeneralsData] = useState<GeneralsData>(emptyGeneralsData);
  const [generalTemplateDraft, setGeneralTemplateDraft] = useState({
    name: "",
    description: "",
    cost_currency: 0,
    bonuses: [] as GeneralBonus[]
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function load() {
    if (authLoading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/nations", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not load nations.");
      const rows = Array.isArray(data) ? data : [];
      setNations(rows);
      const editableId = profile?.role === "admin"
        ? selectedNationId || profile?.nation_id || rows[0]?.id || ""
        : profile?.nation_id || "";
      setSelectedNationId(editableId);
      const selected = rows.find((nation) => nation.id === editableId);
      setLeader(selected?.canonical_leader ?? "");
      setFlagUrl(selected?.flag_url ?? "");
      setLore(selected?.lore ?? "");
      if (editableId) await loadGenerals(editableId);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load nations.");
    } finally {
      setLoading(false);
    }
  }

  async function loadGenerals(nationId = selectedNationId) {
    if (!nationId) {
      setGeneralsData(emptyGeneralsData);
      return;
    }
    const response = await fetch(`/api/generals?nation_id=${encodeURIComponent(nationId)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "Could not load generals.");
    setGeneralsData(data);
  }

  useEffect(() => {
    void load();
  }, [authLoading, token, profile?.nation_id, profile?.role]);

  const selectedNation = nations.find((nation) => nation.id === selectedNationId) ?? null;
  const filteredNations = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return nations
      .filter((nation) => !needle || [nation.name, nation.player_name, nation.canonical_leader, nation.ideology].some((value) => String(value ?? "").toLowerCase().includes(needle)))
      .slice(0, 80);
  }, [nations, query]);

  function chooseNation(id: string) {
    setSelectedNationId(id);
    const nation = nations.find((item) => item.id === id);
    setLeader(nation?.canonical_leader ?? "");
    setFlagUrl(nation?.flag_url ?? "");
    setLore(nation?.lore ?? "");
    setMessage("");
    setError("");
    void loadGenerals(id).catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Could not load generals."));
  }

  async function handleFlagUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Flag upload must be an image.");
      return;
    }
    if (file.size > 750_000) {
      setError("Flag image is too large. Use an image under 750 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setFlagUrl(String(reader.result ?? ""));
    reader.onerror = () => setError("Could not read flag image.");
    reader.readAsDataURL(file);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/nations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          nation_id: selectedNationId,
          canonical_leader: leader,
          flag_url: flagUrl,
          lore
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not save nation profile.");
      setMessage("Nation profile saved.");
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save nation profile.");
    } finally {
      setSaving(false);
    }
  }

  async function postGeneralAction(body: Record<string, unknown>) {
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/generals", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ nation_id: selectedNationId, ...body })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "General action failed.");
      setGeneralsData(data);
      setMessage("Generals updated.");
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "General action failed.");
    } finally {
      setSaving(false);
    }
  }

  async function handlePortraitUpload(generalId: string, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Portrait upload must be an image.");
      return;
    }
    if (file.size > 750_000) {
      setError("Portrait image is too large. Use an image under 750 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => void postGeneralAction({ action: "update-general", general_id: generalId, portrait_url: String(reader.result ?? "") });
    reader.onerror = () => setError("Could not read portrait image.");
    reader.readAsDataURL(file);
  }

  function addTemplateBonus() {
    setGeneralTemplateDraft((current) => ({
      ...current,
      bonuses: [...current.bonuses, { id: crypto.randomUUID(), type: "speed_kph", target: "ground_all", value: 1 }]
    }));
  }

  function updateTemplateBonus(index: number, patch: Partial<GeneralBonus>) {
    setGeneralTemplateDraft((current) => ({
      ...current,
      bonuses: current.bonuses.map((bonus, itemIndex) => itemIndex === index ? { ...bonus, ...patch } : bonus)
    }));
  }

  function assignedGeneralForUnit(unitId: string) {
    return generalsData.generals.find((general) => general.assigned_unit_ids.includes(unitId));
  }

  return (
    <CommandShell>
      <SectionHeader eyebrow="political bureau" title="Nation Profile" />
      {loading ? <CommandPanel className="mt-5 p-5"><LoadingSpinner /> Loading nation profiles...</CommandPanel> : null}
      {error ? <p className="mt-4 rounded border border-red-500/60 bg-red-950 px-3 py-2 text-sm text-red-100">{error}</p> : null}
      {message ? <p className="mt-4 rounded border border-emerald-500/60 bg-emerald-950 px-3 py-2 text-sm text-emerald-100">{message}</p> : null}
      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <CommandPanel className="p-5">
          <h2 className="text-lg font-black text-zinc-100">Public Profile</h2>
          <p className="mt-1 text-sm text-zinc-400">Only public political information is shown to other players.</p>
          {profile?.role === "admin" ? (
            <label className="mt-4 block text-sm font-semibold text-zinc-300">
              Nation
              <select value={selectedNationId} onChange={(event) => chooseNation(event.target.value)} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                {nations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
              </select>
            </label>
          ) : null}
          <form onSubmit={submit} className="mt-4 space-y-4">
            <div className="flex items-center gap-4">
              <FlagPreview nation={{ id: selectedNationId, name: selectedNation?.name ?? "Nation", color: selectedNation?.color ?? "#64748b", flag_url: flagUrl }} />
              <div className="min-w-0">
                <p className="font-black text-zinc-100">{selectedNation?.name ?? "No nation selected"}</p>
                <p className="text-xs text-zinc-500">{selectedNation?.ideology ? `Ideology: ${selectedNation.ideology}` : "Ideology not assigned"}</p>
              </div>
            </div>
            <label className="block text-sm font-semibold text-zinc-300">
              Canonical Leader
              <input value={leader} onChange={(event) => setLeader(event.target.value)} maxLength={120} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Leader name" />
            </label>
            <label className="block text-sm font-semibold text-zinc-300">
              Custom Flag URL
              <input value={flagUrl} onChange={(event) => setFlagUrl(event.target.value)} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="https://... or uploaded image data" />
            </label>
            <label className="block text-sm font-semibold text-zinc-300">
              Upload Flag
              <input type="file" accept="image/*" onChange={handleFlagUpload} className="mt-1 block w-full text-sm text-zinc-300 file:mr-3 file:rounded file:border-0 file:bg-emerald-500 file:px-3 file:py-2 file:font-bold file:text-black" />
            </label>
            <label className="block text-sm font-semibold text-zinc-300">
              Lore / Nation Description
              <textarea value={lore} onChange={(event) => setLore(event.target.value)} maxLength={4000} rows={8} className="mt-1 w-full resize-y rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Public lore, diplomatic posture, political flavor..." />
            </label>
            <TacticalButton type="submit" busy={saving} disabled={!selectedNationId}>
              <Save size={17} /> Save Profile
            </TacticalButton>
          </form>
        </CommandPanel>
        <CommandPanel className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-black text-zinc-100">Nation List</h2>
            <label className="flex min-w-[240px] items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-300">
              <Search size={16} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent outline-none" placeholder="Search nations..." />
            </label>
          </div>
          <div className="mt-4 grid gap-3">
            {filteredNations.map((nation) => (
              <article key={nation.id} className="rounded border border-zinc-800 bg-zinc-950 p-3">
                <div className="flex items-start gap-3">
                  <FlagPreview nation={nation} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-black text-zinc-100">{nation.name}</h3>
                      <span className="rounded border border-zinc-700 px-2 py-0.5 text-[11px] font-bold uppercase text-zinc-400">{relationToViewer(nation, profile?.nation_id)}</span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">Leader: {nation.canonical_leader || "Unlisted"}</p>
                    <p className="text-xs text-zinc-400">Player: {nation.player_name || "Unassigned"} / Ideology: {nation.ideology || "Unknown"}</p>
                    {nation.lore ? <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm leading-6 text-zinc-300">{nation.lore}</p> : null}
                  </div>
                </div>
              </article>
            ))}
            {!filteredNations.length ? <p className="text-sm text-zinc-500">No nations match that search.</p> : null}
          </div>
        </CommandPanel>
      </div>
      <CommandPanel className="mt-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-zinc-100">Generals</h2>
            <p className="mt-1 text-sm text-zinc-400">Assign divisions to a general to receive that general&apos;s bonuses. Each general can command up to 32 divisions.</p>
          </div>
          <p className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-300">Currency: <b className="text-zinc-100">{Number(generalsData.currency ?? 0).toLocaleString()}</b></p>
        </div>
        {profile?.role === "admin" ? (
          <div className="mt-4 rounded border border-amber-500/40 bg-amber-950/10 p-4">
            <p className="text-sm font-black uppercase tracking-[0.18em] text-amber-300">Admin Grant General Template</p>
            <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_130px]">
              <input value={generalTemplateDraft.name} onChange={(event) => setGeneralTemplateDraft((current) => ({ ...current, name: event.target.value }))} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Template/type name" />
              <input type="number" min={0} value={generalTemplateDraft.cost_currency} onChange={(event) => setGeneralTemplateDraft((current) => ({ ...current, cost_currency: Number(event.target.value) || 0 }))} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Currency cost" />
            </div>
            <textarea value={generalTemplateDraft.description} onChange={(event) => setGeneralTemplateDraft((current) => ({ ...current, description: event.target.value }))} rows={3} className="mt-3 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Template description" />
            <div className="mt-3 space-y-2">
              {generalTemplateDraft.bonuses.map((bonus, index) => (
                <div key={bonus.id ?? index} className="grid gap-2 rounded border border-zinc-700 bg-black/30 p-2 lg:grid-cols-[1fr_1fr_110px_auto]">
                  <select value={bonus.type} onChange={(event) => updateTemplateBonus(index, { type: event.target.value as GeneralBonus["type"] })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                    {generalBonusTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                  </select>
                  <select value={bonus.target} onChange={(event) => updateTemplateBonus(index, { target: event.target.value as GeneralBonus["target"] })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                    <option value="ground_all">All ground units</option>
                    <option value="ships_all">All ships</option>
                    <option value="specific_model">Specific model/type</option>
                  </select>
                  <input type="number" step="0.1" value={bonus.value} onChange={(event) => updateTemplateBonus(index, { value: Number(event.target.value) || 0 })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100" />
                  <button type="button" onClick={() => setGeneralTemplateDraft((current) => ({ ...current, bonuses: current.bonuses.filter((_, itemIndex) => itemIndex !== index) }))} className="rounded border border-red-500/60 px-3 py-2 text-xs font-bold text-red-200">Remove</button>
                  {bonus.target === "specific_model" ? (
                    <input value={bonus.modelName ?? ""} onChange={(event) => updateTemplateBonus(index, { modelName: event.target.value || null })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100 lg:col-span-4" placeholder="Specific vehicle/model name" />
                  ) : null}
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={addTemplateBonus} className="rounded border border-sky-500/70 bg-sky-950 px-3 py-2 text-xs font-bold text-sky-100"><Plus size={14} className="inline" /> Add Bonus</button>
              <TacticalButton
                type="button"
                variant="amber"
                busy={saving}
                disabled={!selectedNationId || !generalTemplateDraft.name.trim()}
                onClick={() => void postGeneralAction({
                  action: "grant-template",
                  template: {
                    ...generalTemplateDraft,
                    max_divisions: 32,
                    bonuses: generalTemplateDraft.bonuses
                  }
                })}
              >
                Grant Template
              </TacticalButton>
            </div>
          </div>
        ) : null}
        <div className="mt-5 grid gap-5 xl:grid-cols-2">
          <div>
            <h3 className="text-sm font-black uppercase tracking-[0.18em] text-zinc-300">Available Templates</h3>
            <div className="mt-3 space-y-3">
              {generalsData.templates.map((template) => (
                <article key={template.id} className="rounded border border-zinc-800 bg-zinc-950 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-black text-zinc-100">{template.name}</p>
                      <p className="mt-1 text-xs text-zinc-400">{template.description || "No description."}</p>
                    </div>
                    <button type="button" disabled={saving} onClick={() => void postGeneralAction({ action: "hire", template_id: template.id })} className="rounded border border-emerald-500/70 bg-emerald-500 px-3 py-2 text-xs font-black text-black disabled:opacity-40">
                      Hire {Number(template.cost_currency ?? 0).toLocaleString()}
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-sky-200">{bonusSummary(template.bonuses)}</p>
                </article>
              ))}
              {!generalsData.templates.length ? <p className="text-sm text-zinc-500">No general templates available for this nation.</p> : null}
            </div>
          </div>
          <div>
            <h3 className="text-sm font-black uppercase tracking-[0.18em] text-zinc-300">Owned Generals</h3>
            <div className="mt-3 space-y-3">
              {generalsData.generals.map((general) => {
                const template = generalsData.templates.find((item) => item.id === general.template_id);
                const assigned = general.assigned_unit_ids.map((id) => generalsData.units.find((unit) => unit.id === id)).filter((unit): unit is GeneralUnit => !!unit);
                const availableUnits = generalsData.units.filter((unit) => assignedGeneralForUnit(unit.id)?.id !== general.id);
                return (
                  <article key={general.id} className="rounded border border-zinc-800 bg-zinc-950 p-3">
                    <div className="flex items-start gap-3">
                      <PortraitPreview src={general.portrait_url} name={general.name} />
                      <div className="min-w-0 flex-1">
                        <input value={general.name} onChange={(event) => setGeneralsData((current) => ({ ...current, generals: current.generals.map((item) => item.id === general.id ? { ...item, name: event.target.value } : item) }))} onBlur={(event) => void postGeneralAction({ action: "update-general", general_id: general.id, name: event.target.value })} className="w-full rounded border border-zinc-700 bg-black/40 px-2 py-1 font-black text-zinc-100" />
                        <p className="mt-1 text-xs text-zinc-400">{general.template_name} / {general.assigned_unit_ids.length}/{template?.max_divisions ?? 32} divisions</p>
                        <p className="mt-1 text-xs text-sky-200">{bonusSummary(template?.bonuses ?? [])}</p>
                        <input type="file" accept="image/*" onChange={(event) => void handlePortraitUpload(general.id, event)} className="mt-2 block w-full text-xs text-zinc-300 file:mr-2 file:rounded file:border-0 file:bg-zinc-700 file:px-2 file:py-1 file:text-zinc-100" />
                      </div>
                    </div>
                    <div className="mt-3 grid gap-2">
                      <select defaultValue="" onChange={(event) => { if (event.target.value) void postGeneralAction({ action: "assign", general_id: general.id, unit_id: event.target.value }); event.currentTarget.value = ""; }} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                        <option value="">Assign division...</option>
                        {availableUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.kind} ({unit.total})</option>)}
                      </select>
                      {assigned.map((unit) => (
                        <div key={unit.id} className="flex items-center justify-between gap-2 rounded border border-zinc-800 bg-black/30 px-2 py-2 text-xs">
                          <span className="min-w-0 truncate text-zinc-300">{unit.kind} / {unit.total} vehicles</span>
                          <button type="button" onClick={() => void postGeneralAction({ action: "unassign", general_id: general.id, unit_id: unit.id })} className="rounded border border-red-500/50 px-2 py-1 font-bold text-red-200">Remove</button>
                        </div>
                      ))}
                      {!assigned.length ? <p className="text-xs text-zinc-500">No divisions assigned.</p> : null}
                    </div>
                  </article>
                );
              })}
              {!generalsData.generals.length ? <p className="text-sm text-zinc-500">No hired generals yet.</p> : null}
            </div>
          </div>
        </div>
      </CommandPanel>
    </CommandShell>
  );
}
