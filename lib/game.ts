import { supabaseAdmin } from "@/lib/supabase-server";
import type { Unit } from "@/lib/types";
import { estimateMovementFuelCost } from "@/lib/fuel";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { applyTileLossMorale } from "@/lib/tile-morale";
import { tileHasCapital } from "@/lib/capital";
import { clearStoredIdeologyBonusIfNoCapital } from "@/lib/capital-bonus";
import { notifyAdminIdeologyBonusNeeded } from "@/lib/admin-notifications";
import type { Tile } from "@/lib/types";
import { battleStartedBody, capitalEventBody, politicsShouldSkipBlankCapture, postStoredPoliticsEvent, storedNationNames, tileCapturedBody, warDeclarationBody } from "@/lib/politics-events";

const WAR_PROTECTION_MS = 24 * 60 * 60 * 1000;

export async function postGlobalEvent(body: string, nationId?: string | null) {
  await supabaseAdmin.from("channel_messages").insert({
    channel: "global_events",
    body,
    nation_id: nationId ?? null
  });
}

function protectedTileReason(tile: { resource_type?: string | null; icons?: string[] | null }) {
  const protectedResources = new Set(["factory", "gold", "oil", "harbour", "research", "iron", "tungsten"]);
  const protectedIcons = new Set(["fortification", "capital", "city", "warehouse", "artillery", "superheavy artillery"]);
  if (tile.resource_type && protectedResources.has(tile.resource_type)) return tile.resource_type;
  return Array.isArray(tile.icons) ? tile.icons.find((icon) => protectedIcons.has(icon)) ?? null : null;
}

async function nationAtWar(a: string, b: string) {
  if (!a || !b || a === b) return false;
  if (a === BLANK_TILE_FACTION_ID || b === BLANK_TILE_FACTION_ID) return true;
  const { data } = await supabaseAdmin.from("nation_stats").select("nation_id, raw_private_json").in("nation_id", [a, b]);
  const aRaw = (data?.find((item) => item.nation_id === a)?.raw_private_json ?? {}) as Record<string, unknown>;
  const bRaw = (data?.find((item) => item.nation_id === b)?.raw_private_json ?? {}) as Record<string, unknown>;
  return (Array.isArray(aRaw.enemies) && (aRaw.enemies as string[]).includes(b)) ||
    (Array.isArray(bRaw.enemies) && (bRaw.enemies as string[]).includes(a));
}

async function nationsAllied(a: string, b: string) {
  if (!a || !b) return false;
  if (a === b) return true;
  const { data } = await supabaseAdmin.from("nation_stats").select("nation_id, raw_private_json").in("nation_id", [a, b]);
  const aRaw = (data?.find((item) => item.nation_id === a)?.raw_private_json ?? {}) as Record<string, unknown>;
  const bRaw = (data?.find((item) => item.nation_id === b)?.raw_private_json ?? {}) as Record<string, unknown>;
  const aAllies = [...(Array.isArray(aRaw.alliances) ? aRaw.alliances as string[] : []), ...(Array.isArray(aRaw.alliance) ? aRaw.alliance as string[] : [])];
  const bAllies = [...(Array.isArray(bRaw.alliances) ? bRaw.alliances as string[] : []), ...(Array.isArray(bRaw.alliance) ? bRaw.alliance as string[] : [])];
  return aAllies.includes(b) || bAllies.includes(a);
}

function warRecord(raw: Record<string, unknown>, a: string, b: string) {
  if (!a || !b || a === b) return null;
  const records = Array.isArray(raw.war_declarations) ? raw.war_declarations as Array<Record<string, unknown>> : [];
  return records.find((record) =>
    (record.attacker_nation_id === a && record.defender_nation_id === b) ||
    (record.attacker_nation_id === b && record.defender_nation_id === a)
  ) ?? null;
}

async function storeWar(a: string, b: string, declaredAt = new Date().toISOString()) {
  if (!a || !b || a === b || a === BLANK_TILE_FACTION_ID || b === BLANK_TILE_FACTION_ID) return;
  const { data } = await supabaseAdmin.from("nation_stats").select("nation_id, raw_private_json").in("nation_id", [a, b]);
  for (const row of data ?? []) {
    const raw = (row.raw_private_json ?? {}) as Record<string, unknown>;
    const target = row.nation_id === a ? b : a;
    const enemies = (Array.isArray(raw.enemies) ? raw.enemies as string[] : [])
      .filter((id) => id && id !== row.nation_id);
    if (!enemies.includes(target)) raw.enemies = [...enemies, target];
    else raw.enemies = enemies;
    const declarations = Array.isArray(raw.war_declarations) ? raw.war_declarations as Array<Record<string, unknown>> : [];
    if (!warRecord(raw, a, b)) {
      raw.war_declarations = [{ attacker_nation_id: a, defender_nation_id: b, declared_at: declaredAt }, ...declarations];
    }
    await supabaseAdmin.from("nation_stats").update({ raw_private_json: raw }).eq("nation_id", row.nation_id);
  }
}

