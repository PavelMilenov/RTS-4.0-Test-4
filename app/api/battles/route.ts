import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { postGlobalEvent } from "@/lib/game";
import { supabaseAdmin } from "@/lib/supabase-server";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { estimateMovementFuelCost } from "@/lib/fuel";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { applyDemoTileLossMorale, applyTileLossMorale } from "@/lib/tile-morale";
import { tileHasCapital } from "@/lib/capital";
import { clearDemoIdeologyBonusIfNoCapital, clearStoredIdeologyBonusIfNoCapital } from "@/lib/capital-bonus";
import { notifyAdminIdeologyBonusNeeded } from "@/lib/admin-notifications";
import type { Tile } from "@/lib/types";
import { battleResultBody, capitalEventBody, demoNationName, politicsShouldSkipBlankCapture, postDemoPoliticsEvent, postStoredPoliticsEvent, storedNationNames, tileCapturedBody } from "@/lib/politics-events";

const battleRewardResources = ["bp", "rp", "gold", "fuel", "currency", "tungsten", "uranium"] as const;
type BattleRewardResource = typeof battleRewardResources[number];

const resolveSchema = z.object({
  battleId: z.string().min(1).optional(),
  attackerNationId: z.string().min(1).optional(),
  defenderNationId: z.string().min(1).optional(),
  contestedTileId: z.string().min(1).optional(),
  battleType: z.enum(["PVP", "PVE", "rebellion", "puppet war", "siege"]).optional(),
  result: z.enum(["attacker victory", "defender victory", "draw"]).optional(),
  winnerNationId: z.string().min(1).optional().nullable(),
  destroyedUnitId: z.string().optional(),
  attackerCasualties: z.record(z.number()).optional(),
  defenderCasualties: z.record(z.number()).optional(),
  attackerModelLosses: z.record(z.number()).optional(),
  defenderModelLosses: z.record(z.number()).optional(),
  attackerManpowerLosses: z.number().int().min(0).optional(),
  defenderManpowerLosses: z.number().int().min(0).optional(),
  attackerEquipmentLosses: z.string().max(4000).optional(),
  defenderEquipmentLosses: z.string().max(4000).optional(),
  battleNote: z.string().max(4000).optional(),
  loserAction: z.enum(["retreat", "destroy", "remain"]).optional(),
  moraleDelta: z.number().int().optional(),
  tileCaptured: z.boolean().optional(),
  capitalCaptured: z.boolean().optional(),
  cityCaptured: z.boolean().optional(),
  warehouseCaptured: z.boolean().optional(),
  nationDestroyed: z.boolean().optional(),
  nationPuppeted: z.boolean().optional(),
  publicAnnouncement: z.boolean().optional(),
  resourceRewards: z.record(z.enum(battleRewardResources), z.number().min(0)).optional()
});

function battleCaptureFuelCost(unit: { nation_id?: string | null; vehicle_composition?: Record<string, number> | null } | null | undefined, winnerNationId?: string | null) {
  if (winnerNationId === BLANK_TILE_FACTION_ID || unit?.nation_id === BLANK_TILE_FACTION_ID) return 0;
  return estimateMovementFuelCost(unit?.vehicle_composition);
}

