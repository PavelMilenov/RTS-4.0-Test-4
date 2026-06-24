"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Filter, Shield, XCircle } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { useFeedback } from "@/components/FeedbackProvider";
import { CommandPanel, CommandShell, SectionHeader, TacticalButton, StatusBadge } from "@/components/command";
import { vehicleEraOptions } from "@/lib/vehicle-metadata";

type RequestRow = {
  id: string;
  nation_id: string;
  name: string;
  quantity: number;
  status: "pending" | "approved" | "denied";
  request_type?: string;
  structure_type?: string | null;
  design_description?: string | null;
  vehicle_class?: string | null;
  created_at: string;
  nation?: { id: string; name: string; color: string } | null;
  player?: { display_name: string } | null;
};

const approvalResources = ["bp", "rp", "gold", "currency", "fuel", "tungsten", "uranium"] as const;

type CostRow = { resource: string; amount: number };
type ModernisationRow = { modernizedEra: string; modernisationYear: string };
type VehicleApprovalDraft = {
  costs: CostRow[];
  subOneBpEnabled: boolean;
  subOneBpCosts: CostRow[];
  subOneBpVehiclesPerCost: number | "";
  classDescription: string;
  speedKph: number | "";
  fuelConsumptionPerTile: number | "";
  viewRangePixels: number | "";
  canCaptureTiles: boolean;
  isAmphibious: boolean;
  isNavalVessel: boolean;
  isCargoShip: boolean;
  shipHp: number | "";
  shipDamage: number | "";
  shipReloadSeconds: number | "";
  shipMultiTargetMax: number | "";
  vehicleEra: string;
  productionYear: string;
  isExtendedService: boolean;
  originalEra: string;
  modernizedEra: string;
  modernisationYear: string;
  modernisations: ModernisationRow[];
};

function defaultVehicleDraft(): VehicleApprovalDraft {
  return {
    costs: [{ resource: "bp", amount: 1 }],
    subOneBpEnabled: false,
    subOneBpCosts: [{ resource: "bp", amount: 1 }],
    subOneBpVehiclesPerCost: 2,
    classDescription: "",
    speedKph: 35,
    fuelConsumptionPerTile: 0,
    viewRangePixels: 20,
    canCaptureTiles: true,
    isAmphibious: false,
    isNavalVessel: false,
    isCargoShip: false,
    shipHp: 100,
    shipDamage: 20,
    shipReloadSeconds: 10,
    shipMultiTargetMax: 1,
    vehicleEra: "",
    productionYear: "",
    isExtendedService: false,
    originalEra: "",
    modernizedEra: "",
    modernisationYear: "",
    modernisations: []
  };
}

