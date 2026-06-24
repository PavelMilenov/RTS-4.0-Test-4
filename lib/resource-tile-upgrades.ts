import type { Tile } from "@/lib/types";

export const RESOURCE_TILE_MAX_LEVEL = 4;
export const RESOURCE_TILE_UPGRADE_KEY = "resourceUpgrade";

export const resourceTileUpgradeCosts: Record<number, number> = {
  1: 5000,
  2: 20000,
  3: 50000,
  4: 100000
};

export const resourceTileLevelBonuses: Record<number, number> = {
  0: 0,
  1: 0.5,
  2: 1,
  3: 2,
  4: 4
};

export type ResourceYieldInfo = {
  resource: "bp" | "rp" | "gold" | "fuel" | "currency" | "tungsten" | "uranium";
  baseYield: number;
};

const resourceYieldByType: Record<string, ResourceYieldInfo> = {
  factory: { resource: "bp", baseYield: 1 },
  iron: { resource: "bp", baseYield: 0.5 },
  research: { resource: "rp", baseYield: 1 },
  gold: { resource: "gold", baseYield: 1 },
  oil: { resource: "fuel", baseYield: 100 },
  harbour: { resource: "bp", baseYield: 0.5 },
  harbor: { resource: "bp", baseYield: 0.5 },
  tungsten: { resource: "tungsten", baseYield: 1 },
  uranium: { resource: "uranium", baseYield: 1 }
};

function normalize(value: unknown) {
  return String(value ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
}

export function resourceYieldInfoForTile(tile: Pick<Tile, "resource_type" | "terrain_type" | "icons"> | null | undefined): ResourceYieldInfo | null {
  if (!tile) return null;
  const candidates = [
    normalize(tile.resource_type),
    normalize(tile.terrain_type),
    ...(Array.isArray(tile.icons) ? tile.icons.map(normalize) : [])
  ];
  for (const candidate of candidates) {
    if (resourceYieldByType[candidate]) return resourceYieldByType[candidate];
  }
  return null;
}

export function resourceTileLevel(tile: Pick<Tile, "structure_levels"> | null | undefined) {
  const raw = Number(tile?.structure_levels?.[RESOURCE_TILE_UPGRADE_KEY] ?? 0);
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(RESOURCE_TILE_MAX_LEVEL, Math.floor(raw)));
}

export function resourceTileBonusForLevel(level: number) {
  const cleanLevel = Math.max(0, Math.min(RESOURCE_TILE_MAX_LEVEL, Math.floor(Number(level) || 0)));
  return resourceTileLevelBonuses[cleanLevel] ?? 0;
}

export function resourceTileCurrentYield(tile: Pick<Tile, "resource_type" | "terrain_type" | "icons" | "structure_levels"> | null | undefined) {
  const info = resourceYieldInfoForTile(tile);
  if (!info) return null;
  const level = resourceTileLevel(tile);
  return {
    ...info,
    level,
    bonus: resourceTileBonusForLevel(level),
    totalYield: info.baseYield + resourceTileBonusForLevel(level)
  };
}

export function resourceTileNextUpgrade(tile: Pick<Tile, "structure_levels"> | null | undefined) {
  const level = resourceTileLevel(tile);
  if (level >= RESOURCE_TILE_MAX_LEVEL) return null;
  const nextLevel = level + 1;
  return {
    nextLevel,
    cost: resourceTileUpgradeCosts[nextLevel],
    bonus: resourceTileBonusForLevel(nextLevel)
  };
}
