import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-server";
import { demoModeEnabled, demoStoreSnapshot } from "@/lib/demo";
import { blankTileFaction, BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { isBlankTile, makeRandomBlankDefender } from "@/lib/blank-defense";
import { applyDemoTileLossMorale, applyTileLossMorale } from "@/lib/tile-morale";
import { tileHasCapital } from "@/lib/capital";
import { clearDemoIdeologyBonusIfNoCapital, clearStoredIdeologyBonusIfNoCapital } from "@/lib/capital-bonus";
import { notifyAdminIdeologyBonusNeeded } from "@/lib/admin-notifications";
import type { Tile, Unit } from "@/lib/types";
import { capitalEventBody, demoNationName, postDemoPoliticsEvent, postStoredPoliticsEvent, storedNationNames } from "@/lib/politics-events";

const tileSchema = z.object({
  id: z.string().optional(),
  label: z.string().min(1),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  polygon: z.array(z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) })).optional(),
  owner_nation_id: z.string().optional().nullable(),
  terrain_type: z.string(),
  resource_type: z.string(),
  icons: z.array(z.string()).default([]),
  notes: z.string().optional().nullable(),
  structure_levels: z.record(z.number()).optional().default({}),
  capital_name: z.string().optional().nullable(),
  spawn_blank_defender: z.boolean().optional().default(false)
});

type BlankShipTemplate = {
  name: string;
  weight: number;
  hp: number;
  damage: number;
  reload: number;
  speedKph: number;
  viewRangePixels: number;
};

const blankShipTemplates: BlankShipTemplate[] = [
  { name: "Gun Boat", weight: 50, hp: 2000, damage: 176, reload: 5, speedKph: 90, viewRangePixels: 15 },
  { name: "Destroyer", weight: 20, hp: 1500, damage: 384, reload: 4, speedKph: 75, viewRangePixels: 25 },
  { name: "Cruiser", weight: 15, hp: 5500, damage: 1200, reload: 10, speedKph: 50, viewRangePixels: 20 },
  { name: "Heavy Cruiser", weight: 13, hp: 18000, damage: 1700, reload: 15, speedKph: 40, viewRangePixels: 25 },
  { name: "Dreadnought", weight: 2, hp: 32000, damage: 5300, reload: 30, speedKph: 20, viewRangePixels: 25 }
];

function tilePolygon(tile: Pick<Tile, "polygon" | "x" | "y">) {
  return tile.polygon?.length ? tile.polygon : [
    { x: tile.x - 1, y: tile.y - 1 },
    { x: tile.x + 1, y: tile.y - 1 },
    { x: tile.x + 1, y: tile.y + 1 },
    { x: tile.x - 1, y: tile.y + 1 }
  ];
}

function plainPoint(point: unknown) {
  const raw = point as { x?: unknown; y?: unknown };
  return {
    x: Number(raw?.x ?? 0),
    y: Number(raw?.y ?? 0)
  };
}

function plainTile(tile: Partial<Tile>): Tile {
  return {
    id: String(tile.id ?? crypto.randomUUID()),
    label: String(tile.label ?? "Tile"),
    x: Number(tile.x ?? 0),
    y: Number(tile.y ?? 0),
    polygon: Array.isArray(tile.polygon) ? tile.polygon.map(plainPoint) : undefined,
    owner_nation_id: typeof tile.owner_nation_id === "string" ? tile.owner_nation_id : tile.owner_nation_id ?? null,
    terrain_type: String(tile.terrain_type ?? "blank"),
    resource_type: String(tile.resource_type ?? "blank"),
    icons: Array.isArray(tile.icons) ? tile.icons.map(String) : [],
    notes: typeof tile.notes === "string" ? tile.notes : tile.notes ?? null,
    structure_levels: tile.structure_levels && typeof tile.structure_levels === "object"
      ? Object.fromEntries(Object.entries(tile.structure_levels).map(([key, value]) => [key, Number(value ?? 0)]))
      : {},
    capital_name: typeof tile.capital_name === "string" ? tile.capital_name : tile.capital_name ?? null
  };
}

function logTileRouteError(stage: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;
  console.error(`[api:tiles] ${stage} failed: ${message}`, stack ? { stack } : undefined);
}

function pointInPolygon(point: { x: number; y: number }, polygon: Array<{ x: number; y: number }>) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const current = polygon[i];
    const previous = polygon[j];
    const intersects = ((current.y > point.y) !== (previous.y > point.y)) &&
      point.x < ((previous.x - current.x) * (point.y - current.y)) / (previous.y - current.y || 1e-9) + current.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInsideAnyTile(tiles: Tile[], point: { x: number; y: number }) {
  return tiles.some((tile) => pointInPolygon(point, tilePolygon(tile)));
}

