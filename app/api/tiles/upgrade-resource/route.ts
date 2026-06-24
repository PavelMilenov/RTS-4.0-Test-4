import { NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStatsForNation, demoStoreSnapshot } from "@/lib/demo";
import { supabaseAdmin } from "@/lib/supabase-server";
import { RESOURCE_TILE_MAX_LEVEL, RESOURCE_TILE_UPGRADE_KEY, resourceTileCurrentYield, resourceTileNextUpgrade } from "@/lib/resource-tile-upgrades";
import type { Tile } from "@/lib/types";

const upgradeSchema = z.object({
  tile_id: z.string().min(1)
});

function structureLevels(tile: Pick<Tile, "structure_levels"> | Record<string, unknown>) {
  const levels = (tile.structure_levels as Record<string, unknown> | undefined) ?? {};
  return Object.fromEntries(Object.entries(levels).map(([key, value]) => [key, Number(value ?? 0)]));
}

function assertCanUpgrade(tile: Tile, profile: { role: string; nation_id: string | null }) {
  const yieldInfo = resourceTileCurrentYield(tile);
  if (!yieldInfo) throw new Error("This tile is not an upgradable resource tile.");
  const next = resourceTileNextUpgrade(tile);
  if (!next) throw new Error(`Resource tile is already Level ${RESOURCE_TILE_MAX_LEVEL}.`);
  if (profile.role !== "admin" && tile.owner_nation_id !== profile.nation_id) {
    throw new Error("You can only upgrade your own resource tiles.");
  }
  return { yieldInfo, next };
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const payload = upgradeSchema.parse(await request.json());

    if (demoModeEnabled) {
      const store = demoStoreSnapshot();
      const tile = store.tiles.find((item) => item.id === payload.tile_id);
      if (!tile) throw new Error("Tile not found.");
      const { next } = assertCanUpgrade(tile, profile);
      if (profile.role !== "admin") {
        if (!profile.nation_id) throw new Error("Only nation players can upgrade resource tiles.");
        const stats = (store.stats[profile.nation_id] ?? demoStatsForNation(profile.nation_id)) as Record<string, unknown>;
        const currentCurrency = Number(stats.currency ?? stats.money ?? 0);
        if (currentCurrency < next.cost) throw new Error(`Not enough Currency. Need ${next.cost.toLocaleString()} Currency.`);
        stats.currency = currentCurrency - next.cost;
        stats.money = Number(stats.money ?? currentCurrency) - next.cost;
        stats.updated_at = new Date().toISOString();
        store.stats[profile.nation_id] = stats as (typeof store.stats)[string];
      }
      tile.structure_levels = {
        ...structureLevels(tile),
        [RESOURCE_TILE_UPGRADE_KEY]: next.nextLevel
      };
      const updatedTile = { ...tile };
      store.tiles = store.tiles.map((item) => item.id === tile.id ? updatedTile : item);
      return Response.json({ tile: updatedTile, level: next.nextLevel });
    }

    const { data: tileData, error: tileError } = await supabaseAdmin.from("tiles").select("*").eq("id", payload.tile_id).maybeSingle();
    if (tileError) throw tileError;
    if (!tileData) throw new Error("Tile not found.");
    const tile = tileData as Tile;
    const { next } = assertCanUpgrade(tile, profile);

    if (profile.role !== "admin") {
      if (!profile.nation_id) throw new Error("Only nation players can upgrade resource tiles.");
      const { data: stats, error: statsError } = await supabaseAdmin.from("nation_stats").select("*").eq("nation_id", profile.nation_id).maybeSingle();
      if (statsError) throw statsError;
      const currentCurrency = Number(stats?.currency ?? stats?.money ?? 0);
      if (currentCurrency < next.cost) throw new Error(`Not enough Currency. Need ${next.cost.toLocaleString()} Currency.`);
      const { error: updateStatsError } = await supabaseAdmin
        .from("nation_stats")
        .upsert({
          ...(stats ?? {}),
          nation_id: profile.nation_id,
          currency: currentCurrency - next.cost,
          money: Number(stats?.money ?? currentCurrency) - next.cost,
          updated_at: new Date().toISOString()
        });
      if (updateStatsError) throw updateStatsError;
    }

    const nextStructureLevels = {
      ...structureLevels(tile),
      [RESOURCE_TILE_UPGRADE_KEY]: next.nextLevel
    };
    const { data: updatedTile, error: updateTileError } = await supabaseAdmin
      .from("tiles")
      .update({ structure_levels: nextStructureLevels })
      .eq("id", tile.id)
      .select()
      .single();
    if (updateTileError) throw updateTileError;
    return Response.json({ tile: updatedTile, level: next.nextLevel });
  } catch (error) {
    return errorResponse(error);
  }
}
