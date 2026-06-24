import { approvedVehicleSubUnitPricing, productionResourceKeys } from "@/lib/vehicle-production-cost";
import type { TechCard } from "@/lib/types";

export type DoctrineModifierType = "speed_kph" | "view_range_pixels" | "fuel_consumption" | "production_price" | "ship_hp" | "ship_damage";
export type DoctrineTarget = "ground_all" | "ships_all" | "specific_model";

export type DoctrineModifier = {
  id?: string;
  type: DoctrineModifierType;
  target: DoctrineTarget;
  value: number;
  modelName?: string | null;
  resource?: string | null;
};

export function doctrineModifiersFromCard(card: TechCard | Record<string, unknown> | null | undefined): DoctrineModifier[] {
  const stats = (card?.stats && typeof card.stats === "object" ? card.stats : {}) as Record<string, unknown>;
  const raw = stats.doctrine_modifiers ?? stats.doctrineModifiers;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    const type = String(record.type ?? "") as DoctrineModifierType;
    if (!["speed_kph", "view_range_pixels", "fuel_consumption", "production_price", "ship_hp", "ship_damage"].includes(type)) return [];
    const value = Number(record.value ?? 0);
    if (!Number.isFinite(value) || value === 0) return [];
    const defaultTarget = type === "ship_hp" || type === "ship_damage" ? "ships_all" : "ground_all";
    const target = String(record.target ?? defaultTarget) as DoctrineTarget;
    const resource = record.resource ? String(record.resource) : null;
    if (type === "production_price" && (!resource || !productionResourceKeys.includes(resource))) return [];
    return [{
      id: record.id ? String(record.id) : undefined,
      type,
      target: ["ground_all", "ships_all", "specific_model"].includes(target) ? target : defaultTarget,
      value,
      modelName: record.modelName ? String(record.modelName) : record.model_name ? String(record.model_name) : null,
      resource
    }];
  });
}

export function isDoctrineCard(card: TechCard | Record<string, unknown> | null | undefined) {
  const stats = (card?.stats && typeof card.stats === "object" ? card.stats : {}) as Record<string, unknown>;
  return String(card?.category ?? "").toLowerCase() === "doctrines" ||
    String(card?.preset ?? "").toLowerCase() === "doctrine" ||
    stats.unlock_kind === "doctrine" ||
    doctrineModifiersFromCard(card).length > 0;
}

export function activeDoctrineModifiers(cards: TechCard[], researchedIds: string[] | undefined, options?: { includeProduction?: boolean }) {
  const researched = new Set(researchedIds ?? []);
  return cards
    .filter((card) => researched.has(card.id) && isDoctrineCard(card))
    .flatMap((card) => doctrineModifiersFromCard(card))
    .filter((modifier) => options?.includeProduction !== false || modifier.type !== "production_price");
}

export function doctrineAppliesToModel(modifier: DoctrineModifier, modelName: string, model: Record<string, unknown> | null | undefined, isShip: boolean) {
  if (modifier.target === "specific_model") return String(modifier.modelName ?? "").toLowerCase() === modelName.toLowerCase();
  if (modifier.target === "ships_all") return isShip;
  if (modifier.target === "ground_all") return !isShip;
  const fallbackShipModifier = modifier.type === "ship_hp" || modifier.type === "ship_damage";
  return fallbackShipModifier ? isShip : !isShip;
}

export function addDoctrineValue(base: number, modifiers: DoctrineModifier[], type: DoctrineModifierType, modelName: string, model: Record<string, unknown> | null | undefined, isShip: boolean) {
  const delta = modifiers
    .filter((modifier) => modifier.type === type && doctrineAppliesToModel(modifier, modelName, model, isShip))
    .reduce((sum, modifier) => sum + Number(modifier.value), 0);
  return { base, delta, value: Math.max(0, base + delta) };
}

export function applyProductionDoctrineCost(modelName: string, model: Record<string, unknown>, baseCost: Record<string, number>, modifiers: DoctrineModifier[]) {
  if (approvedVehicleSubUnitPricing(model)) return { cost: baseCost, ignoredSubOneBp: modifiers.some((modifier) => modifier.type === "production_price") };
  const isShip = model.unit_type === "ship" || model.is_naval_vessel === true || model.isNavalVessel === true || Number(model.ship_hp ?? model.ship_max_hp ?? 0) > 0;
  const cost = { ...baseCost };
  for (const modifier of modifiers) {
    if (modifier.type !== "production_price" || !modifier.resource) continue;
    if (!doctrineAppliesToModel(modifier, modelName, model, isShip)) continue;
    cost[modifier.resource] = Math.max(0, Number(cost[modifier.resource] ?? 0) + Number(modifier.value));
  }
  return { cost: Object.fromEntries(Object.entries(cost).filter(([, amount]) => Number(amount) > 0)), ignoredSubOneBp: false };
}
