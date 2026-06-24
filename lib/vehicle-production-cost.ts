export const productionResourceLabels: Record<string, string> = {
  bp: "BP",
  rp: "RP",
  gold: "Gold",
  currency: "Currency",
  fuel: "Fuel",
  tungsten: "Tungsten",
  uranium: "Uranium"
};

export const productionResourceKeys = Object.keys(productionResourceLabels);

export function approvedVehicleProductionCost(model: Record<string, unknown> | null | undefined) {
  const raw = model?.production_cost;
  if (!raw || typeof raw !== "object") return {} as Record<string, number>;
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([resource, amount]) => productionResourceKeys.includes(resource) && Number(amount) > 0)
      .map(([resource, amount]) => [resource, Number(amount)])
  ) as Record<string, number>;
}

export function approvedVehicleSubUnitPricing(model: Record<string, unknown> | null | undefined) {
  const raw = model?.sub_1bp_price ?? model?.subOneBpPrice;
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : model;
  if (!record || typeof record !== "object") return null;
  const enabled = record.enabled ?? model?.sub1BpEnabled ?? model?.sub_1bp_enabled;
  if (enabled !== true) return null;
  const resourceCost = approvedVehicleProductionCost({ production_cost: record.resource_cost ?? record.resourceCost });
  const unitsPerBatch = Number(record.units_per_batch ?? record.unitsPerBatch ?? record.vehicles_per_cost ?? record.vehiclesPerCost ?? model?.sub1BpUnitsPerBatch ?? model?.sub_1bp_units_per_batch ?? 0);
  if (!Object.keys(resourceCost).length || !Number.isInteger(unitsPerBatch) || unitsPerBatch <= 0) return null;
  return { resourceCost, unitsPerBatch };
}

export function multiplyProductionCost(cost: Record<string, number>, amount: number) {
  return Object.fromEntries(
    Object.entries(cost)
      .filter(([resource, value]) => productionResourceKeys.includes(resource) && Number(value) > 0)
      .map(([resource, value]) => [resource, Number(value) * amount])
  ) as Record<string, number>;
}

export function productionCostForCount(model: Record<string, unknown> | null | undefined, amount: number) {
  return productionOrderForAmount(model, amount).cost;
}

export function productionCostForVehicleCount(model: Record<string, unknown> | null | undefined, vehicleCount: number) {
  const subPricing = approvedVehicleSubUnitPricing(model);
  if (subPricing) return multiplyProductionCost(subPricing.resourceCost, vehicleCount / subPricing.unitsPerBatch);
  return multiplyProductionCost(approvedVehicleProductionCost(model), vehicleCount);
}

export function productionOrderForAmount(model: Record<string, unknown> | null | undefined, amount: number) {
  const normalizedAmount = Math.max(0, Number(amount) || 0);
  const subPricing = approvedVehicleSubUnitPricing(model);
  if (subPricing) {
    return {
      isSubOneBp: true,
      unitsPerBatch: subPricing.unitsPerBatch,
      producedCount: normalizedAmount * subPricing.unitsPerBatch,
      cost: multiplyProductionCost(subPricing.resourceCost, normalizedAmount)
    };
  }
  return {
    isSubOneBp: false,
    unitsPerBatch: 1,
    producedCount: normalizedAmount,
    cost: multiplyProductionCost(approvedVehicleProductionCost(model), normalizedAmount)
  };
}

export function productionCostEntries(cost: Record<string, number>) {
  return Object.entries(cost).filter(([resource, amount]) => productionResourceKeys.includes(resource) && Number(amount) > 0);
}