function nearestWaterPointFromTile(tiles: Tile[], tile: Tile) {
  const center = { x: Number(tile.x), y: Number(tile.y) };
  for (let radius = 0.35; radius <= 6; radius += 0.25) {
    for (let step = 0; step < 32; step += 1) {
      const angle = (step / 32) * Math.PI * 2;
      const point = {
        x: Math.max(0, Math.min(100, center.x + Math.cos(angle) * radius)),
        y: Math.max(0, Math.min(100, center.y + Math.sin(angle) * radius))
      };
      if (!pointInsideAnyTile(tiles, point)) return point;
    }
  }
  return center;
}

function tileIsHarbour(tile: Pick<Tile, "resource_type" | "terrain_type" | "icons">) {
  const icons = Array.isArray(tile.icons) ? tile.icons : [];
  return tile.resource_type === "harbour" || tile.terrain_type === "harbour" || icons.includes("harbour");
}

function blankHarborShipsAlreadySpawned(tile: Pick<Tile, "structure_levels" | "notes">) {
  return Number(tile.structure_levels?.blankHarborShipsSpawned ?? 0) > 0 || String(tile.notes ?? "").includes("blankHarborShipsSpawned");
}

function blankHarborDefenseAlreadySpawned(tile: Pick<Tile, "structure_levels" | "notes">) {
  return Number(tile.structure_levels?.blankHarborDefenseSpawned ?? 0) > 0 || String(tile.notes ?? "").includes("blankHarborDefenseSpawned");
}

function pickBlankShipTemplate() {
  const total = blankShipTemplates.reduce((sum, template) => sum + template.weight, 0);
  let roll = Math.random() * total;
  for (const template of blankShipTemplates) {
    roll -= template.weight;
    if (roll <= 0) return template;
  }
  return blankShipTemplates[0];
}

function makeBlankShip(tile: Tile, waterPoint: { x: number; y: number }, template: BlankShipTemplate): Unit {
  return {
    id: crypto.randomUUID(),
    nation_id: BLANK_TILE_FACTION_ID,
    tile_id: "water",
    kind: template.name,
    unit_role: "ship",
    strength: 1,
    manpower: 1,
    fuel: 0,
    immobile: false,
    vehicle_composition: { [template.name]: 1 },
    map_x: waterPoint.x,
    map_y: waterPoint.y,
    movement_order: null,
    planned_movement_order: null,
    movement_group: null,
    ship_hp: template.hp,
    ship_max_hp: template.hp,
    ship_damage: template.damage,
    ship_reload_seconds: template.reload,
    ship_multi_target_max: 1,
    ship_selected_multi_target: 1,
    ship_target_id: null,
    ship_last_fired_at: null,
    view_range_pixels: template.viewRangePixels,
    view_range: template.viewRangePixels,
    speed_kph: template.speedKph
  };
}

function blankHarborShipSpawnCount() {
  return Math.random() < 0.25 ? 2 : 1;
}

