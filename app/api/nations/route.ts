import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-server";
import { demoModeEnabled, demoStore, demoStoreSnapshot } from "@/lib/demo";
import { blankTileFaction, BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { cleanPublicNationProfile, parsePublicNationProfile } from "@/lib/nation-profile";

const nationSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(2),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  description: z.string().optional().nullable(),
  player_profile_id: z.string().optional().nullable()
});

const profileSchema = z.object({
  nation_id: z.string().min(1).optional(),
  canonical_leader: z.string().max(120).optional().default(""),
  flag_url: z.string().max(1_000_000).optional().default(""),
  lore: z.string().max(4000).optional().default("")
});

function nationResponseRow(nation: Record<string, unknown>) {
  return {
    id: String(nation.id ?? ""),
    name: String(nation.name ?? "Unknown nation"),
    color: String(nation.color ?? "#64748b"),
    description: typeof nation.description === "string" ? nation.description : nation.description === null ? null : "",
    player_profile_id: typeof nation.player_profile_id === "string" ? nation.player_profile_id : null,
    is_destroyed: nation.is_destroyed === true
  };
}

function safeNumber(value: unknown, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function safeStringArray(value: unknown) {
  return Array.isArray(value) ? [...new Set(value.map(String).filter(Boolean))] : [];
}

function safeStatsRow(stats: Record<string, unknown> | undefined) {
  const raw = stats?.raw_private_json && typeof stats.raw_private_json === "object" && !Array.isArray(stats.raw_private_json)
    ? stats.raw_private_json as Record<string, unknown>
    : {};
  return {
    fuel: safeNumber(stats?.fuel),
    manpower: safeNumber(stats?.manpower),
    industry: safeNumber(stats?.industry),
    money: safeNumber(stats?.money),
    morale: safeNumber(raw.morale),
    ideology: typeof raw.ideology === "string" ? raw.ideology : typeof raw.Ideology === "string" ? raw.Ideology : "",
    publicProfile: parsePublicNationProfile(raw)
  };
}

function sanitizeNationRows(rows: unknown[], context: string) {
  const sanitized = [];
  const seen = new Set<string>();
  for (let index = 0; index < rows.length; index += 1) {
    try {
      const raw = rows[index];
      if (!raw || typeof raw !== "object") {
        console.warn(`[api:nations] dropped invalid ${context} nation row`, { index, type: typeof raw });
        continue;
      }
      const row = nationResponseRow(raw as Record<string, unknown>);
      if (!row.id || seen.has(row.id)) {
        console.warn(`[api:nations] dropped duplicate/empty ${context} nation row`, { index, id: row.id });
        continue;
      }
      seen.add(row.id);
      sanitized.push(row);
    } catch (error) {
      console.error(`[api:nations] failed to sanitize ${context} nation row`, {
        index,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return sanitized;
}

function withFlatNationExtras(
  nations: ReturnType<typeof nationResponseRow>[],
  options: {
    statsByNationId?: Map<string, Record<string, unknown>>;
    playerNamesByProfileId?: Map<string, string>;
    tileIdsByNationId?: Map<string, string[]>;
    unitIdsByNationId?: Map<string, string[]>;
    alliesByNationId?: Map<string, string[]>;
    warsByNationId?: Map<string, string[]>;
    researchedByNationId?: Map<string, string[]>;
  } = {}
) {
  return nations.map((nation) => {
    const stats = safeStatsRow(options.statsByNationId?.get(nation.id));
    return {
      ...nation,
      canonical_leader: stats.publicProfile.canonical_leader,
      flag_url: stats.publicProfile.flag_url,
      lore: stats.publicProfile.lore || nation.description || "",
      player_name: nation.player_profile_id ? options.playerNamesByProfileId?.get(nation.player_profile_id) ?? "" : "",
      ideology: stats.ideology,
      stats: {
        fuel: stats.fuel,
        manpower: stats.manpower,
        industry: stats.industry,
        money: stats.money,
        morale: stats.morale
      },
      morale: stats.morale,
      fuel: stats.fuel,
      relations: {
        allyNationIds: safeStringArray(options.alliesByNationId?.get(nation.id)),
        warNationIds: safeStringArray(options.warsByNationId?.get(nation.id))
      },
      tileIds: safeStringArray(options.tileIdsByNationId?.get(nation.id)),
      unitIds: safeStringArray(options.unitIdsByNationId?.get(nation.id)),
      researchedTechIds: safeStringArray(options.researchedByNationId?.get(nation.id))
    };
  });
}

function pushMapValue(map: Map<string, string[]>, key: unknown, value: unknown) {
  const mapKey = typeof key === "string" ? key : "";
  const mapValue = typeof value === "string" ? value : "";
  if (!mapKey || !mapValue || mapKey === mapValue) return;
  map.set(mapKey, [...(map.get(mapKey) ?? []), mapValue]);
}

export async function GET(request: NextRequest) {
  try {
    await profileFromRequest(request);
    if (demoModeEnabled) {
      const store = demoStoreSnapshot();
      const demoNationRows = store.nations?.some((nation) => nation.id === BLANK_TILE_FACTION_ID)
        ? store.nations
        : [...(store.nations ?? []), blankTileFaction];
      const rows = sanitizeNationRows(demoNationRows, "demo");
      const statsByNationId = new Map(Object.entries(store.stats ?? {}).map(([nationId, stats]) => [nationId, stats as Record<string, unknown>]));
      const tileIdsByNationId = new Map<string, string[]>();
      const unitIdsByNationId = new Map<string, string[]>();
      const alliesByNationId = new Map<string, string[]>();
      const warsByNationId = new Map<string, string[]>();
      for (const tile of store.tiles ?? []) pushMapValue(tileIdsByNationId, tile.owner_nation_id, tile.id);
      for (const unit of store.units ?? []) pushMapValue(unitIdsByNationId, unit.nation_id, unit.id);
      for (const relation of store.militaryAccess ?? []) {
        if (!relation?.active) continue;
        pushMapValue(alliesByNationId, relation.from_nation_id, relation.to_nation_id);
        pushMapValue(alliesByNationId, relation.to_nation_id, relation.from_nation_id);
      }
      for (const mail of store.diplomaticMail ?? []) {
        if (mail?.request_type !== "war_declaration" || mail.status === "denied") continue;
        pushMapValue(warsByNationId, mail.from_nation_id, mail.to_nation_id);
        pushMapValue(warsByNationId, mail.to_nation_id, mail.from_nation_id);
      }
      const playerNamesByProfileId = new Map<string, string>();
      for (const nation of store.nations ?? []) {
        if (nation.player_profile_id) playerNamesByProfileId.set(nation.player_profile_id, `${nation.name} Player`);
      }
      const researchedByNationId = new Map(Object.entries(store.researched ?? {}).map(([nationId, ids]) => [nationId, safeStringArray(ids)]));
      return Response.json(withFlatNationExtras(rows, { statsByNationId, playerNamesByProfileId, tileIdsByNationId, unitIdsByNationId, alliesByNationId, warsByNationId, researchedByNationId }));
    }
    const { data, error } = await supabaseAdmin
      .from("nations")
      .select("id, name, color, description, player_profile_id, is_destroyed")
      .order("name");
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [];
    const withBlank = rows.some((nation) => nation.id === BLANK_TILE_FACTION_ID) ? rows : [...rows, blankTileFaction];
    const nations = sanitizeNationRows(withBlank, "supabase");
    const nationIds = nations.map((nation) => nation.id).filter(Boolean);
    const statsByNationId = new Map<string, Record<string, unknown>>();
    const playerNamesByProfileId = new Map<string, string>();
    const tileIdsByNationId = new Map<string, string[]>();
    const unitIdsByNationId = new Map<string, string[]>();
    const alliesByNationId = new Map<string, string[]>();
    const warsByNationId = new Map<string, string[]>();
    const researchedByNationId = new Map<string, string[]>();
    if (nationIds.length) {
      const { data: statsRows, error: statsError } = await supabaseAdmin
        .from("nation_stats")
        .select("nation_id, fuel, manpower, industry, money, raw_private_json")
        .in("nation_id", nationIds);
      if (statsError) console.error("[api:nations] stats lookup failed", statsError);
      for (const stats of statsRows ?? []) statsByNationId.set(String(stats.nation_id), stats as Record<string, unknown>);

      const profileIds = Array.from(new Set(nations.map((nation) => nation.player_profile_id).filter((id): id is string => !!id)));
      if (profileIds.length) {
        const { data: profileRows, error: profileError } = await supabaseAdmin.from("profiles").select("id, display_name").in("id", profileIds);
        if (profileError) console.error("[api:nations] profile lookup failed", profileError);
        for (const item of profileRows ?? []) playerNamesByProfileId.set(String(item.id), String(item.display_name ?? ""));
      }

      const { data: tileRows, error: tileError } = await supabaseAdmin.from("tiles").select("id, owner_nation_id").in("owner_nation_id", nationIds);
      if (tileError) console.error("[api:nations] tile id lookup failed", tileError);
      for (const tile of tileRows ?? []) pushMapValue(tileIdsByNationId, tile.owner_nation_id, tile.id);

      const { data: unitRows, error: unitError } = await supabaseAdmin.from("units").select("id, nation_id").in("nation_id", nationIds);
      if (unitError) console.error("[api:nations] unit id lookup failed", unitError);
      for (const unit of unitRows ?? []) pushMapValue(unitIdsByNationId, unit.nation_id, unit.id);

      const { data: accessRows, error: accessError } = await supabaseAdmin.from("military_access").select("from_nation_id, to_nation_id, active").eq("active", true);
      if (accessError) console.error("[api:nations] relation lookup failed", accessError);
      for (const relation of accessRows ?? []) {
        pushMapValue(alliesByNationId, relation.from_nation_id, relation.to_nation_id);
        pushMapValue(alliesByNationId, relation.to_nation_id, relation.from_nation_id);
      }

      const { data: warRows, error: warError } = await supabaseAdmin
        .from("diplomatic_mail")
        .select("from_nation_id, to_nation_id, request_type, status")
        .eq("request_type", "war_declaration")
        .neq("status", "denied");
      if (warError) console.error("[api:nations] war relation lookup failed", warError);
      for (const war of warRows ?? []) {
        pushMapValue(warsByNationId, war.from_nation_id, war.to_nation_id);
        pushMapValue(warsByNationId, war.to_nation_id, war.from_nation_id);
      }

      const { data: researchRows, error: researchError } = await supabaseAdmin.from("researched_techs").select("nation_id, tech_id").in("nation_id", nationIds);
      if (researchError) console.error("[api:nations] researched tech lookup failed", researchError);
      for (const item of researchRows ?? []) pushMapValue(researchedByNationId, item.nation_id, item.tech_id);
    }
    return Response.json(withFlatNationExtras(nations, { statsByNationId, playerNamesByProfileId, tileIdsByNationId, unitIdsByNationId, alliesByNationId, warsByNationId, researchedByNationId }));
  } catch (error) {
    console.error("[api:nations] request failed", error instanceof Error ? { message: error.message, stack: error.stack } : { error });
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const payload = nationSchema.parse(await request.json());
    if (payload.id === BLANK_TILE_FACTION_ID || payload.name === blankTileFaction.name) {
      throw new Error("Blank Tile Faction is a protected system faction.");
    }
    if (demoModeEnabled) {
      const store = demoStore();
      const existing = store.nations.find((nation) => nation.id === payload.id || nation.name === payload.name);
      const nation = {
        id: existing?.id ?? payload.id ?? crypto.randomUUID(),
        name: payload.name,
        color: payload.color,
        description: payload.description ?? null,
        player_profile_id: existing?.player_profile_id ?? payload.player_profile_id ?? null,
        is_destroyed: existing?.is_destroyed ?? false
      };
      store.nations = [...store.nations.filter((item) => item.id !== nation.id), nation].sort((a, b) => a.name.localeCompare(b.name));
      return Response.json(nation);
    }
    const { data, error } = await supabaseAdmin
      .from("nations")
      .upsert(payload)
      .select()
      .single();
    if (error) throw error;
    await supabaseAdmin.from("nation_stats").upsert({ nation_id: data.id });
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const payload = profileSchema.parse(await request.json());
    const nationId = profile.role === "admin" ? payload.nation_id ?? profile.nation_id : profile.nation_id;
    if (!nationId) throw new Error("Nation account required.");
    if (nationId === BLANK_TILE_FACTION_ID) throw new Error("Blank Tile Nation profile is system-controlled.");
    const publicProfile = cleanPublicNationProfile(payload);
    if (demoModeEnabled) {
      const store = demoStore();
      const nation = store.nations.find((item) => item.id === nationId);
      if (!nation) throw new Error("Nation not found.");
      if (profile.role !== "admin" && nation.player_profile_id && nation.player_profile_id !== profile.id) {
        throw new Error("You can only edit your own nation profile.");
      }
      const raw = store.stats[nationId] as Record<string, unknown> | undefined;
      if (!raw) throw new Error("Nation stats not found.");
      raw.nation_profile = publicProfile;
      return Response.json({ nation_id: nationId, ...publicProfile });
    }
    const { data: nation, error: nationError } = await supabaseAdmin
      .from("nations")
      .select("id, player_profile_id")
      .eq("id", nationId)
      .maybeSingle();
    if (nationError) throw nationError;
    if (!nation) throw new Error("Nation not found.");
    if (profile.role !== "admin" && nation.player_profile_id && nation.player_profile_id !== profile.id) {
      throw new Error("You can only edit your own nation profile.");
    }
    const { data: statsRow, error: statsError } = await supabaseAdmin
      .from("nation_stats")
      .select("raw_private_json")
      .eq("nation_id", nationId)
      .maybeSingle();
    if (statsError) throw statsError;
    const raw = (statsRow?.raw_private_json ?? {}) as Record<string, unknown>;
    raw.nation_profile = publicProfile;
    const { error: updateError } = await supabaseAdmin
      .from("nation_stats")
      .upsert({ nation_id: nationId, raw_private_json: raw }, { onConflict: "nation_id" });
    if (updateError) throw updateError;
    return Response.json({ nation_id: nationId, ...publicProfile });
  } catch (error) {
    return errorResponse(error);
  }
}
