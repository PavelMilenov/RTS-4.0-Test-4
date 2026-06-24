import { NextRequest } from "next/server";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-server";
import { demoModeEnabled, demoStatsForNation, demoStore } from "@/lib/demo";
import { calculateTileIncome } from "@/lib/income";
import { addResourceBonusToIncome, cumulativeCapitalBonus, parseResourceBonus } from "@/lib/resource-bonuses";
import { capitalLevelForTile, highestCapitalLevelForNation } from "@/lib/capital";

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);

    if (demoModeEnabled) {
      const store = demoStore();
      const nation = demoStore().nations.find((item) => item.id === profile.nation_id) ?? null;
      const units = demoStore().units.filter((unit) => unit.nation_id === profile.nation_id);
      const ownedTiles = store.tiles.filter((tile) => tile.owner_nation_id === profile.nation_id);
      const capitalTile = ownedTiles.find((tile) => tile.icons.includes("capital") || Number(tile.structure_levels?.capital ?? 0) > 0) ?? null;
      const capitalLevel = highestCapitalLevelForNation(store.tiles, profile.nation_id);
      const stats = demoStatsForNation(profile.nation_id);
      const tileIncome = calculateTileIncome(store.tiles.filter((tile) => tile.owner_nation_id === profile.nation_id));
      const raw = ((((stats as Record<string, unknown>)?.raw_private_json as Record<string, unknown> | undefined) ?? stats ?? {}) as Record<string, unknown>);
      const projectedIncome = addResourceBonusToIncome(
        addResourceBonusToIncome(
          addResourceBonusToIncome(tileIncome, parseResourceBonus(raw.team_bonus)),
          parseResourceBonus(raw.extra_bonus ?? raw.extra_bonuses)
        ),
        capitalLevel > 0 ? cumulativeCapitalBonus(raw, capitalLevel) : {}
      );
      const puppetStats = store.puppetRelations
        .filter((row) => row.active && row.puppeteer_nation_id === profile.nation_id)
        .map((row) => ({
          relation: row,
          nation: store.nations.find((nation) => nation.id === row.puppet_nation_id) ?? null,
          stats: demoStatsForNation(row.puppet_nation_id as string)
        }));
      return Response.json({
        profile,
        nation,
        stats,
        capital: capitalTile ? {
          name: capitalTile.capital_name ?? "Unnamed capital",
          level: capitalLevelForTile(capitalTile),
          nation: nation?.name ?? "Unknown nation",
          tile: capitalTile.label,
          tile_id: capitalTile.id
        } : null,
        projected_income: projectedIncome,
        units,
        puppetStats
      });
    }

    const { data: nation } = profile.nation_id
      ? await supabaseAdmin.from("nations").select("*").eq("id", profile.nation_id).maybeSingle()
      : { data: null };

    const { data: stats } = profile.nation_id
      ? await supabaseAdmin
          .from("nation_stats")
          .select("nation_id, fuel, manpower, industry, money, bp, rp, gold, currency, morale, tile_count, cities, capitals, warehouses, fortifications, raw_private_json, updated_at")
          .eq("nation_id", profile.nation_id)
          .maybeSingle()
      : { data: null };

    const { data: units } = profile.nation_id
      ? await supabaseAdmin.from("units").select("*, tiles(label)").eq("nation_id", profile.nation_id)
      : { data: [] };

    const { data: capitalRows } = profile.nation_id
      ? await supabaseAdmin
          .from("tiles")
          .select("id, label, icons, structure_levels, capital_name")
          .eq("owner_nation_id", profile.nation_id)
      : { data: [] };
    const capitalTile = Array.isArray(capitalRows)
      ? capitalRows.find((tile) => {
          const levels = (tile.structure_levels ?? {}) as Record<string, number>;
          return (Array.isArray(tile.icons) && tile.icons.includes("capital")) || Number(levels.capital ?? 0) > 0;
        }) ?? null
      : null;

    return Response.json({
      profile,
      nation,
      stats,
      capital: capitalTile ? {
        name: capitalTile.capital_name ?? "Unnamed capital",
        level: Number(((capitalTile.structure_levels ?? {}) as Record<string, number>).capital ?? (Array.isArray(capitalTile.icons) && capitalTile.icons.includes("capital") ? 1 : 0)),
        nation: nation?.name ?? "Unknown nation",
        tile: capitalTile.label,
        tile_id: capitalTile.id
      } : null,
      projected_income: { bp: 0, rp: 0, gold: 0, fuel: 0, currency: 0, tungsten: 0, uranium: 0 },
      units: Array.isArray(units) ? units : [],
      puppetStats: []
    });
  } catch (error) {
    return errorResponse(error, 401);
  }
}