export async function GET(request: NextRequest) {
  try {
    await profileFromRequest(request);
    if (demoModeEnabled) {
      const store = demoStoreSnapshot();
      return Response.json(store.tiles.map((tile) => plainTile({ ...tile, owner_nation_id: tile.owner_nation_id ?? BLANK_TILE_FACTION_ID })));
    }
    const { data, error } = await supabaseAdmin.from("tiles").select("*").order("label");
    if (error) throw error;
    return Response.json(Array.isArray(data) ? data.map((tile) => plainTile(tile as Partial<Tile>)) : []);
  } catch (error) {
    logTileRouteError("GET", error);
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const rawPayload = await request.json();
    const payload = tileSchema.parse(rawPayload);
    const { spawn_blank_defender: spawnBlankDefender, ...tilePayload } = payload;
    const ownerNationId = payload.owner_nation_id || BLANK_TILE_FACTION_ID;
    if (demoModeEnabled) {
      const store = demoStoreSnapshot();
      const previous = payload.id ? store.tiles.find((item) => item.id === payload.id) : null;
      const tile = plainTile({
        ...tilePayload,
        id: payload.id ?? crypto.randomUUID(),
        owner_nation_id: ownerNationId,
        structure_levels: payload.structure_levels ?? {},
        capital_name: payload.capital_name ?? null
      });
      const capitalChangedOwners = tileHasCapital(previous) && previous?.owner_nation_id && previous.owner_nation_id !== ownerNationId;
      applyDemoTileLossMorale(store.stats, previous?.owner_nation_id, ownerNationId);
      store.tiles = [...store.tiles.filter((item) => item.id !== tile.id).map(plainTile), tile];
      if (capitalChangedOwners) clearDemoIdeologyBonusIfNoCapital(store.stats as Record<string, Record<string, unknown> | undefined>, store.tiles as Tile[], previous?.owner_nation_id);
      if (tileHasCapital(tile) && previous?.owner_nation_id !== ownerNationId) {
        const nation = store.nations.find((item) => item.id === ownerNationId);
        await notifyAdminIdeologyBonusNeeded(ownerNationId, nation?.name ?? ownerNationId, "gained a Capital. Review or assign their Ideology Bonus.");
        postDemoPoliticsEvent(store, capitalEventBody(nation?.name ?? ownerNationId, 1, capitalChangedOwners ? "captured" : "constructed"), ownerNationId);
      }
      if (spawnBlankDefender && isBlankTile(tile) && !store.units.some((unit) => unit.nation_id === BLANK_TILE_FACTION_ID && unit.tile_id === tile.id)) {
        const defender = makeRandomBlankDefender(tile);
        if (defender) store.units.push(defender);
      }
      if (isBlankTile(tile) && tileIsHarbour(tile)) {
        if (!blankHarborShipsAlreadySpawned(tile)) {
          const waterPoint = nearestWaterPointFromTile(store.tiles as Tile[], tile as Tile);
          const shipCount = blankHarborShipSpawnCount();
          for (let index = 0; index < shipCount; index += 1) {
            store.units.push(makeBlankShip(tile as Tile, waterPoint, pickBlankShipTemplate()) as never);
          }
          tile.structure_levels = { ...(tile.structure_levels ?? {}), blankHarborShipsSpawned: 1 };
          store.auditLogs.unshift({
            id: crypto.randomUUID(),
            type: "blank_harbor_ships_spawned",
            tile_id: tile.id,
            nation_id: BLANK_TILE_FACTION_ID,
            count: shipCount,
            created_at: new Date().toISOString()
          });
        }
        if (!blankHarborDefenseAlreadySpawned(tile) && !store.units.some((unit) => unit.nation_id === BLANK_TILE_FACTION_ID && unit.tile_id === tile.id && unit.unit_role !== "ship")) {
          const defender = makeRandomBlankDefender(tile, { forceSpawn: true });
          if (defender) store.units.push(defender);
          tile.structure_levels = { ...(tile.structure_levels ?? {}), blankHarborDefenseSpawned: 1 };
          store.auditLogs.unshift({
            id: crypto.randomUUID(),
            type: "blank_harbor_defense_spawned",
            tile_id: tile.id,
            nation_id: BLANK_TILE_FACTION_ID,
            count: defender ? 1 : 0,
            created_at: new Date().toISOString()
          });
        }
        store.tiles = store.tiles.map((item) => item.id === tile.id ? tile : plainTile(item));
      }
      return Response.json(plainTile(tile));
    }
    await supabaseAdmin.from("nations").upsert(blankTileFaction, { onConflict: "id" });
    const { data: previousTile } = payload.id
      ? await supabaseAdmin.from("tiles").select("owner_nation_id, icons, structure_levels, capital_name").eq("id", payload.id).maybeSingle()
      : { data: null };
    const flatTilePayload = plainTile({ ...tilePayload, owner_nation_id: ownerNationId });
    const { data, error } = await supabaseAdmin
      .from("tiles")
      .upsert(flatTilePayload)
      .select()
      .single();
    if (error) throw error;
    let savedTile = plainTile(data as Partial<Tile>);
    const previousWasCapital = tileHasCapital(previousTile as Partial<Tile> as Tile);
    await applyTileLossMorale(previousTile?.owner_nation_id, ownerNationId);
    if (previousWasCapital && previousTile?.owner_nation_id && previousTile.owner_nation_id !== ownerNationId) {
      await clearStoredIdeologyBonusIfNoCapital(previousTile.owner_nation_id);
    }
    if (tileHasCapital(savedTile) && previousTile?.owner_nation_id !== ownerNationId) {
      const { data: nation } = await supabaseAdmin.from("nations").select("name").eq("id", ownerNationId).maybeSingle();
      await notifyAdminIdeologyBonusNeeded(ownerNationId, nation?.name ?? ownerNationId, "gained a Capital. Review or assign their Ideology Bonus.");
      await postStoredPoliticsEvent(capitalEventBody(nation?.name ?? ownerNationId, 1, previousWasCapital ? "captured" : "constructed"), ownerNationId);
    }
    if (spawnBlankDefender && isBlankTile(data)) {
      const { data: existing } = await supabaseAdmin.from("units").select("id").eq("nation_id", BLANK_TILE_FACTION_ID).eq("tile_id", data.id).maybeSingle();
      if (!existing) {
        const defender = makeRandomBlankDefender(data);
        if (defender) await supabaseAdmin.from("units").insert(defender);
      }
    }
    if (isBlankTile(savedTile) && tileIsHarbour(savedTile)) {
      const structureLevels = { ...(savedTile.structure_levels ?? {}) };
      if (!blankHarborShipsAlreadySpawned(savedTile)) {
        const { data: allTiles, error: allTilesError } = await supabaseAdmin.from("tiles").select("*");
        if (allTilesError) throw allTilesError;
        const tiles = (Array.isArray(allTiles) ? allTiles.map((tile) => plainTile(tile as Partial<Tile>)) : []) as Tile[];
        const waterPoint = nearestWaterPointFromTile(tiles.length ? tiles : [savedTile], savedTile);
        const shipCount = blankHarborShipSpawnCount();
        const ships = Array.from({ length: shipCount }, () => makeBlankShip(savedTile, waterPoint, pickBlankShipTemplate()));
        if (ships.length) {
          const { error: shipError } = await supabaseAdmin.from("units").insert(ships);
          if (shipError) throw shipError;
        }
        structureLevels.blankHarborShipsSpawned = 1;
      }
      if (!blankHarborDefenseAlreadySpawned(savedTile)) {
        const { data: existingTileUnits, error: defenseCheckError } = await supabaseAdmin
          .from("units")
          .select("id, unit_role")
          .eq("nation_id", BLANK_TILE_FACTION_ID)
          .eq("tile_id", savedTile.id)
          .limit(50);
        if (defenseCheckError) throw defenseCheckError;
        const existingDefense = (existingTileUnits ?? []).some((unit) => unit.unit_role !== "ship");
        if (!existingDefense) {
          const defender = makeRandomBlankDefender(savedTile, { forceSpawn: true });
          if (defender) {
            const { error: defenderError } = await supabaseAdmin.from("units").insert(defender);
            if (defenderError) throw defenderError;
          }
        }
        structureLevels.blankHarborDefenseSpawned = 1;
      }
      const { data: updatedTile, error: flagError } = await supabaseAdmin
        .from("tiles")
        .update({ structure_levels: structureLevels })
        .eq("id", savedTile.id)
        .select()
        .single();
      if (flagError) throw flagError;
      savedTile = plainTile(updatedTile as Partial<Tile>);
    }
    return Response.json(plainTile(savedTile));
  } catch (error) {
    logTileRouteError("POST", error);
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const id = request.nextUrl.searchParams.get("id");
    if (!id) throw new Error("Missing tile id.");
    if (demoModeEnabled) {
      const store = demoStoreSnapshot();
      const previous = store.tiles.find((tile) => tile.id === id);
      store.tiles = store.tiles.filter((tile) => tile.id !== id);
      if (tileHasCapital(previous) && previous?.owner_nation_id) {
        clearDemoIdeologyBonusIfNoCapital(store.stats as Record<string, Record<string, unknown> | undefined>, store.tiles as Tile[], previous.owner_nation_id);
        postDemoPoliticsEvent(store, `${demoNationName(store, previous.owner_nation_id)}'s Capital has been destroyed.`, previous.owner_nation_id);
      }
      store.edges = store.edges.filter((edge) => edge.tile_a_id !== id && edge.tile_b_id !== id);
      store.units = store.units.filter((unit) => unit.tile_id !== id);
      return Response.json({ ok: true });
    }
    const { data: previousTile } = await supabaseAdmin.from("tiles").select("owner_nation_id, icons, structure_levels, capital_name").eq("id", id).maybeSingle();
    const { error: edgeErrorA } = await supabaseAdmin.from("tile_edges").delete().eq("tile_a_id", id);
    if (edgeErrorA) throw edgeErrorA;
    const { error: edgeErrorB } = await supabaseAdmin.from("tile_edges").delete().eq("tile_b_id", id);
    if (edgeErrorB) throw edgeErrorB;
    const { error: unitError } = await supabaseAdmin.from("units").delete().eq("tile_id", id);
    if (unitError) throw unitError;
    const { error } = await supabaseAdmin.from("tiles").delete().eq("id", id);
    if (error) throw error;
    if (tileHasCapital(previousTile as Partial<Tile> as Tile) && previousTile?.owner_nation_id) {
      await clearStoredIdeologyBonusIfNoCapital(previousTile.owner_nation_id);
      const names = await storedNationNames([previousTile.owner_nation_id]);
      await postStoredPoliticsEvent(`${names.get(previousTile.owner_nation_id) ?? previousTile.owner_nation_id}'s Capital has been destroyed.`, previousTile.owner_nation_id);
    }
    return Response.json({ ok: true });
  } catch (error) {
    logTileRouteError("DELETE", error);
    return errorResponse(error);
  }
}
