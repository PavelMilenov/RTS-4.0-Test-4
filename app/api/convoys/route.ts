import { NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { convoyResourceTypes, findTruckModel, trucksNeededForCargo, updateTruckCount, isConvoy, isReconUnit, reconRangeForUnit, isMilitaryConvoy } from "@/lib/convoys";
import { kphToPixelsPerSecond } from "@/lib/movement";

const convoySchema = z.object({
  to_nation_id: z.string().min(1),
  origin_tile_id: z.string().min(1),
  destination_tile_id: z.string().optional().nullable(),
  auto_route: z.boolean().default(true),
  resource_type: z.enum(convoyResourceTypes),
  amount: z.number().positive(),
  escort_unit_id: z.string().optional().nullable(),
  subject: z.string().max(180).optional(),
  body: z.string().max(8000).optional()
});

const convoyActionSchema = z.object({
  action: z.enum(["destroy", "hijack", "detect", "escort", "unescort"]),
  convoy_id: z.string().min(1),
  nation_id: z.string().optional(),
  escort_unit_id: z.string().optional(),
  attacker_unit_id: z.string().optional()
});

function percentDistance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function unitPoint(store: ReturnType<typeof demoStore>, unit: ReturnType<typeof demoStore>["units"][number]) {
  const tile = store.tiles.find((item) => item.id === unit.tile_id);
  return {
    x: Number(unit.map_x ?? tile?.x ?? 50),
    y: Number(unit.map_y ?? tile?.y ?? 50)
  };
}

function updateConvoyDetection(profile: { role: string; nation_id?: string | null }, store: ReturnType<typeof demoStore>) {
  if (profile.role === "admin" || !profile.nation_id) return;
  const ownUnits = store.units.filter((unit) => unit.nation_id === profile.nation_id && unit.tile_id !== "unplaced");
  const reconUnits = ownUnits.filter(isReconUnit);
  const normalUnits = ownUnits.filter((unit) => !isReconUnit(unit));
  for (const convoy of store.units.filter((unit) => isConvoy(unit) && unit.nation_id !== profile.nation_id && unit.convoy_cargo?.status === "in_transit")) {
    const convoyPoint = unitPoint(store, convoy);
    const detectedByRecon = reconUnits.some((unit) => percentDistance(unitPoint(store, unit), convoyPoint) <= reconRangeForUnit(unit));
    const detectedNearby = normalUnits.some((unit) => percentDistance(unitPoint(store, unit), convoyPoint) <= 2.5);
    if (detectedByRecon || detectedNearby) {
      convoy.detected_by_nation_ids = Array.from(new Set([...(convoy.detected_by_nation_ids ?? []), profile.nation_id]));
    }
  }
}

function visibleConvoys(profile: { role: string; nation_id?: string | null }, units: ReturnType<typeof demoStore>["units"]) {
  return units.filter((unit) => {
    if (!isConvoy(unit)) return false;
    if (profile.role === "admin") return true;
    return true;
  });
}

function convoyLabel(unit: ReturnType<typeof demoStore>["units"][number]) {
  const cargo = unit.convoy_cargo;
  if (!cargo) return unit.kind;
  const store = demoStore();
  const to = store.nations.find((nation) => nation.id === cargo.to_nation_id)?.name ?? "destination";
  return `${cargo.amount} ${cargo.resource_type.toUpperCase()} to ${to}`;
}

function shortestTileRoute(store: ReturnType<typeof demoStore>, originId: string, destinationIds: string[]) {
  const destinationSet = new Set(destinationIds);
  const queue: Array<{ id: string; path: string[] }> = [{ id: originId, path: [] }];
  const visited = new Set([originId]);
  while (queue.length) {
    const current = queue.shift();
    if (!current) break;
    if (destinationSet.has(current.id)) return current.path;
    const neighbors = store.edges.flatMap((edge) => {
      if (edge.tile_a_id === current.id) return [edge.tile_b_id];
      if (edge.tile_b_id === current.id) return [edge.tile_a_id];
      return [];
    });
    for (const neighbor of neighbors) {
      if (visited.has(neighbor)) continue;
      visited.add(neighbor);
      queue.push({ id: neighbor, path: [...current.path, neighbor] });
    }
  }
  return [];
}

function plannedOrderFromRoute(store: ReturnType<typeof demoStore>, route: string[]) {
  const [firstTileId, ...remainingTileIds] = route;
  const firstTile = firstTileId ? store.tiles.find((tile) => tile.id === firstTileId) : null;
  if (!firstTile) return null;
  return {
    destination_x: firstTile.x,
    destination_y: firstTile.y,
    destination_tile_id: firstTile.id,
    speed_multiplier: 1,
    waypoints: remainingTileIds
      .flatMap((tileId) => {
        const tile = store.tiles.find((item) => item.id === tileId);
        return tile ? [{ x: tile.x, y: tile.y, tile_id: tile.id }] : [];
      })
  };
}

function modelRecord(stats: Record<string, unknown> | undefined, modelName: string) {
  const tankModels = ((stats?.tank_models ?? stats?.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {};
  const model = tankModels[modelName];
  return model && typeof model === "object" ? model as Record<string, unknown> : null;
}

function convoySpeedAndFuel(store: ReturnType<typeof demoStore>, convoy: ReturnType<typeof demoStore>["units"][number]) {
  const escortIds = convoy.convoy_cargo?.escort_unit_ids ?? [];
  const escorts = store.units.filter((unit) => escortIds.includes(unit.id));
  let speedKph = 35;
  let fuelPerSecond = 0;
  for (const escort of escorts) {
    const stats = store.stats[escort.nation_id] as Record<string, unknown> | undefined;
    const entries = Object.entries(escort.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
    const speeds = entries.map(([modelName]) => {
      const model = modelRecord(stats, modelName);
      return Number(model?.speed_kph ?? model?.speedKph ?? model?.kph ?? model?.speed ?? 35);
    });
    if (speeds.length) speedKph = Math.min(speedKph, Math.min(...speeds));
    fuelPerSecond += entries.reduce((sum, [modelName, count]) => {
      const model = modelRecord(stats, modelName);
      return sum + Number(model?.fuel_per_second ?? model?.fuelPerSecond ?? model?.fuel_burn ?? 0.02) * Number(count);
    }, 0);
  }
  return { speed: kphToPixelsPerSecond(speedKph, 1), fuelPerSecond };
}

function startConvoyMovement(store: ReturnType<typeof demoStore>, convoy: ReturnType<typeof demoStore>["units"][number], route: string[]) {
  const [firstTileId, ...remainingTileIds] = route;
  const firstTile = store.tiles.find((tile) => tile.id === firstTileId);
  const originTile = store.tiles.find((tile) => tile.id === convoy.tile_id);
  if (!firstTile || !originTile) return;
  const movement = convoySpeedAndFuel(store, convoy);
  convoy.map_x = Number(convoy.map_x ?? originTile.x);
  convoy.map_y = Number(convoy.map_y ?? originTile.y);
  convoy.movement_order = {
    destination_x: firstTile.x,
    destination_y: firstTile.y,
    destination_tile_id: firstTile.id,
    origin_x: convoy.map_x,
    origin_y: convoy.map_y,
    started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    speed_px_per_second: movement.speed,
    fuel_per_second: movement.fuelPerSecond,
    speed_multiplier: 1,
    waypoints: remainingTileIds.flatMap((tileId) => {
      const tile = store.tiles.find((item) => item.id === tileId);
      return tile ? [{ x: tile.x, y: tile.y, tile_id: tile.id }] : [];
    })
  };
  convoy.planned_movement_order = null;
}

function modelCount(stats: Record<string, unknown>, modelName: string) {
  const models = ((stats.tank_models ?? stats.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {};
  const model = models[modelName];
  return typeof model === "number" ? model : Number((model as Record<string, unknown> | undefined)?.count ?? 0);
}

function createInterceptionBattle(
  store: ReturnType<typeof demoStore>,
  convoy: ReturnType<typeof demoStore>["units"][number],
  attackerNationId: string,
  attackerUnitId?: string
) {
  const escorts = store.units.filter((unit) => convoy.convoy_cargo?.escort_unit_ids?.includes(unit.id));
  if (!escorts.length) return false;
  const attacker = store.units.find((unit) =>
    unit.nation_id === attackerNationId &&
    unit.id === attackerUnitId &&
    unit.tile_id === convoy.tile_id &&
    !isConvoy(unit) &&
    !unit.immobile &&
    !unit.battle_lock_id
  );
  if (!attacker) {
    throw new Error("Escorted convoys require an unlocked attacking division on the convoy tile.");
  }
  const battleId = crypto.randomUUID();
  const lockedUnits = [convoy, attacker, ...escorts];
  for (const unit of lockedUnits) {
    unit.immobile = true;
    unit.battle_lock_id = battleId;
    unit.movement_order = null;
    unit.planned_movement_order = null;
  }
  const tile = store.tiles.find((item) => item.id === convoy.tile_id);
  if (tile && !tile.icons.includes("active battle")) tile.icons.push("active battle");
  store.battles.unshift({
    id: battleId,
    tile_id: convoy.tile_id,
    attacker_unit_id: attacker.id,
    defender_unit_id: escorts[0].id,
    status: "active",
    winner_nation_id: null
  });
  store.messages.unshift({
    id: crypto.randomUUID(),
    channel: "global_events",
    body: `A supply convoy escort was engaged at ${tile?.label ?? "a contested tile"}.`,
    created_at: new Date().toISOString(),
    profile_id: "system",
    nation_id: convoy.nation_id
  });
  return true;
}

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (demoModeEnabled) {
      const store = demoStore();
      updateConvoyDetection(profile, store);
      return Response.json(visibleConvoys(profile, store.units).map((unit) => ({
        ...unit,
        label: convoyLabel(unit),
        military_convoy: isMilitaryConvoy(unit),
        from_nation: store.nations.find((nation) => nation.id === unit.convoy_cargo?.from_nation_id) ?? null,
        to_nation: store.nations.find((nation) => nation.id === unit.convoy_cargo?.to_nation_id) ?? null,
        tile: store.tiles.find((tile) => tile.id === unit.tile_id) ?? null,
        destination_tile: store.tiles.find((tile) => tile.id === (unit.movement_order?.destination_tile_id ?? unit.planned_movement_order?.destination_tile_id ?? unit.convoy_cargo?.target_tile_id)) ?? null,
        route_tile_count: unit.movement_order ? 1 + Number(unit.movement_order.waypoints?.length ?? 0) : unit.planned_movement_order ? 1 + Number(unit.planned_movement_order.waypoints?.length ?? 0) : 0,
        detected_by_current_nation: Boolean(profile.nation_id && unit.detected_by_nation_ids?.includes(profile.nation_id)),
        can_intercept: Boolean(
          profile.nation_id &&
          profile.role !== "admin" &&
          unit.nation_id !== profile.nation_id &&
          unit.convoy_cargo?.to_nation_id !== profile.nation_id &&
          unit.detected_by_nation_ids?.includes(profile.nation_id)
        )
      })));
    }
    return Response.json([]);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (!profile.nation_id) throw new Error("Nation account required to create convoys.");
    const payload = convoySchema.parse(await request.json());
    if (payload.to_nation_id === profile.nation_id) throw new Error("Choose another country as the trade target.");
    if (!demoModeEnabled) return Response.json({ error: "Convoy creation is currently enabled in local/demo mode." }, { status: 501 });

    const store = demoStore();
    const stats = store.stats[profile.nation_id] as Record<string, unknown> | undefined;
    if (!stats) throw new Error("Nation stats not found.");
    const originTile = store.tiles.find((tile) => tile.id === payload.origin_tile_id);
    if (!originTile || originTile.owner_nation_id !== profile.nation_id) throw new Error("Convoy must start from one of your owned tiles.");
    const resourceBalance = Number(stats[payload.resource_type] ?? 0);
    if (resourceBalance < payload.amount) throw new Error(`Not enough ${payload.resource_type}. Required ${payload.amount}, have ${resourceBalance}.`);
    const truck = findTruckModel(stats);
    if (!truck) throw new Error("No truck/transport vehicle model found in this nation's inventory.");
    const truckCount = trucksNeededForCargo(payload.amount);
    if (truck.count < truckCount) throw new Error(`Not enough transport vehicles. Required ${truckCount}, have ${truck.count}.`);

    const targetTileIds = payload.destination_tile_id
      ? [payload.destination_tile_id]
      : store.tiles.filter((tile) => tile.owner_nation_id === payload.to_nation_id).map((tile) => tile.id);
    const route = payload.auto_route ? shortestTileRoute(store, payload.origin_tile_id, targetTileIds) : [];
    const explicitDestination = payload.destination_tile_id ? store.tiles.find((tile) => tile.id === payload.destination_tile_id) : null;
    if (payload.destination_tile_id && explicitDestination?.owner_nation_id !== payload.to_nation_id) {
      throw new Error("Convoy destination must be owned by the target country.");
    }

    stats[payload.resource_type] = resourceBalance - payload.amount;
    updateTruckCount(stats, truck.name, truck.count - truckCount);
    const plannedOrder = route.length
      ? plannedOrderFromRoute(store, route)
      : payload.destination_tile_id
        ? plannedOrderFromRoute(store, [payload.destination_tile_id])
        : null;
    const escort = payload.escort_unit_id ? store.units.find((unit) => unit.id === payload.escort_unit_id) : null;
    if (payload.escort_unit_id) {
      if (!escort || isConvoy(escort)) throw new Error("Guard division not found.");
      if (escort.nation_id !== profile.nation_id) throw new Error("You can only assign your own guard divisions.");
      if (escort.tile_id !== payload.origin_tile_id) throw new Error("Guard division must start on the convoy origin tile.");
      if (escort.immobile || escort.battle_lock_id) throw new Error("Guard division is locked in battle.");
    }

    const convoy = {
      id: crypto.randomUUID(),
      nation_id: profile.nation_id,
      tile_id: payload.origin_tile_id,
      kind: `Supply Convoy - ${payload.resource_type.toUpperCase()}`,
      unit_role: "convoy" as const,
      strength: truckCount,
      manpower: truckCount,
      fuel: 0,
      immobile: false,
      battle_lock_id: null,
      vehicle_composition: { [truck.name]: truckCount },
      map_x: originTile.x,
      map_y: originTile.y,
      movement_order: null,
      planned_movement_order: plannedOrder,
      movement_group: 1,
      convoy_cargo: {
        resource_type: payload.resource_type,
        amount: payload.amount,
        from_nation_id: profile.nation_id,
        to_nation_id: payload.to_nation_id,
        truck_model: truck.name,
        truck_count: truckCount,
        status: "in_transit" as const,
        escort_unit_ids: escort ? [escort.id] : [],
        military: Boolean(escort),
        home_tile_id: originTile.id,
        target_tile_id: payload.destination_tile_id ?? null,
        delivered_at: null,
        intercepted_at: null,
        capturing_nation_id: null
      },
      detected_by_nation_ids: []
    };
    store.units.unshift(convoy);
    if (plannedOrder && route.length) startConvoyMovement(store, convoy, route);
    const convoyOrder = convoy.movement_order;
    if (escort && convoyOrder) {
      escort.tile_id = convoy.tile_id;
      escort.map_x = convoy.map_x;
      escort.map_y = convoy.map_y;
      escort.movement_order = JSON.parse(JSON.stringify(convoyOrder));
      escort.planned_movement_order = null;
    }

    store.diplomaticMail.unshift({
      id: crypto.randomUUID(),
      from_nation_id: profile.nation_id,
      to_nation_id: payload.to_nation_id,
      subject: payload.subject?.trim() || `Physical convoy trade: ${payload.amount} ${payload.resource_type.toUpperCase()}`,
      body: payload.body?.trim() || `A physical supply convoy carrying ${payload.amount} ${payload.resource_type.toUpperCase()} has been dispatched. It must reach your territory before the resource transfers.${plannedOrder ? ` Planned route length: ${1 + plannedOrder.waypoints.length} tile(s).` : " Route is awaiting manual planning on the map."}`,
      request_type: "trade_agreement",
      status: "pending",
      created_at: new Date().toISOString(),
      responded_at: null
    });

    store.auditLogs.unshift({
      id: crypto.randomUUID(),
      type: "convoy_created",
      convoy_id: convoy.id,
      from_nation_id: profile.nation_id,
      to_nation_id: payload.to_nation_id,
      resource_type: payload.resource_type,
      amount: payload.amount,
      truck_count: truckCount,
      route_tile_count: plannedOrder ? 1 + plannedOrder.waypoints.length : 0,
      created_at: new Date().toISOString()
    });
    return Response.json(convoy);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const payload = convoyActionSchema.parse(await request.json());
    if (!demoModeEnabled) return Response.json({ error: "Convoy actions are currently enabled in local/demo mode." }, { status: 501 });
    const store = demoStore();
    const convoy = store.units.find((unit) => unit.id === payload.convoy_id && isConvoy(unit));
    if (!convoy?.convoy_cargo) throw new Error("Convoy not found.");
    if (payload.action === "detect") {
      const nationId = payload.nation_id ?? profile.nation_id;
      if (!nationId) throw new Error("Detection nation missing.");
      convoy.detected_by_nation_ids = Array.from(new Set([...(convoy.detected_by_nation_ids ?? []), nationId]));
      return Response.json(convoy);
    }
    if (payload.action === "escort" || payload.action === "unescort") {
      if (!payload.escort_unit_id) throw new Error("Choose an escort division.");
      if (profile.role !== "admin" && convoy.nation_id !== profile.nation_id) throw new Error("You can only escort your own convoys.");
      const escort = store.units.find((unit) => unit.id === payload.escort_unit_id);
      if (!escort || isConvoy(escort)) throw new Error("Escort division not found.");
      if (profile.role !== "admin" && escort.nation_id !== profile.nation_id) throw new Error("Players can only assign their own escort divisions.");
      if (escort.tile_id !== convoy.tile_id) throw new Error("Escort division must be on the same tile as the convoy.");
      if (escort.immobile || escort.battle_lock_id) throw new Error("That escort is locked in battle.");
      const current = new Set(convoy.convoy_cargo.escort_unit_ids ?? []);
      if (payload.action === "escort") current.add(escort.id);
      if (payload.action === "unescort") current.delete(escort.id);
      convoy.convoy_cargo.escort_unit_ids = Array.from(current);
      convoy.convoy_cargo.military = current.size > 0;
      return Response.json({ ...convoy, military_convoy: isMilitaryConvoy(convoy) });
    }
    const detectedByActor = Boolean(profile.nation_id && convoy.detected_by_nation_ids?.includes(profile.nation_id));
    const actorIsTradeParty = profile.nation_id === convoy.nation_id || profile.nation_id === convoy.convoy_cargo.to_nation_id;
    if (profile.role !== "admin" && (!detectedByActor || actorIsTradeParty)) {
      throw new Error("Only detected enemy convoys can be intercepted.");
    }
    if (profile.role !== "admin" && isMilitaryConvoy(convoy)) {
      const battleCreated = createInterceptionBattle(store, convoy, profile.nation_id ?? "", payload.attacker_unit_id);
      return Response.json({ ok: true, battleCreated });
    }
    const cargo = convoy.convoy_cargo;
    cargo.status = payload.action === "hijack" ? "hijacked" : "destroyed";
    if (payload.action === "hijack") {
      const targetNationId = profile.role === "admin" ? payload.nation_id : profile.nation_id;
      if (!targetNationId) throw new Error("Choose the hijacking country.");
      const stats = store.stats[targetNationId] as Record<string, unknown> | undefined;
      if (!stats) throw new Error("Hijacking nation stats not found.");
      stats[cargo.resource_type] = Number(stats[cargo.resource_type] ?? 0) + cargo.amount;
      updateTruckCount(stats, cargo.truck_model, modelCount(stats, cargo.truck_model) + cargo.truck_count);
    }
    store.units = store.units.filter((unit) => unit.id !== convoy.id);
    store.messages.unshift({
      id: crypto.randomUUID(),
      channel: "global_events",
      body: payload.action === "hijack"
        ? `A supply convoy was hijacked and its cargo was captured.`
        : `A supply convoy was destroyed before delivery.`,
      created_at: new Date().toISOString(),
      profile_id: profile.id,
      nation_id: convoy.nation_id
    });
    store.auditLogs.unshift({
      id: crypto.randomUUID(),
      type: `convoy_${cargo.status}`,
      convoy_id: convoy.id,
      actor_nation_id: profile.role === "admin" ? payload.nation_id ?? null : profile.nation_id,
      resource_type: cargo.resource_type,
      amount: cargo.amount,
      truck_count: cargo.truck_count,
      created_at: new Date().toISOString()
    });
    return Response.json({ ok: true, status: cargo.status });
  } catch (error) {
    return errorResponse(error);
  }
}
