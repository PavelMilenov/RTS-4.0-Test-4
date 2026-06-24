import type { Tile } from "@/lib/types";

export const CAPITAL_CONSTRUCTION_COST = { bp: 5, rp: 5, gold: 5 } as const;
export const CAPITAL_UPGRADE_COSTS = {
  1: CAPITAL_CONSTRUCTION_COST,
  2: { bp: 25, rp: 25, gold: 25 },
  3: { bp: 50, rp: 50, gold: 50, fuel: 20, tungsten: 10 },
  4: { bp: 100, rp: 100, gold: 100, fuel: 50, tungsten: 25 }
} as const;
export const MAX_CAPITAL_LEVEL = 4;

export function tileHasCapital(tile: Pick<Tile, "icons" | "structure_levels" | "capital_name"> | null | undefined) {
  if (!tile) return false;
  return Boolean(
    (Array.isArray(tile.icons) && tile.icons.includes("capital")) ||
    Number(tile.structure_levels?.capital ?? 0) > 0 ||
    tile.capital_name
  );
}

export function capitalLevelForTile(tile: Pick<Tile, "icons" | "structure_levels" | "capital_name"> | null | undefined) {
  if (!tileHasCapital(tile)) return 0;
  return Math.max(1, Math.min(MAX_CAPITAL_LEVEL, Math.floor(Number(tile?.structure_levels?.capital ?? 1))));
}

export function capitalTilesForNation<T extends Pick<Tile, "owner_nation_id" | "icons" | "structure_levels" | "capital_name">>(tiles: T[], nationId: string | null | undefined) {
  if (!nationId) return [];
  return tiles.filter((tile) => tile.owner_nation_id === nationId && tileHasCapital(tile));
}

export function highestCapitalLevelForNation<T extends Pick<Tile, "owner_nation_id" | "icons" | "structure_levels" | "capital_name">>(tiles: T[], nationId: string | null | undefined) {
  return capitalTilesForNation(tiles, nationId).reduce((max, tile) => Math.max(max, capitalLevelForTile(tile)), 0);
}
