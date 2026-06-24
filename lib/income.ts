import type { Tile } from "@/lib/types";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { resourceTileBonusForLevel, resourceTileLevel } from "@/lib/resource-tile-upgrades";

export type SessionIncome = {
  bp: number;
  rp: number;
  gold: number;
  fuel: number;
  currency: number;
  tungsten: number;
  uranium: number;
};

export const emptyIncome: SessionIncome = {
  bp: 0,
  rp: 0,
  gold: 0,
  fuel: 0,
  currency: 0,
  tungsten: 0,
  uranium: 0
};

export function calculateTileIncome(tiles: Tile[]): SessionIncome {
  return tiles.reduce<SessionIncome>((sum, tile) => {
    const bonus = resourceTileBonusForLevel(resourceTileLevel(tile));
    if (tile.resource_type === "factory") sum.bp += 1 + bonus;
    if (tile.resource_type === "iron") sum.bp += 0.5 + bonus;
    if (tile.resource_type === "research") sum.rp += 1 + bonus;
    if (tile.resource_type === "gold") sum.gold += 1 + bonus;
    if (tile.resource_type === "oil" || tile.terrain_type === "oil") sum.fuel += 100 + bonus;
    if (tile.resource_type === "harbour") sum.bp += 0.5 + bonus;
    if (tile.resource_type === "tungsten") sum.tungsten += 1 + bonus;
    if (tile.resource_type === "uranium") sum.uranium += 1 + bonus;
    if ((tile.resource_type === "blank" || tile.terrain_type === "blank") && tile.owner_nation_id && tile.owner_nation_id !== BLANK_TILE_FACTION_ID) sum.currency += 1000;
    if (tile.icons.includes("city")) sum.currency += 2;
    if (tile.icons.includes("capital")) sum.currency += 5;
    return sum;
  }, { ...emptyIncome });
}