export default function ApprovalQueuePage() {
  const { token, profile, loading } = useAuth();
  const { notify } = useFeedback();
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState("");
  const [vehicleDrafts, setVehicleDrafts] = useState<Record<string, VehicleApprovalDraft>>({});
  const [factionFilter, setFactionFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("pending");

  async function load() {
    if (loading) return;
    const response = await fetch("/api/build-requests", {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined
    });
    const payload = await response.json();
    setRequests(Array.isArray(payload) ? payload : []);
  }

  useEffect(() => {
    void load();
  }, [loading, token]);

  const factionMap = new Map<string, NonNullable<RequestRow["nation"]>>();
  requests.forEach((request) => {
    if (request.nation) factionMap.set(request.nation_id, request.nation);
  });
  const factions = Array.from(factionMap.values());
  const filteredRequests = requests.filter((request) =>
    (factionFilter === "all" || request.nation_id === factionFilter) &&
    (typeFilter === "all" || (request.request_type ?? "vehicle") === typeFilter) &&
    (statusFilter === "all" || request.status === statusFilter)
  );

  function vehicleDraftFor(id: string) {
    return vehicleDrafts[id] ?? defaultVehicleDraft();
  }

  function updateVehicleDraft(id: string, updater: (draft: VehicleApprovalDraft) => VehicleApprovalDraft) {
    setVehicleDrafts((current) => ({ ...current, [id]: updater(current[id] ?? defaultVehicleDraft()) }));
  }

  function addCostRow(id: string) {
    updateVehicleDraft(id, (draft) => {
      const used = new Set(draft.costs.map((row) => row.resource));
      const next = approvalResources.find((resource) => !used.has(resource));
      return next ? { ...draft, costs: [...draft.costs, { resource: next, amount: 0 }] } : draft;
    });
  }

  function updateCostRow(id: string, index: number, patch: Partial<CostRow>) {
    updateVehicleDraft(id, (draft) => {
      const nextRows = draft.costs.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row);
      const seen = new Set<string>();
      return {
        ...draft,
        costs: nextRows.filter((row) => {
          if (!row.resource || seen.has(row.resource)) return false;
          seen.add(row.resource);
          return true;
        })
      };
    });
  }

  function removeCostRow(id: string, index: number) {
    updateVehicleDraft(id, (draft) => ({ ...draft, costs: draft.costs.filter((_, rowIndex) => rowIndex !== index) }));
  }

  function addSubOneBpCostRow(id: string) {
    updateVehicleDraft(id, (draft) => {
      const rows = draft.subOneBpCosts ?? [{ resource: "bp", amount: 1 }];
      const used = new Set(rows.map((row) => row.resource));
      const next = approvalResources.find((resource) => !used.has(resource));
      return next ? { ...draft, subOneBpCosts: [...rows, { resource: next, amount: 0 }] } : draft;
    });
  }

  function updateSubOneBpCostRow(id: string, index: number, patch: Partial<CostRow>) {
    updateVehicleDraft(id, (draft) => {
      const rows = draft.subOneBpCosts ?? [{ resource: "bp", amount: 1 }];
      const nextRows = rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row);
      const seen = new Set<string>();
      return {
        ...draft,
        subOneBpCosts: nextRows.filter((row) => {
          if (!row.resource || seen.has(row.resource)) return false;
          seen.add(row.resource);
          return true;
        })
      };
    });
  }

  function removeSubOneBpCostRow(id: string, index: number) {
    updateVehicleDraft(id, (draft) => ({ ...draft, subOneBpCosts: (draft.subOneBpCosts ?? []).filter((_, rowIndex) => rowIndex !== index) }));
  }

  function addModernisationRow(id: string) {
    updateVehicleDraft(id, (draft) => ({
      ...draft,
      isExtendedService: true,
      modernisations: [...(draft.modernisations ?? []), { modernizedEra: draft.modernizedEra || "", modernisationYear: draft.modernisationYear || "" }],
      modernizedEra: "",
      modernisationYear: ""
    }));
  }

  function updateModernisationRow(id: string, index: number, patch: Partial<ModernisationRow>) {
    updateVehicleDraft(id, (draft) => ({
      ...draft,
      modernisations: (draft.modernisations ?? []).map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row)
    }));
  }

  function removeModernisationRow(id: string, index: number) {
    updateVehicleDraft(id, (draft) => ({ ...draft, modernisations: (draft.modernisations ?? []).filter((_, rowIndex) => rowIndex !== index) }));
  }

  function validateVehicleApproval(request: RequestRow, draft: VehicleApprovalDraft) {
    if (!request.name.trim()) return "Submitted vehicle name is required.";
    if (!request.design_description?.trim()) return "Submitted vehicle description is required.";
    if ((draft.classDescription ?? "").length > 500) return "Vehicle Class Description must be 500 characters or fewer.";
    if (draft.vehicleEra && !vehicleEraOptions.includes(draft.vehicleEra as typeof vehicleEraOptions[number])) return "Choose a valid Vehicle Era.";
    if (draft.originalEra && !vehicleEraOptions.includes(draft.originalEra as typeof vehicleEraOptions[number])) return "Choose a valid Original Era.";
    if (draft.modernizedEra && !vehicleEraOptions.includes(draft.modernizedEra as typeof vehicleEraOptions[number])) return "Choose a valid Modernized Era.";
    if (draft.isExtendedService) {
      for (const row of draft.modernisations ?? []) {
        if (row.modernizedEra && !vehicleEraOptions.includes(row.modernizedEra as typeof vehicleEraOptions[number])) return "Choose a valid Modernized Era.";
      }
    }
    if (!Number.isFinite(Number(draft.speedKph))) return "Speed on the map must be a valid number.";
    if (!Number.isFinite(Number(draft.fuelConsumptionPerTile))) return "Fuel Consumption must be a valid number.";
    if (!Number.isFinite(Number(draft.viewRangePixels)) || Number(draft.viewRangePixels) <= 0) return "View range must be a positive pixel value.";
    if (Number(draft.speedKph) < 0 || Number(draft.fuelConsumptionPerTile) < 0) return "Vehicle numbers cannot be negative.";
    if (draft.isNavalVessel) {
      if (!Number.isFinite(Number(draft.shipHp)) || Number(draft.shipHp) <= 0) return "Ship Hitpoints (HP) must be greater than 0.";
      if (!Number.isFinite(Number(draft.shipDamage)) || Number(draft.shipDamage) <= 0) return "Ship Damage must be greater than 0.";
      if (!Number.isFinite(Number(draft.shipReloadSeconds)) || Number(draft.shipReloadSeconds) < 0.1) return "Ship Reload speed must be at least 0.1 seconds.";
      if (!Number.isInteger(Number(draft.shipMultiTargetMax)) || Number(draft.shipMultiTargetMax) < 1 || Number(draft.shipMultiTargetMax) > 4) return "Ship Multi-Target max must be a whole number from 1 to 4.";
    }
    if (!draft.costs.length) return "Add at least one production/build cost resource.";
    const seen = new Set<string>();
    for (const row of draft.costs) {
      if (!approvalResources.includes(row.resource as typeof approvalResources[number])) return "Choose only real game resources for production/build cost.";
      if (seen.has(row.resource)) return "Duplicate cost resources are not allowed.";
      seen.add(row.resource);
      if (!Number.isFinite(Number(row.amount)) || Number(row.amount) < 0) return "Cost amounts must be valid non-negative numbers.";
    }
    if (draft.subOneBpEnabled) {
      if (!Number.isInteger(Number(draft.subOneBpVehiclesPerCost)) || Number(draft.subOneBpVehiclesPerCost) <= 0) return "Sub-1BP vehicles created must be a whole number greater than 0.";
      const subRows = draft.subOneBpCosts ?? [];
      if (!subRows.length) return "Add at least one Sub-1BP resource cost.";
      const subSeen = new Set<string>();
      for (const row of subRows) {
        if (!approvalResources.includes(row.resource as typeof approvalResources[number])) return "Choose only real game resources for Sub-1BP cost.";
        if (subSeen.has(row.resource)) return "Duplicate Sub-1BP resources are not allowed.";
        subSeen.add(row.resource);
        if (!Number.isFinite(Number(row.amount)) || Number(row.amount) <= 0) return "Sub-1BP resource cost must be greater than 0.";
      }
    }
    return "";
  }

  function requestPhrase(request: RequestRow) {
    const nationName = request.nation?.name ?? request.nation_id;
    const type = request.request_type === "structure" ? `${request.structure_type ?? request.name} construction` : request.request_type === "division" ? "division creation" : `${request.name} production`;
    return `${nationName} requested ${type}`;
  }

  async function decide(id: string, status: "approved" | "denied") {
    const request = requests.find((item) => item.id === id);
    if (status === "denied" && !window.confirm(`Reject ${request?.name ?? "this request"}? Reserved resources will be refunded where applicable.`)) return;
    const vehicleApproval = status === "approved" && request?.request_type === "vehicle";
    const draft = request ? vehicleDraftFor(request.id) : defaultVehicleDraft();
    if (vehicleApproval && request) {
      const validation = validateVehicleApproval(request, draft);
      if (validation) {
        setMessage(validation);
        notify({ tone: "error", title: "Approval validation failed", detail: validation });
        return;
      }
    }
    const productionCost = Object.fromEntries(draft.costs.map((row) => [row.resource, Number(row.amount)]));
    const subOneBpCost = Object.fromEntries((draft.subOneBpCosts ?? []).map((row) => [row.resource, Number(row.amount)]));
    setBusyId(id);
    const response = await fetch("/api/build-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        id,
        status,
        admin_note: status === "approved" ? "Approved by Pavel." : "Rejected by Pavel.",
        ...(vehicleApproval ? {
          vehicle_attributes: {
            production_cost: productionCost,
            sub_1bp_price: draft.subOneBpEnabled ? {
              enabled: true,
              resource_cost: subOneBpCost,
              vehicles_per_cost: Number(draft.subOneBpVehiclesPerCost)
            } : null,
            vehicle_class_description: (draft.classDescription ?? "").trim() || null,
            speed_kph: Number(draft.speedKph),
            fuel_consumption_per_tile: Number(draft.fuelConsumptionPerTile),
            view_range_pixels: Number(draft.viewRangePixels),
            can_capture_tiles: draft.canCaptureTiles,
            is_amphibious: draft.isAmphibious,
            is_naval_vessel: draft.isNavalVessel,
            is_cargo_ship: draft.isCargoShip,
            ship_hp: Number(draft.shipHp),
            ship_damage: Number(draft.shipDamage),
            ship_reload_seconds: Number(draft.shipReloadSeconds),
            ship_multi_target_max: Number(draft.shipMultiTargetMax),
            vehicle_era: draft.vehicleEra || null,
            production_year: draft.productionYear.trim() || null,
            is_extended_service: draft.isExtendedService,
            is_modernized: draft.isExtendedService,
            original_era: (draft.originalEra || draft.vehicleEra || "").trim() || null,
            modernized_era: draft.isExtendedService ? (draft.modernizedEra || "").trim() || null : null,
            modernisation_year: draft.isExtendedService ? draft.modernisationYear.trim() || null : null,
            modernisations: draft.isExtendedService
              ? [
                  ...(draft.modernizedEra || draft.modernisationYear ? [{ modernizedEra: draft.modernizedEra, modernisationYear: draft.modernisationYear.trim() }] : []),
                  ...(draft.modernisations ?? [])
                ].map((row) => ({ modernizedEra: row.modernizedEra || null, modernisationYear: row.modernisationYear?.trim() || null })).filter((row) => row.modernizedEra || row.modernisationYear)
              : []
          }
        } : {})
      })
    });
    const payload = await response.json().catch(() => ({}));
    const detail = response.ok ? (status === "denied" ? "Request rejected." : `Request ${status}.`) : payload.error ?? "Decision failed.";
    setMessage(detail);
    notify({ tone: response.ok ? "success" : "error", title: response.ok ? "Admin decision saved" : "Decision failed", detail });
    await load();
    setBusyId("");
  }

  function vehicleApprovalEditor(request: RequestRow) {
    const draft = vehicleDraftFor(request.id);
    const usedResources = new Set(draft.costs.map((row) => row.resource));
    const subRows = draft.subOneBpCosts ?? [{ resource: "bp", amount: 1 }];
    const usedSubResources = new Set(subRows.map((row) => row.resource));
    return (
      <div className="mt-4 rounded border border-sky-500/30 bg-sky-950/10 p-3">
        <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-300">Vehicle attributes</p>
        <div className="mt-3 rounded border border-zinc-700 bg-black/30 p-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-bold text-zinc-100">Production/build cost</p>
            <button type="button" onClick={() => addCostRow(request.id)} disabled={usedResources.size >= approvalResources.length} className="rounded border border-zinc-600 bg-zinc-950 px-2 py-1 text-xs font-bold text-zinc-100 disabled:opacity-40">Add resource</button>
          </div>
          <div className="mt-2 grid gap-2">
            {draft.costs.map((row, index) => (
              <div key={`${request.id}-cost-${row.resource}-${index}`} className="grid gap-2 sm:grid-cols-[1fr_120px_auto]">
                <select value={row.resource} onChange={(event) => updateCostRow(request.id, index, { resource: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                  {approvalResources.map((resource) => <option key={resource} value={resource} disabled={usedResources.has(resource) && resource !== row.resource}>{resource.toUpperCase()}</option>)}
                </select>
                <input type="number" min={0} step="0.5" value={row.amount} onChange={(event) => updateCostRow(request.id, index, { amount: Math.max(0, Number(event.target.value)) })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100" />
                <button type="button" onClick={() => removeCostRow(request.id, index)} className="rounded border border-red-500/70 bg-red-950 px-3 py-2 text-sm font-black text-red-100">X</button>
              </div>
            ))}
          </div>
          <label className="mt-3 flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950/70 px-3 py-2 text-sm font-bold text-zinc-200">
            <input
              type="checkbox"
              checked={Boolean(draft.subOneBpEnabled)}
              onChange={(event) => updateVehicleDraft(request.id, (current) => ({
                ...current,
                subOneBpEnabled: event.target.checked,
                subOneBpCosts: event.target.checked ? (current.subOneBpCosts?.length ? current.subOneBpCosts : [{ resource: "bp", amount: 1 }]) : current.subOneBpCosts,
                subOneBpVehiclesPerCost: event.target.checked ? (current.subOneBpVehiclesPerCost || 2) : current.subOneBpVehiclesPerCost
              }))}
            />
            Sub-1BP price
          </label>
          {draft.subOneBpEnabled ? (
            <div className="mt-3 rounded border border-amber-500/40 bg-amber-950/20 p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-300">Sub-1BP pricing</p>
                  <p className="mt-1 text-xs text-zinc-400">Example: 1.5 BP creates 4 vehicles.</p>
                </div>
                <button type="button" onClick={() => addSubOneBpCostRow(request.id)} disabled={usedSubResources.size >= approvalResources.length} className="rounded border border-zinc-600 bg-zinc-950 px-2 py-1 text-xs font-bold text-zinc-100 disabled:opacity-40">Add resource</button>
              </div>
              <div className="mt-3 grid gap-2">
                {subRows.map((row, index) => (
                  <div key={`${request.id}-sub-cost-${row.resource}-${index}`} className="grid gap-2 sm:grid-cols-[1fr_120px_auto]">
                    <select value={row.resource} onChange={(event) => updateSubOneBpCostRow(request.id, index, { resource: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                      {approvalResources.map((resource) => <option key={resource} value={resource} disabled={usedSubResources.has(resource) && resource !== row.resource}>{resource.toUpperCase()}</option>)}
                    </select>
                    <input type="number" min={0.01} step="0.01" value={row.amount} onChange={(event) => updateSubOneBpCostRow(request.id, index, { amount: Math.max(0, Number(event.target.value)) })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100" />
                    <button type="button" onClick={() => removeSubOneBpCostRow(request.id, index)} className="rounded border border-red-500/70 bg-red-950 px-3 py-2 text-sm font-black text-red-100">X</button>
                  </div>
                ))}
              </div>
              <label className="mt-3 block text-sm font-semibold text-zinc-300">
                Number of vehicles created by that cost
                <input type="number" min={1} step={1} value={draft.subOneBpVehiclesPerCost ?? 1} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, subOneBpVehiclesPerCost: event.target.value === "" ? "" : Math.max(1, Math.floor(Number(event.target.value))) }))} className="mt-1 w-40 rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" />
              </label>
            </div>
          ) : null}
        </div>
        <label className="mt-3 block text-sm font-semibold text-zinc-300">
          Vehicle Class Description
          <textarea
            value={draft.classDescription ?? ""}
            onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, classDescription: event.target.value.slice(0, 500) }))}
            maxLength={500}
            className="mt-1 h-24 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm leading-6 text-zinc-100"
            placeholder="Short admin-written class summary shown under this vehicle name."
          />
          <span className="mt-1 block text-xs text-zinc-500">{(draft.classDescription ?? "").length}/500</span>
        </label>
        <div className="mt-3 grid gap-3 rounded border border-zinc-800 bg-black/20 p-3 sm:grid-cols-2">
          <label className="text-sm font-semibold text-zinc-300">Vehicle Era
            <select value={draft.vehicleEra} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, vehicleEra: event.target.value, originalEra: current.originalEra || event.target.value }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
              <option value="">No era selected</option>
              {vehicleEraOptions.map((era) => <option key={era} value={era}>{era}</option>)}
            </select>
          </label>
          <label className="text-sm font-semibold text-zinc-300">Production Year
            <input value={draft.productionYear} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, productionYear: event.target.value.slice(0, 32) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" placeholder="1944" />
          </label>
          <label className="flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950/70 px-3 py-2 text-sm font-bold text-zinc-200 sm:col-span-2">
            <input
              type="checkbox"
              checked={draft.isExtendedService}
              onChange={(event) => updateVehicleDraft(request.id, (current) => ({
                ...current,
                isExtendedService: event.target.checked,
                originalEra: event.target.checked ? (current.originalEra || current.vehicleEra) : current.originalEra
              }))}
            />
            Modernized / Extended Service
          </label>
          {draft.isExtendedService ? (
            <div className="grid gap-3 sm:col-span-2">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-sm font-semibold text-zinc-300">Original Era
                  <select value={draft.originalEra} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, originalEra: event.target.value }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
                    <option value="">No original era</option>
                    {vehicleEraOptions.map((era) => <option key={era} value={era}>{era}</option>)}
                  </select>
                </label>
                <label className="text-sm font-semibold text-zinc-300">Modernized Era
                  <select value={draft.modernizedEra} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, modernizedEra: event.target.value }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
                    <option value="">No modernized era</option>
                    {vehicleEraOptions.map((era) => <option key={era} value={era}>{era}</option>)}
                  </select>
                </label>
                <label className="text-sm font-semibold text-zinc-300">Modernisation Year
                  <input value={draft.modernisationYear} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, modernisationYear: event.target.value.slice(0, 32) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" placeholder="1950" />
                </label>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-black uppercase tracking-[0.18em] text-zinc-400">Additional modernisations</p>
                  <button type="button" onClick={() => addModernisationRow(request.id)} className="rounded border border-zinc-600 bg-black px-2 py-1 text-xs font-bold text-zinc-100">Add Modernisation</button>
                </div>
                <div className="mt-2 grid gap-2">
                  {(draft.modernisations ?? []).map((row, index) => (
                    <div key={`${request.id}-modernisation-${index}`} className="grid gap-2 sm:grid-cols-[1fr_140px_auto]">
                      <select value={row.modernizedEra} onChange={(event) => updateModernisationRow(request.id, index, { modernizedEra: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                        <option value="">Modernized era</option>
                        {vehicleEraOptions.map((era) => <option key={era} value={era}>{era}</option>)}
                      </select>
                      <input value={row.modernisationYear} onChange={(event) => updateModernisationRow(request.id, index, { modernisationYear: event.target.value.slice(0, 32) })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100" placeholder="Year" />
                      <button type="button" onClick={() => removeModernisationRow(request.id, index)} className="rounded border border-red-500/70 bg-red-950 px-3 py-2 text-sm font-black text-red-100">X</button>
                    </div>
                  ))}
                  {!draft.modernisations?.length ? <p className="text-xs text-zinc-500">Use the fields above for the first modernisation, or add more entries here.</p> : null}
                </div>
              </div>
            </div>
          ) : null}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-semibold text-zinc-300">Speed on the map (Kph)
            <input type="number" min={0} value={draft.speedKph} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, speedKph: event.target.value === "" ? "" : Number(event.target.value) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" />
          </label>
          <label className="text-sm font-semibold text-zinc-300">Fuel Consumption (per tile)
            <input type="number" min={0} step="0.01" value={draft.fuelConsumptionPerTile} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, fuelConsumptionPerTile: event.target.value === "" ? "" : Number(event.target.value) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" />
          </label>
          <label className="text-sm font-semibold text-zinc-300">View Range (pixels)
            <input type="number" min={1} step={1} value={draft.viewRangePixels} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, viewRangePixels: event.target.value === "" ? "" : Math.max(1, Math.floor(Number(event.target.value))) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" />
            <span className="mt-1 block text-xs font-normal text-zinc-500">Exact pixel radius. 25 means 25 px; 100 means 100 px.</span>
          </label>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-semibold text-zinc-300">Can Capture tiles
            <select value={draft.canCaptureTiles ? "yes" : "no"} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, canCaptureTiles: event.target.value === "yes" }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
          <label className="text-sm font-semibold text-zinc-300">Is Amphibious
            <select value={draft.isAmphibious ? "yes" : "no"} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, isAmphibious: event.target.value === "yes" }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950/70 px-3 py-2 text-sm font-bold text-zinc-200">
          <input
            type="checkbox"
            checked={draft.isNavalVessel}
            onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, isNavalVessel: event.target.checked, isCargoShip: event.target.checked ? current.isCargoShip : false }))}
          />
          Naval Vessel
        </label>
        <label className="mt-2 flex items-center gap-2 rounded border border-sky-500/40 bg-sky-950/30 px-3 py-2 text-sm font-bold text-sky-100">
          <input
            type="checkbox"
            checked={draft.isCargoShip}
            onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, isCargoShip: event.target.checked, isNavalVessel: event.target.checked || current.isNavalVessel }))}
          />
          Cargo Ship
        </label>
        {draft.isNavalVessel ? (
          <div className="mt-3 grid gap-3 rounded border border-cyan-500/40 bg-cyan-950/20 p-3 sm:grid-cols-4">
            <label className="text-sm font-semibold text-zinc-300">Hitpoints (HP)
              <input type="number" min={1} value={draft.shipHp} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, shipHp: event.target.value === "" ? "" : Number(event.target.value) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" />
            </label>
            <label className="text-sm font-semibold text-zinc-300">Damage
              <input type="number" min={1} value={draft.shipDamage} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, shipDamage: event.target.value === "" ? "" : Number(event.target.value) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" />
            </label>
            <label className="text-sm font-semibold text-zinc-300">Reload speed
              <input type="number" min={0.1} step="0.1" value={draft.shipReloadSeconds} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, shipReloadSeconds: event.target.value === "" ? "" : Number(event.target.value) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" />
            </label>
            <label className="text-sm font-semibold text-zinc-300">Multi-Target max
              <input type="number" min={1} max={4} step={1} value={draft.shipMultiTargetMax} onChange={(event) => updateVehicleDraft(request.id, (current) => ({ ...current, shipMultiTargetMax: event.target.value === "" ? "" : Math.min(4, Math.max(1, Math.floor(Number(event.target.value)))) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100" />
            </label>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <CommandShell>
      <main className="mx-auto max-w-6xl">
        <SectionHeader eyebrow={profile?.role === "admin" ? "pavel console" : "nation queue"} title="Approval Queue" />
        {message ? <p className="mt-4 rounded border border-emerald-500/40 bg-emerald-950 p-3 text-sm text-emerald-200">{message}</p> : null}
        <CommandPanel className="mt-5 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-amber-300"><Filter size={16} /> Filters</span>
            <select value={factionFilter} onChange={(event) => setFactionFilter(event.target.value)} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100">
              <option value="all">All factions</option>
              {factions.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
            </select>
            <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100">
              <option value="all">All types</option>
              <option value="vehicle">Tank production</option>
              <option value="structure">Construction</option>
              <option value="division">Division creation</option>
            </select>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100">
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="denied">Denied</option>
            </select>
          </div>
        </CommandPanel>
        <div className="mt-5 grid gap-3">
          {filteredRequests.map((request) => (
            <CommandPanel key={request.id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-zinc-600 bg-zinc-950" style={{ color: request.nation?.color ?? "#f59e0b", boxShadow: `0 0 16px ${request.nation?.color ?? "#f59e0b"}55` }}>
                    <Shield size={22} />
                  </div>
                  <div>
                  <h2 className="font-black text-zinc-100">{requestPhrase(request)}</h2>
                  <p className="mt-1 flex items-center gap-2 text-sm text-zinc-300">
                    <span className="h-3 w-3 rounded-full border border-zinc-500" style={{ backgroundColor: request.nation?.color ?? "#71717a" }} />
                    {request.nation?.name ?? request.nation_id} · Leader/player: {request.player?.display_name ?? "Unassigned"}
                  </p>
                  <p className="mt-1 text-sm text-zinc-400">{request.request_type ?? "vehicle"} x{request.quantity} - {request.structure_type ?? "inventory/division"}</p>
                  {request.request_type === "vehicle" ? <p className="mt-2 text-sm text-zinc-200">Submitted vehicle name: <b>{request.name}</b></p> : null}
                  {request.design_description ? <p className="mt-2 max-w-3xl whitespace-pre-wrap rounded border border-zinc-700 bg-black/30 p-3 text-sm leading-6 text-zinc-200">{request.design_description}</p> : null}
                  {profile?.role === "admin" && request.status === "pending" && request.request_type === "vehicle" ? vehicleApprovalEditor(request) : null}
                  <p className="text-xs text-zinc-400">{new Date(request.created_at).toLocaleString()}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge tone={request.status === "pending" ? "warn" : request.status === "approved" ? "ok" : "danger"}>{request.status}</StatusBadge>
                  {profile?.role === "admin" && request.status === "pending" ? (
                    <>
                      <TacticalButton type="button" busy={busyId === request.id} title="Approve this request and apply it to inventory/map where needed." onClick={() => decide(request.id, "approved")}><CheckCircle2 size={16} /> Approve</TacticalButton>
                      <button type="button" title="Reject this request and refund reserved resources where applicable." disabled={busyId === request.id} onClick={() => decide(request.id, "denied")} className="flex items-center gap-2 rounded border border-red-500/70 bg-red-950 px-3 py-2 text-sm font-bold text-red-100 hover:bg-red-900 disabled:opacity-50">
                        <XCircle size={16} /> Reject
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            </CommandPanel>
          ))}
          {!filteredRequests.length ? <CommandPanel className="p-5 text-sm text-zinc-400">No approval requests match the current filters.</CommandPanel> : null}
        </div>
      </main>
    </CommandShell>
  );
}
