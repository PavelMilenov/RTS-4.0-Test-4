import { NextRequest } from "next/server";
import { adminFromRequest, errorResponse } from "@/lib/api-auth";
import { demoModeEnabled, demoStoreSnapshot, replaceDemoStoreSnapshot } from "@/lib/demo";
import { flushDemoStorePersistence, saveDemoStoreSnapshot } from "@/lib/demo-persistence";
import { mongoConfigured, mongoDb } from "@/lib/mongo";
import { supabaseAdmin } from "@/lib/supabase-server";
import { cloneRtsData, createRtsSaveFile, normalizeAndValidateDemoSnapshot, RTS_SAVE_VERSION } from "@/lib/rts-save";

const supabaseTables = [
  { name: "profiles", deleteKey: "id" },
  { name: "nations", deleteKey: "id" },
  { name: "nation_stats", deleteKey: "nation_id" },
  { name: "tiles", deleteKey: "id" },
  { name: "tile_edges", deleteKey: "id" },
  { name: "units", deleteKey: "id" },
  { name: "active_battles", deleteKey: "id" },
  { name: "diplomatic_mail", deleteKey: "id" },
  { name: "military_access", deleteKey: "id" },
  { name: "channel_messages", deleteKey: "id" },
  { name: "stat_import_audit_logs", deleteKey: "id" },
  { name: "puppet_relations", deleteKey: "id" }
] as const;

const supabaseDeleteOrder = [
  "active_battles",
  "units",
  "tile_edges",
  "tiles",
  "military_access",
  "diplomatic_mail",
  "channel_messages",
  "stat_import_audit_logs",
  "puppet_relations",
  "nation_stats",
  "nations",
  "profiles"
] as const;

const supabaseInsertOrder = [
  "profiles",
  "nations",
  "nation_stats",
  "tiles",
  "tile_edges",
  "units",
  "active_battles",
  "diplomatic_mail",
  "military_access",
  "channel_messages",
  "stat_import_audit_logs",
  "puppet_relations"
] as const;

function todayFileName() {
  return `rts-command-save-${new Date().toISOString().slice(0, 10)}.json`;
}

async function persistBackupDocument(backup: unknown, reason: string) {
  if (!mongoConfigured()) {
    console.warn(`[persistence:rts-backup] MongoDB is not configured; skipped backup reason=${reason}`);
    return;
  }
  const db = await mongoDb();
  await db.collection("rts_state_backups").insertOne({
    createdAt: new Date(),
    reason,
    backup: cloneRtsData(backup)
  });
}

async function exportSupabaseState() {
  const state: Record<string, unknown[]> = {};
  for (const table of supabaseTables) {
    const { data, error } = await supabaseAdmin.from(table.name).select("*");
    if (error) {
      if (table.name === "puppet_relations" && /does not exist|schema cache/i.test(error.message)) {
        state[table.name] = [];
        continue;
      }
      throw new Error(`Could not export ${table.name}: ${error.message}`);
    }
    state[table.name] = data ?? [];
  }
  return {
    saveVersion: RTS_SAVE_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion: process.env.NEXT_PUBLIC_APP_VERSION,
    storageMode: "supabase",
    state
  };
}