async function warProtectionActive(a: string, b: string) {
  if (!a || !b || a === b) return false;
  if (a === BLANK_TILE_FACTION_ID || b === BLANK_TILE_FACTION_ID) return false;
  if (!(await nationAtWar(a, b))) return false;
  const { data } = await supabaseAdmin.from("nation_stats").select("nation_id, raw_private_json").in("nation_id", [a, b]);
  const raw = (data?.find((item) => item.nation_id === a)?.raw_private_json ?? data?.[0]?.raw_private_json ?? {}) as Record<string, unknown>;
  const existing = warRecord(raw, a, b);
  if (!existing) {
    await storeWar(a, b);
    return true;
  }
  return Date.now() - new Date(String(existing.declared_at)).getTime() < WAR_PROTECTION_MS;
}

async function hostileInteractionAllowed(a: string, b: string) {
  if (!a || !b || a === b) return false;
  if (await nationsAllied(a, b)) return false;
  if (a === BLANK_TILE_FACTION_ID || b === BLANK_TILE_FACTION_ID) return true;
  return (await nationAtWar(a, b)) && !(await warProtectionActive(a, b));
}

async function spendTileCaptureFuel(unit: Unit) {
  if (unit.nation_id === BLANK_TILE_FACTION_ID) return 0;
  const fuelCost = estimateMovementFuelCost(unit.vehicle_composition);
  if (fuelCost <= 0) return 0;
  const { data: stats, error: statsError } = await supabaseAdmin
    .from("nation_stats")
    .select("fuel")
    .eq("nation_id", unit.nation_id)
    .single();
  const availableFuel = Number(stats?.fuel ?? 0);
  if (statsError || !stats || !Number.isFinite(availableFuel) || availableFuel < fuelCost) {
    throw new Error("No Fuel!");
  }
  await supabaseAdmin
    .from("nation_stats")
    .update({ fuel: Math.max(0, availableFuel - fuelCost) })
    .eq("nation_id", unit.nation_id);
  return fuelCost;
}

