import { NextRequest } from "next/server";
import { adminFromRequest, errorResponse } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { calculateTileIncome } from "@/lib/income";
import { addResourceBonusToIncome, cumulativeCapitalBonus, parseResourceBonus } from "@/lib/resource-bonuses";
import { highestCapitalLevelForNation } from "@/lib/capital";

function buildPreview() {
  const store = demoStore();
  return store.nations.map((nation) => {
    const ownedTiles = store.tiles.filter((tile) => tile.owner_nation_id === nation.id);
    const stats = store.stats[nation.id] as Record<string, unknown> | undefined;
    const raw = ((stats?.raw_private_json as Record<string, unknown> | undefined) ?? stats ?? {}) as Record<string, unknown>;
    const capitalLevel = highestCapitalLevelForNation(store.tiles, nation.id);
    const tileIncome = calculateTileIncome(ownedTiles);
    const teamBonus = parseResourceBonus(raw.team_bonus);
    const extraBonus = parseResourceBonus(raw.extra_bonus ?? raw.extra_bonuses);
    const ideologyBonus = capitalLevel > 0 ? cumulativeCapitalBonus(raw, capitalLevel) : {};
    const income = addResourceBonusToIncome(
      addResourceBonusToIncome(
        addResourceBonusToIncome(tileIncome, teamBonus),
        extraBonus
      ),
      ideologyBonus
    );
    return {
      nation_id: nation.id,
      nation_name: nation.name,
      tile_count: ownedTiles.length,
      ...income,
      has_capital: capitalLevel > 0,
      capital_level: capitalLevel,
      team_bonus: teamBonus,
      extra_bonus: extraBonus,
      ideology_bonus: ideologyBonus,
      notes: ownedTiles.length ? "Income calculated from owned tile resources and structures, Team Bonus, Extra Bonuses, and eligible Ideology Bonus." : "No owned tiles."
    };
  });
}

export async function GET(request: NextRequest) {
  try {
    await adminFromRequest(request);
    if (!demoModeEnabled) return Response.json({ preview: [] });
    return Response.json({ preview: buildPreview() });
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await adminFromRequest(request);
    if (!demoModeEnabled) return Response.json({ applied: false, preview: [] });
    const store = demoStore();
    const preview = buildPreview();
    for (const income of preview) {
      const stats = store.stats[income.nation_id];
      if (!stats) continue;
      const currentCurrency = Number(stats.currency ?? stats.money ?? 0);
      stats.bp = Number(stats.bp ?? 0) + income.bp;
      stats.rp = Number(stats.rp ?? 0) + income.rp;
      stats.gold = Number(stats.gold ?? 0) + income.gold;
      stats.fuel = Number(stats.fuel ?? 0) + income.fuel;
      stats.money = currentCurrency + income.currency;
      stats.currency = currentCurrency + income.currency;
      stats.tungsten = Number(stats.tungsten ?? 0) + income.tungsten;
      stats.uranium = Number(stats.uranium ?? 0) + income.uranium;
      stats.tile_count = income.tile_count;
      stats.updated_at = new Date().toISOString();
    }
    const log = {
      id: crypto.randomUUID(),
      type: "session_ended",
      admin_profile_id: admin.id,
      preview,
      created_at: new Date().toISOString()
    };
    store.auditLogs.unshift(log);
    store.messages.unshift({
      id: crypto.randomUUID(),
      channel: "global_events",
      body: `Session income applied for ${preview.length} nations.`,
      created_at: new Date().toISOString(),
      profile_id: admin.id,
      nation_id: null
    });
    return Response.json({ applied: true, preview, audit: log });
  } catch (error) {
    return errorResponse(error);
  }
}
