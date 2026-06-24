import type { VehicleComposition } from "@/lib/types";

export const vehicleFuelCosts = {
  wheeled: 0.5,
  tankette: 0.5,
  light: 1,
  medium: 2,
  heavy: 4,
  super_heavy: 6
} as const;

export function estimateMovementFuelCost(composition?: VehicleComposition | null) {
  const entries = Object.entries(composition ?? {}).filter(([, count]) => Number(count) > 0);
  if (!entries.length) return 1;
  const highest = Math.max(...entries.map(([type]) => vehicleFuelCosts[type as keyof typeof vehicleFuelCosts] ?? 1));
  return highest;
}

export function paidFuelTurnsForComposition(
  composition: VehicleComposition | null | undefined,
  tankModels: Record<string, unknown> | null | undefined
) {
  const entries = Object.entries(composition ?? {}).filter(([, count]) => Number(count) > 0);
  if (!entries.length) return 0;
  const turns = entries.map(([modelName]) => {
    const model = tankModels?.[modelName];
    if (model && typeof model === "object") {
      const record = model as Record<string, unknown>;
      return Number(record.fuel_turns ?? record.fuelTurns ?? 1);
    }
    return Number(vehicleFuelCosts[modelName as keyof typeof vehicleFuelCosts] ?? 1);
  });
  return Math.max(0, Math.min(...turns.map((turn) => Number.isFinite(turn) ? turn : 1)));
}
