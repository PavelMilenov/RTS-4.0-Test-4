import { NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { supabaseAdmin } from "@/lib/supabase-server";
import { postDemoPoliticsEvent, postStoredPoliticsEvent, storedNationNames, warDeclarationBody } from "@/lib/politics-events";

const warSchema = z.object({
  target_nation_id: z.string().min(1)
});

function cleanSelfRelations(raw: Record<string, unknown>, nationId: string) {
  const cleanList = (value: unknown) => Array.isArray(value)
    ? Array.from(new Set((value as string[]).filter((id) => typeof id === "string" && id && id !== nationId)))
    : [];
  raw.enemies = cleanList(raw.enemies);
  raw.alliances = cleanList(raw.alliances);
  raw.alliance = cleanList(raw.alliance);
  raw.war_declarations = (Array.isArray(raw.war_declarations) ? raw.war_declarations as Array<Record<string, unknown>> : [])
    .filter((war) => war.attacker_nation_id !== war.defender_nation_id);
}

function addEnemy(stats: Record<string, unknown>, enemyId: string, ownerNationId?: string) {
  if (!enemyId || enemyId === ownerNationId) return;
  if (ownerNationId) cleanSelfRelations(stats, ownerNationId);
  const enemies = Array.isArray(stats.enemies) ? stats.enemies as string[] : [];
  if (!enemies.includes(enemyId)) stats.enemies = [...enemies, enemyId];
}

function pairMatches(row: { attacker_nation_id: string; defender_nation_id: string }, a: string, b: string) {
  return (row.attacker_nation_id === a && row.defender_nation_id === b) || (row.attacker_nation_id === b && row.defender_nation_id === a);
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (!profile.nation_id) throw new Error("Nation account required.");
    const payload = warSchema.parse(await request.json());
    if (payload.target_nation_id === profile.nation_id) throw new Error("Cannot declare war on yourself.");

    if (demoModeEnabled) {
      const store = demoStore();
      const actorNation = store.nations.find((nation) => nation.id === profile.nation_id);
      const targetNation = store.nations.find((nation) => nation.id === payload.target_nation_id);
      if (actorNation?.player_profile_id && actorNation.player_profile_id === targetNation?.player_profile_id) {
        throw new Error("Cannot declare war on yourself.");
      }
      const actorStats = store.stats[profile.nation_id] as Record<string, unknown> | undefined;
      const targetStats = store.stats[payload.target_nation_id] as Record<string, unknown> | undefined;
      if (!actorStats || !targetStats) throw new Error("Nation stats not found.");
      addEnemy(actorStats, payload.target_nation_id, profile.nation_id);
      addEnemy(targetStats, profile.nation_id, payload.target_nation_id);
      if (profile.nation_id !== BLANK_TILE_FACTION_ID && payload.target_nation_id !== BLANK_TILE_FACTION_ID) {
        const existing = store.warDeclarations.find((war) => pairMatches(war, profile.nation_id!, payload.target_nation_id));
        if (existing) existing.declared_at = existing.declared_at || new Date().toISOString();
        else store.warDeclarations.unshift({
          attacker_nation_id: profile.nation_id,
          defender_nation_id: payload.target_nation_id,
          declared_at: new Date().toISOString()
        });
      }
      const actor = store.nations.find((nation) => nation.id === profile.nation_id)?.name ?? "A nation";
      const target = store.nations.find((nation) => nation.id === payload.target_nation_id)?.name ?? "another nation";
      store.messages.unshift({
        id: crypto.randomUUID(),
        channel: "global_events",
        body: `${actor} declared war on ${target}.`,
        created_at: new Date().toISOString(),
        profile_id: profile.id,
        nation_id: profile.nation_id
      });
      postDemoPoliticsEvent(
        store,
        warDeclarationBody(actor, target, profile.nation_id !== BLANK_TILE_FACTION_ID && payload.target_nation_id !== BLANK_TILE_FACTION_ID),
        profile.nation_id,
        profile.id
      );
      return Response.json({ ok: true, enemies: actorStats.enemies, protection_ends_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() });
    }

    const { data: nations, error: nationsError } = await supabaseAdmin
      .from("nations")
      .select("id, player_profile_id")
      .in("id", [profile.nation_id, payload.target_nation_id]);
    if (nationsError) throw nationsError;
    const actorNation = nations?.find((nation) => nation.id === profile.nation_id);
    const targetNation = nations?.find((nation) => nation.id === payload.target_nation_id);
    if (actorNation?.player_profile_id && actorNation.player_profile_id === targetNation?.player_profile_id) {
      throw new Error("Cannot declare war on yourself.");
    }

    const { data: rows, error } = await supabaseAdmin
      .from("nation_stats")
      .select("nation_id, raw_private_json")
      .in("nation_id", [profile.nation_id, payload.target_nation_id]);
    if (error) throw error;
    for (const row of rows ?? []) {
      const raw = (row.raw_private_json ?? {}) as Record<string, unknown>;
      cleanSelfRelations(raw, row.nation_id);
      addEnemy(raw, row.nation_id === profile.nation_id ? payload.target_nation_id : profile.nation_id, row.nation_id);
      if (profile.nation_id !== BLANK_TILE_FACTION_ID && payload.target_nation_id !== BLANK_TILE_FACTION_ID) {
        const declarations = Array.isArray(raw.war_declarations) ? raw.war_declarations as Array<Record<string, unknown>> : [];
        const exists = declarations.some((war) =>
          (war.attacker_nation_id === profile.nation_id && war.defender_nation_id === payload.target_nation_id) ||
          (war.attacker_nation_id === payload.target_nation_id && war.defender_nation_id === profile.nation_id)
        );
        if (!exists) raw.war_declarations = [{ attacker_nation_id: profile.nation_id, defender_nation_id: payload.target_nation_id, declared_at: new Date().toISOString() }, ...declarations];
      }
      await supabaseAdmin.from("nation_stats").update({ raw_private_json: raw }).eq("nation_id", row.nation_id);
    }
    const names = await storedNationNames([profile.nation_id, payload.target_nation_id]);
    const actorName = names.get(profile.nation_id) ?? "A nation";
    const targetName = names.get(payload.target_nation_id) ?? "another nation";
    await supabaseAdmin.from("channel_messages").insert({
      channel: "global_events",
      body: `${actorName} declared war on ${targetName}.`,
      profile_id: profile.id,
      nation_id: profile.nation_id
    });
    await postStoredPoliticsEvent(
      warDeclarationBody(actorName, targetName, profile.nation_id !== BLANK_TILE_FACTION_ID && payload.target_nation_id !== BLANK_TILE_FACTION_ID),
      profile.nation_id,
      profile.id
    );
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
