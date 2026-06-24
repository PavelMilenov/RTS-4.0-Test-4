import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-server";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { estimateMovementFuelCost } from "@/lib/fuel";
import { SPEED_PIXEL_SCALE, kphToPixelsPerSecond } from "@/lib/movement";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { isConvoy, isMilitaryConvoy, isReconUnit, reconRangeForUnit, updateTruckCount } from "@/lib/convoys";
import { applyDemoTileLossMorale } from "@/lib/tile-morale";
import { activeDoctrineModifiers, addDoctrineValue } from "@/lib/doctrines";
import { tileHasCapital } from "@/lib/capital";
import { clearDemoIdeologyBonusIfNoCapital } from "@/lib/capital-bonus";
import { notifyAdminIdeologyBonusNeeded } from "@/lib/admin-notifications";
import type { Tile } from "@/lib/types";
import { battleStartedBody, capitalEventBody, demoNationName, politicsShouldSkipBlankCapture, postDemoPoliticsEvent, tileCapturedBody } from "@/lib/politics-events";
import { assignedGeneralModifiers } from "@/lib/generals";

function uniqueById<T extends { id?: string | null }>(items: T[]) {
  const seen = new Set<string>();
  return items.filter((item, index) => {
    const key = item.id || `missing-id-${index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const movementOrderSchema = z.object({
  destination_x: z.number(),
  destination_y: z.number(),
  destination_tile_id: z.string().nullable().optional(),
  started_at: z.string(),
  updated_at: z.string(),
  speed_px_per_second: z.number(),
  fuel_per_second: z.number(),
  origin_x: z.number().optional(),
  origin_y: z.number().optional(),
  speed_multiplier: z.number().optional(),
  waypoints: z.array(z.object({ x: z.number(), y: z.number(), tile_id: z.string().nullable().optional() })).optional()
});

const plannedMovementOrderSchema = z.object({
  destination_x: z.number(),
  destination_y: z.number(),
  destination_tile_id: z.string().nullable().optional(),
  speed_multiplier: z.number().optional(),
  waypoints: z.array(z.object({ x: z.number(), y: z.number(), tile_id: z.string().nullable().optional() })).optional()
});

const cargoShipSchema = z.object({
  mode: z.enum(["empty", "units", "resources"]),
  unit_capacity: z.literal(16).default(16),
  resource_capacity: z.literal(50).default(50),
  loaded_division: z.object({
    id: z.string(),
    kind: z.string(),
    nation_id: z.string(),
    strength: z.number().int().min(1).max(16),
    manpower: z.number().int().min(0).optional(),
    vehicle_composition: z.record(z.number().int().min(0))
  }).nullable().optional(),
  resources: z.record(z.number().min(0)).optional()
});

const unitSchema = z.object({
  id: z.string().optional(),
  nation_id: z.string().min(1),
  tile_id: z.string().min(1),
  kind: z.string().min(1),
  unit_role: z.enum(["division", "convoy", "ship"]).optional(),
  map_icon: z.enum(["tank", "truck", "infantry", "armored_car", "artillery", "anti_tank"]).optional(),
  strength: z.number().int().min(1),
  manpower: z.number().int().min(0).optional(),
  fuel: z.number().int().min(0),
  immobile: z.boolean().default(false),
  battle_lock_id: z.string().nullable().optional(),
  vehicle_composition: z.record(z.number()).default({ light: 1 }),
  map_x: z.number().min(0).max(100).nullable().optional(),
  map_y: z.number().min(0).max(100).nullable().optional(),
  movement_order: movementOrderSchema.nullable().optional(),
  planned_movement_order: plannedMovementOrderSchema.nullable().optional(),
  movement_group: z.number().int().min(1).max(5).nullable().optional(),
  ship_hp: z.number().optional(),
  ship_max_hp: z.number().optional(),
  ship_damage: z.number().optional(),
  ship_reload_seconds: z.number().optional(),
  ship_multi_target_max: z.number().int().min(1).max(4).optional(),
  ship_selected_multi_target: z.number().int().min(1).max(4).optional(),
  ship_target_id: z.string().nullable().optional(),
  ship_last_fired_at: z.string().nullable().optional(),
  view_range_pixels: z.number().positive().optional(),
  view_range: z.number().positive().optional(),
  speed_kph: z.number().positive().optional(),
  is_cargo_ship: z.boolean().optional(),
  cargo_ship: cargoShipSchema.nullable().optional()
});

const commandSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("split"),
    unitId: z.string().min(1),
    composition: z.record(z.number().int().min(0))
  }),
  z.object({
    action: z.literal("movement-order"),
    unitId: z.string().min(1),
    destination_x: z.number().min(0).max(100),
    destination_y: z.number().min(0).max(100),
    destination_tile_id: z.string().optional().nullable(),
    speedMultiplier: z.number().min(0.25).max(2).default(1),
    append: z.boolean().optional()
  }),
  z.object({
    action: z.literal("plan-movement-order"),
    unitId: z.string().min(1),
    destination_x: z.number().min(0).max(100),
    destination_y: z.number().min(0).max(100),
    destination_tile_id: z.string().optional().nullable(),
    speedMultiplier: z.number().min(0.25).max(2).default(1),
    append: z.boolean().optional()
  }),
  z.object({
    action: z.literal("execute-movement"),
    unitId: z.string().min(1)
  }),
  z.object({
    action: z.literal("execute-group"),
    group: z.union([z.literal("all"), z.number().int().min(1).max(5)])
  }),
  z.object({
    action: z.literal("movement-tick")
  }),
  z.object({
    action: z.literal("clear-movement-order"),
    unitId: z.string().min(1)
  }),
  z.object({
    action: z.literal("halt-convoy"),
    unitId: z.string().min(1)
  }),
  z.object({
    action: z.literal("clear-planned-movement"),
    unitId: z.string().min(1)
  }),
  z.object({
    action: z.literal("set-movement-group"),
    unitId: z.string().min(1),
    group: z.number().int().min(1).max(5).nullable()
  }),
  z.object({
    action: z.literal("set-ship-target"),
    unitId: z.string().min(1),
    targetId: z.string().nullable()
  }),
  z.object({
    action: z.literal("set-ship-multi-target"),
    unitId: z.string().min(1),
    multiTarget: z.number().int().min(1).max(4)
  }),
  z.object({
    action: z.literal("load-cargo-division"),
    unitId: z.string().min(1),
    divisionId: z.string().min(1)
  }),
  z.object({
    action: z.literal("unload-cargo-division"),
    unitId: z.string().min(1),
    tileId: z.string().min(1)
  }),
  z.object({
    action: z.literal("load-cargo-resources"),
    unitId: z.string().min(1),
    resources: z.record(z.number().min(0))
  }),
  z.object({
    action: z.literal("deliver-cargo-resources"),
    unitId: z.string().min(1)
  }),
  z.object({
    action: z.literal("speed-multiplier"),
    speedMultiplier: z.number().min(0.25).max(2)
  }),
  z.object({
    action: z.literal("delete-units"),
    unitIds: z.array(z.string().min(1)).min(1).max(256)
  })
]);

const mapWidth = 7000;
const mapHeight = 3250;
const vehicleClassSpeeds: Record<string, number> = {
  wheeled: 60,
  tankette: 55,
  light: 50,
  medium: 40,
  heavy: 30,
  super_heavy: 18
};
const vehicleClassFuelPerSecond: Record<string, number> = {
  wheeled: 0.01,
  tankette: 0.01,
  light: 0.015,
  medium: 0.025,
  heavy: 0.04,
  super_heavy: 0.06
};
const WAR_PROTECTION_MS = 24 * 60 * 60 * 1000;
const GAMEPLAY_MAP_WIDTH_PX = 7000;
const GAMEPLAY_MAP_HEIGHT_PX = 3250;
const MOVEMENT_GAP_TOLERANCE_PX = 10;
const SHIP_OBSTACLE_MARGIN_PERCENT = 0.45;
const SHIP_PATH_SEARCH_MARGIN_PERCENT = 12;
type NormalizableUnit = {
  id?: string;
  nation_id?: string | null;
  unit_role?: string | null;
  kind?: string | null;
  ship_hp?: number | null;
  ship_max_hp?: number | null;
  ship_damage?: number | null;
  ship_reload_seconds?: number | null;
  speed_kph?: number | null;
  view_range_pixels?: number | null;
  view_range?: number | null;
};

function unitSizeName(total: number) {
  if (total >= 100) return "Division";
  if (total >= 64) return "Brigade";
  if (total >= 32) return "Company";
  if (total >= 16) return "Squadron";
  if (total >= 8) return "Platoon";
  return "Single";
}

function modelRecord(stats: Record<string, unknown> | undefined, modelName: string) {
  const raw = ((stats?.raw_private_json ?? {}) as Record<string, unknown>) ?? {};
  const tankModels = {
    ...(((raw.tank_models ?? raw.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {}),
    ...(((stats?.tank_models ?? stats?.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {})
  };
  const model = tankModels[modelName];
  return model && typeof model === "object" ? model as Record<string, unknown> : null;
}

function modelClass(modelName: string, model: Record<string, unknown> | null) {
  return String(model?.class ?? model?.vehicle_class ?? model?.fuel_class ?? modelName).toLowerCase().replace(/\s+/g, "_");
}

function doctrineModifiersForNation(nationId: string | null | undefined) {
  if (!nationId) return [];
  const store = demoStore();
  return activeDoctrineModifiers(store.techCards, store.researched[nationId] ?? []);
}

function rawStatsForGeneralModifiers(stats: Record<string, unknown> | undefined) {
  return (stats?.raw_private_json && typeof stats.raw_private_json === "object")
    ? stats.raw_private_json
    : stats;
}

function modifiersForUnit(unit: { id?: string | null; nation_id?: string | null }, stats: Record<string, unknown> | undefined) {
  return [
    ...doctrineModifiersForNation(String(stats?.nation_id ?? unit.nation_id ?? "")),
    ...assignedGeneralModifiers(rawStatsForGeneralModifiers(stats), unit.id)
  ];
}

function movementStats(unit: { id?: string | null; nation_id?: string | null; vehicle_composition?: Record<string, number> | null }, stats: Record<string, unknown> | undefined, speedMultiplier: number) {
  const entries = Object.entries(unit.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
  if (!entries.length) return { speed: 1, fuelPerSecond: 0 };
  const modifiers = modifiersForUnit(unit, stats);
  const ship = (unit as { unit_role?: string | null }).unit_role === "ship";
  const speeds = entries.map(([modelName]) => {
    const model = modelRecord(stats, modelName);
    const vehicleClass = modelClass(modelName, model);
    const base = Number(model?.speed_kph ?? model?.speedKph ?? model?.kph ?? model?.speed ?? vehicleClassSpeeds[vehicleClass] ?? 35);
    return addDoctrineValue(base, modifiers, "speed_kph", modelName, model, ship).value;
  });
  const fuelPerSecond = entries.reduce((sum, [modelName, count]) => {
    const model = modelRecord(stats, modelName);
    const vehicleClass = modelClass(modelName, model);
    const base = Number(model?.fuel_consumption_per_tile ?? model?.fuel_per_second ?? model?.fuelPerSecond ?? model?.fuel_burn ?? vehicleClassFuelPerSecond[vehicleClass] ?? 0.02);
    const perVehicle = addDoctrineValue(base, modifiers, "fuel_consumption", modelName, model, ship).value;
    return sum + perVehicle * Number(count);
  }, 0);
  return {
    speed: kphToPixelsPerSecond(Math.min(...speeds), speedMultiplier),
    fuelPerSecond
  };
}

function unitIsAmphibious(unit: { vehicle_composition?: Record<string, number> | null }, stats: Record<string, unknown> | undefined) {
  const flagEnabled = (value: unknown) => value === true || String(value).toLowerCase() === "true" || String(value).toLowerCase() === "yes";
  if (flagEnabled((unit as Record<string, unknown>).is_amphibious ?? (unit as Record<string, unknown>).isAmphibious)) return true;
  const entries = Object.entries(unit.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
  if (!entries.length) return false;
  return entries.every(([modelName]) => {
    const model = modelRecord(stats, modelName);
    return flagEnabled(
      model?.is_amphibious ??
      model?.isAmphibious ??
      model?.amphibious ??
      model?.can_travel_outside_tiles ??
      model?.canTravelOutsideTiles ??
      model?.canTravelOutside
    );
  });
}

function isShipUnit(unit: { unit_role?: string | null; ship_hp?: number | null; ship_max_hp?: number | null; kind?: string | null }) {
  return unit.unit_role === "ship" || Number(unit.ship_max_hp ?? unit.ship_hp ?? 0) > 0 || /ship|destroyer|cruiser|battleship|naval/i.test(unit.kind ?? "");
}

const cargoResourceKeys = new Set(["bp", "rp", "gold", "currency", "fuel", "tungsten", "uranium"]);

function isCargoShipUnit(unit: { is_cargo_ship?: boolean | null; cargo_ship?: unknown; kind?: string | null; unit_role?: string | null }) {
  return unit.unit_role === "ship" && (unit.is_cargo_ship === true || Boolean(unit.cargo_ship) || /cargo\s*ship/i.test(unit.kind ?? ""));
}

function cargoShipHasCargo(unit: ReturnType<typeof demoStore>["units"][number]) {
  return unit.cargo_ship?.mode === "units" || unit.cargo_ship?.mode === "resources";
}

function ensureCargoHold(unit: ReturnType<typeof demoStore>["units"][number]) {
  if (!isCargoShipUnit(unit)) throw new Error("This unit is not a Cargo Ship.");
  if (!unit.cargo_ship) unit.cargo_ship = { mode: "empty", unit_capacity: 16, resource_capacity: 50, loaded_division: null, resources: {} };
  unit.cargo_ship.unit_capacity = 16;
  unit.cargo_ship.resource_capacity = 50;
  return unit.cargo_ship;
}

function splitCompositionForCargo(composition: Record<string, number> | null | undefined, capacity: number) {
  const loaded: Record<string, number> = {};
  const remaining: Record<string, number> = {};
  let space = capacity;
  for (const [model, rawCount] of Object.entries(composition ?? {})) {
    const count = Math.max(0, Math.floor(Number(rawCount) || 0));
    const taken = Math.min(count, space);
    if (taken > 0) loaded[model] = taken;
    if (count - taken > 0) remaining[model] = count - taken;
    space -= taken;
  }
  return { loaded, remaining, loadedCount: capacity - space };
}

function cargoDistancePixels(store: ReturnType<typeof demoStore>, ship: ReturnType<typeof demoStore>["units"][number], point: { x: number; y: number }) {
  return percentDistance(shipCurrentPoint(store, ship), point);
}

function cargoShipHasOwnedHarbourInRange(store: ReturnType<typeof demoStore>, ship: ReturnType<typeof demoStore>["units"][number]) {
  const range = viewRangeForUnit(ship);
  return store.tiles.some((tile) =>
    tile.owner_nation_id === ship.nation_id &&
    tileIsHarbour(tile) &&
    cargoDistancePixels(store, ship, { x: tile.x, y: tile.y }) <= range
  );
}

function cargoResourceBalance(stats: Record<string, unknown>, resource: string) {
  return resource === "currency" ? Number(stats.currency ?? stats.money ?? 0) : Number(stats[resource] ?? 0);
}

function setCargoResourceBalance(stats: Record<string, unknown>, resource: string, value: number) {
  stats[resource] = value;
  if (resource === "currency") stats.money = value;
}

function blankShipTemplateStats(kind: string | null | undefined) {
  const normalized = String(kind ?? "").toLowerCase();
  if (/dreadnought/.test(normalized)) return { hp: 32000, damage: 5300, reload: 30, speedKph: 20, viewRangePixels: 25 };
  if (/heavy cruiser/.test(normalized)) return { hp: 18000, damage: 1700, reload: 15, speedKph: 40, viewRangePixels: 25 };
  if (/cruiser/.test(normalized)) return { hp: 5500, damage: 1200, reload: 10, speedKph: 50, viewRangePixels: 20 };
  if (/destroyer/.test(normalized)) return { hp: 1500, damage: 384, reload: 4, speedKph: 75, viewRangePixels: 25 };
  if (/gun boat|gunboat/.test(normalized)) return { hp: 2000, damage: 176, reload: 5, speedKph: 90, viewRangePixels: 15 };
  return null;
}

function normalizeBlankShipStats<T extends NormalizableUnit>(unit: T) {
  if (unit.nation_id !== BLANK_TILE_FACTION_ID || unit.unit_role !== "ship") return { unit, changed: false };
  const template = blankShipTemplateStats(unit.kind);
  if (!template) return { unit, changed: false };
  const currentMaxHp = Number(unit.ship_max_hp ?? unit.ship_hp ?? template.hp);
  const currentHp = Number(unit.ship_hp ?? currentMaxHp);
  const hpRatio = Number.isFinite(currentMaxHp) && currentMaxHp > 0 && Number.isFinite(currentHp)
    ? Math.max(0, Math.min(1, currentHp / currentMaxHp))
    : 1;
  const nextShipHp = Math.round(template.hp * hpRatio);
  const changed =
    Number(unit.ship_max_hp) !== template.hp ||
    Number(unit.ship_hp) !== nextShipHp ||
    Number(unit.ship_damage) !== template.damage ||
    Number(unit.ship_reload_seconds) !== template.reload ||
    Number(unit.speed_kph) !== template.speedKph ||
    Number(unit.view_range_pixels) !== template.viewRangePixels ||
    Number(unit.view_range) !== template.viewRangePixels;
  if (!changed) return { unit, changed: false };
  return {
    unit: {
      ...unit,
      ship_hp: nextShipHp,
      ship_max_hp: template.hp,
      ship_damage: template.damage,
      ship_reload_seconds: template.reload,
      speed_kph: template.speedKph,
      view_range_pixels: template.viewRangePixels,
      view_range: template.viewRangePixels
    },
    changed: true
  };
}

function normalizeBlankShipStatsList<T extends NormalizableUnit>(units: T[]) {
  let changed = false;
  const normalized = units.map((unit) => {
    const result = normalizeBlankShipStats(unit);
    if (result.changed) changed = true;
    return result.unit;
  });
  return { units: normalized, changed };
}

function shipClassStats(unit: { kind?: string | null }) {
  const kind = String(unit.kind ?? "").toLowerCase();
  if (/dreadnought/.test(kind)) return { speedKph: 20, viewRange: 160 };
  if (/heavy cruiser/.test(kind)) return { speedKph: 45, viewRange: 160 };
  if (/cruiser/.test(kind)) return { speedKph: 60, viewRange: 120 };
  if (/destroyer/.test(kind)) return { speedKph: 75, viewRange: 80 };
  if (/gun boat|gunboat/.test(kind)) return { speedKph: 90, viewRange: 40 };
  return { speedKph: 35, viewRange: 120 };
}

function modelViewRangePixels(model: Record<string, unknown> | null) {
  const explicit = Number(model?.view_range_pixels ?? model?.viewRangePixels ?? model?.view_range ?? model?.viewRange);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const legacyTiles = Number(model?.view_range_tiles ?? model?.viewRangeTiles);
  if (Number.isFinite(legacyTiles) && legacyTiles > 0) return legacyTiles * 40;
  return null;
}

function unitModelViewRange(unit: Pick<ReturnType<typeof demoStore>["units"][number], "id" | "nation_id" | "vehicle_composition" | "unit_role">, stats: Record<string, unknown> | undefined) {
  const modifiers = modifiersForUnit(unit, stats);
  const ship = unit.unit_role === "ship";
  const ranges = Object.entries(unit.vehicle_composition ?? {})
    .filter(([, count]) => Number(count) > 0)
    .map(([modelName]) => {
      const model = modelRecord(stats, modelName);
      const base = modelViewRangePixels(model);
      return base ? addDoctrineValue(base, modifiers, "view_range_pixels", modelName, model, ship).value : null;
    })
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
  return ranges.length ? Math.max(...ranges) : null;
}

function pointInsideAnyTile(store: ReturnType<typeof demoStore>, point: { x: number; y: number }) {
  return store.tiles.some((tile) => pointInPolygon(point, tilePolygon(tile)));
}

function pointSegmentDistance(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}

function orientation(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }) {
  const value = (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
  if (Math.abs(value) < 1e-9) return 0;
  return value > 0 ? 1 : 2;
}

function onSegment(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }) {
  return b.x <= Math.max(a.x, c.x) + 1e-9 &&
    b.x + 1e-9 >= Math.min(a.x, c.x) &&
    b.y <= Math.max(a.y, c.y) + 1e-9 &&
    b.y + 1e-9 >= Math.min(a.y, c.y);
}

function segmentsIntersect(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a, c, b)) return true;
  if (o2 === 0 && onSegment(a, d, b)) return true;
  if (o3 === 0 && onSegment(c, a, d)) return true;
  if (o4 === 0 && onSegment(c, b, d)) return true;
  return false;
}

function polygonBounds(points: Array<{ x: number; y: number }>) {
  return points.reduce((bounds, point) => ({
    minX: Math.min(bounds.minX, point.x),
    maxX: Math.max(bounds.maxX, point.x),
    minY: Math.min(bounds.minY, point.y),
    maxY: Math.max(bounds.maxY, point.y)
  }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
}

function boundsOverlap(a: { minX: number; maxX: number; minY: number; maxY: number }, b: { minX: number; maxX: number; minY: number; maxY: number }) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

function segmentIntersectsPolygon(a: { x: number; y: number }, b: { x: number; y: number }, polygon: Array<{ x: number; y: number }>, options?: { allowStartInside?: boolean }) {
  if (!options?.allowStartInside && pointInPolygon(a, polygon)) return true;
  if (pointInPolygon(b, polygon)) return true;
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    if (segmentsIntersect(a, b, current, next)) return true;
  }
  return false;
}

function waterSegmentClear(store: ReturnType<typeof demoStore>, a: { x: number; y: number }, b: { x: number; y: number }, options?: { allowStartInside?: boolean; tiles?: ReturnType<typeof demoStore>["tiles"] }) {
  const tiles = options?.tiles ?? store.tiles;
  const segmentBounds = {
    minX: Math.min(a.x, b.x) - SHIP_OBSTACLE_MARGIN_PERCENT,
    maxX: Math.max(a.x, b.x) + SHIP_OBSTACLE_MARGIN_PERCENT,
    minY: Math.min(a.y, b.y) - SHIP_OBSTACLE_MARGIN_PERCENT,
    maxY: Math.max(a.y, b.y) + SHIP_OBSTACLE_MARGIN_PERCENT
  };
  return !tiles.some((tile) => {
    const polygon = tilePolygon(tile);
    if (!boundsOverlap(segmentBounds, polygonBounds(polygon))) return false;
    return segmentIntersectsPolygon(a, b, polygon, options);
  });
}

function shipCurrentPoint(store: ReturnType<typeof demoStore>, unit: ReturnType<typeof demoStore>["units"][number]) {
  const tile = store.tiles.find((item) => item.id === unit.tile_id);
  return { x: Number(unit.map_x ?? tile?.x ?? 50), y: Number(unit.map_y ?? tile?.y ?? 50) };
}

function relevantShipObstacleTiles(store: ReturnType<typeof demoStore>, start: { x: number; y: number }, target: { x: number; y: number }) {
  const searchBounds = {
    minX: Math.max(0, Math.min(start.x, target.x) - SHIP_PATH_SEARCH_MARGIN_PERCENT),
    maxX: Math.min(100, Math.max(start.x, target.x) + SHIP_PATH_SEARCH_MARGIN_PERCENT),
    minY: Math.max(0, Math.min(start.y, target.y) - SHIP_PATH_SEARCH_MARGIN_PERCENT),
    maxY: Math.min(100, Math.max(start.y, target.y) + SHIP_PATH_SEARCH_MARGIN_PERCENT)
  };
  return store.tiles.filter((tile) => boundsOverlap(searchBounds, polygonBounds(tilePolygon(tile))));
}

function shipDetourCandidates(store: ReturnType<typeof demoStore>, obstacles: ReturnType<typeof demoStore>["tiles"]) {
  const candidates: Array<{ x: number; y: number }> = [];
  for (const tile of obstacles) {
    const polygon = tilePolygon(tile);
    const center = polygonCentroid(polygon);
    for (const vertex of polygon) {
      const dx = vertex.x - center.x;
      const dy = vertex.y - center.y;
      const length = Math.hypot(dx, dy) || 1;
      const point = {
        x: Math.max(0, Math.min(100, vertex.x + (dx / length) * SHIP_OBSTACLE_MARGIN_PERCENT)),
        y: Math.max(0, Math.min(100, vertex.y + (dy / length) * SHIP_OBSTACLE_MARGIN_PERCENT))
      };
      if (!pointInsideAnyTile(store, point)) candidates.push(point);
    }
  }
  return candidates;
}

function polygonCentroid(points: Array<{ x: number; y: number }>) {
  if (!points.length) return { x: 50, y: 50 };
  const total = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
  return { x: total.x / points.length, y: total.y / points.length };
}

function waterRouteBetweenPoints(store: ReturnType<typeof demoStore>, start: { x: number; y: number }, target: { x: number; y: number }) {
  if (pointInsideAnyTile(store, target)) throw new Error("Ship cannot move here");
  const startInsideTile = pointInsideAnyTile(store, start);
  const obstacles = relevantShipObstacleTiles(store, start, target);
  if (waterSegmentClear(store, start, target, { allowStartInside: startInsideTile, tiles: obstacles })) return [target];
  const nodes = [start, target, ...shipDetourCandidates(store, obstacles)];
  const distances = new Array(nodes.length).fill(Infinity);
  const previous = new Array<number>(nodes.length).fill(-1);
  const visited = new Set<number>();
  distances[0] = 0;
  while (visited.size < nodes.length) {
    let current = -1;
    let currentDistance = Infinity;
    for (let index = 0; index < nodes.length; index += 1) {
      if (!visited.has(index) && distances[index] < currentDistance) {
        current = index;
        currentDistance = distances[index];
      }
    }
    if (current === -1 || current === 1) break;
    visited.add(current);
    for (let next = 1; next < nodes.length; next += 1) {
      if (visited.has(next) || current === next) continue;
      const clear = waterSegmentClear(store, nodes[current], nodes[next], { allowStartInside: current === 0 && startInsideTile, tiles: obstacles });
      if (!clear) continue;
      const nextDistance = currentDistance + percentDistance(nodes[current], nodes[next]);
      if (nextDistance < distances[next]) {
        distances[next] = nextDistance;
        previous[next] = current;
      }
    }
  }
  if (!Number.isFinite(distances[1])) throw new Error("Ship cannot move here");
  const route: Array<{ x: number; y: number }> = [];
  for (let cursor = 1; cursor !== 0 && cursor !== -1; cursor = previous[cursor]) route.unshift(nodes[cursor]);
  if (!route.length) throw new Error("Ship cannot move here");
  return route;
}

function waterRouteForShip(store: ReturnType<typeof demoStore>, unit: ReturnType<typeof demoStore>["units"][number], target: { x: number; y: number }) {
  return waterRouteBetweenPoints(store, shipCurrentPoint(store, unit), target);
}

function plannedShipEndpoint(unit: ReturnType<typeof demoStore>["units"][number]) {
  const plan = unit.planned_movement_order;
  const last = plan?.waypoints?.at(-1);
  if (last) return { x: last.x, y: last.y };
  if (plan) return { x: plan.destination_x, y: plan.destination_y };
  return null;
}

function activeShipEndpoint(unit: ReturnType<typeof demoStore>["units"][number]) {
  const order = unit.movement_order;
  const last = order?.waypoints?.at(-1);
  if (last) return { x: last.x, y: last.y };
  if (order) return { x: order.destination_x, y: order.destination_y };
  return null;
}

function validateShipRouteSegments(store: ReturnType<typeof demoStore>, unit: ReturnType<typeof demoStore>["units"][number], points: Array<{ x: number; y: number }>) {
  let current = shipCurrentPoint(store, unit);
  for (const point of points) {
    if (pointInsideAnyTile(store, point)) throw new Error("Ship cannot move here");
    if (!waterSegmentClear(store, current, point, { allowStartInside: pointInsideAnyTile(store, current) })) throw new Error("Ship cannot move here");
    current = point;
  }
}

function shipMovementPlanFromRoute(route: Array<{ x: number; y: number }>, speedMultiplier: number) {
  const [destination, ...waypoints] = route;
  if (!destination) throw new Error("Ship cannot move here");
  return {
    destination_x: destination.x,
    destination_y: destination.y,
    destination_tile_id: null,
    speed_multiplier: speedMultiplier,
    waypoints: waypoints.map((point) => ({ x: point.x, y: point.y, tile_id: null }))
  };
}

function tileIsHarbour(tile: ReturnType<typeof demoStore>["tiles"][number] | undefined) {
  if (!tile) return false;
  return tile.resource_type === "harbour" || tile.terrain_type === "harbour" || tile.icons.includes("harbour");
}

function nearestWaterPointFromTile(store: ReturnType<typeof demoStore>, tile: ReturnType<typeof demoStore>["tiles"][number]) {
  const center = { x: Number(tile.x), y: Number(tile.y) };
  for (let radius = 0.35; radius <= 6; radius += 0.25) {
    for (let step = 0; step < 32; step += 1) {
      const angle = (step / 32) * Math.PI * 2;
      const point = {
        x: Math.max(0, Math.min(100, center.x + Math.cos(angle) * radius)),
        y: Math.max(0, Math.min(100, center.y + Math.sin(angle) * radius))
      };
      if (!pointInsideAnyTile(store, point)) return point;
    }
  }
  return center;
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

function convoyMovementStats(unit: ReturnType<typeof demoStore>["units"][number], speedMultiplier: number) {
  const store = demoStore();
  const escortIds = unit.convoy_cargo?.escort_unit_ids ?? [];
  const escorts = store.units.filter((item) => escortIds.includes(item.id));
  let speedKph = 35;
  let fuelPerSecond = 0;
  for (const escort of escorts) {
    const stats = store.stats[escort.nation_id] as Record<string, unknown> | undefined;
    const escortMovement = movementStats(escort, stats, 1);
    const escortKph = Math.max(1, escortMovement.speed / SPEED_PIXEL_SCALE);
    speedKph = Math.min(speedKph, escortKph);
    fuelPerSecond += escortMovement.fuelPerSecond;
  }
  return {
    speed: kphToPixelsPerSecond(speedKph, speedMultiplier),
    fuelPerSecond
  };
}

function shipMovementStats(unit: ReturnType<typeof demoStore>["units"][number], stats: Record<string, unknown> | undefined, speedMultiplier: number) {
  if (!modelRecord(stats, unit.kind)) {
    const explicitSpeed = Number((unit as Record<string, unknown>).speed_kph ?? (unit as Record<string, unknown>).speedKph);
    const baseSpeed = Number.isFinite(explicitSpeed) && explicitSpeed > 0 ? explicitSpeed : shipClassStats(unit).speedKph;
    const speedKph = addDoctrineValue(baseSpeed, modifiersForUnit(unit, stats), "speed_kph", unit.kind, null, true).value;
    return { speed: kphToPixelsPerSecond(speedKph, speedMultiplier), fuelPerSecond: 0 };
  }
  return { ...movementStats(unit, stats, speedMultiplier), fuelPerSecond: 0 };
}

function percentDistance(a: { x: number; y: number }, b: { x: number; y: number }) {
  const ax = (a.x / 100) * mapWidth;
  const ay = (a.y / 100) * mapHeight;
  const bx = (b.x / 100) * mapWidth;
  const by = (b.y / 100) * mapHeight;
  return Math.hypot(bx - ax, by - ay);
}

function unitPoint(unit: ReturnType<typeof demoStore>["units"][number]) {
  const tile = demoStore().tiles.find((item) => item.id === unit.tile_id);
  return {
    x: Number(unit.map_x ?? tile?.x ?? 50),
    y: Number(unit.map_y ?? tile?.y ?? 50)
  };
}

function unitPixelPoint(unit: ReturnType<typeof demoStore>["units"][number], tilePoints: Map<string, { x: number; y: number }>) {
  const fallback = tilePoints.get(unit.tile_id);
  return {
    x: (Number(unit.map_x ?? fallback?.x ?? 50) / 100) * mapWidth,
    y: (Number(unit.map_y ?? fallback?.y ?? 50) / 100) * mapHeight
  };
}

function applyUnitLosses(unit: { vehicle_composition?: Record<string, number> | null; strength: number }, losses: Record<string, number>) {
  const composition = { ...(unit.vehicle_composition ?? {}) };
  for (const [model, count] of Object.entries(losses)) {
    composition[model] = Math.max(0, Number(composition[model] ?? 0) - Number(count));
  }
  unit.vehicle_composition = Object.fromEntries(Object.entries(composition).filter(([, count]) => Number(count) > 0));
  unit.strength = Object.values(unit.vehicle_composition).reduce((sum, count) => sum + Number(count), 0);
}

type ShipSunkEvent = {
  shipId: string;
  shipName: string;
  ownerNationId: string;
  killerShipName?: string | null;
  killerNationId?: string | null;
  killerNationName?: string | null;
  cargoLost?: boolean;
};
type ShipShellEvent = {
  id: string;
  firingShipId: string;
  targetShipId: string;
  firingShipName: string;
  targetShipName: string;
  start: { x: number; y: number };
  end: { x: number; y: number };
  firedAt: string;
};

function nationNameFor(store: ReturnType<typeof demoStore>, nationId: string | null | undefined) {
  return store.nations.find((nation) => nation.id === nationId)?.name ?? null;
}

function recomputeTileCounts() {
  const store = demoStore();
  for (const nation of store.nations) {
    const stats = store.stats[nation.id];
    if (stats) stats.tile_count = store.tiles.filter((tile) => tile.owner_nation_id === nation.id).length;
  }
}

function protectedTileReason(tile: ReturnType<typeof demoStore>["tiles"][number]) {
  const protectedResources = new Set(["factory", "gold", "oil", "harbour", "research", "iron", "tungsten"]);
  const protectedIcons = new Set(["fortification", "capital", "city", "warehouse", "artillery", "superheavy artillery"]);
  if (protectedResources.has(tile.resource_type)) return tile.resource_type;
  const icon = tile.icons.find((item) => protectedIcons.has(item));
  return icon ?? null;
}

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

function warRecord(store: ReturnType<typeof demoStore>, a: string, b: string) {
  if (!a || !b || a === b) return undefined;
  return store.warDeclarations.find((war) => warPairMatches(war, a, b));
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
  let record = warRecord(store, a, b);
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

function visibleUnitsFor(profile: { role: string; nation_id?: string | null }, units: ReturnType<typeof demoStore>["units"], alliedIdsOverride?: string[]) {
  const store = demoStore();
  if (profile.role === "admin") return uniqueById(units);
  if (!profile.nation_id) return uniqueById(units.filter(isConvoy));
  const alliedIds = alliedIdsOverride ?? alliedNationIds(store, profile.nation_id);
  const scoutNations = new Set([profile.nation_id, ...alliedIds]);
  const ownUnits = units.filter((unit) => scoutNations.has(unit.nation_id) && unit.tile_id !== "unplaced" && !isConvoy(unit));
  const candidateUnits = units.filter((unit) => !scoutNations.has(unit.nation_id) && unit.tile_id !== "unplaced" && !isConvoy(unit));
  const tilePoints = new Map(store.tiles.map((tile) => [tile.id, { x: tile.x, y: tile.y }]));
  const unitPoints = new Map(units.map((unit) => [unit.id, unitPixelPoint(unit, tilePoints)]));
  const bucketSize = 80;
  const buckets = new Map<string, typeof candidateUnits>();
  const bucketKey = (point: { x: number; y: number }) => `${Math.floor(point.x / bucketSize)},${Math.floor(point.y / bucketSize)}`;
  for (const unit of candidateUnits) {
    const point = unitPoints.get(unit.id);
    if (!point) continue;
    const key = bucketKey(point);
    buckets.set(key, [...(buckets.get(key) ?? []), unit]);
  }
  const visibleEnemyIds = new Set<string>();
  for (const own of ownUnits) {
    const ownPoint = unitPoints.get(own.id);
    if (!ownPoint) continue;
    const range = viewRangeForUnit(own);
    const bucketRadius = Math.ceil(range / bucketSize);
    const centerX = Math.floor(ownPoint.x / bucketSize);
    const centerY = Math.floor(ownPoint.y / bucketSize);
    for (let bucketY = centerY - bucketRadius; bucketY <= centerY + bucketRadius; bucketY += 1) {
      for (let bucketX = centerX - bucketRadius; bucketX <= centerX + bucketRadius; bucketX += 1) {
        const bucket = buckets.get(`${bucketX},${bucketY}`);
        if (!bucket) continue;
        for (const other of bucket) {
          const otherPoint = unitPoints.get(other.id);
          if (!otherPoint) continue;
          if (Math.hypot(ownPoint.x - otherPoint.x, ownPoint.y - otherPoint.y) <= range) visibleEnemyIds.add(other.id);
        }
      }
    }
  }
  return uniqueById(units.filter((unit) =>
    unit.nation_id === profile.nation_id ||
    alliedIds.includes(unit.nation_id) ||
    isConvoy(unit) ||
    (isCargoShipUnit(unit) && Boolean(unit.movement_order)) ||
    visibleEnemyIds.has(unit.id)
  ));
}

function viewRangeForUnit(unit: Pick<ReturnType<typeof demoStore>["units"][number], "id" | "kind" | "vehicle_composition" | "unit_role" | "convoy_cargo" | "nation_id">) {
  const stats = storeStatsForUnit(unit);
  const explicitRange = Number((unit as Record<string, unknown>).view_range_pixels ?? (unit as Record<string, unknown>).viewRangePixels ?? (unit as Record<string, unknown>).view_range ?? (unit as Record<string, unknown>).viewRange);
  if (Number.isFinite(explicitRange) && explicitRange > 0) {
    return addDoctrineValue(explicitRange, modifiersForUnit(unit, stats), "view_range_pixels", unit.kind ?? "Unit", modelRecord(stats, unit.kind ?? ""), unit.unit_role === "ship").value;
  }
  const modelRange = unitModelViewRange(unit, stats);
  if (modelRange) return modelRange;
  if (unit.unit_role === "ship") {
    return addDoctrineValue(shipClassStats(unit).viewRange, modifiersForUnit(unit, stats), "view_range_pixels", unit.kind ?? "Ship", modelRecord(stats, unit.kind ?? ""), true).value;
  }
  if (isConvoy(unit)) return 20;
  const haystack = `${unit.kind} ${Object.keys(unit.vehicle_composition ?? {}).join(" ")}`.toLowerCase();
  const scoutAircraft = /(?:scout|recon|observation|patrol).*(?:aircraft|plane)|(?:aircraft|plane).*(?:scout|recon|observation|patrol)/.test(haystack);
  if (/helicopter/.test(haystack)) return 30;
  if (scoutAircraft) return 45;
  if (/aircraft/.test(haystack)) return 180;
  if (/armou?red car|scout car|recon car/.test(haystack)) return 48;
  if (/scout|recon|observation|patrol/.test(haystack)) return 80;
  return 20;
}

function storeStatsForUnit(unit: Pick<ReturnType<typeof demoStore>["units"][number], "nation_id">) {
  return demoStore().stats[unit.nation_id] as Record<string, unknown> | undefined;
}

function applyAmphibiousVehicleLoss(unit: ReturnType<typeof demoStore>["units"][number], damage: number) {
  const losses = Math.max(1, Math.floor(Number(damage) / 20));
  const composition = { ...(unit.vehicle_composition ?? {}) };
  let remainingLosses = losses;
  for (const [model, count] of Object.entries(composition)) {
    if (remainingLosses <= 0) break;
    const removed = Math.min(Number(count), remainingLosses);
    composition[model] = Math.max(0, Number(count) - removed);
    remainingLosses -= removed;
  }
  unit.vehicle_composition = Object.fromEntries(Object.entries(composition).filter(([, count]) => Number(count) > 0));
  unit.strength = Object.values(unit.vehicle_composition).reduce((sum, count) => sum + Number(count), 0);
}

function advanceShipCombat() {
  const store = demoStore();
  const now = Date.now();
  const tilePoints = new Map(store.tiles.map((tile) => [tile.id, { x: tile.x, y: tile.y }]));
  const pointFor = (unit: ReturnType<typeof demoStore>["units"][number]) => unitPixelPoint(unit, tilePoints);
  const ships = store.units.filter((unit) => isShipUnit(unit) && unit.tile_id !== "unplaced" && !unit.immobile && Number(unit.ship_hp ?? unit.ship_max_hp ?? 0) > 0);
  const sunkBy = new Map<string, ShipSunkEvent>();
  const shellEvents: ShipShellEvent[] = [];
  for (const ship of ships) {
    const reloadMs = Math.max(0.1, Number(ship.ship_reload_seconds ?? 10)) * 1000;
    const lastFired = ship.ship_last_fired_at ? new Date(ship.ship_last_fired_at).getTime() : 0;
    if (lastFired && now - lastFired < reloadMs) continue;
    const origin = pointFor(ship);
    const range = viewRangeForUnit(ship);
    const hostiles = store.units
      .filter((target) => target.id !== ship.id && target.tile_id !== "unplaced" && target.nation_id !== ship.nation_id && hostileInteractionAllowed(store, ship.nation_id, target.nation_id))
      .filter((target) => {
        if (isShipUnit(target)) return true;
        if (!unitIsAmphibious(target, store.stats[target.nation_id] as Record<string, unknown> | undefined)) return false;
        const targetPoint = { x: Number(target.map_x ?? 50), y: Number(target.map_y ?? 50) };
        return !pointInsideAnyTile(store, targetPoint);
      })
      .map((target) => ({ target, distance: Math.hypot(origin.x - pointFor(target).x, origin.y - pointFor(target).y) }))
      .filter((item) => item.distance <= range)
      .sort((a, b) => a.distance - b.distance);
    const manual = ship.ship_target_id ? hostiles.find((item) => item.target.id === ship.ship_target_id) : null;
    const targetLimit = Math.min(4, Math.max(1, Number(ship.ship_selected_multi_target ?? ship.ship_multi_target_max ?? 1)));
    const selectedTargets = manual ? [manual, ...hostiles.filter((item) => item.target.id !== manual.target.id).slice(0, targetLimit - 1)] : hostiles.slice(0, targetLimit);
    if (!selectedTargets.length) {
      if (ship.ship_target_id) ship.ship_target_id = null;
      continue;
    }
    const stats = storeStatsForUnit(ship);
    const damageBase = Number(ship.ship_damage ?? modelRecord(stats, ship.kind)?.ship_damage ?? 20);
    const damage = addDoctrineValue(damageBase, modifiersForUnit(ship, stats), "ship_damage", ship.kind, modelRecord(stats, ship.kind), true).value;
    const damagePerTarget = damage / selectedTargets.length;
    for (const { target } of selectedTargets) {
      if (isShipUnit(target)) {
        const targetPoint = pointFor(target);
        shellEvents.push({
          id: crypto.randomUUID(),
          firingShipId: ship.id,
          targetShipId: target.id,
          firingShipName: ship.kind,
          targetShipName: target.kind,
          start: { x: (origin.x / mapWidth) * 100, y: (origin.y / mapHeight) * 100 },
          end: { x: (targetPoint.x / mapWidth) * 100, y: (targetPoint.y / mapHeight) * 100 },
          firedAt: new Date(now).toISOString()
        });
        target.ship_max_hp = Number(target.ship_max_hp ?? target.ship_hp ?? 100);
        target.ship_hp = Number(target.ship_hp ?? target.ship_max_hp) - damagePerTarget;
        if (Number(target.ship_hp ?? 0) <= 0 && !sunkBy.has(target.id)) {
          sunkBy.set(target.id, {
            shipId: target.id,
            shipName: target.kind,
            ownerNationId: target.nation_id,
            killerShipName: ship.kind,
            killerNationId: ship.nation_id,
            killerNationName: nationNameFor(store, ship.nation_id),
            cargoLost: isCargoShipUnit(target) && cargoShipHasCargo(target)
          });
        }
      } else {
        applyAmphibiousVehicleLoss(target, damagePerTarget);
      }
    }
    ship.ship_last_fired_at = new Date(now).toISOString();
  }
  const destroyedIds = new Set(store.units.filter((unit) => (isShipUnit(unit) && Number(unit.ship_hp ?? 1) <= 0) || (!isShipUnit(unit) && Number(unit.strength ?? 1) <= 0)).map((unit) => unit.id));
  for (const unit of store.units) {
    if (!destroyedIds.has(unit.id) || !isShipUnit(unit) || sunkBy.has(unit.id)) continue;
    sunkBy.set(unit.id, {
      shipId: unit.id,
      shipName: unit.kind,
      ownerNationId: unit.nation_id,
      cargoLost: isCargoShipUnit(unit) && cargoShipHasCargo(unit)
    });
  }
  if (destroyedIds.size) {
    for (const unit of store.units) {
      if (!destroyedIds.has(unit.id) || !isCargoShipUnit(unit) || !unit.cargo_ship || unit.cargo_ship.mode === "empty") continue;
      const lostMode = unit.cargo_ship.mode;
      const lostUnits = unit.cargo_ship.loaded_division?.strength ?? 0;
      const lostResources = { ...(unit.cargo_ship.resources ?? {}) };
      unit.cargo_ship = { mode: "empty", unit_capacity: 16, resource_capacity: 50, loaded_division: null, resources: {} };
      store.auditLogs.unshift({ id: crypto.randomUUID(), type: "cargo_ship_cargo_lost", ship_id: unit.id, nation_id: unit.nation_id, cargo_mode: lostMode, lost_units: lostUnits, lost_resources: lostResources, created_at: new Date().toISOString() });
    }
    store.units = store.units.filter((unit) => !destroyedIds.has(unit.id));
    for (const unit of store.units) {
      if (unit.ship_target_id && destroyedIds.has(unit.ship_target_id)) unit.ship_target_id = null;
    }
  }
  return { shipSunkEvents: Array.from(sunkBy.values()), shellEvents };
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

function setMovementFromTileRoute(unit: ReturnType<typeof demoStore>["units"][number], route: string[], speedMultiplier = 1) {
  const store = demoStore();
  const [firstTileId, ...remainingTileIds] = route;
  const firstTile = firstTileId ? store.tiles.find((tile) => tile.id === firstTileId) : null;
  if (!firstTile) return false;
  const originTile = store.tiles.find((tile) => tile.id === unit.tile_id);
  const origin = {
    x: Number(unit.map_x ?? originTile?.x ?? 50),
    y: Number(unit.map_y ?? originTile?.y ?? 50)
  };
  const movement = isConvoy(unit)
    ? convoyMovementStats(unit, speedMultiplier)
    : movementStats(unit, store.stats[unit.nation_id] as Record<string, unknown> | undefined, speedMultiplier);
  unit.map_x = origin.x;
  unit.map_y = origin.y;
  unit.movement_order = {
    destination_x: firstTile.x,
    destination_y: firstTile.y,
    destination_tile_id: firstTile.id,
    origin_x: origin.x,
    origin_y: origin.y,
    started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    speed_px_per_second: movement.speed,
    fuel_per_second: movement.fuelPerSecond,
    speed_multiplier: speedMultiplier,
    waypoints: remainingTileIds.flatMap((tileId) => {
      const tile = store.tiles.find((item) => item.id === tileId);
      return tile ? [{ x: tile.x, y: tile.y, tile_id: tile.id }] : [];
    })
  };
  unit.planned_movement_order = null;
  syncConvoyEscorts(unit);
  return true;
}

function updateConvoyDetectionForProfile(profile: { role: string; nation_id?: string | null }, store: ReturnType<typeof demoStore>) {
  if (profile.role === "admin" || !profile.nation_id) return;
  const ownUnits = store.units.filter((unit) => unit.nation_id === profile.nation_id && unit.tile_id !== "unplaced");
  const reconUnits = ownUnits.filter(isReconUnit);
  const nearbyUnits = ownUnits.filter((unit) => !isReconUnit(unit));
  for (const convoy of store.units.filter((unit) => isConvoy(unit) && unit.nation_id !== profile.nation_id && unit.convoy_cargo?.status === "in_transit")) {
    const convoyPoint = unitPoint(convoy);
    const reconDetected = reconUnits.some((unit) => percentDistance(unitPoint(unit), convoyPoint) <= reconRangeForUnit(unit));
    const nearbyDetected = nearbyUnits.some((unit) => percentDistance(unitPoint(unit), convoyPoint) <= 2.5);
    if (reconDetected || nearbyDetected) {
      convoy.detected_by_nation_ids = Array.from(new Set([...(convoy.detected_by_nation_ids ?? []), profile.nation_id]));
    }
  }
}

function hasMilitaryAccess(store: ReturnType<typeof demoStore>, fromNationId: string, toNationId: string) {
  if (areAllies(store, fromNationId, toNationId)) return true;
  return store.militaryAccess.some((access) => access.active && access.from_nation_id === fromNationId && access.to_nation_id === toNationId);
}

function isAtWar(store: ReturnType<typeof demoStore>, fromNationId: string, toNationId: string) {
  return nationsAtWar(store, fromNationId, toNationId);
}

function movementBlockedByWarProtection(store: ReturnType<typeof demoStore>, unit: ReturnType<typeof demoStore>["units"][number], tile: ReturnType<typeof demoStore>["tiles"][number]) {
  const owner = tile.owner_nation_id;
  if (!owner || owner === unit.nation_id || owner === BLANK_TILE_FACTION_ID) return null;
  if (isConvoy(unit) && !isMilitaryConvoy(unit)) return null;
  if (hasMilitaryAccess(store, unit.nation_id, owner)) return null;
  if (!nationsAtWar(store, unit.nation_id, owner)) return "To enter this country's territory, you must gain permission or declare war.";
  if (warProtectionActive(store, unit.nation_id, owner)) return "War was declared less than 1 day ago. Border crossing and battles are blocked during the protection period.";
  return null;
}

function validateWaypointAccess(store: ReturnType<typeof demoStore>, unit: ReturnType<typeof demoStore>["units"][number], tileId: string | null | undefined, isAdmin: boolean, point?: { x: number; y: number }) {
  const stats = store.stats[unit.nation_id] as Record<string, unknown> | undefined;
  if (isShipUnit(unit)) {
    if (tileId) throw new Error("Ships can only move in Water.");
    if (point && pointInsideAnyTile(store, point)) throw new Error("Ships can only move in Water.");
    return;
  }
  if (!tileId) {
    if (unitIsAmphibious(unit, stats)) return;
    throw new Error("Unit cannot move here");
  }
  const tile = store.tiles.find((item) => item.id === tileId);
  if (!tile) throw new Error("Unit cannot move here");
  if (point && !pointInPolygon(point, tilePolygon(tile)) && !unitIsAmphibious(unit, stats)) throw new Error("Unit cannot move here");
  if (isAdmin) return;
  if (tile.terrain_type === "water") throw new Error("Movement is limited to connected land tiles.");
  const owner = tile.owner_nation_id;
  if (!owner || owner === unit.nation_id || owner === BLANK_TILE_FACTION_ID) return;
  if (isConvoy(unit) && !isMilitaryConvoy(unit)) return;
  const blockReason = movementBlockedByWarProtection(store, unit, tile);
  if (blockReason) throw new Error(blockReason);
}

function captureFuelCostForUnit(unit: ReturnType<typeof demoStore>["units"][number]) {
  if (unit.nation_id === BLANK_TILE_FACTION_ID) return 0;
  if (isConvoy(unit) && !isMilitaryConvoy(unit)) return 0;
  return estimateMovementFuelCost(unit.vehicle_composition);
}

function spendCaptureFuel(store: ReturnType<typeof demoStore>, unit: ReturnType<typeof demoStore>["units"][number]) {
  const fuelRequired = captureFuelCostForUnit(unit);
  if (fuelRequired <= 0) return 0;
  const stats = store.stats[unit.nation_id] as Record<string, unknown> | undefined;
  const availableFuel = Number(stats?.fuel ?? 0);
  if (!stats || !Number.isFinite(availableFuel) || availableFuel < fuelRequired) return null;
  stats.fuel = Math.max(0, availableFuel - fuelRequired);
  return fuelRequired;
}

function validateTileRouteNetwork(store: ReturnType<typeof demoStore>, originTileId: string, tileIds: Array<string | null | undefined>, unit?: ReturnType<typeof demoStore>["units"][number]) {
  const stats = unit ? store.stats[unit.nation_id] as Record<string, unknown> | undefined : undefined;
  if (unit && isShipUnit(unit)) return;
  if (unit && unitIsAmphibious(unit, stats)) return;
  let currentTileId = originTileId;
  for (const tileId of tileIds) {
    if (!tileId) throw new Error("Unit cannot move here");
    const tile = store.tiles.find((item) => item.id === tileId);
    if (!tile) throw new Error("Unit cannot move here");
    const connected = store.edges.some((edge) =>
      (edge.tile_a_id === currentTileId && edge.tile_b_id === tileId) ||
      (edge.tile_b_id === currentTileId && edge.tile_a_id === tileId)
    );
    const currentTile = store.tiles.find((item) => item.id === currentTileId);
    const nearEnough = Boolean(currentTile && tileEdgeDistancePixels(currentTile, tile) <= MOVEMENT_GAP_TOLERANCE_PX);
    if (!connected && !nearEnough) throw new Error("Unit cannot move here");
    currentTileId = tileId;
  }
}

function createBattle(unit: ReturnType<typeof demoStore>["units"][number], defender: ReturnType<typeof demoStore>["units"][number], tile: ReturnType<typeof demoStore>["tiles"][number], reason = "enemy defender") {
  const store = demoStore();
  const existing = store.battles.find((item) =>
    item.status === "active" &&
    ((item.attacker_unit_id === unit.id && item.defender_unit_id === defender.id) ||
      (item.attacker_unit_id === defender.id && item.defender_unit_id === unit.id))
  );
  if (existing) return true;
  const battleId = crypto.randomUUID();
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
  if (!tile.icons.includes("active battle")) tile.icons.push("active battle");
  const battle = {
    id: battleId,
    tile_id: tile.id,
    attacker_unit_id: unit.id,
    defender_unit_id: defender.id,
    status: "active" as const,
    winner_nation_id: null
  };
  store.battles.unshift(battle);
  const notice = "Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.";
  store.messages.unshift({
    id: crypto.randomUUID(),
    channel: "global_events",
    body: `Active battle created at ${tile.label} (${reason}). ${notice}`,
    created_at: new Date().toISOString(),
    profile_id: "system",
    nation_id: unit.nation_id
  });
  postDemoPoliticsEvent(
    store,
    battleStartedBody(demoNationName(store, unit.nation_id), demoNationName(store, defender.nation_id), tile.label),
    unit.nation_id,
    "system"
  );
  store.diplomaticMail.unshift({
    id: crypto.randomUUID(),
    from_nation_id: unit.nation_id,
    to_nation_id: defender.nation_id,
    subject: `Battle started at ${tile.label}`,
    body: notice,
    request_type: "general",
    status: "pending",
    created_at: new Date().toISOString()
  });
  store.diplomaticMail.unshift({
    id: crypto.randomUUID(),
    from_nation_id: defender.nation_id,
    to_nation_id: unit.nation_id,
    subject: `Battle started at ${tile.label}`,
    body: notice,
    request_type: "general",
    status: "pending",
    created_at: new Date().toISOString()
  });
  store.auditLogs.unshift({
    id: crypto.randomUUID(),
    type: "battle_created",
    tile_id: tile.id,
    attacker_unit_id: unit.id,
    defender_unit_id: defender.id,
    reason,
    created_at: new Date().toISOString()
  });
  return true;
}

function captureConvoy(unit: ReturnType<typeof demoStore>["units"][number], capturingNationId: string) {
  if (!unit.convoy_cargo) return false;
  const store = demoStore();
  const cargo = unit.convoy_cargo;
  cargo.status = "hijacked";
  cargo.capturing_nation_id = capturingNationId;
  const stats = store.stats[capturingNationId] as Record<string, unknown> | undefined;
  if (stats) {
    stats[cargo.resource_type] = Number(stats[cargo.resource_type] ?? 0) + cargo.amount;
    const current = ((stats.tank_models ?? stats.vehicle_inventory ?? {}) as Record<string, unknown>)[cargo.truck_model];
    const currentCount = typeof current === "object" && current ? Number((current as { count?: number }).count ?? 0) : Number(current ?? 0);
    updateTruckCount(stats, cargo.truck_model, currentCount + cargo.truck_count);
  }
  store.units = store.units.filter((item) => item.id !== unit.id && !(cargo.escort_unit_ids ?? []).includes(item.id));
  store.messages.unshift({
    id: crypto.randomUUID(),
    channel: "global_events",
    body: `A supply convoy carrying ${cargo.amount} ${cargo.resource_type.toUpperCase()} was captured.`,
    created_at: new Date().toISOString(),
    profile_id: "system",
    nation_id: cargo.from_nation_id
  });
  store.auditLogs.unshift({
    id: crypto.randomUUID(),
    type: "convoy_hijacked",
    convoy_id: unit.id,
    actor_nation_id: capturingNationId,
    resource_type: cargo.resource_type,
    amount: cargo.amount,
    truck_count: cargo.truck_count,
    created_at: new Date().toISOString()
  });
  return true;
}

function syncConvoyEscorts(unit: ReturnType<typeof demoStore>["units"][number]) {
  if (!isConvoy(unit) || !unit.convoy_cargo?.escort_unit_ids?.length || !unit.movement_order) return;
  const store = demoStore();
  for (const escort of store.units.filter((item) => unit.convoy_cargo?.escort_unit_ids?.includes(item.id))) {
    if (escort.immobile || escort.battle_lock_id) continue;
    const originTile = store.tiles.find((tile) => tile.id === escort.tile_id);
    escort.tile_id = unit.tile_id;
    escort.map_x = Number(escort.map_x ?? originTile?.x ?? unit.map_x ?? 50);
    escort.map_y = Number(escort.map_y ?? originTile?.y ?? unit.map_y ?? 50);
    escort.movement_order = {
      ...unit.movement_order,
      origin_x: Number(escort.map_x ?? unit.movement_order.origin_x ?? unit.map_x ?? 50),
      origin_y: Number(escort.map_y ?? unit.movement_order.origin_y ?? unit.map_y ?? 50),
      started_at: unit.movement_order.started_at,
      updated_at: unit.movement_order.updated_at
    };
    escort.planned_movement_order = null;
  }
}

type TileCaptureEvent = {
  tileId: string;
  tileLabel: string;
  oldOwnerNationId: string;
  oldOwnerName: string;
  capturingNationId: string;
};
type NoFuelEvent = { unitId: string; nationId: string; tileId: string; tileLabel: string };
type ArrivalResult = { stoppedForBattle: boolean; capturedTile: TileCaptureEvent | null; noFuelEvent: NoFuelEvent | null };

function arrivalResult(stoppedForBattle: boolean, capturedTile: TileCaptureEvent | null = null, noFuelEvent: NoFuelEvent | null = null): ArrivalResult {
  return { stoppedForBattle, capturedTile, noFuelEvent };
}

function handleArrival(unit: ReturnType<typeof demoStore>["units"][number], destinationTileId?: string | null): ArrivalResult {
  if (!destinationTileId) return arrivalResult(false);
  const store = demoStore();
  const tile = store.tiles.find((item) => item.id === destinationTileId);
  if (!tile) return arrivalResult(false);
  const previousTileId = unit.tile_id;
  const previousTile = store.tiles.find((item) => item.id === previousTileId);
  const blockReason = movementBlockedByWarProtection(store, unit, tile);
  if (blockReason) {
    unit.map_x = Number(previousTile?.x ?? unit.map_x ?? tile.x);
    unit.map_y = Number(previousTile?.y ?? unit.map_y ?? tile.y);
    unit.movement_order = null;
    unit.planned_movement_order = null;
    store.messages.unshift({
      id: crypto.randomUUID(),
      channel: "global_events",
      body: `${unit.kind} was stopped at the border of ${tile.label}. ${blockReason}`,
      created_at: new Date().toISOString(),
      profile_id: "system",
      nation_id: unit.nation_id
    });
    return arrivalResult(true);
  }
  unit.tile_id = tile.id;
  const enemy = store.units.find((item) => item.id !== unit.id && item.tile_id === tile.id && isBlockingDefender(store, item, unit.nation_id));
  if (isConvoy(unit) && unit.convoy_cargo && enemy) {
    unit.movement_order = null;
    unit.planned_movement_order = null;
    if (unit.convoy_cargo.escort_unit_ids?.length) {
      return arrivalResult(createBattle(unit, enemy, tile, "convoy interception"));
    }
    unit.immobile = true;
    unit.convoy_cargo.status = "intercepted";
    unit.convoy_cargo.intercepted_at = new Date().toISOString();
    unit.convoy_cargo.capturing_nation_id = enemy.nation_id;
    store.messages.unshift({
      id: crypto.randomUUID(),
      channel: "global_events",
      body: `A supply convoy was intercepted at ${tile.label}. Capture timer started.`,
      created_at: new Date().toISOString(),
      profile_id: "system",
      nation_id: unit.nation_id
    });
    return arrivalResult(true);
  }
  if (isConvoy(unit) && unit.convoy_cargo && unit.convoy_cargo.status === "returning" && tile.owner_nation_id === unit.convoy_cargo.from_nation_id) {
    const cargo = unit.convoy_cargo;
    const senderStats = store.stats[cargo.from_nation_id] as Record<string, unknown> | undefined;
    if (senderStats) {
      const current = ((senderStats.tank_models ?? senderStats.vehicle_inventory ?? {}) as Record<string, unknown>)[cargo.truck_model];
      const currentCount = typeof current === "object" && current ? Number((current as { count?: number }).count ?? 0) : Number(current ?? 0);
      updateTruckCount(senderStats, cargo.truck_model, currentCount + cargo.truck_count);
    }
    store.units = store.units.filter((item) => item.id !== unit.id);
    return arrivalResult(false);
  }
  if (isConvoy(unit) && unit.convoy_cargo && unit.convoy_cargo.status === "in_transit" && tile.owner_nation_id === unit.convoy_cargo.to_nation_id) {
    const cargo = unit.convoy_cargo;
    const recipientStats = store.stats[cargo.to_nation_id] as Record<string, unknown> | undefined;
    if (recipientStats) recipientStats[cargo.resource_type] = Number(recipientStats[cargo.resource_type] ?? 0) + cargo.amount;
    cargo.status = "returning";
    cargo.delivered_at = new Date().toISOString();
    store.diplomaticMail.unshift({
      id: crypto.randomUUID(),
      from_nation_id: cargo.from_nation_id,
      to_nation_id: cargo.to_nation_id,
      subject: `Convoy delivered ${cargo.amount} ${cargo.resource_type.toUpperCase()}`,
      body: `The physical supply convoy reached ${tile.label}. Cargo transferred and transport vehicles returned to the sender inventory.`,
      request_type: "trade_agreement",
      status: "accepted",
      created_at: new Date().toISOString(),
      responded_at: new Date().toISOString()
    });
    store.auditLogs.unshift({
      id: crypto.randomUUID(),
      type: "convoy_delivered",
      convoy_id: unit.id,
      tile_id: tile.id,
      resource_type: cargo.resource_type,
      amount: cargo.amount,
      created_at: new Date().toISOString()
    });
    const homeIds = cargo.home_tile_id ? [cargo.home_tile_id] : store.tiles.filter((item) => item.owner_nation_id === cargo.from_nation_id).map((item) => item.id);
    const route = shortestTileRoute(store, tile.id, homeIds);
    if (route.length) setMovementFromTileRoute(unit, route, Number((store as unknown as { speedMultiplier?: number }).speedMultiplier ?? 1));
    return arrivalResult(false);
  }
  if (enemy) {
    return arrivalResult(createBattle(unit, enemy, tile, "enemy division"));
  }
  if (tile.owner_nation_id && tile.owner_nation_id !== unit.nation_id && tile.owner_nation_id !== BLANK_TILE_FACTION_ID) {
    const reason = protectedTileReason(tile);
    if (reason) {
      const defender = {
        id: crypto.randomUUID(),
        nation_id: tile.owner_nation_id,
        tile_id: tile.id,
        kind: `Tile Defense - ${reason}`,
        strength: 1,
        fuel: 0,
        immobile: true,
        vehicle_composition: { "Static Defense": 1 },
        map_x: tile.x,
        map_y: tile.y,
        movement_order: null,
        planned_movement_order: null,
        movement_group: null
      };
      store.units.push(defender);
      return arrivalResult(createBattle(unit, defender, tile, reason));
    }
  }
  let capturedTile: TileCaptureEvent | null = null;
  if (tile.owner_nation_id && tile.owner_nation_id !== unit.nation_id) {
    const stats = store.stats[unit.nation_id] as Record<string, unknown> | undefined;
    if (!unitCanCaptureTiles(unit, stats)) {
      unit.tile_id = previousTileId;
      unit.map_x = Number(previousTile?.x ?? unit.map_x ?? tile.x);
      unit.map_y = Number(previousTile?.y ?? unit.map_y ?? tile.y);
      unit.movement_order = null;
      unit.planned_movement_order = null;
      store.messages.unshift({
        id: crypto.randomUUID(),
        channel: "global_events",
        body: `${unit.kind} cannot capture ${tile.label}.`,
        created_at: new Date().toISOString(),
        profile_id: "system",
        nation_id: unit.nation_id
      });
      return arrivalResult(true);
    }
    const oldOwner = tile.owner_nation_id;
    const capturedCapital = tileHasCapital(tile);
    const fuelUsed = spendCaptureFuel(store, unit);
    if (fuelUsed === null) {
      unit.tile_id = previousTileId;
      unit.map_x = Number(previousTile?.x ?? unit.map_x ?? tile.x);
      unit.map_y = Number(previousTile?.y ?? unit.map_y ?? tile.y);
      unit.movement_order = null;
      unit.planned_movement_order = null;
      store.messages.unshift({
        id: crypto.randomUUID(),
        channel: "global_events",
        body: `${unit.kind} could not capture ${tile.label}: No Fuel!`,
        created_at: new Date().toISOString(),
        profile_id: "system",
        nation_id: unit.nation_id
      });
      return arrivalResult(true, null, { unitId: unit.id, nationId: unit.nation_id, tileId: tile.id, tileLabel: tile.label });
    }
    applyDemoTileLossMorale(store.stats, oldOwner, unit.nation_id);
    tile.owner_nation_id = unit.nation_id;
    if (capturedCapital) {
      clearDemoIdeologyBonusIfNoCapital(store.stats as Record<string, Record<string, unknown> | undefined>, store.tiles as Tile[], oldOwner);
      const winnerNation = store.nations.find((nation) => nation.id === unit.nation_id);
      void notifyAdminIdeologyBonusNeeded(unit.nation_id, winnerNation?.name ?? unit.nation_id, "captured a Capital. Review or assign their Ideology Bonus.");
      postDemoPoliticsEvent(store, capitalEventBody(winnerNation?.name ?? unit.nation_id, 1, "captured"), unit.nation_id, "system");
    }
    recomputeTileCounts();
    const attacker = store.nations.find((nation) => nation.id === unit.nation_id)?.name ?? "A nation";
    const defender = store.nations.find((nation) => nation.id === oldOwner)?.name ?? "an enemy";
    capturedTile = {
      tileId: tile.id,
      tileLabel: tile.label,
      oldOwnerNationId: oldOwner,
      oldOwnerName: defender,
      capturingNationId: unit.nation_id
    };
    store.messages.unshift({
      id: crypto.randomUUID(),
      channel: "global_events",
      body: `${attacker} captured ${tile.label} from ${defender}.`,
      created_at: new Date().toISOString(),
      profile_id: "system",
      nation_id: unit.nation_id
    });
    if (!politicsShouldSkipBlankCapture(oldOwner)) {
      postDemoPoliticsEvent(store, tileCapturedBody(attacker, defender, tile.label), unit.nation_id, "system");
    }
    store.auditLogs.unshift({
      id: crypto.randomUUID(),
      type: "tile_captured",
      nation_id: unit.nation_id,
      old_owner_nation_id: oldOwner,
      tile_id: tile.id,
      created_at: new Date().toISOString()
    });
  }
  return arrivalResult(false, capturedTile);
}

function startMovementFromPlan(unit: ReturnType<typeof demoStore>["units"][number]) {
  const plan = unit.planned_movement_order;
  if (!plan) return false;
  const store = demoStore();
  const stats = store.stats[unit.nation_id] as Record<string, unknown> | undefined;
  const multiplier = Number(plan.speed_multiplier ?? (store as unknown as { speedMultiplier?: number }).speedMultiplier ?? 1);
  const movement = isShipUnit(unit) ? shipMovementStats(unit, stats, multiplier) : isConvoy(unit) ? convoyMovementStats(unit, multiplier) : movementStats(unit, stats, multiplier);
  validateWaypointAccess(store, unit, plan.destination_tile_id ?? null, false, { x: plan.destination_x, y: plan.destination_y });
  for (const waypoint of plan.waypoints ?? []) {
    validateWaypointAccess(store, unit, waypoint.tile_id ?? null, false, { x: waypoint.x, y: waypoint.y });
  }
  if (isShipUnit(unit)) {
    validateShipRouteSegments(store, unit, [
      { x: plan.destination_x, y: plan.destination_y },
      ...(plan.waypoints ?? []).map((point) => ({ x: point.x, y: point.y }))
    ]);
  } else {
    validateTileRouteNetwork(store, unit.tile_id, [plan.destination_tile_id ?? null, ...(plan.waypoints ?? []).map((point) => point.tile_id ?? null)], unit);
  }
  const origin = {
    x: Number(unit.map_x ?? store.tiles.find((tile) => tile.id === unit.tile_id)?.x ?? 50),
    y: Number(unit.map_y ?? store.tiles.find((tile) => tile.id === unit.tile_id)?.y ?? 50)
  };
  unit.map_x = origin.x;
  unit.map_y = origin.y;
  unit.movement_order = {
    destination_x: plan.destination_x,
    destination_y: plan.destination_y,
    destination_tile_id: plan.destination_tile_id ?? null,
    origin_x: origin.x,
    origin_y: origin.y,
    started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    speed_px_per_second: movement.speed,
    fuel_per_second: movement.fuelPerSecond,
    speed_multiplier: multiplier,
    waypoints: plan.waypoints ?? []
  };
  unit.planned_movement_order = null;
  syncConvoyEscorts(unit);
  return true;
}

function advanceMovingUnits() {
  const store = demoStore();
  const now = Date.now();
  const capturedTiles: TileCaptureEvent[] = [];
  const noFuelEvents: NoFuelEvent[] = [];
  let shipSunkEvents: ShipSunkEvent[] = [];
  let shellEvents: ShipShellEvent[] = [];
  for (const unit of store.units) {
    if (isConvoy(unit) && unit.convoy_cargo?.status === "intercepted" && unit.convoy_cargo.intercepted_at && unit.convoy_cargo.capturing_nation_id) {
      if (now - new Date(unit.convoy_cargo.intercepted_at).getTime() >= 120000) {
        captureConvoy(unit, unit.convoy_cargo.capturing_nation_id);
      }
      continue;
    }
    const order = unit.movement_order;
    if (!order || unit.immobile) continue;
    const current = { x: Number(unit.map_x ?? order.origin_x ?? 50), y: Number(unit.map_y ?? order.origin_y ?? 50) };
    const destination = { x: Number(order.destination_x), y: Number(order.destination_y) };
    const distance = percentDistance(current, destination);
    const elapsedSeconds = Math.max(0, (now - new Date(String(order.updated_at ?? order.started_at)).getTime()) / 1000);
    const travelPixels = Math.max(0, Number(order.speed_px_per_second ?? 0)) * elapsedSeconds;
    if (distance <= travelPixels || distance < 0.5) {
      unit.map_x = destination.x;
      unit.map_y = destination.y;
      const arrival = handleArrival(unit, order.destination_tile_id);
      if (arrival.capturedTile) capturedTiles.push(arrival.capturedTile);
      if (arrival.noFuelEvent) noFuelEvents.push(arrival.noFuelEvent);
      if (arrival.stoppedForBattle) continue;
      const [next, ...remaining] = Array.isArray(order.waypoints) ? order.waypoints : [];
      if (next) {
        unit.movement_order = {
          ...order,
          destination_x: next.x,
          destination_y: next.y,
          destination_tile_id: next.tile_id ?? null,
          origin_x: destination.x,
          origin_y: destination.y,
          started_at: new Date(now).toISOString(),
          updated_at: new Date(now).toISOString(),
          waypoints: remaining
        };
        continue;
      }
      unit.movement_order = null;
      continue;
    }
    const ratio = travelPixels / distance;
    unit.map_x = current.x + (destination.x - current.x) * ratio;
    unit.map_y = current.y + (destination.y - current.y) * ratio;
    unit.movement_order = { ...order, updated_at: new Date(now).toISOString() };
    syncConvoyEscorts(unit);
  }
  const shipCombatResult = advanceShipCombat();
  shipSunkEvents = shipCombatResult.shipSunkEvents;
  shellEvents = shipCombatResult.shellEvents;
  return { capturedTiles, noFuelEvents, shipSunkEvents, shellEvents };
}

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (demoModeEnabled) {
      const store = demoStore();
      updateConvoyDetectionForProfile(profile, store);
      const normalized = normalizeBlankShipStatsList(store.units);
      if (normalized.changed) store.units = normalized.units as typeof store.units;
      const units = store.units;
      return Response.json(visibleUnitsFor(profile, units));
    }
    if (profile.role !== "admin" && !profile.nation_id) return Response.json([]);
    const { data, error } = await supabaseAdmin.from("units").select("*");
    if (error) throw error;
    const normalized = normalizeBlankShipStatsList((Array.isArray(data) ? data : []) as NormalizableUnit[]);
    if (normalized.changed) {
      await Promise.all(normalized.units
        .filter((unit) => unit.id && unit.nation_id === BLANK_TILE_FACTION_ID && unit.unit_role === "ship")
        .map(async (unit) => {
          const { error: updateError } = await supabaseAdmin
            .from("units")
            .update({
              ship_hp: unit.ship_hp,
              ship_max_hp: unit.ship_max_hp,
              ship_damage: unit.ship_damage,
              ship_reload_seconds: unit.ship_reload_seconds,
              speed_kph: unit.speed_kph,
              view_range_pixels: unit.view_range_pixels,
              view_range: unit.view_range
            })
            .eq("id", unit.id);
          if (updateError) console.error("[api:units] Blank Tile Nation ship stat persistence failed", { unitId: unit.id, message: updateError.message });
        }));
    }
    if (profile.role === "admin") return Response.json(normalized.units);
    const { data: statsRow } = await supabaseAdmin
      .from("nation_stats")
      .select("raw_private_json")
      .eq("nation_id", profile.nation_id)
      .maybeSingle();
    const raw = (statsRow?.raw_private_json ?? {}) as Record<string, unknown>;
    const allies = Array.from(new Set([
      ...(Array.isArray(raw.alliances) ? raw.alliances as string[] : []),
      ...(Array.isArray(raw.alliance) ? raw.alliance as string[] : [])
    ]));
    return Response.json(visibleUnitsFor(profile, normalized.units as ReturnType<typeof demoStore>["units"], allies));
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const raw = await request.json();
    if (demoModeEnabled) {
      if ("action" in raw) {
        const command = commandSchema.parse(raw);
        const store = demoStore();
        if (command.action === "movement-tick") {
          const movementResult = advanceMovingUnits();
          return Response.json({
            ok: true,
            units: visibleUnitsFor(profile, store.units),
            capturedTiles: movementResult.capturedTiles,
            noFuelEvents: movementResult.noFuelEvents,
            shipSunkEvents: movementResult.shipSunkEvents,
            shellEvents: movementResult.shellEvents
          });
        }
        if (command.action === "speed-multiplier") {
          await adminFromRequest(request);
          (store as unknown as { speedMultiplier?: number }).speedMultiplier = command.speedMultiplier;
          return Response.json({ speedMultiplier: command.speedMultiplier });
        }
        if (command.action === "execute-group") {
          const executable = store.units.filter((item) =>
            item.planned_movement_order &&
            !item.immobile &&
            (profile.role === "admin" || item.nation_id === profile.nation_id) &&
            (command.group === "all" || item.movement_group === command.group)
          );
          let started = 0;
          for (const item of executable) {
            if (startMovementFromPlan(item)) started += 1;
          }
          return Response.json({ started, units: visibleUnitsFor(profile, store.units) });
        }
        if (command.action === "delete-units") {
          await adminFromRequest(request);
          const unitIds = Array.from(new Set(command.unitIds));
          store.units = store.units
            .filter((item) => !unitIds.includes(item.id))
            .map((item) => ({
              ...item,
              ship_target_id: item.ship_target_id && unitIds.includes(item.ship_target_id) ? null : item.ship_target_id,
              convoy_cargo: item.convoy_cargo
                ? { ...item.convoy_cargo, escort_unit_ids: (item.convoy_cargo.escort_unit_ids ?? []).filter((id) => !unitIds.includes(id)) }
                : item.convoy_cargo
            }));
          store.battles = store.battles.filter((battle) => !unitIds.includes(battle.attacker_unit_id) && !unitIds.includes(battle.defender_unit_id));
          return Response.json({ deleted: unitIds.length, units: visibleUnitsFor(profile, store.units) });
        }
        const unit = store.units.find((item) => item.id === command.unitId);
        if (!unit) throw new Error("Unit not found.");
        if (profile.role !== "admin" && unit.nation_id !== profile.nation_id) throw new Error("Players can only command their own units.");
        if (unit.immobile || unit.battle_lock_id) throw new Error("Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.");
        if (command.action === "clear-movement-order") {
          unit.movement_order = null;
          return Response.json({ unit });
        }
        if (command.action === "halt-convoy") {
          if (!isConvoy(unit) || !unit.convoy_cargo) throw new Error("Only convoys can be halted.");
          unit.movement_order = null;
          unit.immobile = false;
          unit.convoy_cargo.status = "halted";
          syncConvoyEscorts(unit);
          return Response.json({ unit });
        }
        if (command.action === "clear-planned-movement") {
          unit.planned_movement_order = null;
          return Response.json({ unit });
        }
        if (command.action === "set-movement-group") {
          unit.movement_group = command.group;
          return Response.json({ unit });
        }
        if (command.action === "set-ship-target") {
          if (!isShipUnit(unit)) throw new Error("Only ships can select naval targets.");
          if (command.targetId) {
            const target = store.units.find((item) => item.id === command.targetId);
            if (!target || target.nation_id === unit.nation_id || !hostileInteractionAllowed(store, unit.nation_id, target.nation_id)) throw new Error("Invalid ship target.");
            const tilePoints = new Map(store.tiles.map((tile) => [tile.id, { x: tile.x, y: tile.y }]));
            const distance = Math.hypot(unitPixelPoint(unit, tilePoints).x - unitPixelPoint(target, tilePoints).x, unitPixelPoint(unit, tilePoints).y - unitPixelPoint(target, tilePoints).y);
            if (distance > viewRangeForUnit(unit)) throw new Error("Target is out of range.");
          }
          unit.ship_target_id = command.targetId;
          return Response.json({ unit });
        }
        if (command.action === "set-ship-multi-target") {
          if (!isShipUnit(unit)) throw new Error("Only ships use Multi-Target.");
          unit.ship_selected_multi_target = Math.min(Number(unit.ship_multi_target_max ?? 1), command.multiTarget);
          return Response.json({ unit });
        }
        if (command.action === "load-cargo-division") {
          const hold = ensureCargoHold(unit);
          if (hold.mode === "resources") throw new Error("Cargo Ship already contains different cargo.");
          if (hold.mode !== "empty") throw new Error("Cargo Ship must be empty before loading a division.");
          if (!cargoShipHasOwnedHarbourInRange(store, unit)) throw new Error("Cargo Ship must be near your Harbour to load cargo.");
          const division = store.units.find((item) => item.id === command.divisionId);
          if (!division || division.id === unit.id || division.nation_id !== unit.nation_id || isShipUnit(division) || isConvoy(division)) {
            throw new Error("Only your nearby ground divisions can be loaded.");
          }
          if (division.immobile || division.battle_lock_id || division.movement_order) throw new Error("That division cannot be loaded while moving or in battle.");
          if (cargoDistancePixels(store, unit, unitPoint(division)) > viewRangeForUnit(unit)) throw new Error("Division is outside the Cargo Ship's view range.");
          const split = splitCompositionForCargo(division.vehicle_composition, 16);
          if (!split.loadedCount) throw new Error("That division has no vehicles to load.");
          const originalManpower = Number(division.manpower ?? division.strength ?? split.loadedCount);
          const fullyLoaded = split.loadedCount >= Number(division.strength ?? 0);
          hold.mode = "units";
          hold.loaded_division = {
            id: fullyLoaded ? division.id : crypto.randomUUID(),
            kind: fullyLoaded ? division.kind : `${division.kind} transport detachment`,
            nation_id: division.nation_id,
            strength: split.loadedCount,
            manpower: Math.min(split.loadedCount, originalManpower),
            vehicle_composition: split.loaded
          };
          hold.resources = {};
          if (fullyLoaded) {
            store.units = store.units.filter((item) => item.id !== division.id);
          } else {
            division.vehicle_composition = split.remaining;
            division.strength = Object.values(split.remaining).reduce((sum, count) => sum + Number(count), 0);
            division.manpower = Math.max(0, originalManpower - split.loadedCount);
          }
          store.auditLogs.unshift({ id: crypto.randomUUID(), type: "cargo_ship_division_loaded", ship_id: unit.id, division_id: division.id, vehicle_count: split.loadedCount, nation_id: unit.nation_id, created_at: new Date().toISOString() });
          return Response.json({ unit, remainingDivision: fullyLoaded ? null : division });
        }
        if (command.action === "unload-cargo-division") {
          const hold = ensureCargoHold(unit);
          const cargo = hold.loaded_division;
          if (hold.mode !== "units" || !cargo) throw new Error("Cargo Ship is not carrying a division.");
          const tile = store.tiles.find((item) => item.id === command.tileId);
          if (!tile) throw new Error("Unit cannot move here");
          if (cargoDistancePixels(store, unit, { x: tile.x, y: tile.y }) > viewRangeForUnit(unit)) throw new Error("Dropoff tile is outside the Cargo Ship's view range.");
          const landedUnit = {
            id: cargo.id,
            nation_id: cargo.nation_id,
            tile_id: "water",
            kind: cargo.kind,
            unit_role: "division" as const,
            strength: cargo.strength,
            manpower: cargo.manpower ?? cargo.strength,
            fuel: 0,
            immobile: false,
            battle_lock_id: null,
            vehicle_composition: { ...cargo.vehicle_composition },
            map_x: Number(unit.map_x ?? tile.x),
            map_y: Number(unit.map_y ?? tile.y),
            movement_order: null,
            planned_movement_order: null,
            movement_group: null
          };
          store.units.push(landedUnit);
          const arrival = handleArrival(landedUnit, tile.id);
          const landedSuccessfully = landedUnit.tile_id === tile.id || Boolean(landedUnit.battle_lock_id);
          if (!landedSuccessfully) {
            store.units = store.units.filter((item) => item.id !== landedUnit.id);
            throw new Error(arrival.noFuelEvent ? "No Fuel!" : "Unit cannot move here");
          }
          hold.mode = "empty";
          hold.loaded_division = null;
          hold.resources = {};
          store.auditLogs.unshift({ id: crypto.randomUUID(), type: "cargo_ship_division_unloaded", ship_id: unit.id, division_id: landedUnit.id, tile_id: tile.id, nation_id: unit.nation_id, created_at: new Date().toISOString() });
          return Response.json({ unit, landedUnit, battleCreated: Boolean(landedUnit.battle_lock_id), capturedTile: arrival.capturedTile });
        }
        if (command.action === "load-cargo-resources") {
          const hold = ensureCargoHold(unit);
          if (hold.mode === "units") throw new Error("Cargo Ship already contains different cargo.");
          if (hold.mode !== "empty") throw new Error("Cargo Ship must be empty before loading resources.");
          if (!cargoShipHasOwnedHarbourInRange(store, unit)) throw new Error("Cargo Ship must be near your Harbour to load cargo.");
          const resources = Object.fromEntries(Object.entries(command.resources)
            .filter(([resource, amount]) => cargoResourceKeys.has(resource) && Number(amount) > 0)
            .map(([resource, amount]) => [resource, Number(amount)]));
          const total = Object.values(resources).reduce((sum, amount) => sum + Number(amount), 0);
          if (total <= 0) throw new Error("Choose at least one resource to load.");
          if (total > 50) throw new Error("Cargo Ship resource capacity is 50.");
          const stats = store.stats[unit.nation_id] as Record<string, unknown> | undefined;
          if (!stats) throw new Error("Nation stats not found.");
          for (const [resource, amount] of Object.entries(resources)) {
            if (cargoResourceBalance(stats, resource) < amount) throw new Error(`Not enough ${resource.toUpperCase()}.`);
          }
          for (const [resource, amount] of Object.entries(resources)) {
            setCargoResourceBalance(stats, resource, cargoResourceBalance(stats, resource) - amount);
          }
          hold.mode = "resources";
          hold.loaded_division = null;
          hold.resources = resources;
          store.auditLogs.unshift({ id: crypto.randomUUID(), type: "cargo_ship_resources_loaded", ship_id: unit.id, resources, nation_id: unit.nation_id, created_at: new Date().toISOString() });
          return Response.json({ unit });
        }
        if (command.action === "deliver-cargo-resources") {
          const hold = ensureCargoHold(unit);
          const resources = hold.resources ?? {};
          if (hold.mode !== "resources" || !Object.values(resources).some((amount) => Number(amount) > 0)) throw new Error("Cargo Ship is not carrying resources.");
          const destination = store.tiles
            .filter((tile) => tileIsHarbour(tile) && tile.owner_nation_id && tile.owner_nation_id !== unit.nation_id && tile.owner_nation_id !== BLANK_TILE_FACTION_ID)
            .map((tile) => ({ tile, distance: cargoDistancePixels(store, unit, { x: tile.x, y: tile.y }) }))
            .filter((item) => item.distance <= viewRangeForUnit(unit))
            .sort((a, b) => a.distance - b.distance)[0];
          if (!destination?.tile.owner_nation_id) throw new Error("No valid Harbour in range.");
          const recipient = store.stats[destination.tile.owner_nation_id] as Record<string, unknown> | undefined;
          if (!recipient) throw new Error("Destination Harbour owner has no resource account.");
          for (const [resource, amount] of Object.entries(resources)) {
            if (!cargoResourceKeys.has(resource) || Number(amount) <= 0) continue;
            setCargoResourceBalance(recipient, resource, cargoResourceBalance(recipient, resource) + Number(amount));
          }
          const deliveredResources = { ...resources };
          hold.mode = "empty";
          hold.loaded_division = null;
          hold.resources = {};
          store.auditLogs.unshift({ id: crypto.randomUUID(), type: "cargo_ship_resources_delivered", ship_id: unit.id, tile_id: destination.tile.id, to_nation_id: destination.tile.owner_nation_id, resources: deliveredResources, nation_id: unit.nation_id, created_at: new Date().toISOString() });
          return Response.json({ unit, destinationTileId: destination.tile.id, destinationNationId: destination.tile.owner_nation_id, deliveredResources });
        }
        if (command.action === "execute-movement") {
          if (!unit.planned_movement_order) throw new Error("No planned movement to execute.");
          if (isConvoy(unit) && unit.convoy_cargo?.status === "halted") unit.convoy_cargo.status = "in_transit";
          startMovementFromPlan(unit);
          return Response.json({ unit });
        }
        if (command.action === "split") {
          const splitComposition = Object.fromEntries(Object.entries(command.composition).filter(([, count]) => Number(count) > 0));
          const splitTotal = Object.values(splitComposition).reduce((sum, count) => sum + Number(count), 0);
          if (splitTotal < 1) throw new Error("Choose at least one vehicle to split.");
          if (splitTotal >= unit.strength) throw new Error("Leave at least one vehicle in the original unit.");
          for (const [modelName, amount] of Object.entries(splitComposition)) {
            const available = Number(unit.vehicle_composition?.[modelName] ?? 0);
            if (Number(amount) > available) throw new Error(`${modelName} only has ${available} available.`);
          }
          const remainingComposition = { ...(unit.vehicle_composition ?? {}) };
          for (const [modelName, amount] of Object.entries(splitComposition)) {
            remainingComposition[modelName] = Math.max(0, Number(remainingComposition[modelName] ?? 0) - Number(amount));
          }
          unit.vehicle_composition = Object.fromEntries(Object.entries(remainingComposition).filter(([, count]) => Number(count) > 0));
          unit.strength = Object.values(unit.vehicle_composition).reduce((sum, count) => sum + Number(count), 0);
          const splitUnit = {
            ...unit,
            id: crypto.randomUUID(),
            kind: `${unitSizeName(splitTotal)} detachment`,
            strength: splitTotal,
            vehicle_composition: splitComposition,
            movement_order: null
          };
          store.units.push(splitUnit);
          return Response.json({ original: unit, split: splitUnit });
        }
        if (command.action === "plan-movement-order") {
          const waypoint = { x: command.destination_x, y: command.destination_y, tile_id: command.destination_tile_id ?? null };
          validateWaypointAccess(store, unit, waypoint.tile_id, profile.role === "admin", waypoint);
          if (isShipUnit(unit)) {
            const appendStart = command.append && unit.planned_movement_order ? plannedShipEndpoint(unit) : null;
            const route = appendStart ? waterRouteBetweenPoints(store, appendStart, waypoint) : waterRouteForShip(store, unit, waypoint);
            const routePlan = shipMovementPlanFromRoute(route, command.speedMultiplier);
            if (command.append && unit.planned_movement_order) {
              unit.planned_movement_order = {
                ...unit.planned_movement_order,
                waypoints: [
                  ...(unit.planned_movement_order.waypoints ?? []),
                  { x: routePlan.destination_x, y: routePlan.destination_y, tile_id: null },
                  ...(routePlan.waypoints ?? [])
                ]
              };
              return Response.json({ unit, planned: true, appended: true });
            }
            unit.planned_movement_order = routePlan;
            return Response.json({ unit, planned: true });
          }
          const previousTileId = command.append && unit.planned_movement_order
            ? unit.planned_movement_order.waypoints?.at(-1)?.tile_id ?? unit.planned_movement_order.destination_tile_id ?? unit.tile_id
            : unit.tile_id;
          validateTileRouteNetwork(store, previousTileId, [waypoint.tile_id], unit);
          if (command.append && unit.planned_movement_order) {
            unit.planned_movement_order = {
              ...unit.planned_movement_order,
              waypoints: [...(unit.planned_movement_order.waypoints ?? []), waypoint]
            };
            return Response.json({ unit, planned: true, appended: true });
          }
          unit.planned_movement_order = {
            destination_x: command.destination_x,
            destination_y: command.destination_y,
            destination_tile_id: command.destination_tile_id ?? null,
            speed_multiplier: command.speedMultiplier,
            waypoints: []
          };
          if (isConvoy(unit) && unit.convoy_cargo?.status === "halted") unit.convoy_cargo.status = "in_transit";
          return Response.json({ unit, planned: true });
        }
        if (command.action === "movement-order") {
          const stats = store.stats[unit.nation_id] as Record<string, unknown> | undefined;
          const multiplier = command.speedMultiplier || Number((store as unknown as { speedMultiplier?: number }).speedMultiplier ?? 1);
          const movement = isShipUnit(unit) ? shipMovementStats(unit, stats, multiplier) : isConvoy(unit) ? convoyMovementStats(unit, multiplier) : movementStats(unit, stats, multiplier);
          validateWaypointAccess(store, unit, command.destination_tile_id, profile.role === "admin", { x: command.destination_x, y: command.destination_y });
          if (isShipUnit(unit)) {
            const appendStart = command.append && unit.movement_order ? activeShipEndpoint(unit) : null;
            const route = appendStart ? waterRouteBetweenPoints(store, appendStart, { x: command.destination_x, y: command.destination_y }) : waterRouteForShip(store, unit, { x: command.destination_x, y: command.destination_y });
            if (command.append && unit.movement_order) {
              unit.movement_order = {
                ...unit.movement_order,
                waypoints: [
                  ...(unit.movement_order.waypoints ?? []),
                  ...route.map((point) => ({ x: point.x, y: point.y, tile_id: null }))
                ]
              };
              return Response.json({ unit, movement, appended: true });
            }
            const [destination, ...waypoints] = route;
            const origin = shipCurrentPoint(store, unit);
            unit.map_x = origin.x;
            unit.map_y = origin.y;
            unit.movement_order = {
              destination_x: destination.x,
              destination_y: destination.y,
              destination_tile_id: null,
              origin_x: origin.x,
              origin_y: origin.y,
              started_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              speed_px_per_second: movement.speed,
              fuel_per_second: movement.fuelPerSecond,
              speed_multiplier: multiplier,
              waypoints: waypoints.map((point) => ({ x: point.x, y: point.y, tile_id: null }))
            };
            return Response.json({ unit, movement });
          }
          const previousTileId = command.append && unit.movement_order
            ? unit.movement_order.waypoints?.at(-1)?.tile_id ?? unit.movement_order.destination_tile_id ?? unit.tile_id
            : unit.tile_id;
          validateTileRouteNetwork(store, previousTileId, [command.destination_tile_id], unit);
          if (command.append && unit.movement_order) {
            unit.movement_order = {
              ...unit.movement_order,
              waypoints: [
                ...(unit.movement_order.waypoints ?? []),
                { x: command.destination_x, y: command.destination_y, tile_id: command.destination_tile_id ?? null }
              ]
            };
            syncConvoyEscorts(unit);
            return Response.json({ unit, movement, appended: true });
          }
          const origin = {
            x: Number(unit.map_x ?? store.tiles.find((tile) => tile.id === unit.tile_id)?.x ?? 50),
            y: Number(unit.map_y ?? store.tiles.find((tile) => tile.id === unit.tile_id)?.y ?? 50)
          };
          unit.map_x = origin.x;
          unit.map_y = origin.y;
          unit.movement_order = {
            destination_x: command.destination_x,
            destination_y: command.destination_y,
            destination_tile_id: command.destination_tile_id ?? null,
            origin_x: origin.x,
            origin_y: origin.y,
            started_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            speed_px_per_second: movement.speed,
            fuel_per_second: movement.fuelPerSecond,
            speed_multiplier: multiplier,
            waypoints: []
          };
          syncConvoyEscorts(unit);
          return Response.json({ unit, movement });
        }
      }
      const payload = unitSchema.parse(raw);
      const existing = demoStore().units.find((unit) => unit.id === payload.id);
      if (profile.role === "admin" && !existing && payload.nation_id !== BLANK_TILE_FACTION_ID) {
        throw new Error("Admin manual division creation is reserved for Blank Tile Faction neutral defenders. Normal nations create divisions through gameplay systems.");
      }
      if (profile.role !== "admin") {
        if (!existing) throw new Error("Players cannot create divisions directly.");
        if (existing.nation_id !== profile.nation_id || payload.nation_id !== profile.nation_id) throw new Error("Players can only place their own divisions.");
        if (existing.immobile || existing.battle_lock_id) throw new Error("Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.");
        const destination = demoStore().tiles.find((tile) => tile.id === payload.tile_id);
        if (!destination || destination.owner_nation_id !== profile.nation_id) throw new Error("Division placement requires an owned tile.");
        if (destination.icons.includes("active battle")) throw new Error("Cannot place into an active battle.");
      }
      const store = demoStore();
      const markerTile = store.tiles.find((tile) => tile.id === payload.tile_id);
      const shipPlacement = isShipUnit(payload);
      if (shipPlacement && !tileIsHarbour(markerTile)) throw new Error("Ships can only be placed on Harbour tiles.");
      const waterPoint = shipPlacement && markerTile ? nearestWaterPointFromTile(store, markerTile) : null;
      const unit = {
        ...payload,
        id: payload.id ?? crypto.randomUUID(),
        manpower: payload.manpower ?? payload.strength,
        tile_id: shipPlacement ? "water" : payload.tile_id,
        map_x: waterPoint?.x ?? payload.map_x ?? markerTile?.x ?? null,
        map_y: waterPoint?.y ?? payload.map_y ?? markerTile?.y ?? null
      };
      store.units = [...store.units.filter((item) => item.id !== unit.id), unit];
      return Response.json(unit);
    }
    if ("action" in raw) {
      const command = commandSchema.parse(raw);
      if (command.action !== "delete-units") throw new Error("This unit command is only available in demo mode.");
      await adminFromRequest(request);
      const unitIds = Array.from(new Set(command.unitIds));
      await supabaseAdmin.from("active_battles").delete().in("attacker_unit_id", unitIds);
      await supabaseAdmin.from("active_battles").delete().in("defender_unit_id", unitIds);
      const { data: targetedShips } = await supabaseAdmin.from("units").select("id").in("ship_target_id", unitIds);
      if (targetedShips?.length) {
        await Promise.all(targetedShips.map((unit) =>
          supabaseAdmin.from("units").update({ ship_target_id: null }).eq("id", unit.id)
        ));
      }
      const { data: convoyRows } = await supabaseAdmin.from("units").select("id, convoy_cargo").not("convoy_cargo", "is", null);
      const convoyUpdates = (convoyRows ?? []).flatMap((unit) => {
        const cargo = unit.convoy_cargo as { escort_unit_ids?: string[] } | null;
        if (!cargo?.escort_unit_ids?.some((id) => unitIds.includes(id))) return [];
        return [{ id: unit.id, convoy_cargo: { ...cargo, escort_unit_ids: cargo.escort_unit_ids.filter((id) => !unitIds.includes(id)) } }];
      });
      if (convoyUpdates.length) {
        await Promise.all(convoyUpdates.map((unit) =>
          supabaseAdmin.from("units").update({ convoy_cargo: unit.convoy_cargo }).eq("id", unit.id)
        ));
      }
      const { error } = await supabaseAdmin.from("units").delete().in("id", unitIds);
      if (error) throw error;
      const { data: units, error: unitsError } = await supabaseAdmin.from("units").select("*");
      if (unitsError) throw unitsError;
      return Response.json({ deleted: unitIds.length, units: Array.isArray(units) ? units : [] });
    }
    const payload = unitSchema.parse(raw);
    await adminFromRequest(request);
    if (payload.id) {
      const { data: existing } = await supabaseAdmin.from("units").select("id,nation_id").eq("id", payload.id).maybeSingle();
      if (!existing && payload.nation_id !== BLANK_TILE_FACTION_ID) {
        throw new Error("Admin manual division creation is reserved for Blank Tile Faction neutral defenders. Normal nations create divisions through gameplay systems.");
      }
    } else if (payload.nation_id !== BLANK_TILE_FACTION_ID) {
      throw new Error("Admin manual division creation is reserved for Blank Tile Faction neutral defenders. Normal nations create divisions through gameplay systems.");
    }
    const { data, error } = await supabaseAdmin
      .from("units")
      .upsert(payload)
      .select()
      .single();
    if (error) throw error;
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}
