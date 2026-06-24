"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, PlusCircle, RefreshCw, Swords } from "lucide-react";
import type { Nation, Tile, Unit } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { useFeedback } from "@/components/FeedbackProvider";
import { CommandPanel, CommandShell, SectionHeader, StatusBadge, TacticalButton } from "@/components/command";
import { formatNumber } from "@/lib/format";
import { vehicleMetadataLines } from "@/lib/vehicle-metadata";

type StatRow = Record<string, unknown> & { nation_id: string };
type BattleRow = {
  id: string;
  status: string;
  tile_id: string;
  attacker_unit_id: string;
  defender_unit_id: string;
  winner_nation_id?: string | null;
  attacker?: Unit | null;
  defender?: Unit | null;
  tiles?: { label: string };
};
type HistoryRow = Record<string, unknown> & {
  id: string;
  attacker_nation_id: string;
  defender_nation_id: string;
  winner_nation_id?: string | null;
  tile_label?: string | null;
  created_at: string;
};
type BlankTemplate = {
  id?: string;
  name: string;
  strength: "weak" | "medium" | "strong";
  manpower: number;
  vehicle_composition: Record<string, number>;
  notes?: string;
};
type LossRow = { model: string; amount: number };
type RewardResource = "bp" | "rp" | "gold" | "fuel" | "currency" | "tungsten" | "uranium";
type RewardRow = { resource: RewardResource; amount: number };

const rewardResources: Array<{ key: RewardResource; label: string }> = [
  { key: "bp", label: "BP" },
  { key: "rp", label: "RP" },
  { key: "gold", label: "Gold" },
  { key: "fuel", label: "Fuel" },
  { key: "currency", label: "Currency" },
  { key: "tungsten", label: "Tungsten" },
  { key: "uranium", label: "Uranium" }
];

function parseLosses(value: string) {
  return Object.fromEntries(
    value
      .split(/\n|,/)
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => {
        const match = chunk.match(/^(\d+)\s*x?\s+(.+)$/i) ?? chunk.match(/^(.+?):\s*(\d+)$/);
        if (!match) return [chunk, 0];
        return Number.isFinite(Number(match[1])) ? [match[2].trim(), Number(match[1])] : [match[1].trim(), Number(match[2])];
      })
      .filter(([, count]) => Number(count) > 0)
  );
}

function parseComposition(value: string): Record<string, number> {
  return Object.fromEntries(
    value
      .split(/\n|,/)
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => {
        const match = chunk.match(/^(\d+)\s*x?\s+(.+)$/i) ?? chunk.match(/^(.+?):\s*(\d+)$/);
        if (!match) return [chunk, 1];
        return Number.isFinite(Number(match[1])) ? [match[2].trim(), Number(match[1])] : [match[1].trim(), Number(match[2])];
      })
      .filter(([, count]) => Number(count) > 0)
  );
}

