import { NextRequest } from "next/server";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { supabaseAdmin } from "@/lib/supabase-server";
import { demoNationName, storedNationNames, warDelayIsActive } from "@/lib/politics-events";
import { parsePublicNationProfile } from "@/lib/nation-profile";

type WarRow = {
  id: string;
  attacker_nation_id: string;
  defender_nation_id: string;
  attacker_name: string;
  defender_name: string;
  attacker_flag_url: string;
  defender_flag_url: string;
  attacker_player_name: string;
  defender_player_name: string;
  declared_at: string | null;
  delay_active: boolean;
  combat_allowed: boolean;
  delay_overridden: boolean;
};

function pairKey(a: string, b: string) {
  return [a, b].sort().join("::");
}

export async function GET(request: NextRequest) {
  try {
    await profileFromRequest(request);
    if (demoModeEnabled) {
      const store = demoStore();
      const records = new Map<string, Record<string, unknown>>();
      for (const war of store.warDeclarations ?? []) {
        records.set(pairKey(war.attacker_nation_id, war.defender_nation_id), war as unknown as Record<string, unknown>);
      }
      for (const [nationId, rawStats] of Object.entries(store.stats)) {
        const enemies = Array.isArray((rawStats as Record<string, unknown>).enemies)
          ? (rawStats as Record<string, unknown>).enemies as string[]
          : [];
        for (const enemyId of enemies) {
          if (!enemyId || enemyId === nationId) continue;
          const key = pairKey(nationId, enemyId);
          if (!records.has(key)) records.set(key, { attacker_nation_id: nationId, defender_nation_id: enemyId, declared_at: null });
        }
      }
      const rows: WarRow[] = [...records.values()].map((war) => {
        const record = war as unknown as Record<string, unknown>;
        const delayActive = warDelayIsActive(record);
        return {
          id: pairKey(String(war.attacker_nation_id), String(war.defender_nation_id)),
          attacker_nation_id: String(war.attacker_nation_id),
          defender_nation_id: String(war.defender_nation_id),
          attacker_name: demoNationName(store, String(war.attacker_nation_id)),
          defender_name: demoNationName(store, String(war.defender_nation_id)),
          attacker_flag_url: parsePublicNationProfile(store.stats[String(war.attacker_nation_id)]).flag_url,
          defender_flag_url: parsePublicNationProfile(store.stats[String(war.defender_nation_id)]).flag_url,
          attacker_player_name: demoNationName(store, String(war.attacker_nation_id)) === "Unknown nation" ? "" : `${demoNationName(store, String(war.attacker_nation_id))} Player`,
          defender_player_name: demoNationName(store, String(war.defender_nation_id)) === "Unknown nation" ? "" : `${demoNationName(store, String(war.defender_nation_id))} Player`,
          declared_at: typeof war.declared_at === "string" ? war.declared_at : null,
          delay_active: delayActive,
          combat_allowed: !delayActive,
          delay_overridden: Boolean(record.delay_overridden)
        };
      });
      return Response.json(rows);
    }

    const { data: statsRows, error } = await supabaseAdmin
      .from("nation_stats")
      .select("nation_id, raw_private_json");
    if (error) throw error;

    const records = new Map<string, Record<string, unknown>>();
    for (const row of statsRows ?? []) {
      const raw = (row.raw_private_json ?? {}) as Record<string, unknown>;
      const enemies = Array.isArray(raw.enemies) ? raw.enemies as string[] : [];
      for (const enemyId of enemies) {
        if (!enemyId || enemyId === row.nation_id) continue;
        const key = pairKey(row.nation_id, enemyId);
        if (!records.has(key)) records.set(key, { attacker_nation_id: row.nation_id, defender_nation_id: enemyId, declared_at: null });
      }
      const declarations = Array.isArray(raw.war_declarations)
        ? raw.war_declarations as Array<Record<string, unknown>>
        : [];
      for (const declaration of declarations) {
        const attacker = String(declaration.attacker_nation_id ?? "");
        const defender = String(declaration.defender_nation_id ?? "");
        if (!attacker || !defender || attacker === defender) continue;
        const key = pairKey(attacker, defender);
        if (!records.has(key)) records.set(key, declaration);
      }
    }

    const warNationIds = Array.from(new Set([...records.values()].flatMap((war) => [
      String(war.attacker_nation_id ?? ""),
      String(war.defender_nation_id ?? "")
    ]).filter(Boolean)));
    const names = await storedNationNames(warNationIds);
    const profileByNationId = new Map<string, { flag_url: string; player_name: string }>();
    if (warNationIds.length) {
      const { data: nationRows, error: nationError } = await supabaseAdmin
        .from("nations")
        .select("id, player_profile_id")
        .in("id", warNationIds);
      if (nationError) console.error("[politics:wars] nation profile lookup failed", nationError);
      const profileIds = Array.from(new Set((nationRows ?? []).map((nation) => nation.player_profile_id).filter((id): id is string => !!id)));
      const playerNames = new Map<string, string>();
      if (profileIds.length) {
        const { data: profileRows, error: profileError } = await supabaseAdmin.from("profiles").select("id, display_name").in("id", profileIds);
        if (profileError) console.error("[politics:wars] player lookup failed", profileError);
        for (const profile of profileRows ?? []) playerNames.set(String(profile.id), String(profile.display_name ?? ""));
      }
      const statsByNationId = new Map<string, Record<string, unknown>>();
      const { data: statsRows, error: statsError } = await supabaseAdmin.from("nation_stats").select("nation_id, raw_private_json").in("nation_id", warNationIds);
      if (statsError) console.error("[politics:wars] public profile lookup failed", statsError);
      for (const stats of statsRows ?? []) statsByNationId.set(String(stats.nation_id), (stats.raw_private_json ?? {}) as Record<string, unknown>);
      for (const nation of nationRows ?? []) {
        const publicProfile = parsePublicNationProfile(statsByNationId.get(String(nation.id)));
        profileByNationId.set(String(nation.id), {
          flag_url: publicProfile.flag_url,
          player_name: nation.player_profile_id ? playerNames.get(nation.player_profile_id) ?? "" : ""
        });
      }
    }
    const rows: WarRow[] = [...records.entries()].map(([id, war]) => {
      const attacker = String(war.attacker_nation_id ?? "");
      const defender = String(war.defender_nation_id ?? "");
      const delayActive = warDelayIsActive(war);
      return {
        id,
        attacker_nation_id: attacker,
        defender_nation_id: defender,
        attacker_name: names.get(attacker) ?? attacker,
        defender_name: names.get(defender) ?? defender,
        attacker_flag_url: profileByNationId.get(attacker)?.flag_url ?? "",
        defender_flag_url: profileByNationId.get(defender)?.flag_url ?? "",
        attacker_player_name: profileByNationId.get(attacker)?.player_name ?? "",
        defender_player_name: profileByNationId.get(defender)?.player_name ?? "",
        declared_at: typeof war.declared_at === "string" ? war.declared_at : null,
        delay_active: delayActive,
        combat_allowed: !delayActive,
        delay_overridden: Boolean(war.delay_overridden)
      };
    });
    return Response.json(rows);
  } catch (error) {
    return errorResponse(error);
  }
}
