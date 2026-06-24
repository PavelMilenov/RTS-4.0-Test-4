import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse } from "@/lib/api-auth";
import { demoModeEnabled, demoStatsForNation, demoStore } from "@/lib/demo";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { defaultBlankDefenderTemplates, isBlankTile, makeRandomBlankDefender, normalizeBlankTemplates } from "@/lib/blank-defense";
import { supabaseAdmin } from "@/lib/supabase-server";

const templateSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  strength: z.enum(["weak", "medium", "strong"]),
  manpower: z.number().int().min(1),
  vehicle_composition: z.record(z.number().int().min(0)),
  notes: z.string().optional()
});

const blankDefenseSchema = z.object({
  action: z.enum(["save-templates", "regenerate"]),
  templates: z.array(templateSchema).optional(),
  mode: z.enum(["weak", "medium", "strong", "random"]).optional()
});

function demoBlankRaw() {
  const store = demoStore();
  const stats = (store.stats[BLANK_TILE_FACTION_ID] ?? demoStatsForNation(BLANK_TILE_FACTION_ID)) as Record<string, unknown>;
  const existingRaw = ((stats.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
  const raw: Record<string, unknown> = {
    ...existingRaw,
    blank_defender_templates: normalizeBlankTemplates(existingRaw.blank_defender_templates),
    blank_defender_strength: existingRaw.blank_defender_strength ?? "random"
  };
  return { store, stats, raw };
}

function regenerateDemoDefenders(mode?: "weak" | "medium" | "strong" | "random") {
  const { store, raw } = demoBlankRaw();
  const templates = normalizeBlankTemplates(raw.blank_defender_templates);
  const defenderMode = mode ?? String(raw.blank_defender_strength ?? "random") as "weak" | "medium" | "strong" | "random";
  const blankTileIds = new Set(store.tiles.filter(isBlankTile).map((tile) => tile.id));
  store.units = store.units.filter((unit) => unit.nation_id !== BLANK_TILE_FACTION_ID || !blankTileIds.has(unit.tile_id) || unit.battle_lock_id);
  let created = 0;
  for (const tile of store.tiles.filter(isBlankTile)) {
    if (store.units.some((unit) => unit.nation_id === BLANK_TILE_FACTION_ID && unit.tile_id === tile.id)) continue;
    const defender = makeRandomBlankDefender(tile);
    if (defender) {
      store.units.push(defender);
      created += 1;
    }
  }
  return { created, units: store.units.filter((unit) => unit.nation_id === BLANK_TILE_FACTION_ID), templates, mode: defenderMode };
}

export async function GET(request: NextRequest) {
  try {
    await adminFromRequest(request);
    if (demoModeEnabled) {
      const { store, raw } = demoBlankRaw();
      return Response.json({
        templates: normalizeBlankTemplates(raw.blank_defender_templates),
        mode: raw.blank_defender_strength ?? "random",
        blankTiles: store.tiles.filter(isBlankTile).length,
        defenders: store.units.filter((unit) => unit.nation_id === BLANK_TILE_FACTION_ID)
      });
    }
    const { data: stats } = await supabaseAdmin.from("nation_stats").select("raw_private_json").eq("nation_id", BLANK_TILE_FACTION_ID).maybeSingle();
    const raw = (stats?.raw_private_json ?? {}) as Record<string, unknown>;
    const { count: blankTiles } = await supabaseAdmin.from("tiles").select("id", { count: "exact", head: true }).eq("owner_nation_id", BLANK_TILE_FACTION_ID);
    const { data: defenders } = await supabaseAdmin.from("units").select("*").eq("nation_id", BLANK_TILE_FACTION_ID);
    return Response.json({
      templates: normalizeBlankTemplates(raw.blank_defender_templates),
      mode: raw.blank_defender_strength ?? "random",
      blankTiles: blankTiles ?? 0,
      defenders: defenders ?? []
    });
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const payload = blankDefenseSchema.parse(await request.json());
    if (demoModeEnabled) {
      const { raw, stats } = demoBlankRaw();
      if (payload.action === "save-templates") {
        raw.blank_defender_templates = normalizeBlankTemplates(payload.templates ?? defaultBlankDefenderTemplates);
        raw.blank_defender_strength = payload.mode ?? raw.blank_defender_strength ?? "random";
        stats.raw_private_json = raw;
        return Response.json({ templates: raw.blank_defender_templates, mode: raw.blank_defender_strength });
      }
      return Response.json(regenerateDemoDefenders(payload.mode));
    }

    const { data: current } = await supabaseAdmin.from("nation_stats").select("*").eq("nation_id", BLANK_TILE_FACTION_ID).maybeSingle();
    const raw = ((current?.raw_private_json ?? {}) as Record<string, unknown>);
    if (payload.action === "save-templates") {
      raw.blank_defender_templates = normalizeBlankTemplates(payload.templates ?? defaultBlankDefenderTemplates);
      raw.blank_defender_strength = payload.mode ?? raw.blank_defender_strength ?? "random";
      await supabaseAdmin.from("nation_stats").upsert({
        nation_id: BLANK_TILE_FACTION_ID,
        fuel: current?.fuel ?? 0,
        manpower: current?.manpower ?? 0,
        industry: current?.industry ?? 0,
        money: current?.money ?? 0,
        raw_private_json: raw
      });
      return Response.json({ templates: raw.blank_defender_templates, mode: raw.blank_defender_strength });
    }

    const mode = payload.mode ?? String(raw.blank_defender_strength ?? "random") as "weak" | "medium" | "strong" | "random";
    const { data: tiles } = await supabaseAdmin.from("tiles").select("*").eq("owner_nation_id", BLANK_TILE_FACTION_ID);
    const blankTileIds = (tiles ?? []).map((tile) => tile.id);
    if (blankTileIds.length) {
      const { data: locked } = await supabaseAdmin
        .from("units")
        .select("tile_id")
        .eq("nation_id", BLANK_TILE_FACTION_ID)
        .in("tile_id", blankTileIds)
        .eq("immobile", true);
      const lockedTileIds = new Set((locked ?? []).map((unit) => unit.tile_id));
      const clearIds = blankTileIds.filter((id) => !lockedTileIds.has(id));
      if (clearIds.length) {
        const { error: deleteError } = await supabaseAdmin
          .from("units")
          .delete()
          .eq("nation_id", BLANK_TILE_FACTION_ID)
          .in("tile_id", clearIds);
        if (deleteError) throw deleteError;
      }
    }
    let created = 0;
    for (const tile of tiles ?? []) {
      const { data: existing } = await supabaseAdmin.from("units").select("id").eq("nation_id", BLANK_TILE_FACTION_ID).eq("tile_id", tile.id).maybeSingle();
      if (existing) continue;
      const defender = makeRandomBlankDefender(tile);
      if (!defender) continue;
      const { error } = await supabaseAdmin.from("units").insert(defender);
      if (error) throw error;
      created += 1;
    }
    return Response.json({ created, mode });
  } catch (error) {
    return errorResponse(error);
  }
}