function modelRecord(stats: Record<string, unknown> | undefined, modelName: string) {
  const raw = ((stats?.raw_private_json ?? {}) as Record<string, unknown>) ?? {};
  const inventory = {
    ...(((raw.tank_models ?? raw.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {}),
    ...(((stats?.tank_models ?? stats?.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {})
  };
  const model = inventory[modelName];
  return model && typeof model === "object" ? model as Record<string, unknown> : null;
}

function unitCanCaptureTiles(unit: { vehicle_composition?: Record<string, number> | null } | null | undefined, stats: Record<string, unknown> | undefined) {
  if (!unit) return true;
  const flagDisabled = (value: unknown) => value === false || String(value).toLowerCase() === "false" || String(value).toLowerCase() === "no";
  if (flagDisabled((unit as Record<string, unknown>).can_capture_tiles ?? (unit as Record<string, unknown>).canCaptureTiles)) return false;
  const entries = Object.entries(unit.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
  if (!entries.length) return true;
  return entries.some(([modelName]) => {
    const model = modelRecord(stats, modelName);
    return !flagDisabled(model?.can_capture_tiles ?? model?.canCaptureTiles ?? model?.can_capture ?? model?.canCapture);
  });
}

function normalizeResourceRewards(rewards: Partial<Record<BattleRewardResource, number>> | undefined) {
  const normalized: Partial<Record<BattleRewardResource, number>> = {};
  for (const key of battleRewardResources) {
    const value = Number(rewards?.[key] ?? 0);
    if (!Number.isFinite(value) || value < 0) throw new Error(`${key} reward amount is invalid.`);
    if (value > 0) normalized[key] = value;
  }
  return normalized;
}

function addResourceRewards(stats: Record<string, unknown>, rewards: Partial<Record<BattleRewardResource, number>>) {
  for (const [resource, amount] of Object.entries(rewards) as Array<[BattleRewardResource, number]>) {
    stats[resource] = Number(stats[resource] ?? 0) + amount;
    if (resource === "currency") stats.money = Number(stats.money ?? 0) + amount;
  }
}

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (request.nextUrl.searchParams.get("history") === "1" && demoModeEnabled) {
      if (profile.role !== "admin") throw new Error("Admin access required.");
      return Response.json(demoStore().battleHistory);
    }
    if (demoModeEnabled) {
      const store = demoStore();
      const rows = store.battles.map((battle) => ({
        ...battle,
        tiles: { label: store.tiles.find((tile) => tile.id === battle.tile_id)?.label ?? battle.tile_id },
        attacker: store.units.find((unit) => unit.id === battle.attacker_unit_id) ?? null,
        defender: store.units.find((unit) => unit.id === battle.defender_unit_id) ?? null
      }));
      return Response.json(rows);
    }
    const { data, error } = await supabaseAdmin
      .from("active_battles")
      .select("*, tiles(label), attacker:attacker_unit_id(*), defender:defender_unit_id(*)")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return Response.json(Array.isArray(data) ? data : []);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const payload = resolveSchema.parse(await request.json());
    if (demoModeEnabled) {
      const store = demoStore();
      const battle = payload.battleId ? store.battles.find((item) => item.id === payload.battleId) : null;
      const attackerNationId = payload.attackerNationId ?? store.units.find((unit) => unit.id === battle?.attacker_unit_id)?.nation_id;
      const defenderNationId = payload.defenderNationId ?? store.units.find((unit) => unit.id === battle?.defender_unit_id)?.nation_id;
      if (!attackerNationId || !defenderNationId) throw new Error("Select attacking and defending nations.");
      const attackerLossTotal = Object.values(payload.attackerModelLosses ?? payload.attackerCasualties ?? {}).reduce((sum, count) => sum + Number(count), 0);
      const defenderLossTotal = Object.values(payload.defenderModelLosses ?? payload.defenderCasualties ?? {}).reduce((sum, count) => sum + Number(count), 0);
      const casualtiesEntered = attackerLossTotal > 0 || defenderLossTotal > 0;
      const autoResult = casualtiesEntered
        ? attackerLossTotal < defenderLossTotal
          ? "attacker victory"
          : defenderLossTotal < attackerLossTotal
            ? "defender victory"
            : "draw"
        : payload.result;
      const winnerNationId: string | null = payload.winnerNationId ?? (autoResult === "attacker victory" ? attackerNationId ?? null : autoResult === "defender victory" ? defenderNationId ?? null : null);
      const attacker = battle ? store.units.find((unit) => unit.id === battle.attacker_unit_id) : null;
      const defender = battle ? store.units.find((unit) => unit.id === battle.defender_unit_id) : null;
      const validateLosses = (unit: typeof attacker, losses: Record<string, number> | undefined, sideLabel: string) => {
        if (!losses) return;
        if (!unit) {
          if (Object.values(losses).some((count) => Number(count) > 0)) throw new Error(`Select an active battle before assigning ${sideLabel} casualties.`);
          return;
        }
        const composition = unit.vehicle_composition ?? {};
        for (const [model, count] of Object.entries(losses)) {
          const loss = Number(count);
          if (!Number.isFinite(loss) || loss < 0) throw new Error(`${sideLabel} ${model} casualties are invalid.`);
          if (loss === 0) continue;
          const available = Number(composition[model] ?? 0);
          if (available <= 0) throw new Error(`${model} is not present in the ${sideLabel} battle division.`);
          if (loss > available) throw new Error(`${model} casualties exceed the ${sideLabel} battle division count (${available}).`);
        }
      };
      validateLosses(attacker, payload.attackerModelLosses ?? payload.attackerCasualties, "attacker");
      validateLosses(defender, payload.defenderModelLosses ?? payload.defenderCasualties, "defender");
      const resourceRewards = normalizeResourceRewards(payload.resourceRewards);
      if (Object.keys(resourceRewards).length > 0 && !winnerNationId) throw new Error("Select a winning side before assigning resource rewards.");
      const tileId = payload.contestedTileId ?? battle?.tile_id;
      const tile = store.tiles.find((item) => item.id === tileId);
      const winnerStats = winnerNationId ? store.stats[winnerNationId] as Record<string, unknown> | undefined : undefined;
      let captureFuelCost = 0;
      if (tile && winnerNationId && (payload.tileCaptured || !!battle)) {
        const winnerUnit = winnerNationId === attackerNationId ? attacker : winnerNationId === defenderNationId ? defender : null;
        if (tile.owner_nation_id && tile.owner_nation_id !== winnerNationId) {
          if (!unitCanCaptureTiles(winnerUnit, winnerStats)) throw new Error("Winning unit cannot capture tiles.");
          captureFuelCost = battleCaptureFuelCost(winnerUnit, winnerNationId);
          const availableFuel = Number(winnerStats?.fuel ?? 0);
          if (!winnerStats || !Number.isFinite(availableFuel) || availableFuel < captureFuelCost) throw new Error("No Fuel!");
        }
      }
      if (Object.keys(resourceRewards).length > 0 && !winnerStats) throw new Error("Winner stats not found.");
      if (battle) {
        battle.status = "resolved";
        battle.winner_nation_id = winnerNationId;
        battle.note = payload.battleNote ?? null;
      }
      [attacker, defender].forEach((unit) => {
        if (unit) {
          unit.immobile = false;
          unit.battle_lock_id = null;
          unit.movement_order = null;
          unit.planned_movement_order = null;
        }
      });
      if (tile && winnerNationId && (payload.tileCaptured || !!battle)) {
        if (captureFuelCost > 0 && winnerStats) winnerStats.fuel = Math.max(0, Number(winnerStats.fuel ?? 0) - captureFuelCost);
        const oldOwner = tile.owner_nation_id;
        const capturedCapital = tileHasCapital(tile);
        applyDemoTileLossMorale(store.stats, tile.owner_nation_id, winnerNationId);
        tile.owner_nation_id = winnerNationId;
        if (capturedCapital && oldOwner && oldOwner !== winnerNationId) {
          clearDemoIdeologyBonusIfNoCapital(store.stats as Record<string, Record<string, unknown> | undefined>, store.tiles as Tile[], oldOwner);
          const winnerNation = store.nations.find((nation) => nation.id === winnerNationId);
          await notifyAdminIdeologyBonusNeeded(winnerNationId, winnerNation?.name ?? winnerNationId, "captured a Capital. Review or assign their Ideology Bonus.");
        }
        tile.icons = tile.icons.filter((icon) => icon !== "active battle");
        for (const nation of store.nations) {
          const stats = store.stats[nation.id];
          if (stats) stats.tile_count = store.tiles.filter((item) => item.owner_nation_id === nation.id).length;
        }
      }
      if (winnerStats) addResourceRewards(winnerStats, resourceRewards);
      const applyLosses = (unit: typeof attacker, losses: Record<string, number> | undefined) => {
        if (!unit || !losses || !unit.vehicle_composition) return;
        for (const [key, count] of Object.entries(losses)) {
          const current = Number(unit.vehicle_composition[key as keyof typeof unit.vehicle_composition] ?? 0);
          unit.vehicle_composition[key as keyof typeof unit.vehicle_composition] = Math.max(0, current - Number(count));
        }
        unit.vehicle_composition = Object.fromEntries(Object.entries(unit.vehicle_composition).filter(([, count]) => Number(count) > 0));
        unit.strength = Object.values(unit.vehicle_composition).reduce((sum, count) => sum + Number(count), 0);
      };
      applyLosses(attacker, payload.attackerModelLosses ?? payload.attackerCasualties);
      applyLosses(defender, payload.defenderModelLosses ?? payload.defenderCasualties);
      if (attacker && payload.attackerManpowerLosses) attacker.manpower = Math.max(0, Number(attacker.manpower ?? attacker.strength) - payload.attackerManpowerLosses);
      if (defender && payload.defenderManpowerLosses) defender.manpower = Math.max(0, Number(defender.manpower ?? defender.strength) - payload.defenderManpowerLosses);
      const loser = winnerNationId === attackerNationId ? defender : winnerNationId === defenderNationId ? attacker : null;
      if (loser && payload.loserAction === "retreat") {
        const retreatTile = store.tiles.find((item) => item.owner_nation_id === loser.nation_id && item.id !== tileId);
        if (retreatTile) {
          loser.tile_id = retreatTile.id;
          loser.map_x = retreatTile.x;
          loser.map_y = retreatTile.y;
        }
      }
      if (loser && payload.loserAction === "destroy") {
        loser.strength = 0;
      }
      store.units = store.units.filter((unit) => unit.strength > 0);
      const deductModels = (nationId: string, losses?: Record<string, number>) => {
        if (!losses) return;
        const stats = store.stats[nationId] as Record<string, unknown> | undefined;
        if (!stats) return;
        const tankModels = ((stats.tank_models as Record<string, { count?: number }>) ?? {}) as Record<string, { count?: number }>;
        const inventory = ((stats.vehicle_inventory as Record<string, unknown>) ?? {}) as Record<string, unknown>;
        for (const [model, count] of Object.entries(losses)) {
          if (tankModels[model] && typeof tankModels[model] === "object") {
            tankModels[model].count = Math.max(0, Number(tankModels[model].count ?? 0) - Number(count));
          }
          if (typeof inventory[model] === "number") inventory[model] = Math.max(0, Number(inventory[model]) - Number(count));
          if (inventory[model] && typeof inventory[model] === "object") {
            (inventory[model] as { count?: number }).count = Math.max(0, Number((inventory[model] as { count?: number }).count ?? 0) - Number(count));
          }
        }
        stats.tank_models = tankModels;
        stats.vehicle_inventory = inventory;
      };
      deductModels(attackerNationId, payload.attackerModelLosses);
      deductModels(defenderNationId, payload.defenderModelLosses);
      if (payload.attackerManpowerLosses) {
        const stats = store.stats[attackerNationId];
        if (stats) stats.manpower = Math.max(0, Number(stats.manpower ?? 0) - payload.attackerManpowerLosses);
      }
      if (payload.defenderManpowerLosses) {
        const stats = store.stats[defenderNationId];
        if (stats) stats.manpower = Math.max(0, Number(stats.manpower ?? 0) - payload.defenderManpowerLosses);
      }
      if (payload.capitalCaptured || payload.cityCaptured || payload.warehouseCaptured) {
        const loserId = winnerNationId === attackerNationId ? defenderNationId : attackerNationId;
        const loserStats = store.stats[loserId];
        if (loserStats && loserId !== BLANK_TILE_FACTION_ID) loserStats.morale = Number(loserStats.morale ?? 0) - (payload.capitalCaptured ? 20 : payload.cityCaptured ? 10 : 5);
      }
      if (payload.nationDestroyed) {
        const loserId = winnerNationId === attackerNationId ? defenderNationId : attackerNationId;
        const loserNation = store.nations.find((nation) => nation.id === loserId);
        if (loserNation) loserNation.is_destroyed = true;
      }
      if (payload.nationPuppeted && winnerNationId) {
        const loserId = winnerNationId === attackerNationId ? defenderNationId : attackerNationId;
        store.puppetRelations.push({
          id: crypto.randomUUID(),
          puppeteer_nation_id: winnerNationId,
          puppet_nation_id: loserId,
          active: true,
          notes: "Created by battle resolver.",
          created_at: new Date().toISOString()
        });
      }
      const attackerName = store.nations.find((nation) => nation.id === attackerNationId)?.name ?? attackerNationId;
      const defenderName = store.nations.find((nation) => nation.id === defenderNationId)?.name ?? defenderNationId;
      const winnerName = winnerNationId ? store.nations.find((nation) => nation.id === winnerNationId)?.name ?? winnerNationId : "Draw";
      const history = {
        id: crypto.randomUUID(),
        battle_id: battle?.id ?? null,
        battle_type: payload.battleType ?? "PVP",
        attacker_nation_id: attackerNationId,
        defender_nation_id: defenderNationId,
        winner_nation_id: winnerNationId,
        result: autoResult ?? "draw",
        tile_id: tileId ?? null,
        tile_label: tile?.label ?? null,
        attacker_losses: payload.attackerModelLosses ?? payload.attackerCasualties ?? {},
        defender_losses: payload.defenderModelLosses ?? payload.defenderCasualties ?? {},
        attacker_manpower_losses: payload.attackerManpowerLosses ?? 0,
        defender_manpower_losses: payload.defenderManpowerLosses ?? 0,
        attacker_equipment_losses: payload.attackerEquipmentLosses ?? "",
        defender_equipment_losses: payload.defenderEquipmentLosses ?? "",
        loser_action: payload.loserAction ?? "remain",
        note: payload.battleNote ?? "",
        flags: {
          tileCaptured: !!payload.tileCaptured,
          capitalCaptured: !!payload.capitalCaptured,
          cityCaptured: !!payload.cityCaptured,
          warehouseCaptured: !!payload.warehouseCaptured,
          nationDestroyed: !!payload.nationDestroyed,
          nationPuppeted: !!payload.nationPuppeted
        },
        resource_rewards: resourceRewards,
        created_at: new Date().toISOString()
      };
      store.battleHistory.unshift(history);
      if (payload.publicAnnouncement !== false) {
        store.messages.unshift({
          id: crypto.randomUUID(),
          channel: "global_events",
          body: `${attackerName} fought ${defenderName} at ${tile?.label ?? "an unknown tile"}. Result: ${winnerName}.`,
          created_at: new Date().toISOString(),
          profile_id: "demo-admin-pavel",
          nation_id: winnerNationId
        });
        const loserName = winnerNationId === attackerNationId ? defenderName : winnerNationId === defenderNationId ? attackerName : null;
        postDemoPoliticsEvent(
          store,
          battleResultBody(winnerNationId ? winnerName : null, loserName, tile?.label),
          winnerNationId,
          "demo-admin-pavel"
        );
      }
      const log = {
        id: crypto.randomUUID(),
        type: "battle_resolved",
        nation_id: winnerNationId,
        battle_id: battle?.id ?? null,
        created_at: new Date().toISOString(),
        summary: `Battle resolved at ${tile?.label ?? tileId ?? "manual context"}. Winner: ${winnerName}.`
      };
      store.auditLogs.unshift(log);
      return Response.json({ battle, history, audit: log });
    }
    if (!payload.battleId) return Response.json({ ok: true });
    if (!payload.winnerNationId) throw new Error("Winner is required.");
    const resourceRewards = normalizeResourceRewards(payload.resourceRewards);
    const { data: battle, error } = await supabaseAdmin
      .from("active_battles")
      .update({
        status: "resolved",
        winner_nation_id: payload.winnerNationId,
        resolved_at: new Date().toISOString()
      })
      .eq("id", payload.battleId)
      .select("*")
      .single();
    if (error) throw error;

    const contestedTileId = payload.contestedTileId ?? battle.tile_id;
    if (payload.tileCaptured && contestedTileId) {
      const { data: tile, error: tileError } = await supabaseAdmin
        .from("tiles")
        .select("owner_nation_id, label, icons, structure_levels, capital_name")
        .eq("id", contestedTileId)
        .maybeSingle();
      if (tileError) throw tileError;
      if (tile?.owner_nation_id && tile.owner_nation_id !== payload.winnerNationId) {
        const oldOwner = tile.owner_nation_id;
        const capturedCapital = tileHasCapital(tile as Partial<Tile> as Tile);
        if (payload.winnerNationId !== BLANK_TILE_FACTION_ID) {
          const { data: battleUnits, error: unitError } = await supabaseAdmin
            .from("units")
            .select("nation_id, vehicle_composition")
            .in("id", [battle.attacker_unit_id, battle.defender_unit_id]);
          if (unitError) throw unitError;
          const winnerUnit = (battleUnits ?? []).find((unit) => unit.nation_id === payload.winnerNationId) as { nation_id?: string | null; vehicle_composition?: Record<string, number> | null } | undefined;
          const fuelCost = battleCaptureFuelCost(winnerUnit, payload.winnerNationId);
          const { data: winnerStats, error: fuelStatsError } = await supabaseAdmin
            .from("nation_stats")
            .select("fuel, raw_private_json")
            .eq("nation_id", payload.winnerNationId)
            .maybeSingle();
          if (fuelStatsError) throw fuelStatsError;
          if (!unitCanCaptureTiles(winnerUnit, winnerStats as Record<string, unknown> | undefined)) throw new Error("Winning unit cannot capture tiles.");
          const availableFuel = Number(winnerStats?.fuel ?? 0);
          if (!winnerStats || !Number.isFinite(availableFuel) || availableFuel < fuelCost) throw new Error("No Fuel!");
          if (fuelCost > 0) {
            const { error: fuelUpdateError } = await supabaseAdmin
              .from("nation_stats")
              .update({ fuel: Math.max(0, availableFuel - fuelCost) })
              .eq("nation_id", payload.winnerNationId);
            if (fuelUpdateError) throw fuelUpdateError;
          }
        }
        await applyTileLossMorale(tile.owner_nation_id, payload.winnerNationId);
        const { error: captureError } = await supabaseAdmin
          .from("tiles")
          .update({ owner_nation_id: payload.winnerNationId })
          .eq("id", contestedTileId);
        if (captureError) throw captureError;
        if (capturedCapital) {
          await clearStoredIdeologyBonusIfNoCapital(oldOwner);
          const { data: nation } = await supabaseAdmin.from("nations").select("name").eq("id", payload.winnerNationId).maybeSingle();
          await notifyAdminIdeologyBonusNeeded(payload.winnerNationId, nation?.name ?? payload.winnerNationId, "captured a Capital. Review or assign their Ideology Bonus.");
          await postStoredPoliticsEvent(capitalEventBody(nation?.name ?? payload.winnerNationId, 1, "captured"), payload.winnerNationId);
        }
        if (!politicsShouldSkipBlankCapture(oldOwner)) {
          const names = await storedNationNames([payload.winnerNationId, oldOwner]);
          await postStoredPoliticsEvent(
            tileCapturedBody(names.get(payload.winnerNationId) ?? payload.winnerNationId, names.get(oldOwner) ?? "an enemy", tile.label ?? "a tile"),
            payload.winnerNationId
          );
        }
      }
    }

    if (Object.keys(resourceRewards).length > 0) {
      const { data: stats, error: statsError } = await supabaseAdmin
        .from("nation_stats")
        .select("bp,rp,gold,fuel,currency,money,tungsten,uranium")
        .eq("nation_id", payload.winnerNationId)
        .maybeSingle();
      if (statsError || !stats) throw new Error("Winner stats not found.");
      const nextStats: Record<string, number> = {
        bp: Number(stats.bp ?? 0),
        rp: Number(stats.rp ?? 0),
        gold: Number(stats.gold ?? 0),
        fuel: Number(stats.fuel ?? 0),
        currency: Number(stats.currency ?? stats.money ?? 0),
        money: Number(stats.money ?? stats.currency ?? 0),
        tungsten: Number(stats.tungsten ?? 0),
        uranium: Number(stats.uranium ?? 0)
      };
      addResourceRewards(nextStats, resourceRewards);
      const { error: rewardError } = await supabaseAdmin
        .from("nation_stats")
        .update(nextStats)
        .eq("nation_id", payload.winnerNationId);
      if (rewardError) throw rewardError;
    }

    await supabaseAdmin
      .from("units")
      .update({ immobile: false, battle_lock_id: null, movement_order: null, planned_movement_order: null })
      .in("id", [battle.attacker_unit_id, battle.defender_unit_id]);

    if (payload.destroyedUnitId) {
      await supabaseAdmin.from("units").delete().eq("id", payload.destroyedUnitId);
      await postGlobalEvent("A unit was destroyed in battle.", payload.winnerNationId);
    }

    await postGlobalEvent("Battle ended. Admin selected a winner.", payload.winnerNationId);
    const { data: battleUnits } = await supabaseAdmin
      .from("units")
      .select("id, nation_id")
      .in("id", [battle.attacker_unit_id, battle.defender_unit_id]);
    const attackerNationId = (battleUnits ?? []).find((unit) => unit.id === battle.attacker_unit_id)?.nation_id ?? null;
    const defenderNationId = (battleUnits ?? []).find((unit) => unit.id === battle.defender_unit_id)?.nation_id ?? null;
    const loserNationId = payload.winnerNationId === attackerNationId ? defenderNationId : payload.winnerNationId === defenderNationId ? attackerNationId : null;
    const { data: tileRow } = battle.tile_id
      ? await supabaseAdmin.from("tiles").select("label").eq("id", battle.tile_id).maybeSingle()
      : { data: null };
    const names = await storedNationNames([payload.winnerNationId, loserNationId]);
    await postStoredPoliticsEvent(
      battleResultBody(
        payload.winnerNationId ? names.get(payload.winnerNationId) ?? payload.winnerNationId : null,
        loserNationId ? names.get(loserNationId) ?? loserNationId : null,
        tileRow?.label ?? null
      ),
      payload.winnerNationId
    );
    return Response.json(battle);
  } catch (error) {
    return errorResponse(error);
  }
}
