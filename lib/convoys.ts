import type { Unit } from "@/lib/types";

export const convoyResourceTypes = ["bp", "rp", "gold", "fuel", "currency", "tungsten", "uranium"] as const;

export function trucksNeededForCargo(amount: number) {
  return Math.max(1, Math.ceil(Math.max(0, amount) / 10));
}

export function findTruckModel(stats: Record<string, unknown>) {
  const models = ((stats.tank_models ?? stats.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {};
  const entry = Object.entries(models).find(([name, value]) => {
    const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const haystack = `${name} ${record.class ?? ""} ${record.vehicle_class ?? ""} ${record.notes ?? ""}`.toLowerCase();
    return haystack.includes("truck") || haystack.includes("transport");
  }) ?? Object.entries(models).find(([, value]) => {
    const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
    return String(record.class ?? record.vehicle_class ?? "").toLowerCase() === "wheeled";
  });
  if (!entry) return null;
  const [name, value] = entry;
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const count = typeof value === "number" ? value : Number(record.count ?? record.amount ?? record.quantity ?? 0);
  return { name, count, record };
}

export function updateTruckCount(stats: Record<string, unknown>, modelName: string, nextCount: number) {
  const tankModels = { ...(((stats.tank_models ?? {}) as Record<string, unknown>) ?? {}) };
  const inventory = { ...(((stats.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {}) };
  const current = tankModels[modelName] ?? inventory[modelName];
  if (current && typeof current === "object") {
    const updated = { ...(current as Record<string, unknown>), count: Math.max(0, nextCount) };
    if (tankModels[modelName]) tankModels[modelName] = updated;
    inventory[modelName] = updated;
  } else {
    inventory[modelName] = Math.max(0, nextCount);
  }
  stats.tank_models = tankModels;
  stats.vehicle_inventory = inventory;
}

export function isConvoy(unit: Pick<Unit, "unit_role" | "convoy_cargo" | "kind">) {
  return unit.unit_role === "convoy" || Boolean(unit.convoy_cargo) || /convoy/i.test(unit.kind);
}

export function convoyIconType(unit: Pick<Unit, "convoy_cargo">) {
  const resource = String(unit.convoy_cargo?.resource_type ?? "").toLowerCase();
  if (resource === "fuel") return "fuel";
  if (resource === "gold" || resource === "currency") return "gold";
  return "truck";
}

export function isMilitaryConvoy(unit: Pick<Unit, "convoy_cargo">) {
  return Boolean(unit.convoy_cargo?.military || unit.convoy_cargo?.escort_unit_ids?.length);
}

export function isReconUnit(unit: Pick<Unit, "kind" | "vehicle_composition" | "unit_role" | "convoy_cargo">) {
  if (isConvoy(unit)) return false;
  const haystack = `${unit.kind} ${Object.keys(unit.vehicle_composition ?? {}).join(" ")}`.toLowerCase();
  return /scout|recon|helicopter|aircraft|observation|patrol/.test(haystack);
}

export function reconRangeForUnit(unit: Pick<Unit, "kind" | "vehicle_composition">) {
  const haystack = `${unit.kind} ${Object.keys(unit.vehicle_composition ?? {}).join(" ")}`.toLowerCase();
  const scoutAircraft = /(?:scout|recon|observation|patrol).*(?:aircraft|plane)|(?:aircraft|plane).*(?:scout|recon|observation|patrol)/.test(haystack);
  if (/helicopter/.test(haystack)) return 2.5;
  if (scoutAircraft) return 3.5;
  if (/aircraft/.test(haystack)) return 14;
  if (/armou?red car|scout car|recon car/.test(haystack)) return 4.2;
  if (/scout|recon/.test(haystack)) return 7;
  return 3;
}
