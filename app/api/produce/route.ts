import { NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { approvedVehicleProductionCost, approvedVehicleSubUnitPricing, multiplyProductionCost, productionOrderForAmount } from "@/lib/vehicle-production-cost";
import { activeDoctrineModifiers, addDoctrineValue, applyProductionDoctrineCost } from "@/lib/doctrines";

const produceSchema = z.object({
  action: z.enum(["produce", "scrap"]).default("produce"),
  modelName: z.string().min(1),
  amount: z.number().int().min(1),
  special_feature: z.string().nullable().optional(),
  special_feature_value: z.number().int().min(1).nullable().optional()
});
function addResource(stats: Record<string, unknown>, resource: string, amount: number) {
  stats[resource] = Number(stats[resource] ?? 0) + amount;
  if (resource === "currency") stats.money = Number(stats.money ?? 0) + amount;
}

function subtractResource(stats: Record<string, unknown>, resource: string, amount: number) {
  stats[resource] = Number(stats[resource] ?? 0) - amount;
  if (resource === "currency") stats.money = Number(stats.money ?? 0) - amount;
}

function flagEnabled(value: unknown) {
  return value === true || String(value).toLowerCase() === "true" || String(value).toLowerCase() === "yes";
}

function doctrineModifiersForNation(store: ReturnType<typeof demoStore>, nationId: string) {
  return activeDoctrineModifiers(store.techCards, store.researched[nationId] ?? []);
}

function productionOrderWithDoctrines(store: ReturnType<typeof demoStore>, nationId: string, modelName: string, model: Record<string, unknown>, amount: number) {
  const subPricing = approvedVehicleSubUnitPricing(model);
  if (subPricing) return { ...productionOrderForAmount(model, amount), doctrineWarning: "Production price doctrines do not apply to Sub-1BP vehicles." };
  const modifiers = doctrineModifiersForNation(store, nationId);
  const perVehicle = applyProductionDoctrineCost(modelName, model, approvedVehicleProductionCost(model), modifiers).cost;
  return {
    isSubOneBp: false,
    unitsPerBatch: 1,
    producedCount: Math.max(0, Number(amount) || 0),
    cost: multiplyProductionCost(perVehicle, Math.max(0, Number(amount) || 0)),
    doctrineWarning: ""
  };
}

function createProducedShips(store: ReturnType<typeof demoStore>, nationId: string, modelName: string, model: Record<string, unknown>, count: number) {
  if (!flagEnabled(model.is_naval_vessel ?? model.isNavalVessel) && model.unit_type !== "ship") return 0;
  const modifiers = doctrineModifiersForNation(store, nationId);
  const maxHp = addDoctrineValue(Number(model.ship_max_hp ?? model.ship_hp ?? 100), modifiers, "ship_hp", modelName, model, true).value;
  const damage = addDoctrineValue(Number(model.ship_damage ?? 20), modifiers, "ship_damage", modelName, model, true).value;
  const reload = Number(model.ship_reload_seconds ?? 10);
  const multiTarget = Math.min(4, Math.max(1, Math.floor(Number(model.ship_multi_target_max ?? 1))));
  for (let index = 0; index < count; index += 1) {
    store.units.push({
      id: crypto.randomUUID(),
      nation_id: nationId,
      tile_id: "unplaced",
      kind: modelName,
      unit_role: "ship",
      strength: 1,
      manpower: 1,
      fuel: 0,
      immobile: false,
      vehicle_composition: { [modelName]: 1 },
      map_x: null,
      map_y: null,
      movement_order: null,
      planned_movement_order: null,
      movement_group: null,
      ship_hp: maxHp,
      ship_max_hp: maxHp,
      ship_damage: damage,
      ship_reload_seconds: reload,
      ship_multi_target_max: multiTarget,
      ship_selected_multi_target: multiTarget,
      ship_target_id: null,
      ship_last_fired_at: null,
      is_cargo_ship: flagEnabled(model.is_cargo_ship ?? model.isCargoShip),
      cargo_ship: flagEnabled(model.is_cargo_ship ?? model.isCargoShip)
        ? { mode: "empty", unit_capacity: 16, resource_capacity: 50, loaded_division: null, resources: {} }
        : null
    } as never);
  }
  return count;
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (!profile.nation_id) throw new Error("Only nation players can produce tanks.");
    const payload = produceSchema.parse(await request.json());

    if (demoModeEnabled) {
      const store = demoStore();
      const stats = store.stats[profile.nation_id];
      if (!stats) throw new Error("Nation stats not found.");
      const modelSource = ((stats as Record<string, unknown>).tank_models ?? (stats as Record<string, unknown>).vehicle_inventory ?? {}) as Record<string, unknown>;
      const model = modelSource[payload.modelName] as Record<string, unknown> | undefined;
      if (!model || typeof model !== "object") throw new Error("Tank model is not registered.");
      if (payload.action === "scrap") {
        const owned = Number(model.count ?? 0);
        if (owned < payload.amount) throw new Error(`Cannot scrap ${payload.amount}; only ${owned} available.`);
        const refundOrder = productionOrderWithDoctrines(store, profile.nation_id, payload.modelName, model, payload.amount);
        const refund = Object.fromEntries(Object.entries(refundOrder.cost).map(([resource, amount]) => [resource, Number(amount) * 0.5])) as Record<string, number>;
        const refundTotal = Object.values(refund).reduce((sum, amount) => sum + Number(amount), 0);
        if (refundTotal < 0.5) refund.bp = Number(refund.bp ?? 0) + 0.5 - refundTotal;
        for (const [resource, amount] of Object.entries(refund)) addResource(stats as Record<string, unknown>, resource, amount);
        model.count = Math.max(0, owned - payload.amount);
        const models = { ...((stats as Record<string, unknown>).tank_models as Record<string, unknown> ?? {}), [payload.modelName]: model };
        (stats as Record<string, unknown>).tank_models = models;
        (stats as Record<string, unknown>).vehicle_inventory = models;
        store.auditLogs.unshift({
          id: crypto.randomUUID(),
          type: "tank_scrap",
          nation_id: profile.nation_id,
          model_name: payload.modelName,
          amount: payload.amount,
          refund,
          created_at: new Date().toISOString()
        });
        return Response.json({ modelName: payload.modelName, amount: payload.amount, refund, model });
      }
      const productionOrder = productionOrderWithDoctrines(store, profile.nation_id, payload.modelName, model, payload.amount);
      const total = productionOrder.cost;
      for (const [resource, amount] of Object.entries(total)) {
        const balance = resource === "currency" ? Number(stats.currency ?? stats.money ?? 0) : Number((stats as Record<string, unknown>)[resource] ?? 0);
        if (balance < amount) throw new Error(`Not enough ${resource.toUpperCase()}. Required ${amount}.`);
      }
      for (const [resource, amount] of Object.entries(total)) subtractResource(stats as Record<string, unknown>, resource, amount);
      model.count = Number(model.count ?? 0) + productionOrder.producedCount;
      const shipsCreated = createProducedShips(store, profile.nation_id, payload.modelName, model, productionOrder.producedCount);
      const models = { ...((stats as Record<string, unknown>).tank_models as Record<string, unknown> ?? {}), [payload.modelName]: model };
      (stats as Record<string, unknown>).tank_models = models;
      (stats as Record<string, unknown>).vehicle_inventory = models;
      store.auditLogs.unshift({
        id: crypto.randomUUID(),
        type: "tank_production_auto_approved",
        nation_id: profile.nation_id,
        model_name: payload.modelName,
        amount: productionOrder.producedCount,
        ships_created: shipsCreated || undefined,
        batches: productionOrder.isSubOneBp ? payload.amount : undefined,
        total,
        created_at: new Date().toISOString()
      });
      return Response.json({ modelName: payload.modelName, amount: payload.amount, producedCount: productionOrder.producedCount, shipsCreated, totalCost: total, model, doctrineWarning: productionOrder.doctrineWarning || undefined });
    }

    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