export default function BattlesAdminPage() {
  const { token } = useAuth();
  const { notify } = useFeedback();
  const [nations, setNations] = useState<Nation[]>([]);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [stats, setStats] = useState<StatRow[]>([]);
  const [activeBattles, setActiveBattles] = useState<BattleRow[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [blankTemplates, setBlankTemplates] = useState<BlankTemplate[]>([]);
  const [attackerLossRows, setAttackerLossRows] = useState<LossRow[]>([]);
  const [defenderLossRows, setDefenderLossRows] = useState<LossRow[]>([]);
  const [rewardRows, setRewardRows] = useState<RewardRow[]>([]);
  const [blankMode, setBlankMode] = useState<"weak" | "medium" | "strong" | "random">("random");
  const [sessionPreview, setSessionPreview] = useState<Array<Record<string, unknown>>>([]);
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState({
    battleId: "",
    attackerNationId: "",
    defenderNationId: "",
    contestedTileId: "",
    battleType: "PVP",
    result: "attacker victory",
    attackerLosses: "",
    defenderLosses: "",
    attackerManpowerLosses: 0,
    defenderManpowerLosses: 0,
    attackerEquipmentLosses: "",
    defenderEquipmentLosses: "",
    loserAction: "remain",
    battleNote: "",
    tileCaptured: false,
    capitalCaptured: false,
    cityCaptured: false,
    warehouseCaptured: false,
    nationDestroyed: false,
    nationPuppeted: false,
    publicAnnouncement: true
  });
  const [divisionDraft, setDivisionDraft] = useState({
    name: "Weak Militia",
    strength: "weak" as "weak" | "medium" | "strong",
    manpower: 0,
    composition: "8x Neutral Militia",
    notes: ""
  });

  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  const statByNation = useMemo(() => Object.fromEntries(stats.map((row) => [row.nation_id, row])), [stats]);

  async function load() {
    const [battleData, historyData, nationData, tileData, unitData, statsData, blankDefenseData] = await Promise.all([
      fetch("/api/battles", { headers }).then((res) => res.json()),
      fetch("/api/battles?history=1", { headers }).then((res) => res.json()),
      fetch("/api/nations", { headers }).then((res) => res.json()),
      fetch("/api/tiles", { headers }).then((res) => res.json()),
      fetch("/api/units", { headers }).then((res) => res.json()),
      fetch("/api/stats", { headers }).then((res) => res.json()),
      fetch("/api/blank-defense", { headers }).then((res) => res.json()).catch(() => null)
    ]);
    setActiveBattles(Array.isArray(battleData) ? battleData : []);
    setHistory(Array.isArray(historyData) ? historyData : []);
    setNations(Array.isArray(nationData) ? nationData : []);
    setTiles(Array.isArray(tileData) ? tileData : []);
    setUnits(Array.isArray(unitData) ? unitData : []);
    setStats(Array.isArray(statsData) ? statsData : []);
    if (blankDefenseData) {
      setBlankTemplates(Array.isArray(blankDefenseData.templates) ? blankDefenseData.templates : []);
      setBlankMode(["weak", "medium", "strong", "random"].includes(blankDefenseData.mode) ? blankDefenseData.mode : "random");
    }
  }

  useEffect(() => {
    void load();
  }, [token]);

  function nation(id?: string | null) {
    return nations.find((item) => item.id === id) ?? null;
  }

  function selectBattle(battle: BattleRow | null) {
    setDraft({
      ...draft,
      battleId: battle?.id ?? "",
      attackerNationId: battle?.attacker?.nation_id ?? "",
      defenderNationId: battle?.defender?.nation_id ?? "",
      contestedTileId: battle?.tile_id ?? ""
    });
    setAttackerLossRows([]);
    setDefenderLossRows([]);
    setRewardRows([]);
  }

  function statSummary(nationId: string) {
    const row = statByNation[nationId];
    if (!row) return "No stats imported.";
    return `BP ${formatNumber(row.bp)} / RP ${formatNumber(row.rp)} / Gold ${formatNumber(row.gold)} / Fuel ${formatNumber(row.fuel)} / Morale ${formatNumber(row.morale ?? 0)}`;
  }

  function inventoryOptions(nationId: string) {
    const row = statByNation[nationId] as Record<string, unknown> | undefined;
    const raw = (row?.tank_models ?? row?.vehicle_inventory ?? {}) as Record<string, unknown>;
    return Object.entries(raw).map(([name, value]) => ({
      name,
      count: typeof value === "object" && value ? Number((value as { count?: number; amount?: number; quantity?: number }).count ?? (value as { amount?: number }).amount ?? (value as { quantity?: number }).quantity ?? 0) : Number(value ?? 0)
    })).filter((entry) => entry.count > 0);
  }

  function vehicleClassDescription(nationId: string | null | undefined, modelName: string) {
    const row = nationId ? statByNation[nationId] as Record<string, unknown> | undefined : undefined;
    const raw = (row?.tank_models ?? row?.vehicle_inventory ?? {}) as Record<string, unknown>;
    const model = raw[modelName];
    if (!model || typeof model !== "object") return "";
    return String((model as Record<string, unknown>).vehicle_class_description ?? (model as Record<string, unknown>).class_description ?? "").trim();
  }

  function vehicleMetadata(nationId: string | null | undefined, modelName: string) {
    const row = nationId ? statByNation[nationId] as Record<string, unknown> | undefined : undefined;
    const raw = (row?.tank_models ?? row?.vehicle_inventory ?? {}) as Record<string, unknown>;
    return vehicleMetadataLines(raw[modelName]);
  }

  function inventory(nationId: string) {
    const entries = inventoryOptions(nationId).slice(0, 8);
    return entries.length ? entries.map((entry) => `${entry.name}: ${formatNumber(entry.count)}`).join(", ") : "No vehicle inventory.";
  }

  function compositionSummary(unit: Unit | null | undefined) {
    const entries = battleCompositionOptions(unit);
    return entries.length ? entries.map((entry) => `${entry.name}: ${formatNumber(entry.count)}`).join(", ") : "No vehicles in battle division.";
  }

  const selectedBattle = activeBattles.find((battle) => battle.id === draft.battleId) ?? null;

  function battleCompositionOptions(unit: Unit | null | undefined) {
    return Object.entries(unit?.vehicle_composition ?? {})
      .map(([name, value]) => ({ name, count: Number(value ?? 0) }))
      .filter((entry) => entry.count > 0);
  }

  function lossRowsToRecord(rows: LossRow[], unit: Unit | null | undefined, sideLabel: string) {
    if (!unit && rows.some((row) => row.model && row.amount > 0)) throw new Error(`Select an active battle before assigning ${sideLabel} casualties.`);
    const allowed = new Map(battleCompositionOptions(unit).map((entry) => [entry.name, entry.count]));
    const losses: Record<string, number> = {};
    for (const row of rows) {
      if (!row.model || row.amount <= 0) continue;
      const owned = allowed.get(row.model) ?? 0;
      if (owned <= 0) throw new Error(`${row.model} is not present in the ${sideLabel} battle division.`);
      if (row.amount > owned) throw new Error(`${row.model} casualties exceed the ${sideLabel} battle division count (${owned}).`);
      losses[row.model] = (losses[row.model] ?? 0) + row.amount;
    }
    return losses;
  }

  function rewardRowsToRecord(rows: RewardRow[]) {
    const rewards: Partial<Record<RewardResource, number>> = {};
    for (const row of rows) {
      if (!row.resource || row.amount <= 0) continue;
      if (!rewardResources.some((resource) => resource.key === row.resource)) throw new Error(`${row.resource} is not a valid reward resource.`);
      rewards[row.resource] = (rewards[row.resource] ?? 0) + row.amount;
    }
    return rewards;
  }

  function nationUnits(nationId: string) {
    return units.filter((unit) => unit.nation_id === nationId);
  }

  function lossEditor(label: string, unit: Unit | null | undefined, rows: LossRow[], setRows: (rows: LossRow[]) => void, tone: "red" | "sky") {
    const options = battleCompositionOptions(unit);
    const selectedModels = new Set(rows.map((row) => row.model).filter(Boolean));
    const availableOptions = options.filter((option) => !selectedModels.has(option.name));
    return (
      <div className={`rounded border ${tone === "red" ? "border-red-500/40 bg-red-950/20" : "border-sky-500/40 bg-sky-950/20"} p-3`}>
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-zinc-300">{label}</p>
          <select
            value=""
            onChange={(event) => {
              const model = event.target.value;
              if (!model || selectedModels.has(model)) return;
              setRows([...rows, { model, amount: 0 }]);
            }}
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] font-bold text-zinc-100"
            disabled={!availableOptions.length}
          >
            <option value="">{availableOptions.length ? "Add casualty type" : "No more types"}</option>
            {availableOptions.map((option) => <option key={option.name} value={option.name}>{option.name} ({formatNumber(option.count)})</option>)}
          </select>
        </div>
        <div className="mt-3 space-y-2">
          {rows.map((row, index) => {
            const selected = options.find((option) => option.name === row.model);
            const description = vehicleClassDescription(unit?.nation_id, row.model);
            const metadataLines = vehicleMetadata(unit?.nation_id, row.model);
            return (
              <div key={row.model} className="grid grid-cols-[minmax(0,1fr)_120px_90px_auto] items-center gap-2 rounded border border-zinc-700 bg-black/35 p-2">
                <div>
                  <p className="text-sm font-bold text-zinc-100">{row.model}</p>
                  {description ? <p className="whitespace-pre-line text-[11px] leading-4 text-zinc-500">{description}</p> : null}
                  {metadataLines.map((line) => <p key={line} className="text-[11px] leading-4 text-zinc-500">{line}</p>)}
                  <p className="text-[11px] text-zinc-400">Available in division: {formatNumber(selected?.count ?? 0)}</p>
                </div>
                <p className="text-xs text-zinc-400">Casualties</p>
                <input type="number" min={0} max={selected?.count ?? undefined} value={row.amount} onChange={(event) => {
                  const next = [...rows];
                  next[index] = { ...row, amount: Math.max(0, Math.min(selected?.count ?? 0, Number(event.target.value))) };
                  setRows(next);
                }} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100" />
                <button type="button" onClick={() => setRows(rows.filter((_, itemIndex) => itemIndex !== index))} className="rounded border border-red-500/60 bg-red-950 px-2 py-2 text-xs font-bold text-red-100">X</button>
              </div>
            );
          })}
          {!options.length ? <p className="text-xs text-amber-200">No vehicles are present in this battle division.</p> : null}
          {options.length && !rows.length ? <p className="text-xs text-zinc-500">Add one or more vehicle types from this division to record casualties.</p> : null}
        </div>
      </div>
    );
  }

  function rewardEditor() {
    const selectedResources = new Set(rewardRows.map((row) => row.resource));
    const availableResources = rewardResources.filter((resource) => !selectedResources.has(resource.key));
    return (
      <div className="mt-4 rounded border border-emerald-500/40 bg-emerald-950/20 p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-200">Winning side resource rewards</p>
            <p className="mt-1 text-xs text-zinc-400">Pending rewards are applied only when Submit / Apply Battle succeeds.</p>
          </div>
          <select
            value=""
            onChange={(event) => {
              const resource = event.target.value as RewardResource;
              if (!resource || selectedResources.has(resource)) return;
              setRewardRows([...rewardRows, { resource, amount: 0 }]);
            }}
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] font-bold text-zinc-100"
            disabled={!availableResources.length}
          >
            <option value="">{availableResources.length ? "Add reward resource" : "No more resources"}</option>
            {availableResources.map((resource) => <option key={resource.key} value={resource.key}>{resource.label}</option>)}
          </select>
        </div>
        <div className="mt-3 space-y-2">
          {rewardRows.map((row, index) => {
            const resource = rewardResources.find((item) => item.key === row.resource);
            return (
              <div key={row.resource} className="grid grid-cols-[minmax(0,1fr)_120px_auto] items-center gap-2 rounded border border-zinc-700 bg-black/35 p-2">
                <p className="text-sm font-bold text-zinc-100">{resource?.label ?? row.resource}</p>
                <input
                  type="number"
                  min={0}
                  value={row.amount}
                  onChange={(event) => {
                    const next = [...rewardRows];
                    next[index] = { ...row, amount: Math.max(0, Number(event.target.value) || 0) };
                    setRewardRows(next);
                  }}
                  className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100"
                />
                <button type="button" onClick={() => setRewardRows(rewardRows.filter((_, itemIndex) => itemIndex !== index))} className="rounded border border-red-500/60 bg-red-950 px-2 py-2 text-xs font-bold text-red-100">X</button>
              </div>
            );
          })}
          {!rewardRows.length ? <p className="text-xs text-zinc-500">No reward resources selected.</p> : null}
        </div>
      </div>
    );
  }

  async function submitBattle() {
    const activeBattle = activeBattles.find((battle) => battle.id === draft.battleId) ?? null;
    const attackerNationId = draft.attackerNationId || activeBattle?.attacker?.nation_id;
    const defenderNationId = draft.defenderNationId || activeBattle?.defender?.nation_id;
    const contestedTileId = draft.contestedTileId || activeBattle?.tile_id;
    const winnerNationId = draft.result === "attacker victory" ? attackerNationId : draft.result === "defender victory" ? defenderNationId : null;
    let attackerModelLosses: Record<string, number>;
    let defenderModelLosses: Record<string, number>;
    try {
      attackerModelLosses = lossRowsToRecord(attackerLossRows, activeBattle?.attacker, "attacker");
      defenderModelLosses = lossRowsToRecord(defenderLossRows, activeBattle?.defender, "defender");
      rewardRowsToRecord(rewardRows);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Invalid battle losses.");
      return;
    }
    const response = await fetch("/api/battles", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers ?? {}) },
      body: JSON.stringify({
        battleId: draft.battleId || undefined,
        attackerNationId,
        defenderNationId,
        contestedTileId,
        battleType: draft.battleType,
        result: draft.result,
        winnerNationId,
        attackerModelLosses,
        defenderModelLosses,
        resourceRewards: rewardRowsToRecord(rewardRows),
        attackerManpowerLosses: Number(draft.attackerManpowerLosses) || 0,
        defenderManpowerLosses: Number(draft.defenderManpowerLosses) || 0,
        attackerEquipmentLosses: draft.attackerEquipmentLosses,
        defenderEquipmentLosses: draft.defenderEquipmentLosses,
        loserAction: draft.loserAction,
        battleNote: draft.battleNote,
        tileCaptured: draft.tileCaptured,
        capitalCaptured: draft.capitalCaptured,
        cityCaptured: draft.cityCaptured,
        warehouseCaptured: draft.warehouseCaptured,
        nationDestroyed: draft.nationDestroyed,
        nationPuppeted: draft.nationPuppeted,
        publicAnnouncement: draft.publicAnnouncement
      })
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok) {
      setMessage("Battle solved");
      notify({ tone: "success", title: "Battle solved" });
      setAttackerLossRows([]);
      setDefenderLossRows([]);
      setRewardRows([]);
      await load();
    } else {
      setMessage(payload.error ?? "Battle result failed.");
    }
  }

  async function createAdminDivision() {
    const nextTemplates = [
      ...blankTemplates,
      {
        id: crypto.randomUUID(),
        name: divisionDraft.name,
        strength: divisionDraft.strength,
        manpower: Number(divisionDraft.manpower) || 1,
        vehicle_composition: parseComposition(divisionDraft.composition),
        notes: divisionDraft.notes
      }
    ];
    const saveResponse = await fetch("/api/blank-defense", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers ?? {}) },
      body: JSON.stringify({ action: "save-templates", templates: nextTemplates, mode: blankMode })
    });
    const savePayload = await saveResponse.json().catch(() => ({}));
    if (!saveResponse.ok) {
      setMessage(savePayload.error ?? "Blank defender template save failed.");
      return;
    }
    const regenResponse = await fetch("/api/blank-defense", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers ?? {}) },
      body: JSON.stringify({ action: "regenerate", mode: blankMode })
    });
    const regenPayload = await regenResponse.json().catch(() => ({}));
    setMessage(regenResponse.ok ? `Blank defender template saved. Distributed defenders across blank tiles: ${regenPayload.created ?? 0}.` : regenPayload.error ?? "Template saved, but defender distribution failed.");
    setDivisionDraft({ name: "Weak Militia", strength: "weak", manpower: 0, composition: "8x Neutral Militia", notes: "" });
    await load();
  }

  async function regenerateBlankDefenders() {
    const response = await fetch("/api/blank-defense", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(headers ?? {}) },
      body: JSON.stringify({ action: "regenerate", mode: blankMode })
    });
    const payload = await response.json().catch(() => ({}));
    setMessage(response.ok ? `Blank defenders redistributed. Created ${payload.created ?? 0}.` : payload.error ?? "Blank defender redistribution failed.");
    await load();
  }

  async function previewSession() {
    const response = await fetch("/api/session", { headers });
    const payload = await response.json();
    setSessionPreview(Array.isArray(payload.preview) ? payload.preview : []);
  }

  async function applySession() {
    const response = await fetch("/api/session", { method: "POST", headers: { "Content-Type": "application/json", ...(headers ?? {}) } });
    const payload = await response.json().catch(() => ({}));
    setMessage(response.ok ? "Session ended. Income/reloads/turn refresh applied." : payload.error ?? "Session apply failed.");
    setSessionPreview([]);
    await load();
  }

  const attacker = nation(draft.attackerNationId || activeBattles.find((battle) => battle.id === draft.battleId)?.attacker?.nation_id);
  const defender = nation(draft.defenderNationId || activeBattles.find((battle) => battle.id === draft.battleId)?.defender?.nation_id);

  return (
    <CommandShell>
      <main className="mx-auto max-w-7xl">
        <SectionHeader eyebrow="pavel battle tools" title="Battle Resolver">
          <StatusBadge tone="danger">admin only</StatusBadge>
        </SectionHeader>
        {message ? <p className="mt-4 rounded border border-emerald-500/40 bg-emerald-950 p-3 text-sm text-emerald-200">{message}</p> : null}

        <CommandPanel className="mt-5 border-red-500/50 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-xl font-black text-red-100"><Swords size={20} /> Unresolved Battle Notifications</h2>
              <p className="mt-1 text-sm text-red-200/80">Every active battle that locked units is queued here for Pavel.</p>
            </div>
            <StatusBadge tone={activeBattles.some((battle) => battle.status === "active") ? "danger" : "ok"}>
              {activeBattles.filter((battle) => battle.status === "active").length} unresolved
            </StatusBadge>
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {activeBattles.filter((battle) => battle.status === "active").map((battle) => {
              const attackerNation = nation(battle.attacker?.nation_id);
              const defenderNation = nation(battle.defender?.nation_id);
              return (
                <button
                  key={battle.id}
                  onClick={() => selectBattle(battle)}
                  className="rounded border border-red-500/50 bg-red-950/30 p-4 text-left hover:border-amber-300"
                >
                  <p className="text-xs font-black uppercase tracking-[0.2em] text-red-300">Battle lock active</p>
                  <p className="mt-1 font-black text-zinc-100">{battle.tiles?.label ?? battle.tile_id}</p>
                  <p className="mt-2 text-sm text-zinc-300">
                    {attackerNation?.name ?? battle.attacker?.nation_id ?? "Attacker"} vs {defenderNation?.name ?? battle.defender?.nation_id ?? "Defender"}
                  </p>
                  <p className="mt-1 text-xs text-red-100">Units locked until this battle is resolved.</p>
                </button>
              );
            })}
            {!activeBattles.some((battle) => battle.status === "active") ? <p className="text-sm text-zinc-400">No unresolved battles right now.</p> : null}
          </div>
        </CommandPanel>

        <CommandPanel className="mt-5 p-5">
          <h2 className="flex items-center gap-2 text-xl font-black text-zinc-100"><Swords size={20} className="text-red-300" /> Result Panel</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <select value={draft.battleId} onChange={(event) => selectBattle(activeBattles.find((battle) => battle.id === event.target.value) ?? null)} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="">Manual battle context</option>
              {activeBattles.filter((battle) => battle.status === "active").map((battle) => <option key={battle.id} value={battle.id}>{battle.tiles?.label ?? battle.tile_id}</option>)}
            </select>
            <select value={draft.attackerNationId} onChange={(event) => setDraft({ ...draft, attackerNationId: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="">Attacking nation</option>
              {nations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <select value={draft.defenderNationId} onChange={(event) => setDraft({ ...draft, defenderNationId: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="">Defending nation</option>
              {nations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <select value={draft.contestedTileId} onChange={(event) => setDraft({ ...draft, contestedTileId: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="">Contested tile</option>
              {tiles.map((tile) => <option key={tile.id} value={tile.id}>{tile.label}</option>)}
            </select>
            <select value={draft.battleType} onChange={(event) => setDraft({ ...draft, battleType: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              {["PVP", "PVE", "rebellion", "puppet war", "siege"].map((item) => <option key={item}>{item}</option>)}
            </select>
            <select value={draft.result} onChange={(event) => setDraft({ ...draft, result: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              {["attacker victory", "defender victory", "draw"].map((item) => <option key={item}>{item}</option>)}
            </select>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {[attacker, defender].map((side, index) => (
              <div key={index} className="rounded border border-zinc-700 bg-zinc-950 p-4">
                <div className="flex items-center gap-3">
                  <span className="h-5 w-5 rounded border border-zinc-500" style={{ backgroundColor: side?.color ?? "#27272a" }} />
                  <h3 className="font-black text-zinc-100">{side?.name ?? (index === 0 ? "Attacker" : "Defender")}</h3>
                </div>
                {side ? (
                  <>
                    <p className="mt-3 text-sm text-zinc-300">{statSummary(side.id)}</p>
                    <p className="mt-2 text-xs text-zinc-400">Divisions: {nationUnits(side.id).map((unit) => unit.kind).join(", ") || "None"}</p>
                    <p className="mt-2 text-xs text-zinc-400">Nation storage: {inventory(side.id)}</p>
                    <p className="mt-2 text-xs text-amber-200">
                      Battle division: {compositionSummary(index === 0 ? selectedBattle?.attacker : selectedBattle?.defender)}
                    </p>
                  </>
                ) : <p className="mt-3 text-sm text-zinc-400">Select a nation to inspect private battle data.</p>}
              </div>
            ))}
          </div>

          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {lossEditor("Attacker vehicle losses", selectedBattle?.attacker, attackerLossRows, setAttackerLossRows, "red")}
            {lossEditor("Defender vehicle losses", selectedBattle?.defender, defenderLossRows, setDefenderLossRows, "sky")}
          </div>
          {rewardEditor()}
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            <label className="text-sm text-zinc-300">
              Attacker manpower losses
              <input type="number" min={0} value={draft.attackerManpowerLosses} onChange={(event) => setDraft({ ...draft, attackerManpowerLosses: Number(event.target.value) })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" />
            </label>
            <label className="text-sm text-zinc-300">
              Defender manpower losses
              <input type="number" min={0} value={draft.defenderManpowerLosses} onChange={(event) => setDraft({ ...draft, defenderManpowerLosses: Number(event.target.value) })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" />
            </label>
            <textarea value={draft.attackerEquipmentLosses} onChange={(event) => setDraft({ ...draft, attackerEquipmentLosses: event.target.value })} className="h-24 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100" placeholder="Other attacker equipment losses / notes" />
            <textarea value={draft.defenderEquipmentLosses} onChange={(event) => setDraft({ ...draft, defenderEquipmentLosses: event.target.value })} className="h-24 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100" placeholder="Other defender equipment losses / notes" />
            <select value={draft.loserAction} onChange={(event) => setDraft({ ...draft, loserAction: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="remain">Loser remains unlocked on tile</option>
              <option value="retreat">Loser retreats to owned tile</option>
              <option value="destroy">Loser division destroyed</option>
            </select>
            <textarea value={draft.battleNote} onChange={(event) => setDraft({ ...draft, battleNote: event.target.value })} className="h-24 rounded border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-sm text-zinc-100" placeholder="Optional battle note" />
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {(["tileCaptured", "capitalCaptured", "cityCaptured", "warehouseCaptured", "nationDestroyed", "nationPuppeted", "publicAnnouncement"] as const).map((key) => (
              <label key={key} className="flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-200">
                <input type="checkbox" checked={Boolean(draft[key])} onChange={(event) => setDraft({ ...draft, [key]: event.target.checked })} />
                {key.replace(/([A-Z])/g, " $1").toLowerCase()}
              </label>
            ))}
          </div>
          <TacticalButton onClick={submitBattle} className="mt-5"><CheckCircle2 size={17} /> Submit / Apply Battle</TacticalButton>
        </CommandPanel>

        <CommandPanel className="mt-5 p-5">
          <h2 className="flex items-center gap-2 text-xl font-black text-zinc-100"><PlusCircle size={20} className="text-emerald-300" /> Blank Tile Division Pool</h2>
          <p className="mt-1 text-sm text-zinc-400">Admin spawning is reserved for Blank Tile Faction neutral defenders. Normal nations create divisions through gameplay systems.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <input value={divisionDraft.name} onChange={(event) => setDivisionDraft({ ...divisionDraft, name: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Division name" />
            <input type="number" min={0} value={divisionDraft.manpower} onChange={(event) => setDivisionDraft({ ...divisionDraft, manpower: Number(event.target.value) })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Manpower" />
            <select value={divisionDraft.strength} onChange={(event) => setDivisionDraft({ ...divisionDraft, strength: event.target.value as typeof divisionDraft.strength })} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="weak">Weak</option>
              <option value="medium">Medium</option>
              <option value="strong">Strong</option>
            </select>
            <select value={blankMode} onChange={(event) => setBlankMode(event.target.value as typeof blankMode)} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="random">Random assignment</option>
              <option value="weak">Weak only</option>
              <option value="medium">Medium only</option>
              <option value="strong">Strong only</option>
            </select>
          </div>
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <textarea value={divisionDraft.composition} onChange={(event) => setDivisionDraft({ ...divisionDraft, composition: event.target.value })} className="h-28 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100" placeholder={"Composition\n8x Neutral Militia\n2x Field Gun"} />
            <textarea value={divisionDraft.notes} onChange={(event) => setDivisionDraft({ ...divisionDraft, notes: event.target.value })} className="h-28 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100" placeholder="Template notes, terrain use, balancing notes" />
          </div>
          <div className="mt-4 rounded border border-zinc-700 bg-zinc-950 p-3 text-xs text-zinc-300">
            Templates in pool: <b className="text-amber-200">{blankTemplates.length}</b>. The system randomly assigns one Blank Tile Faction defender per blank tile when regenerated.
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <TacticalButton onClick={createAdminDivision} disabled={!divisionDraft.name.trim()}>
              <PlusCircle size={17} /> Add Blank Defender Template + Distribute
            </TacticalButton>
            <TacticalButton onClick={regenerateBlankDefenders} variant="amber">
              <RefreshCw size={17} /> Regenerate / Randomize Blank Defenders
            </TacticalButton>
          </div>
        </CommandPanel>

        <CommandPanel className="mt-5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-zinc-100">Session Over</h2>
              <p className="mt-1 text-sm text-zinc-400">Separate from battle resolving. Only calculates income, reloads, and turn refresh.</p>
            </div>
            <div className="flex gap-2">
              <button onClick={previewSession} className="flex items-center gap-2 rounded border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm font-bold text-zinc-100 hover:border-amber-400"><RefreshCw size={16} /> Preview</button>
              <TacticalButton onClick={applySession}>Session Over</TacticalButton>
            </div>
          </div>
          {sessionPreview.length ? <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{sessionPreview.map((row) => <div key={String(row.nation_id)} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm text-zinc-300"><p className="font-bold text-amber-300">{String(row.nation_name)}</p><p>BP +{String(row.bp)} / RP +{String(row.rp)} / Gold +{String(row.gold)} / Fuel +{String(row.fuel)}</p></div>)}</div> : null}
        </CommandPanel>

        <CommandPanel className="mt-5 p-5">
          <h2 className="text-xl font-black text-zinc-100">Battle History</h2>
          <div className="mt-4 space-y-3">
            {history.map((row) => <div key={row.id} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm text-zinc-300"><p className="font-bold text-zinc-100">{nation(row.attacker_nation_id)?.name ?? row.attacker_nation_id} vs {nation(row.defender_nation_id)?.name ?? row.defender_nation_id}</p><p>Winner: {row.winner_nation_id ? nation(row.winner_nation_id)?.name ?? row.winner_nation_id : "Draw"} · Tile: {row.tile_label ?? "Manual context"}</p><p className="text-xs text-zinc-400">{new Date(row.created_at).toLocaleString()}</p></div>)}
            {!history.length ? <p className="text-sm text-zinc-400">No battle history yet.</p> : null}
          </div>
        </CommandPanel>
      </main>
    </CommandShell>
  );
}
