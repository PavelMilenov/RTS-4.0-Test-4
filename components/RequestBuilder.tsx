"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { Check, Send } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { useFeedback } from "@/components/FeedbackProvider";
import { CommandPanel, CommandShell, SectionHeader, TacticalButton } from "@/components/command";
import type { TechCard, Tile, VehicleClass } from "@/lib/types";
import { vehicleFuelCosts } from "@/lib/fuel";
import { approvedVehicleProductionCost, approvedVehicleSubUnitPricing, productionCostEntries, productionOrderForAmount, productionResourceLabels } from "@/lib/vehicle-production-cost";
import { activeDoctrineModifiers, applyProductionDoctrineCost } from "@/lib/doctrines";
import { vehicleMetadataLines } from "@/lib/vehicle-metadata";

type Mode = "vehicle" | "structure" | "division";
type VehicleProductionMode = "existing" | "new_design" | "scrap";
type SpecialFeature = "Alt." | "None" | "Simplified Production";
type DivisionMapIcon = "tank" | "truck" | "infantry" | "armored_car" | "artillery" | "anti_tank";
type DivisionTemplate = {
  id: string;
  name: string;
  vehicle_composition: Record<string, number>;
  created_at?: string;
};

const divisionIconOptions: Array<{ value: DivisionMapIcon; label: string }> = [
  { value: "tank", label: "Tank" },
  { value: "truck", label: "Truck" },
  { value: "infantry", label: "Infantry" },
  { value: "armored_car", label: "Armored car" },
  { value: "artillery", label: "Artillery" },
  { value: "anti_tank", label: "Anti-tank" }
];
export function RequestBuilder({ mode, title }: { mode: Mode; title: string }) {
  const { token, loading } = useAuth();
  const { notify } = useFeedback();
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [cards, setCards] = useState<TechCard[]>([]);
  const [researched, setResearched] = useState<string[]>([]);
  const [assignedTreeId, setAssignedTreeId] = useState<string | null>(null);
  const [requests, setRequests] = useState<Array<Record<string, unknown>>>([]);
  const [stats, setStats] = useState<Record<string, unknown>>({});
  const [divisionTemplates, setDivisionTemplates] = useState<DivisionTemplate[]>([]);
  const [vehicleProductionMode, setVehicleProductionMode] = useState<VehicleProductionMode>("existing");
  const [existingModel, setExistingModel] = useState("");
  const [specialFeature, setSpecialFeature] = useState<SpecialFeature>("None");
  const [specialFeatureValue, setSpecialFeatureValue] = useState(1);
  const [newDesignDescription, setNewDesignDescription] = useState("");
  const [divisionComposition, setDivisionComposition] = useState<Record<string, number>>({});
  const [divisionIconOverride, setDivisionIconOverride] = useState<"" | DivisionMapIcon>("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [draft, setDraft] = useState({
    name: mode === "vehicle" ? "Medium tank batch" : mode === "structure" ? "Fortification" : "1st Division",
    quantity: 1,
    tech_card_id: "",
    tile_id: "",
    structure_type: "fortification",
    vehicle_class: "light" as VehicleClass,
    count: 1
  });
  const makeNewTank = mode === "vehicle" && vehicleProductionMode === "new_design";
  const isVehicleExistingMode = mode === "vehicle" && vehicleProductionMode === "existing";
  const isVehicleScrapMode = mode === "vehicle" && vehicleProductionMode === "scrap";
  const specialFeatureMax = specialFeature === "Alt." ? 10 : specialFeature === "Simplified Production" ? 4 : 0;

  async function load() {
    if (loading) return;
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    const [tilePayload, techPayload, requestPayload, mePayload, templatePayload] = await Promise.all([
      fetch("/api/tiles", { headers }).then((res) => res.json()),
      fetch("/api/tech", { headers }).then((res) => res.json()),
      fetch("/api/build-requests", { headers }).then((res) => res.json()),
      fetch("/api/me", { headers }).then((res) => res.json()),
      mode === "division" ? fetch("/api/division-templates", { headers }).then((res) => res.json()).catch(() => []) : Promise.resolve([])
    ]);
    setTiles(Array.isArray(tilePayload) ? tilePayload : []);
    setCards(Array.isArray(techPayload.cards) ? techPayload.cards : []);
    setResearched(Array.isArray(techPayload.researched) ? techPayload.researched : []);
    setAssignedTreeId(typeof techPayload.assigned_tree_id === "string" ? techPayload.assigned_tree_id : null);
    setRequests(Array.isArray(requestPayload) ? requestPayload : []);
    setStats((mePayload?.stats ?? {}) as Record<string, unknown>);
    setDivisionTemplates(Array.isArray(templatePayload) ? templatePayload : []);
  }

  useEffect(() => {
    void load();
  }, [loading, token]);

  const unlockedVehicleCards = useMemo(
    () => cards.filter((card) => researched.includes(card.id) && (card.preset.includes("gun") || card.preset.includes("armor") || card.preset.includes("engine") || card.preset.includes("artillery") || card.preset.includes("special"))),
    [cards, researched]
  );
  const tankModels = useMemo(() => {
    const inventory =
      stats.tank_models ??
      stats.vehicle_inventory ??
      (stats.raw_private_json as Record<string, unknown> | undefined)?.tank_models ??
      (stats.raw_private_json as Record<string, unknown> | undefined)?.vehicle_inventory ??
      {};
    if (!inventory || typeof inventory !== "object") return [];
    return Object.entries(inventory as Record<string, unknown>).map(([name, value]) => {
      if (typeof value === "number") return { name, count: value, vehicle_class: name as VehicleClass, description: "", metadataLines: [] as string[], production_cost: {} as Record<string, number>, is_naval_vessel: false, model: null as Record<string, unknown> | null };
      const record = value as Record<string, unknown>;
      return {
        name,
        count: Number(record.count ?? 0),
        vehicle_class: String(record.class ?? record.vehicle_class ?? record.fuel_class ?? "light") as VehicleClass,
        description: String(record.vehicle_class_description ?? record.class_description ?? ""),
        metadataLines: vehicleMetadataLines(record),
        production_cost: approvedVehicleProductionCost(record),
        is_naval_vessel: record.is_naval_vessel === true || record.isNavalVessel === true || record.unit_type === "ship",
        model: record
      };
    });
  }, [stats]);
  const selectedModel = tankModels.find((model) => model.name === existingModel) ?? null;
  const selectedCard = unlockedVehicleCards.find((card) => card.id === draft.tech_card_id) ?? null;
  const activeDoctrineMods = useMemo(() => activeDoctrineModifiers(cards, researched), [cards, researched]);
  const groundTankModels = tankModels.filter((model) => !model.is_naval_vessel);
  const selectedDivisionModels = groundTankModels
    .map((model) => ({ ...model, selected: Number(divisionComposition[model.name] ?? 0) }))
    .filter((model) => model.selected > 0);
  const availableGroundModelNames = useMemo(() => new Set(groundTankModels.map((model) => model.name)), [groundTankModels]);
  const unavailableDivisionModels = Object.entries(divisionComposition)
    .filter(([model, count]) => Number(count) > 0 && !availableGroundModelNames.has(model))
    .map(([model]) => model);
  const heaviestDivisionClass = selectedDivisionModels.reduce<VehicleClass | null>((highest, model) => {
    if (!highest) return model.vehicle_class;
    return vehicleFuelCosts[model.vehicle_class] > vehicleFuelCosts[highest] ? model.vehicle_class : highest;
  }, null);
  const selectedVehicleClass = mode === "vehicle" && !makeNewTank && selectedModel
    ? selectedModel.vehicle_class
    : mode === "division" && heaviestDivisionClass
      ? heaviestDivisionClass
      : draft.vehicle_class;
  const divisionTotal = selectedDivisionModels.reduce((sum, model) => sum + model.selected, 0);
  const automaticDivisionIcon = useMemo<DivisionMapIcon>(() => {
    const totals: Record<DivisionMapIcon, number> = { tank: 0, truck: 0, infantry: 0, armored_car: 0, artillery: 0, anti_tank: 0 };
    for (const model of selectedDivisionModels) {
      const haystack = `${model.name} ${model.vehicle_class}`.toLowerCase();
      if (/anti[- ]?tank|at gun|pak|tank destroyer|jagdpanzer/.test(haystack)) totals.anti_tank += model.selected;
      else if (/artillery|howitzer|field gun|cannon|spg|gun crew/.test(haystack)) totals.artillery += model.selected;
      else if (/armou?red car|scout car|recon car/.test(haystack)) totals.armored_car += model.selected;
      else if (/truck|transport|lorry/.test(haystack) || model.vehicle_class === "wheeled") totals.truck += model.selected;
      else if (/infantry|militia|foot|rifle/.test(haystack)) totals.infantry += model.selected;
      else totals.tank += model.selected;
    }
    return (Object.entries(totals).sort((a, b) => b[1] - a[1])[0]?.[0] as DivisionMapIcon | undefined) ?? "tank";
  }, [selectedDivisionModels]);
  const selectedDivisionIcon = divisionIconOverride || automaticDivisionIcon;
  const classCost = {
    wheeled: { bp: 1, rp: 0, gold: 0.5, currency: 0, fuel: 0 },
    tankette: { bp: 1, rp: 0, gold: 0.5, currency: 0, fuel: 0 },
    light: { bp: 1, rp: 0, gold: 1, currency: 0, fuel: 0 },
    medium: { bp: 2, rp: 0, gold: 1, currency: 0, fuel: 0 },
    heavy: { bp: 4, rp: 0, gold: 2, currency: 0, fuel: 0 },
    super_heavy: { bp: 6, rp: 0, gold: 4, currency: 0, fuel: 0 }
  }[selectedVehicleClass] ?? { bp: 1, rp: 0, gold: 1, currency: 0, fuel: 0 };
  const classAliases: Record<string, string[]> = {
    wheeled: ["armored car", "wheeled", "scout car"],
    tankette: ["tankette"],
    light: ["light tank", "scout tank", "e-10", "e-25"],
    medium: ["medium tank", "cruiser tank", "advanced medium", "mbt", "e-50"],
    heavy: ["heavy tank", "advanced heavy", "e-75"],
    super_heavy: ["super heavy", "landship", "landkreuzer", "e-100"]
  };
  const selectedClassCard = cards.find((card) => {
    if (assignedTreeId && card.tree_id !== assignedTreeId) return false;
    if (!card.preset.includes("vehicle") && card.category.toLowerCase() !== "vehicle") return false;
    const name = card.name.toLowerCase();
    return (classAliases[selectedVehicleClass] ?? [selectedVehicleClass.replace("_", " ")]).some((alias) => name.includes(alias));
  }) ?? null;
  const perVehicleCost = selectedClassCard
    ? {
        bp: Number(selectedClassCard.cost_bp ?? 0),
        rp: Number(selectedClassCard.cost_rp ?? 0),
        gold: Number(selectedClassCard.cost_gold ?? 0),
        currency: 0,
        fuel: Number(selectedClassCard.cost_fuel ?? 0)
      }
    : classCost;
  const moduleCost = selectedCard?.stats?.production_cost && typeof selectedCard.stats.production_cost === "object"
    ? selectedCard.stats.production_cost as Record<string, number>
    : {};
  const existingModelCost = selectedModel?.production_cost ?? {};
  const selectedModelForPricing = useMemo(() => {
    if (!selectedModel?.model) return selectedModel ? { production_cost: existingModelCost } : null;
    if (approvedVehicleSubUnitPricing(selectedModel.model)) return selectedModel.model;
    const adjusted = applyProductionDoctrineCost(selectedModel.name, selectedModel.model, existingModelCost, activeDoctrineMods).cost;
    return { ...selectedModel.model, production_cost: adjusted };
  }, [activeDoctrineMods, existingModelCost, selectedModel]);
  const selectedSubOneBpWarning = selectedModel?.model && approvedVehicleSubUnitPricing(selectedModel.model) && activeDoctrineMods.some((modifier) => modifier.type === "production_price")
    ? "Production price doctrines do not apply to Sub-1BP vehicles."
    : "";
  const selectedProductionOrder = mode === "vehicle" && selectedModel
    ? productionOrderForAmount(selectedModelForPricing ?? { production_cost: existingModelCost }, Number(draft.quantity))
    : null;
  const productionCost = mode === "vehicle" && makeNewTank
      ? { bp: 0, rp: 0, gold: 0, currency: 0, fuel: 0 }
      : mode === "vehicle" && selectedModel
      ? selectedProductionOrder?.cost ?? {}
      : mode === "vehicle"
      ? {
          bp: (perVehicleCost.bp ?? 0) * draft.count + Number(moduleCost.bp ?? 0),
          rp: (perVehicleCost.rp ?? 0) * draft.count + Number(moduleCost.rp ?? 0),
          gold: (perVehicleCost.gold ?? 0) * draft.count + Number(moduleCost.gold ?? 0),
          currency: (perVehicleCost.currency ?? 0) * draft.count + Number(moduleCost.currency ?? 0),
          fuel: (perVehicleCost.fuel ?? 0) * draft.count + Number(moduleCost.fuel ?? 0)
        }
      : mode === "division"
        ? { bp: 0, rp: 0, gold: 0, currency: 0, fuel: 0 }
        : { bp: 5, rp: 0, gold: 0, currency: 0, fuel: 0 };
  const previewCostEntries = productionCostEntries(productionCost);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    const modelName = mode === "vehicle" && !makeNewTank && selectedModel ? selectedModel.name : draft.name.trim();
    if (isVehicleExistingMode || isVehicleScrapMode) {
      if (!selectedModel) {
        const detail = "Select an existing vehicle model first.";
        setMessage(detail);
        notify({ tone: "error", title: "Vehicle order blocked", detail });
        setSubmitting(false);
        return;
      }
      if (isVehicleScrapMode && Number(draft.quantity) > selectedModel.count) {
        const detail = `${selectedModel.name} only has ${selectedModel.count} vehicle${selectedModel.count === 1 ? "" : "s"} available.`;
        setMessage(detail);
        notify({ tone: "error", title: "Scrap blocked", detail });
        setSubmitting(false);
        return;
      }
      const response = await fetch("/api/produce", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          action: isVehicleScrapMode ? "scrap" : "produce",
          modelName,
          amount: Number(draft.quantity),
          special_feature: specialFeature === "None" ? null : specialFeature,
          special_feature_value: specialFeature === "None" ? null : specialFeatureValue
        })
      });
      const payload = await response.json().catch(() => ({}));
      const producedCount = Number(payload.producedCount ?? draft.quantity);
      const detail = response.ok
        ? isVehicleScrapMode
          ? `Scrapped ${draft.quantity} ${modelName}. Refund returned to inventory.`
          : `Produced ${producedCount} ${modelName}. Resources deducted automatically.`
        : payload.error ?? (isVehicleScrapMode ? "Scrap failed." : "Production failed.");
      setMessage(detail);
      notify({ tone: response.ok ? "success" : "error", title: response.ok ? (isVehicleScrapMode ? "Scrap complete" : "Production complete") : (isVehicleScrapMode ? "Scrap failed" : "Production failed"), detail });
      await load();
      setSubmitting(false);
      return;
    }
    if (mode === "division") {
      if (unavailableDivisionModels.length) {
        const detail = `Template includes unavailable vehicle type${unavailableDivisionModels.length === 1 ? "" : "s"}: ${unavailableDivisionModels.join(", ")}.`;
        setMessage(detail);
        notify({ tone: "error", title: "Division blocked", detail });
        setSubmitting(false);
        return;
      }
      if (!divisionTotal) {
        const detail = "Select actual tank models from inventory before creating a division.";
        setMessage(detail);
        notify({ tone: "error", title: "Division blocked", detail });
        setSubmitting(false);
        return;
      }
      const overdrawn = selectedDivisionModels.find((model) => model.selected > model.count);
      if (overdrawn) {
        const detail = `${overdrawn.name} only has ${overdrawn.count} available.`;
        setMessage(detail);
        notify({ tone: "error", title: "Division blocked", detail });
        setSubmitting(false);
        return;
      }
    }
    const vehicleComposition = mode === "division"
      ? Object.fromEntries(selectedDivisionModels.map((model) => [model.name, model.selected]))
      : { [selectedVehicleClass]: draft.count };
    const body = {
      request_type: mode,
      name: mode === "vehicle" ? `Register tank model: ${modelName}` : modelName,
      quantity: mode === "division" ? divisionTotal : Number(draft.quantity),
      tech_card_id: mode === "vehicle" && makeNewTank ? null : null,
      tile_id: mode === "structure" ? draft.tile_id : null,
      structure_type: mode === "structure" ? draft.structure_type : null,
      vehicle_composition: mode === "vehicle" || mode === "division" ? vehicleComposition : undefined,
      production_cost: productionCost,
      reserved_cost: productionCost,
      vehicle_class: selectedVehicleClass,
      model_name: modelName,
      map_icon: mode === "division" ? selectedDivisionIcon : undefined,
      existing_model: mode === "vehicle" && !makeNewTank,
      design_description: mode === "vehicle" && makeNewTank ? newDesignDescription.trim() : undefined,
      special_feature: mode === "vehicle" && !makeNewTank && specialFeature !== "None" ? specialFeature : undefined,
      special_feature_value: mode === "vehicle" && !makeNewTank && specialFeature !== "None" ? specialFeatureValue : undefined
    };
    const response = await fetch("/api/build-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body)
    });
    const payload = await response.json().catch(() => ({}));
    const successMessage = mode === "vehicle"
      ? "New vehicle design registration sent to Pavel for approval."
      : "Order auto-approved: resources and rules validated.";
    const detail = response.ok ? successMessage : payload.error ?? "Request failed.";
    setMessage(detail);
    notify({ tone: response.ok ? "success" : "error", title: response.ok ? "Order accepted" : "Order failed", detail });
    await load();
    setSubmitting(false);
  }

  function divisionTemplateSummary(template: DivisionTemplate) {
    const entries = Object.entries(template.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
    if (!entries.length) return "No vehicles saved.";
    const summary = entries.slice(0, 4).map(([model, count]) => `${count}x ${model}`).join(", ");
    return entries.length > 4 ? `${summary}, +${entries.length - 4} more` : summary;
  }

  async function saveDivisionTemplate() {
    const composition = Object.fromEntries(Object.entries(divisionComposition).map(([model, count]) => [model, Math.floor(Number(count))]).filter(([model, count]) => model && Number(count) > 0));
    if (!draft.name.trim() || !Object.keys(composition).length) {
      const detail = "Choose a division name and at least one vehicle before saving a template.";
      setMessage(detail);
      notify({ tone: "error", title: "Template not saved", detail });
      return;
    }
    const response = await fetch("/api/division-templates", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ name: draft.name.trim(), vehicle_composition: composition })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = payload.error ?? "Template save failed.";
      setMessage(detail);
      notify({ tone: "error", title: "Template not saved", detail });
      return;
    }
    setDivisionTemplates((current) => [payload as DivisionTemplate, ...current]);
    const detail = "Division template saved.";
    setMessage(detail);
    notify({ tone: "success", title: "Template saved", detail });
  }

  function loadDivisionTemplate(template: DivisionTemplate) {
    setDraft((current) => ({ ...current, name: template.name }));
    setDivisionComposition(Object.fromEntries(Object.entries(template.vehicle_composition ?? {}).map(([model, count]) => [model, Math.max(0, Math.floor(Number(count)))])));
    const missing = Object.keys(template.vehicle_composition ?? {}).filter((model) => !availableGroundModelNames.has(model));
    const detail = missing.length
      ? `Template loaded, but unavailable vehicle type${missing.length === 1 ? "" : "s"} must be fixed: ${missing.join(", ")}.`
      : "Division template loaded.";
    setMessage(detail);
    notify({ tone: missing.length ? "info" : "success", title: missing.length ? "Template needs attention" : "Template loaded", detail });
  }

  async function deleteDivisionTemplate(template: DivisionTemplate) {
    if (!window.confirm(`Delete template "${template.name}"? This will not delete any divisions or vehicles.`)) return;
    const response = await fetch("/api/division-templates", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ id: template.id })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = payload.error ?? "Template delete failed.";
      setMessage(detail);
      notify({ tone: "error", title: "Template not deleted", detail });
      return;
    }
    setDivisionTemplates((current) => current.filter((item) => item.id !== template.id));
    const detail = "Division template deleted.";
    setMessage(detail);
    notify({ tone: "success", title: "Template deleted", detail });
  }

  return (
    <CommandShell>
      <main className="mx-auto grid max-w-6xl gap-5 lg:grid-cols-[420px_1fr]">
        <CommandPanel className="p-5">
          <form onSubmit={submit}>
            <SectionHeader eyebrow={mode === "vehicle" ? "production command" : "automatic validation"} title={title} />
            <label className="mt-5 block text-sm font-semibold text-zinc-300">{mode === "vehicle" ? "Add Vehicle Name" : "Request name"}</label>
            <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={mode === "vehicle" ? 100 : undefined} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required />

            {mode === "vehicle" ? (
              <>
                <div className="mt-4 grid gap-2">
                  <button type="button" onClick={() => setVehicleProductionMode("existing")} className={`w-full rounded border px-3 py-2 text-sm font-black uppercase tracking-wide ${vehicleProductionMode === "existing" ? "border-emerald-300 bg-emerald-400 text-black" : "border-emerald-500/50 bg-emerald-950/40 text-emerald-100"}`}>
                    Produce Existing Models
                  </button>
                  <button type="button" onClick={() => setVehicleProductionMode("new_design")} className={`w-full rounded border px-3 py-2 text-sm font-black uppercase tracking-wide ${vehicleProductionMode === "new_design" ? "border-sky-200 bg-sky-400 text-black shadow-[0_0_18px_rgba(56,189,248,0.28)]" : "border-sky-400/60 bg-sky-950/40 text-sky-100"}`}>
                    Register New Design
                  </button>
                  <button type="button" onClick={() => setVehicleProductionMode("scrap")} className={`w-full rounded border px-3 py-2 text-sm font-black uppercase tracking-wide ${vehicleProductionMode === "scrap" ? "border-red-300 bg-red-600 text-white" : "border-red-500/60 bg-red-950/40 text-red-100"}`}>
                    Scrap/Remove from service
                  </button>
                </div>
                {!makeNewTank ? (
                  <>
                    <label className="mt-4 block text-sm font-semibold text-zinc-300">
                      Existing vehicle/design
                      <select value={existingModel} onChange={(event) => setExistingModel(event.target.value)} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required>
                        <option value="">Select existing model</option>
                        {tankModels.map((model) => <option key={model.name} value={model.name}>{model.name}</option>)}
                      </select>
                      {selectedModel?.description ? <span className="mt-1 block whitespace-pre-line text-xs font-normal leading-5 text-zinc-500">{selectedModel.description}</span> : null}
                      {selectedModel?.metadataLines.map((line) => <span key={line} className="mt-1 block text-xs font-normal leading-5 text-zinc-500">{line}</span>)}
                    </label>
                    <div className="mt-3 rounded border border-zinc-800 bg-black/25 p-3 text-xs text-zinc-300">
                      <p className="font-black uppercase tracking-[0.18em] text-zinc-500">Vehicle list</p>
                      <div className="mt-2 grid gap-1">
                        {tankModels.map((model) => (
                          <div key={model.name} className="grid grid-cols-[1fr_auto] gap-3">
                            <span>
                              <span className="block text-zinc-200">{model.name}</span>
                              {model.description ? <span className="block whitespace-pre-line text-[11px] leading-4 text-zinc-500">{model.description}</span> : null}
                              {model.metadataLines.map((line) => <span key={line} className="block text-[11px] leading-4 text-zinc-500">{line}</span>)}
                            </span>
                            <span className={model.count === 0 ? "font-bold text-red-400" : model.count === 1 ? "font-bold text-yellow-300" : "text-zinc-200"}>{model.count} owned</span>
                          </div>
                        ))}
                        {!tankModels.length ? <p className="text-amber-200">No approved vehicle designs found in your nation stats yet.</p> : null}
                      </div>
                    </div>
                    {!isVehicleScrapMode ? (
                      <div className="mt-4 grid gap-3 rounded border border-zinc-800 bg-zinc-950/70 p-3">
                        <label className="block text-sm font-semibold text-zinc-300">
                          Special feature/alt?
                          <select value={specialFeature} onChange={(event) => {
                            const next = event.target.value as SpecialFeature;
                            setSpecialFeature(next);
                            setSpecialFeatureValue(1);
                          }} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                            {["Alt.", "None", "Simplified Production"].map((item) => <option key={item}>{item}</option>)}
                          </select>
                        </label>
                        {specialFeature !== "None" ? (
                          <input
                            aria-label={`${specialFeature} value`}
                            type="number"
                            min={1}
                            max={specialFeatureMax}
                            value={specialFeatureValue}
                            onChange={(event) => setSpecialFeatureValue(Math.min(specialFeatureMax, Math.max(1, Number(event.target.value) || 1)))}
                            className="w-24 rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100"
                          />
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <label className="mt-4 block text-sm font-semibold text-zinc-300">
                    Describe vehicle class, maintenance cost, additional info, etc.
                    <textarea
                      value={newDesignDescription}
                      onChange={(event) => setNewDesignDescription(event.target.value)}
                      maxLength={2000}
                      className="mt-1 h-48 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm leading-6 text-zinc-100"
                      required
                    />
                    <span className="mt-1 block text-xs text-zinc-500">{newDesignDescription.length}/2000</span>
                  </label>
                )}
                {!makeNewTank ? <p className="mt-2 text-xs text-zinc-400">Vehicle class prices are per-vehicle production prices. You do not need to research a class before producing that class.</p> : null}
              </>
            ) : null}

            {mode === "structure" ? (
              <label className="mt-4 block text-sm font-semibold text-zinc-300">
                Owned tile
                <select value={draft.tile_id} onChange={(event) => setDraft({ ...draft, tile_id: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required>
                  <option value="">Select tile</option>
                  {tiles.map((tile) => <option key={tile.id} value={tile.id}>{tile.label}</option>)}
                </select>
              </label>
            ) : null}

            {mode === "structure" ? (
              <label className="mt-4 block text-sm font-semibold text-zinc-300">
                Structure
                <select value={draft.structure_type} onChange={(event) => setDraft({ ...draft, structure_type: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                  {["warehouse", "city", "fortification", "artillery"].map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
            ) : null}

            {mode === "division" ? (
              <div className="mt-4 rounded border border-zinc-700 bg-zinc-950 p-3">
                <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-300">Actual Tank Inventory</p>
                <p className="mt-1 text-xs text-zinc-400">Divisions use real named tank models from your imported/approved inventory.</p>
                {unavailableDivisionModels.length ? (
                  <p className="mt-2 rounded border border-red-500/50 bg-red-950/60 px-3 py-2 text-xs font-bold text-red-100">
                    Unavailable saved vehicle type{unavailableDivisionModels.length === 1 ? "" : "s"}: {unavailableDivisionModels.join(", ")}. Remove or replace them before submitting.
                  </p>
                ) : null}
                <div className="mt-3 space-y-2">
                  {groundTankModels.map((model) => (
                    <label key={model.name} className="grid gap-2 rounded border border-zinc-800 bg-black/30 p-2 text-sm text-zinc-300 sm:grid-cols-[1fr_92px]">
                      <span>
                        <b className="text-zinc-100">{model.name}</b>
                        {model.description ? <span className="block whitespace-pre-line text-xs leading-5 text-zinc-500">{model.description}</span> : null}
                        {model.metadataLines.map((line) => <span key={line} className="block text-xs leading-5 text-zinc-500">{line}</span>)}
                        <span className="block text-xs text-zinc-500">Available {model.count} / class {model.vehicle_class} / fuel tier {vehicleFuelCosts[model.vehicle_class] ?? 1}F</span>
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={model.count}
                        value={divisionComposition[model.name] ?? 0}
                        onChange={(event) => setDivisionComposition((current) => ({ ...current, [model.name]: Number(event.target.value) }))}
                        className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-100"
                      />
                    </label>
                  ))}
                  {!groundTankModels.length ? <p className="text-sm text-amber-200">No approved ground vehicle models found in your nation stats yet.</p> : null}
                </div>
                <label className="mt-4 block text-sm font-semibold text-zinc-300">
                  Map icon
                  <select value={divisionIconOverride || automaticDivisionIcon} onChange={(event) => setDivisionIconOverride(event.target.value as DivisionMapIcon)} className="mt-1 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100">
                    {divisionIconOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                  <span className="mt-1 block text-xs text-zinc-500">Auto default: {divisionIconOptions.find((option) => option.value === automaticDivisionIcon)?.label ?? "Tank"}. Change this to override before creating the division.</span>
                </label>
                <button type="button" onClick={() => void saveDivisionTemplate()} className="mt-4 w-full rounded border border-emerald-400/70 bg-emerald-500 px-3 py-2 text-sm font-black uppercase tracking-wide text-black hover:bg-emerald-400">
                  Save Division as Template
                </button>
              </div>
            ) : null}

            {mode === "vehicle" && !makeNewTank ? (
              <div className="mt-4 grid grid-cols-2 gap-3">
                {!isVehicleScrapMode ? (
                  <label className="text-sm font-semibold text-zinc-300">
                    Select Vehicle class
                    <select value={draft.vehicle_class} onChange={(event) => setDraft({ ...draft, vehicle_class: event.target.value as VehicleClass })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                      {["wheeled", "tankette", "light", "medium", "heavy", "super_heavy"].map((item) => <option key={item}>{item}</option>)}
                    </select>
                  </label>
                ) : null}
                <label className="text-sm font-semibold text-zinc-300">
                  {selectedProductionOrder?.isSubOneBp && !isVehicleScrapMode ? "Batches" : "Count"}
                  <input
                    type="number"
                    min={1}
                    max={isVehicleScrapMode ? selectedModel?.count ?? 1 : undefined}
                    value={draft.quantity}
                    onChange={(event) => {
                      const typed = Math.max(1, Number(event.target.value) || 1);
                      const next = isVehicleScrapMode ? Math.min(selectedModel?.count ?? typed, typed) : typed;
                      setDraft({ ...draft, count: next, quantity: next });
                    }}
                    className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
                  />
                </label>
              </div>
            ) : null}

            {!isVehicleScrapMode && !makeNewTank ? <div className="mt-4 rounded border border-amber-500/40 bg-amber-950/30 p-3 text-sm text-amber-100">
              <p className="font-bold">Cost preview</p>
              <p className="mt-1">
                {previewCostEntries.length ? previewCostEntries.map(([resource, amount]) => `${productionResourceLabels[resource]} ${amount}`).join(" / ") : "No resource cost assigned"}
              </p>
              {mode === "vehicle" ? <p className="mt-2 text-xs text-amber-200/80">This is the cost to make actual vehicles. Vehicle classes are not research locks.</p> : null}
              {mode === "vehicle" && selectedModel && selectedProductionOrder?.isSubOneBp ? <p className="mt-1 text-xs text-emerald-200/80">Sub-1BP batch pricing: {draft.quantity} batch{Number(draft.quantity) === 1 ? "" : "es"} makes {selectedProductionOrder.producedCount} vehicle{selectedProductionOrder.producedCount === 1 ? "" : "s"}.</p> : null}
              {selectedSubOneBpWarning ? <p className="mt-1 text-xs text-amber-200">{selectedSubOneBpWarning}</p> : null}
              {mode === "vehicle" && selectedModel ? <p className="mt-1 text-xs text-emerald-200/80">Using admin-approved production cost for {selectedModel.name}.</p> : null}
              {mode === "vehicle" && !selectedModel && selectedClassCard ? <p className="mt-1 text-xs text-emerald-200/80">Using tech tree class price: {selectedClassCard.name}.</p> : null}
              {mode === "division" ? <p className="mt-2 text-xs text-amber-200/80">Division composition: {selectedDivisionModels.map((model) => `${model.selected}x ${model.name}`).join(", ") || "none"} / total {divisionTotal} / heaviest tier {heaviestDivisionClass ?? "none"}.</p> : null}
            </div> : isVehicleScrapMode ? (
              <div className="mt-4 rounded border border-red-500/40 bg-red-950/30 p-3 text-sm text-red-100">
                Scrapping returns 50% of the selected vehicle model&apos;s production resources, with a minimum total refund of 0.5 resource.
              </div>
            ) : null}

            {message ? <p className="mt-4 rounded border border-amber-500/50 bg-amber-950 p-3 text-sm text-amber-200">{message}</p> : null}
            <TacticalButton busy={submitting} variant={isVehicleScrapMode ? "danger" : "primary"} className="mt-5 w-full" title="Submit this order after validating resources and rules.">
              {isVehicleExistingMode ? <Check size={17} /> : isVehicleScrapMode ? null : <Send size={17} />}
              {submitting ? "Processing..." : isVehicleExistingMode ? "Produce Vehicles" : isVehicleScrapMode ? "To the Scrapyard!" : "Submit Request"}
            </TacticalButton>
          </form>
        </CommandPanel>

        <CommandPanel className="p-5">
          {mode === "division" ? (
            <div className="mb-5 rounded border border-emerald-500/30 bg-emerald-950/10 p-4">
              <SectionHeader eyebrow="templates" title="Division Templates" />
              <div className="mt-4 space-y-3">
                {divisionTemplates.map((template) => {
                  const missing = Object.keys(template.vehicle_composition ?? {}).filter((model) => !availableGroundModelNames.has(model));
                  return (
                    <article key={template.id} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-black text-zinc-100">{template.name}</p>
                          <p className="mt-1 text-xs leading-5 text-zinc-400">{divisionTemplateSummary(template)}</p>
                          {missing.length ? <p className="mt-1 text-xs font-bold text-red-300">Unavailable: {missing.join(", ")}</p> : null}
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => loadDivisionTemplate(template)} className="rounded border border-emerald-400/70 bg-emerald-500 px-3 py-2 text-xs font-black uppercase text-black">
                          Use
                        </button>
                        <button type="button" onClick={() => void deleteDivisionTemplate(template)} className="rounded border border-red-500/70 bg-red-950 px-3 py-2 text-xs font-black uppercase text-red-100">
                          Delete
                        </button>
                      </div>
                    </article>
                  );
                })}
                {!divisionTemplates.length ? <p className="text-sm text-zinc-400">No saved division templates yet.</p> : null}
              </div>
            </div>
          ) : null}
          <SectionHeader eyebrow="queue" title="Your Requests" />
          <div className="mt-4 space-y-3">
            {requests.map((request) => (
              <article key={String(request.id)} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm">
                <p className="font-bold text-zinc-100">{String(request.name)}</p>
                <p className="text-zinc-400">{String(request.request_type)} - {String(request.status)}</p>
              </article>
            ))}
            {!requests.length ? <p className="text-sm text-zinc-400">No requests submitted yet.</p> : null}
          </div>
        </CommandPanel>
      </main>
    </CommandShell>
  );
}