function normalizeSupabaseBackup(input: unknown) {
  const payload = input && typeof input === "object" && "state" in input ? (input as { state?: unknown }).state : input;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Uploaded RTS data must contain a Supabase state object.");
  }
  const state = payload as Record<string, unknown>;
  const normalized: Record<string, Record<string, unknown>[]> = {};
  for (const table of supabaseTables) {
    const rows = state[table.name];
    normalized[table.name] = Array.isArray(rows) ? cloneRtsData(rows as Record<string, unknown>[]) : [];
  }
  if (!normalized.nations.length) throw new Error("Uploaded RTS data is missing nations.");
  if (!normalized.nation_stats.length) throw new Error("Uploaded RTS data is missing nation_stats.");
  const errors: string[] = [];
  const uniqueIds = (tableName: string, key: string) => {
    const seen = new Set<string>();
    for (const [index, row] of normalized[tableName].entries()) {
      const id = row[key];
      if (typeof id !== "string" || !id.trim()) {
        errors.push(`${tableName}[${index}] is missing ${key}.`);
        continue;
      }
      if (seen.has(id)) errors.push(`${tableName} contains duplicate ${key} "${id}".`);
      seen.add(id);
    }
    return seen;
  };
  const profileIds = uniqueIds("profiles", "id");
  const nationIds = uniqueIds("nations", "id");
  const statNationIds = uniqueIds("nation_stats", "nation_id");
  const tileIds = uniqueIds("tiles", "id");
  const unitIds = uniqueIds("units", "id");
  for (const nation of normalized.nations) {
    const playerId = nation.player_profile_id;
    if (playerId !== null && typeof playerId !== "undefined" && (typeof playerId !== "string" || !profileIds.has(playerId))) {
      errors.push(`nation "${nation.id}" references missing player profile "${String(playerId)}".`);
    }
  }
  for (const nationId of nationIds) {
    if (!statNationIds.has(nationId)) errors.push(`nation "${nationId}" has no nation_stats row.`);
  }
  for (const tile of normalized.tiles) {
    const ownerId = tile.owner_nation_id;
    if (ownerId !== null && typeof ownerId !== "undefined" && (typeof ownerId !== "string" || !nationIds.has(ownerId))) {
      errors.push(`tile "${tile.id}" references missing owner nation "${String(ownerId)}".`);
    }
  }
  for (const edge of normalized.tile_edges) {
    for (const key of ["tile_a_id", "tile_b_id"]) {
      const tileId = edge[key];
      if (typeof tileId !== "string" || !tileIds.has(tileId)) errors.push(`tile_edges "${edge.id}" references missing ${key} "${String(tileId)}".`);
    }
  }
  for (const unit of normalized.units) {
    if (typeof unit.nation_id !== "string" || !nationIds.has(unit.nation_id)) errors.push(`unit "${unit.id}" references missing nation "${String(unit.nation_id)}".`);
    const tileId = unit.tile_id;
    if (typeof tileId === "string" && tileId && tileId !== "unplaced" && unit.unit_role !== "ship" && !tileIds.has(tileId)) {
      errors.push(`unit "${unit.id}" references missing tile "${tileId}".`);
    }
  }
  for (const battle of normalized.active_battles) {
    if (typeof battle.tile_id === "string" && battle.tile_id && !tileIds.has(battle.tile_id)) errors.push(`battle "${battle.id}" references missing tile "${battle.tile_id}".`);
    for (const key of ["attacker_unit_id", "defender_unit_id"]) {
      const unitId = battle[key];
      if (typeof unitId !== "string" || !unitIds.has(unitId)) errors.push(`battle "${battle.id}" references missing ${key} "${String(unitId)}".`);
    }
  }
  if (errors.length) throw new Error(`RTS data validation failed: ${errors.slice(0, 8).join(" ")}${errors.length > 8 ? ` (${errors.length - 8} more)` : ""}`);
  return normalized;
}

async function replaceSupabaseState(state: Record<string, Record<string, unknown>[]>) {
  for (const tableName of supabaseDeleteOrder) {
    const table = supabaseTables.find((item) => item.name === tableName);
    if (!table) continue;
    const { error } = await supabaseAdmin.from(table.name).delete().neq(table.deleteKey, "__rts_never_match__");
    if (error) throw new Error(`Could not clear ${table.name}: ${error.message}`);
  }
  for (const tableName of supabaseInsertOrder) {
    const rows = state[tableName] ?? [];
    if (!rows.length) continue;
    const { error } = await supabaseAdmin.from(tableName).insert(rows);
    if (error) throw new Error(`Could not restore ${tableName}: ${error.message}`);
  }
}

export async function GET(request: NextRequest) {
  try {
    await adminFromRequest(request);
    let backup: unknown;
    if (demoModeEnabled) {
      await flushDemoStorePersistence("admin-download-flush");
      backup = createRtsSaveFile(demoStoreSnapshot());
    } else {
      backup = await exportSupabaseState();
    }
    return new Response(JSON.stringify(backup, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${todayFileName()}"`,
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const body = await request.json().catch(() => ({}));
    const action = typeof body.action === "string" ? body.action : "";

    if (action === "save") {
      if (demoModeEnabled) {
        await flushDemoStorePersistence("admin-save-flush");
        await saveDemoStoreSnapshot(demoStoreSnapshot(), "admin-save");
      } else {
        await persistBackupDocument(await exportSupabaseState(), "admin-save");
      }
      return Response.json({ ok: true, message: "RTS data saved." });
    }

    if (action === "import") {
      if (demoModeEnabled) {
        const state = normalizeAndValidateDemoSnapshot(body.backup ?? body.state ?? body);
        await persistBackupDocument(createRtsSaveFile(demoStoreSnapshot()), "pre-import-demo");
        await saveDemoStoreSnapshot(state, "admin-import");
        replaceDemoStoreSnapshot(state);
      } else {
        const state = normalizeSupabaseBackup(body.backup ?? body.state ?? body);
        const before = await exportSupabaseState();
        await persistBackupDocument(before, "pre-import-supabase");
        try {
          await replaceSupabaseState(state);
          await persistBackupDocument({ saveVersion: RTS_SAVE_VERSION, exportedAt: new Date().toISOString(), storageMode: "supabase", state }, "admin-import-supabase");
        } catch (error) {
          console.error("[persistence:rts-import] Supabase import failed after validation; attempting backup restore", error);
          await replaceSupabaseState(normalizeSupabaseBackup(before));
          throw error;
        }
      }
      return Response.json({ ok: true, message: "RTS data restored." });
    }

    return Response.json({ error: "Unknown RTS data action." }, { status: 400 });
  } catch (error) {
    return errorResponse(error);
  }
}
