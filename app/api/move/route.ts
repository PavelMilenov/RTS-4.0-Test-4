import { NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { moveUnit } from "@/lib/game";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { estimateMovementFuelCost } from "@/lib/fuel";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { isConvoy, isMilitaryConvoy } from "@/lib/convoys";
import { applyDemoTileLossMorale } from "@/lib/tile-morale";
import { tileHasCapital } from "@/lib/capital";
import { clearDemoIdeologyBonusIfNoCapital } from "@/lib/capital-bonus";
import { notifyAdminIdeologyBonusNeeded } from "@/lib/admin-notifications";
import type { Tile } from "@/lib/types";
import { battleStartedBody, capitalEventBody, demoNationName, politicsShouldSkipBlankCapture, postDemoPoliticsEvent, tileCapturedBody, warDeclarationBody } from "@/lib/politics-events";

const moveSchema = z.object({
  unitId: z.string().min(1),
  destinationTileId: z.string().min(1).optional(),
  routeTileIds: z.array(z.string().min(1)).optional(),
  override: z.boolean().optional(),
  declareWar: z.boolean().optional()
});

function protectedTileReason(tile: { resource_type: string; icons: string[] }) {
  const protectedResources = new Set(["factory", "gold", "oil", "harbour", "research", "iron", "tungsten"]);
  const protectedIcons = new Set(["fortification", "capital", "city", "warehouse", "artillery", "superheavy artillery"]);
  if (protectedResources.has(tile.resource_type)) return tile.resource_type;
  return tile.icons.find((icon) => protectedIcons.has(icon)) ?? null;
}

const WAR_PROTECTION_MS = 24 * 60 * 60 * 1000;
const GAMEPLAY_MAP_WIDTH_PX = 7000;
const GAMEPLAY_MAP_HEIGHT_PX = 3250;
const MOVEMENT_GAP_TOLERANCE_PX = 10;

function tilePolygon(tile: ReturnType<typeof demoStore>["tiles"][number]) {
  if (Array.isArray(tile.polygon) && tile.polygon.length >= 3) return tile.polygon;
  const w = 0.18;
  const h = 0.14;
  return [
    { x: tile.x - w, y: tile.y - h },
    { x: tile.x + w, y: tile.y - h },
    { x: tile.x + w, y: tile.y + h },
    { x: tile.x - w, y: tile.y + h }
  ];
}

function pointInPolygon(point: { x: number; y: number }, polygon: Array<{ x: number; y: number }>) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersects = yi > point.y !== yj > point.y && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi || 0.000001) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function percentToMapPixels(point: { x: number; y: number }) {
  return { x: (point.x / 100) * GAMEPLAY_MAP_WIDTH_PX, y: (point.y / 100) * GAMEPLAY_MAP_HEIGHT_PX };
}

