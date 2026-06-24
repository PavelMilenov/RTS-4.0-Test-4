import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse } from "@/lib/api-auth";
import { demoModeEnabled, demoStoreSnapshot } from "@/lib/demo";
import { supabaseAdmin } from "@/lib/supabase-server";
import { blankTileFaction, BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { isBlankTile, makeRandomBlankDefender } from "@/lib/blank-defense";
import { applyDemoTileLossMorale, applyTileLossMorale } from "@/lib/tile-morale";

const pointSchema = z.object({
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100)
});

const importTileSchema = z.object({
  id: z.string().optional(),
  label: z.string().min(1),
  x: z.number().min(0).max(100).optional(),
  y: z.number().min(0).max(100).optional(),
  polygon: z.array(pointSchema).min(3),
  owner_nation_id: z.string().optional().nullable(),
  terrain_type: z.string().default("blank"),
  resource_type: z.string().default("blank"),
  icons: z.array(z.string()).default([]),
  notes: z.string().optional().nullable()
});

const importEdgeSchema = z.object({
  id: z.string().optional(),
  tile_a_id: z.string(),
  tile_b_id: z.string()
});

const importSchema = z.object({
  tiles: z.array(importTileSchema).min(1),
  edges: z.array(importEdgeSchema).optional().default([]),
  spawn_blank_defenders: z.boolean().optional().default(false)
});

function centroid(points: Array<{ x: number; y: number }>) {
  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length
  };
}

function plainPoint(point: unknown) {
  const raw = point as { x?: unknown; y?: unknown };
  return {
    x: Number(raw?.x ?? 0),
    y: Number(raw?.y ?? 0)
  };
}

function plainTile(tile: z.infer<typeof importTileSchema> & { id: string; x: number; y: number; owner_nation_id: string }) {
  return {
    id: String(tile.id),
    label: String(tile.label),
    x: Number(tile.x),
    y: Number(tile.y),
    polygon: tile.polygon.map(plainPoint),
    owner_nation_id: tile.owner_nation_id,
    terrain_type: String(tile.terrain_type ?? "blank"),
    resource_type: String(tile.resource_type ?? "blank"),
    icons: Array.isArray(tile.icons) ? tile.icons.map(String) : [],
    notes: typeof tile.notes === "string" ? tile.notes : tile.notes ?? null
  };
}

function plainEdge(edge: z.infer<typeof importEdgeSchema> & { id: string }) {
  return {
    id: String(edge.id),
    tile_a_id: String(edge.tile_a_id),
    tile_b_id: String(edge.tile_b_id)
  };
}

export async function POST(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const payload = importSchema.parse(await request.json());
    const tiles = payload.tiles.map((tile) => {
      const center = centroid(tile.polygon);
      return plainTile({
        ...tile,
        id: tile.id ?? crypto.randomUUID(),
        x: tile.x ?? center.x,
        y: tile.y ?? center.y,
        owner_nation_id: tile.owner_nation_id || BLANK_TILE_FACTION_ID
      });
    });
    const edges = payload.edges.map((edge) => plainEdge({ ...edge, id: edge.id ?? crypto.randomUUID() }));

    if (demoModeEnabled) {
      const store = demoStoreSnapshot();
      const previousOwners = new Map(store.tiles.map((tile) => [tile.id, tile.owner_nation_id]));
      for (const tile of tiles) {
        applyDemoTileLossMorale(store.stats, previousOwners.get(tile.id), tile.owner_nation_id);
      }
      store.tiles = [...store.tiles.filter((tile) => !tiles.some((incoming) => incoming.id === tile.id)).map((tile) => ({
        id: String(tile.id),
        label: String(tile.label),
        x: Number(tile.x ?? 0),
        y: Number(tile.y ?? 0),
        polygon: Array.isArray(tile.polygon) ? tile.polygon.map(plainPoint) : undefined,
        owner_nation_id: tile.owner_nation_id ?? null,
        terrain_type: String(tile.terrain_type ?? "blank"),
        resource_type: String(tile.resource_type ?? "blank"),
        icons: Array.isArray(tile.icons) ? tile.icons.map(String) : [],
        notes: typeof tile.notes === "string" ? tile.notes : tile.notes ?? null,
        structure_levels: tile.structure_levels ?? {},
        capital_name: tile.capital_name ?? null
      })), ...tiles];
      store.edges = [...store.edges.filter((edge) => !edges.some((incoming) => incoming.id === edge.id)).map((edge) => ({
        id: String(edge.id),
        tile_a_id: String(edge.tile_a_id),
        tile_b_id: String(edge.tile_b_id)
      })), ...edges];
      for (const tile of payload.spawn_blank_defenders ? tiles.filter(isBlankTile) : []) {
        if (!store.units.some((unit) => unit.nation_id === BLANK_TILE_FACTION_ID && unit.tile_id === tile.id)) {
          const defender = makeRandomBlankDefender(tile);
          if (defender) store.units.push(defender);
        }
      }
      return Response.json({ tilesImported: tiles.length, edgesImported: edges.length });
    }

    await supabaseAdmin.from("nations").upsert(blankTileFaction, { onConflict: "id" });
    const incomingIds = tiles.map((tile) => tile.id);
    const { data: previousTiles, error: previousError } = await supabaseAdmin
      .from("tiles")
      .select("id, owner_nation_id")
      .in("id", incomingIds);
    if (previousError) throw previousError;
    const previousOwners = new Map((previousTiles ?? []).map((tile) => [tile.id as string, tile.owner_nation_id as string | null]));
    const { error: tileError } = await supabaseAdmin.from("tiles").upsert(tiles);
    if (tileError) throw tileError;
    for (const tile of tiles) {
      await applyTileLossMorale(previousOwners.get(tile.id), tile.owner_nation_id);
    }
    if (edges.length) {
      const { error: edgeError } = await supabaseAdmin.from("tile_edges").upsert(edges);
      if (edgeError) throw edgeError;
    }
    for (const tile of payload.spawn_blank_defenders ? tiles.filter(isBlankTile) : []) {
      const { data: existing } = await supabaseAdmin.from("units").select("id").eq("nation_id", BLANK_TILE_FACTION_ID).eq("tile_id", tile.id).maybeSingle();
      if (!existing) {
        const defender = makeRandomBlankDefender(tile);
        if (defender) await supabaseAdmin.from("units").insert(defender);
      }
    }
    return Response.json({ tilesImported: tiles.length, edgesImported: edges.length });
  } catch (error) {
    return errorResponse(error);
  }
}
