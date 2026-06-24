import { supabaseAdmin } from "@/lib/supabase-server";
import { capitalTilesForNation, tileHasCapital } from "@/lib/capital";
import { emptyCapitalBonusSets } from "@/lib/resource-bonuses";
import type { Tile } from "@/lib/types";

function clearRawIdeologyBonus(stats: Record<string, unknown> | undefined) {
  if (!stats) return false;
  const raw = ((stats.raw_private_json && typeof stats.raw_private_json === "object" ? stats.raw_private_json : {}) as Record<string, unknown>);
  const hadBonus = Boolean(
    (raw.ideology_bonus && Object.keys(raw.ideology_bonus as Record<string, unknown>).length) ||
    (raw.capital_bonuses && Object.keys(raw.capital_bonuses as Record<string, unknown>).length)
  );
  raw.ideology_bonus = {};
  raw.capital_bonuses = emptyCapitalBonusSets();
  stats.raw_private_json = raw;
  return hadBonus;
}

export function clearDemoIdeologyBonusIfNoCapital(
  statsByNationId: Record<string, Record<string, unknown> | undefined>,
  tiles: Tile[],
  nationId: string | null | undefined
) {
  if (!nationId || capitalTilesForNation(tiles, nationId).length) return false;
  return clearRawIdeologyBonus(statsByNationId[nationId]);
}

export async function clearStoredIdeologyBonusIfNoCapital(nationId: string | null | undefined) {
  if (!nationId) return false;
  const { data: tiles, error: tileError } = await supabaseAdmin
    .from("tiles")
    .select("id, owner_nation_id, icons, structure_levels, capital_name")
    .eq("owner_nation_id", nationId);
  if (tileError) throw tileError;
  if ((tiles ?? []).some((tile) => tileHasCapital(tile as Partial<Tile> as Tile))) return false;
  const { data: row, error: statsError } = await supabaseAdmin
    .from("nation_stats")
    .select("raw_private_json")
    .eq("nation_id", nationId)
    .maybeSingle();
  if (statsError) throw statsError;
  const stats = { raw_private_json: (row?.raw_private_json ?? {}) as Record<string, unknown> };
  const changed = clearRawIdeologyBonus(stats);
  if (changed) {
    const { error } = await supabaseAdmin
      .from("nation_stats")
      .update({ raw_private_json: stats.raw_private_json, updated_at: new Date().toISOString() })
      .eq("nation_id", nationId);
    if (error) throw error;
  }
  return changed;
}