function pointToSegmentDistance(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function tileEdgeDistancePixels(a: ReturnType<typeof demoStore>["tiles"][number], b: ReturnType<typeof demoStore>["tiles"][number]) {
  const aPolygon = tilePolygon(a);
  const bPolygon = tilePolygon(b);
  if (aPolygon.some((point) => pointInPolygon(point, bPolygon)) || bPolygon.some((point) => pointInPolygon(point, aPolygon))) return 0;
  let best = Number.POSITIVE_INFINITY;
  for (let aIndex = 0; aIndex < aPolygon.length; aIndex += 1) {
    const a1 = percentToMapPixels(aPolygon[aIndex]);
    const a2 = percentToMapPixels(aPolygon[(aIndex + 1) % aPolygon.length]);
    for (let bIndex = 0; bIndex < bPolygon.length; bIndex += 1) {
      const b1 = percentToMapPixels(bPolygon[bIndex]);
      const b2 = percentToMapPixels(bPolygon[(bIndex + 1) % bPolygon.length]);
      best = Math.min(best, pointToSegmentDistance(a1, b1, b2), pointToSegmentDistance(a2, b1, b2), pointToSegmentDistance(b1, a1, a2), pointToSegmentDistance(b2, a1, a2));
    }
  }
  return best;
}

function addEnemy(stats: Record<string, unknown> | undefined, enemyId: string) {
  if (!stats || !enemyId) return;
  const ownerId = typeof stats.nation_id === "string" ? stats.nation_id : undefined;
  if (ownerId && enemyId === ownerId) return;
  const enemies = (Array.isArray(stats.enemies) ? stats.enemies as string[] : [])
    .filter((id) => id && (!ownerId || id !== ownerId));
  if (!enemies.includes(enemyId)) stats.enemies = [...enemies, enemyId];
  else stats.enemies = enemies;
}

function warPairMatches(row: { attacker_nation_id: string; defender_nation_id: string }, a: string, b: string) {
  return (row.attacker_nation_id === a && row.defender_nation_id === b) || (row.attacker_nation_id === b && row.defender_nation_id === a);
}

function nationsAtWar(store: ReturnType<typeof demoStore>, a: string, b: string) {
  if (!a || !b || a === b) return false;
  if (a === BLANK_TILE_FACTION_ID || b === BLANK_TILE_FACTION_ID) return true;
  const aStats = store.stats[a] as Record<string, unknown> | undefined;
  const bStats = store.stats[b] as Record<string, unknown> | undefined;
  const aEnemies = Array.isArray(aStats?.enemies) ? aStats.enemies as string[] : [];
  const bEnemies = Array.isArray(bStats?.enemies) ? bStats.enemies as string[] : [];
  return aEnemies.includes(b) || bEnemies.includes(a);
}

function alliedNationIds(store: ReturnType<typeof demoStore>, nationId: string | null | undefined) {
  if (!nationId) return [];
  const stats = store.stats[nationId] as Record<string, unknown> | undefined;
  const direct = Array.isArray(stats?.alliances) ? stats.alliances as string[] : [];
  const legacy = Array.isArray(stats?.alliance) ? stats.alliance as string[] : [];
  return Array.from(new Set([...direct, ...legacy]));
}

function areAllies(store: ReturnType<typeof demoStore>, a: string, b: string) {
  if (!a || !b) return false;
  if (a === b) return true;
  return alliedNationIds(store, a).includes(b) || alliedNationIds(store, b).includes(a);
}

function ensureWarRecord(store: ReturnType<typeof demoStore>, a: string, b: string) {
  if (!a || !b || a === b || a === BLANK_TILE_FACTION_ID || b === BLANK_TILE_FACTION_ID) return null;
  addEnemy(store.stats[a] as Record<string, unknown> | undefined, b);
  addEnemy(store.stats[b] as Record<string, unknown> | undefined, a);
  let record = store.warDeclarations.find((war) => warPairMatches(war, a, b));
  if (!record) {
    record = { attacker_nation_id: a, defender_nation_id: b, declared_at: new Date().toISOString() };
    store.warDeclarations.unshift(record);
  }
  return record;
}

function warProtectionActive(store: ReturnType<typeof demoStore>, a: string, b: string) {
  if (!a || !b || a === b) return false;
  if (a === BLANK_TILE_FACTION_ID || b === BLANK_TILE_FACTION_ID) return false;
  if (!nationsAtWar(store, a, b)) return false;
  const record = ensureWarRecord(store, a, b);
  return Boolean(record && Date.now() - new Date(record.declared_at).getTime() < WAR_PROTECTION_MS);
}

function hostileInteractionAllowed(store: ReturnType<typeof demoStore>, a: string, b: string) {
  if (!a || !b || a === b) return false;
  if (areAllies(store, a, b)) return false;
  if (a === BLANK_TILE_FACTION_ID || b === BLANK_TILE_FACTION_ID) return true;
  return nationsAtWar(store, a, b) && !warProtectionActive(store, a, b);
}

function isBlockingDefender(store: ReturnType<typeof demoStore>, unit: { nation_id: string; battle_lock_id?: string | null }, attackerNationId: string) {
  return unit.nation_id !== attackerNationId && !unit.battle_lock_id && hostileInteractionAllowed(store, attackerNationId, unit.nation_id);
}

function movementBlockedByWarProtection(store: ReturnType<typeof demoStore>, unitNationId: string, ownerNationId: string, hasAccess: boolean) {
  if (areAllies(store, unitNationId, ownerNationId)) return null;
  if (!ownerNationId || ownerNationId === unitNationId || ownerNationId === BLANK_TILE_FACTION_ID || hasAccess) return null;
  if (!nationsAtWar(store, unitNationId, ownerNationId)) return "To enter this country's territory, you must gain permission or declare war.";
  if (warProtectionActive(store, unitNationId, ownerNationId)) return "War was declared less than 1 day ago. Border crossing and battles are blocked during the protection period.";
  return null;
}

function captureFuelCostForUnit(unit: ReturnType<typeof demoStore>["units"][number]) {
  if (unit.nation_id === BLANK_TILE_FACTION_ID) return 0;
  if (isConvoy(unit) && !isMilitaryConvoy(unit)) return 0;
  return estimateMovementFuelCost(unit.vehicle_composition);
}

function spendCaptureFuel(stats: Record<string, unknown>, unit: ReturnType<typeof demoStore>["units"][number]) {
  const fuelRequired = captureFuelCostForUnit(unit);
  if (fuelRequired <= 0) return 0;
  const availableFuel = Number(stats.fuel ?? 0);
  if (!Number.isFinite(availableFuel) || availableFuel < fuelRequired) throw new Error("No Fuel!");
  stats.fuel = Math.max(0, availableFuel - fuelRequired);
  return fuelRequired;
}

function modelRecord(stats: Record<string, unknown> | undefined, modelName: string) {
  const raw = ((stats?.raw_private_json ?? {}) as Record<string, unknown>) ?? {};
  const inventory = {
    ...(((raw.tank_models ?? raw.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {}),
    ...(((stats?.tank_models ?? stats?.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {})
  };
  const model = inventory[modelName];
  return model && typeof model === "object" ? model as Record<string, unknown> : null;
}

function unitCanCaptureTiles(unit: { vehicle_composition?: Record<string, number> | null }, stats: Record<string, unknown> | undefined) {
  const flagDisabled = (value: unknown) => value === false || String(value).toLowerCase() === "false" || String(value).toLowerCase() === "no";
  if (flagDisabled((unit as Record<string, unknown>).can_capture_tiles ?? (unit as Record<string, unknown>).canCaptureTiles)) return false;
  const entries = Object.entries(unit.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
  if (!entries.length) return true;
  return entries.some(([modelName]) => {
    const model = modelRecord(stats, modelName);
    return !flagDisabled(model?.can_capture_tiles ?? model?.canCaptureTiles ?? model?.can_capture ?? model?.canCapture);
  });
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const payload = moveSchema.parse(await request.json());
    if (demoModeEnabled) {
      const store = demoStore();
      const unit = store.units.find((item) => item.id === payload.unitId);
      if (!unit) throw new Error("Unit not found.");
      const isAdmin = profile.role === "admin";
      if (!isAdmin && unit.nation_id !== profile.nation_id) throw new Error("Players can only move their own divisions.");
      if (unit.immobile || unit.battle_lock_id) throw new Error("Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.");
      const route = payload.routeTileIds?.length ? payload.routeTileIds : payload.destinationTileId ? [payload.destinationTileId] : [];
      if (!route.length) throw new Error("Choose at least one destination tile.");
      const stats = store.stats[unit.nation_id];
      if (!stats) throw new Error("Nation stats not found.");
      const routeDistance = route.length;
      const chargedDistance = 0;
      let fuelUsed = 0;
      let currentTileId = unit.tile_id;
      let battleCreated = false;
      let battle = null;
      let finalTileId = currentTileId;
      let capturedTile: {
        tileId: string;
        tileLabel: string;
        oldOwnerNationId: string;
        oldOwnerName: string;
        capturingNationId: string;
      } | null = null;
      for (const tileId of route) {
        const destination = store.tiles.find((item) => item.id === tileId);
        if (!destination) throw new Error("Destination tile not found.");
        if (!isAdmin && destination.terrain_type === "water") throw new Error("Movement is limited to connected land tiles.");
        const connected = store.edges.some(
          (edge) =>
            (edge.tile_a_id === currentTileId && edge.tile_b_id === tileId) ||
            (edge.tile_b_id === currentTileId && edge.tile_a_id === tileId)
        );
        const currentTile = store.tiles.find((item) => item.id === currentTileId);
        const nearEnough = Boolean(currentTile && tileEdgeDistancePixels(currentTile, destination) <= MOVEMENT_GAP_TOLERANCE_PX);
        if (!connected && !nearEnough) throw new Error("Unit cannot move here");
        const enemyPresent = store.units.some((item) => item.tile_id === tileId && isBlockingDefender(store, item, unit.nation_id));
        if (!isAdmin && destination.owner_nation_id && destination.owner_nation_id !== unit.nation_id && destination.owner_nation_id !== BLANK_TILE_FACTION_ID && !enemyPresent && (!isConvoy(unit) || isMilitaryConvoy(unit))) {
          const hasAccess = store.militaryAccess.some((access) =>
            access.active && access.from_nation_id === unit.nation_id && access.to_nation_id === destination.owner_nation_id
          );
          const statsRecord = stats as Record<string, unknown>;
          const atWar = nationsAtWar(store, unit.nation_id, destination.owner_nation_id);
          const allied = areAllies(store, unit.nation_id, destination.owner_nation_id);
          if (!allied && !hasAccess && !atWar && !payload.declareWar) {
            throw new Error("To enter this country's territory, you must gain permission or declare war.");
          }
          if (!allied && payload.declareWar && !atWar) {
            addEnemy(statsRecord, destination.owner_nation_id);
            addEnemy(store.stats[destination.owner_nation_id] as Record<string, unknown> | undefined, unit.nation_id);
            ensureWarRecord(store, unit.nation_id, destination.owner_nation_id);
            store.messages.unshift({
              id: crypto.randomUUID(),
              channel: "global_events",
              body: `${store.nations.find((nation) => nation.id === unit.nation_id)?.name ?? "A nation"} declared war on ${store.nations.find((nation) => nation.id === destination.owner_nation_id)?.name ?? "another nation"}.`,
              created_at: new Date().toISOString(),
              profile_id: profile.id,
              nation_id: unit.nation_id
            });
            postDemoPoliticsEvent(
              store,
              warDeclarationBody(demoNationName(store, unit.nation_id), demoNationName(store, destination.owner_nation_id), true),
              unit.nation_id,
              profile.id
            );
          }
          const blockReason = movementBlockedByWarProtection(store, unit.nation_id, destination.owner_nation_id, hasAccess || allied);
          if (blockReason) throw new Error(blockReason);
        }
        currentTileId = tileId;
        finalTileId = tileId;
        if (enemyPresent) break;
      }
      const enemy = store.units.find((item) => item.tile_id === finalTileId && isBlockingDefender(store, item, unit.nation_id));
      const finalTileForBattle = store.tiles.find((item) => item.id === finalTileId);
      const protectionReason = finalTileForBattle?.owner_nation_id && finalTileForBattle.owner_nation_id !== unit.nation_id && finalTileForBattle.owner_nation_id !== BLANK_TILE_FACTION_ID ? protectedTileReason(finalTileForBattle) : null;
      let defender = enemy;
      if (!defender && finalTileForBattle?.owner_nation_id && finalTileForBattle.owner_nation_id !== unit.nation_id && protectionReason) {
        defender = {
          id: crypto.randomUUID(),
          nation_id: finalTileForBattle.owner_nation_id,
          tile_id: finalTileId,
          kind: `Tile Defense - ${protectionReason}`,
          strength: 1,
          fuel: 0,
          immobile: true,
          vehicle_composition: { "Static Defense": 1 },
          map_x: finalTileForBattle.x,
          map_y: finalTileForBattle.y,
          movement_order: null,
          planned_movement_order: null,
          movement_group: null
        };
        store.units.push(defender);
      }
      if (defender) {
        const battleId = crypto.randomUUID();
        unit.tile_id = finalTileId;
        unit.immobile = true;
        defender.immobile = true;
        unit.movement_order = null;
        unit.planned_movement_order = null;
        defender.movement_order = null;
        defender.planned_movement_order = null;
        unit.battle_lock_id = battleId;
        defender.battle_lock_id = battleId;
        const escortIds = [
          ...(unit.convoy_cargo?.escort_unit_ids ?? []),
          ...(defender.convoy_cargo?.escort_unit_ids ?? [])
        ];
        for (const escort of store.units.filter((item) => escortIds.includes(item.id))) {
          escort.immobile = true;
          escort.battle_lock_id = battleId;
          escort.movement_order = null;
          escort.planned_movement_order = null;
        }
        const tile = finalTileForBattle;
        if (tile && !tile.icons.includes("active battle")) tile.icons.push("active battle");
        battle = {
          id: battleId,
          tile_id: finalTileId,
          attacker_unit_id: unit.id,
          defender_unit_id: defender.id,
          status: "active" as const,
          winner_nation_id: null
        };
        store.battles.unshift(battle);
        battleCreated = true;
        const notice = "Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.";
        store.messages.unshift({
          id: crypto.randomUUID(),
          channel: "global_events",
          body: `Active battle created at ${tile?.label ?? "a contested tile"}${protectionReason ? ` (${protectionReason})` : ""}. ${notice}`,
          created_at: new Date().toISOString(),
          profile_id: profile.id,
          nation_id: unit.nation_id
        });
        postDemoPoliticsEvent(
          store,
          battleStartedBody(demoNationName(store, unit.nation_id), demoNationName(store, defender.nation_id), tile?.label),
          unit.nation_id,
          profile.id
        );
        store.diplomaticMail.unshift({
          id: crypto.randomUUID(),
          from_nation_id: unit.nation_id,
          to_nation_id: defender.nation_id,
          subject: `Battle started at ${tile?.label ?? "contested tile"}`,
          body: notice,
          request_type: "general",
          status: "pending",
          created_at: new Date().toISOString()
        });
        store.diplomaticMail.unshift({
          id: crypto.randomUUID(),
          from_nation_id: defender.nation_id,
          to_nation_id: unit.nation_id,
          subject: `Battle started at ${tile?.label ?? "contested tile"}`,
          body: notice,
          request_type: "general",
          status: "pending",
          created_at: new Date().toISOString()
        });
      } else {
        const finalTile = store.tiles.find((item) => item.id === finalTileId);
        if (finalTile?.owner_nation_id && finalTile.owner_nation_id !== unit.nation_id) {
          if (!unitCanCaptureTiles(unit, stats as Record<string, unknown> | undefined)) {
            throw new Error(`${unit.kind} cannot capture tiles.`);
          }
          const oldOwner = finalTile.owner_nation_id;
          const capturedCapital = tileHasCapital(finalTile);
          const oldOwnerName = store.nations.find((nation) => nation.id === oldOwner)?.name ?? "an enemy";
          fuelUsed += spendCaptureFuel(stats as Record<string, unknown>, unit);
          unit.tile_id = finalTileId;
          applyDemoTileLossMorale(store.stats, oldOwner, unit.nation_id);
          finalTile.owner_nation_id = unit.nation_id;
          if (capturedCapital) {
            clearDemoIdeologyBonusIfNoCapital(store.stats as Record<string, Record<string, unknown> | undefined>, store.tiles as Tile[], oldOwner);
            const winnerNation = store.nations.find((nation) => nation.id === unit.nation_id);
            await notifyAdminIdeologyBonusNeeded(unit.nation_id, winnerNation?.name ?? unit.nation_id, "captured a Capital. Review or assign their Ideology Bonus.");
            postDemoPoliticsEvent(store, capitalEventBody(winnerNation?.name ?? unit.nation_id, 1, "captured"), unit.nation_id, profile.id);
          }
          capturedTile = {
            tileId: finalTile.id,
            tileLabel: finalTile.label,
            oldOwnerNationId: oldOwner,
            oldOwnerName,
            capturingNationId: unit.nation_id
          };
          for (const nation of store.nations) {
            const nationStats = store.stats[nation.id];
            if (nationStats) nationStats.tile_count = store.tiles.filter((tile) => tile.owner_nation_id === nation.id).length;
          }
          store.messages.unshift({
            id: crypto.randomUUID(),
            channel: "global_events",
            body: `${store.nations.find((nation) => nation.id === unit.nation_id)?.name ?? "A nation"} captured ${finalTile.label} from ${oldOwnerName}.`,
            created_at: new Date().toISOString(),
            profile_id: profile.id,
            nation_id: unit.nation_id
          });
          if (!politicsShouldSkipBlankCapture(oldOwner)) {
            postDemoPoliticsEvent(
              store,
              tileCapturedBody(demoNationName(store, unit.nation_id), oldOwnerName, finalTile.label),
              unit.nation_id,
              profile.id
            );
          }
          store.auditLogs.unshift({
            id: crypto.randomUUID(),
            type: "tile_captured",
            nation_id: unit.nation_id,
            old_owner_nation_id: oldOwner,
            tile_id: finalTile.id,
            created_at: new Date().toISOString()
          });
        } else {
          unit.tile_id = finalTileId;
        }
      }
      return Response.json({ battleCreated, battle, capturedTile, routeDistance, chargedDistance, fuelUsed, fuelRemaining: stats.fuel });
    }
    const result = await moveUnit(payload.unitId, payload.destinationTileId ?? payload.routeTileIds?.at(-1) ?? "", profile.id, Boolean(payload.declareWar));
    return Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