export async function moveUnit(unitId: string, destinationTileId: string, profileId: string, declareWar = false) {
  const { data: profile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("id, role, nation_id")
    .eq("id", profileId)
    .single();

  const isAdmin = profile?.role === "admin";
  if (profileError || !profile || (!profile.nation_id && !isAdmin)) {
    throw new Error("No nation is attached to this account.");
  }

  const { data: unit, error: unitError } = await supabaseAdmin
    .from("units")
    .select("*")
    .eq("id", unitId)
    .single<Unit>();

  if (unitError || !unit) {
    throw new Error("Unit not found.");
  }
  if (!isAdmin && unit.nation_id !== profile.nation_id) {
    throw new Error("Players can only move their own units.");
  }
  if (unit.immobile || unit.battle_lock_id) {
    throw new Error("This unit is immobile.");
  }
  const { data: destinationTile } = await supabaseAdmin
    .from("tiles")
    .select("owner_nation_id, label, resource_type, icons, x, y")
    .eq("id", destinationTileId)
    .single();

  if (destinationTile?.owner_nation_id && destinationTile.owner_nation_id !== unit.nation_id && destinationTile.owner_nation_id !== BLANK_TILE_FACTION_ID) {
    const allied = await nationsAllied(unit.nation_id, destinationTile.owner_nation_id);
    const atWar = await nationAtWar(unit.nation_id, destinationTile.owner_nation_id);
    const { data: access } = await supabaseAdmin
      .from("military_access")
      .select("id")
      .eq("from_nation_id", unit.nation_id)
      .eq("to_nation_id", destinationTile.owner_nation_id)
      .eq("active", true)
      .maybeSingle();
    if (!allied && !access && !atWar && !declareWar) {
      throw new Error("To enter this country's territory, you must gain permission or declare war.");
    }
    if (!allied && declareWar && !atWar) {
      await storeWar(unit.nation_id, destinationTile.owner_nation_id);
      await postGlobalEvent(`War declared before entering ${destinationTile.label}.`, unit.nation_id);
      const names = await storedNationNames([unit.nation_id, destinationTile.owner_nation_id]);
      await postStoredPoliticsEvent(
        warDeclarationBody(names.get(unit.nation_id) ?? unit.nation_id, names.get(destinationTile.owner_nation_id) ?? destinationTile.owner_nation_id, true),
        unit.nation_id,
        profileId
      );
    }
    if (!allied && !access && await warProtectionActive(unit.nation_id, destinationTile.owner_nation_id)) {
      throw new Error("War was declared less than 1 day ago. Border crossing and battles are blocked during the protection period.");
    }
  }

  const { data: edge } = await supabaseAdmin
    .from("tile_edges")
    .select("id")
    .or(
      `and(tile_a_id.eq.${unit.tile_id},tile_b_id.eq.${destinationTileId}),and(tile_a_id.eq.${destinationTileId},tile_b_id.eq.${unit.tile_id})`
    )
    .maybeSingle();

  if (!edge) {
    throw new Error("Destination is not a connected neighbor.");
  }

  const { data: enemies } = await supabaseAdmin
    .from("units")
    .select("*")
    .eq("tile_id", destinationTileId)
    .neq("nation_id", unit.nation_id)
    .is("battle_lock_id", null);

  const protectedReason = destinationTile?.owner_nation_id && destinationTile.owner_nation_id !== unit.nation_id && destinationTile.owner_nation_id !== BLANK_TILE_FACTION_ID ? protectedTileReason(destinationTile) : null;
  let enemy: Unit | undefined;
  for (const candidate of (enemies ?? []) as Unit[]) {
    if (await hostileInteractionAllowed(unit.nation_id, candidate.nation_id)) {
      enemy = candidate;
      break;
    }
  }
  if (!enemy && protectedReason && destinationTile?.owner_nation_id) {
    const { data: staticDefender, error: defenderError } = await supabaseAdmin
      .from("units")
      .insert({
        nation_id: destinationTile.owner_nation_id,
        tile_id: destinationTileId,
        kind: `Tile Defense - ${protectedReason}`,
        strength: 1,
        fuel: 0,
        immobile: true,
        vehicle_composition: { "Static Defense": 1 },
        map_x: destinationTile.x,
        map_y: destinationTile.y
      })
      .select("*")
      .single();
    if (defenderError) throw defenderError;
    enemy = staticDefender as Unit;
  }

  if (enemy) {
    const battleId = crypto.randomUUID();
    await supabaseAdmin
      .from("units")
      .update({ tile_id: destinationTileId, immobile: true, battle_lock_id: battleId, movement_order: null, planned_movement_order: null })
      .in("id", [unit.id, enemy.id]);

    await supabaseAdmin.from("active_battles").insert({
      id: battleId,
      tile_id: destinationTileId,
      attacker_unit_id: unit.id,
      defender_unit_id: enemy.id,
      status: "active"
    });

    await supabaseAdmin.rpc("append_tile_icon", {
      target_tile_id: destinationTileId,
      icon_name: "active battle"
    });

    await postGlobalEvent(protectedReason ? `Active battle started over protected tile: ${protectedReason}.` : "Active battle started after hostile units met.", unit.nation_id);
    const names = await storedNationNames([unit.nation_id, enemy.nation_id]);
    await postStoredPoliticsEvent(
      battleStartedBody(names.get(unit.nation_id) ?? unit.nation_id, names.get(enemy.nation_id) ?? enemy.nation_id, destinationTile?.label),
      unit.nation_id,
      profileId
    );
    return { battleCreated: true };
  }

  const tile = destinationTile;
  if (tile?.owner_nation_id && tile.owner_nation_id !== unit.nation_id) {
    const oldOwner = tile.owner_nation_id;
    const capturedCapital = tileHasCapital(tile as Partial<Tile> as Tile);
    const { data: oldOwnerNation } = await supabaseAdmin
      .from("nations")
      .select("name")
      .eq("id", oldOwner)
      .maybeSingle();
    await spendTileCaptureFuel(unit);
    await supabaseAdmin
      .from("units")
      .update({ tile_id: destinationTileId })
      .eq("id", unit.id);
    await applyTileLossMorale(oldOwner, unit.nation_id);
    await supabaseAdmin
      .from("tiles")
      .update({ owner_nation_id: unit.nation_id })
      .eq("id", destinationTileId);
    if (capturedCapital) {
      await clearStoredIdeologyBonusIfNoCapital(oldOwner);
      const { data: winnerNation } = await supabaseAdmin.from("nations").select("name").eq("id", unit.nation_id).maybeSingle();
      await notifyAdminIdeologyBonusNeeded(unit.nation_id, winnerNation?.name ?? unit.nation_id, "captured a Capital. Review or assign their Ideology Bonus.");
      await postStoredPoliticsEvent(capitalEventBody(winnerNation?.name ?? unit.nation_id, 1, "captured"), unit.nation_id, profileId);
    }
    await postGlobalEvent(`Tile captured: ${tile.label}.`, unit.nation_id);
    if (!politicsShouldSkipBlankCapture(oldOwner)) {
      const { data: captorNation } = await supabaseAdmin.from("nations").select("name").eq("id", unit.nation_id).maybeSingle();
      await postStoredPoliticsEvent(
        tileCapturedBody(captorNation?.name ?? unit.nation_id, oldOwnerNation?.name ?? "an enemy", tile.label),
        unit.nation_id,
        profileId
      );
    }
    return {
      battleCreated: false,
      capturedTile: {
        tileId: destinationTileId,
        tileLabel: tile.label,
        oldOwnerNationId: oldOwner,
        oldOwnerName: oldOwnerNation?.name ?? "an enemy",
        capturingNationId: unit.nation_id
      }
    };
  }

  await supabaseAdmin
    .from("units")
    .update({ tile_id: destinationTileId })
    .eq("id", unit.id);

  return { battleCreated: false };
}
