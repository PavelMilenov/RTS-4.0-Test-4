import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { formatRtsStats } from "@/lib/stats-format";
import { supabaseAdmin } from "@/lib/supabase-server";

const importSchema = z.object({
  nation_id: z.string(),
  values: z.record(z.unknown()),
  warnings: z.array(z.string()).default([])
});

const knownFields = [
  "bp",
  "rp",
  "gold",
  "fuel",
  "tungsten",
  "uranium",
  "currency",
  "morale",
  "tile_count",
  "cities",
  "capitals",
  "warehouses",
  "fortifications",
  "researched_tech",
  "vehicle_inventory",
  "unit_inventory",
  "hidden_artillery",
  "hidden_superweapons",
  "admin_private_notes"
];

export async function GET(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const nationId = request.nextUrl.searchParams.get("nation_id");
    const format = request.nextUrl.searchParams.get("format");
    if (demoModeEnabled && nationId && format === "rts") {
      const store = demoStore();
      const nation = store.nations.find((item) => item.id === nationId);
      return new Response(formatRtsStats(store.stats[nationId] ?? {}, nation?.name), {
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }
    if (demoModeEnabled) return Response.json(demoStore().auditLogs);
    const { data, error } = await supabaseAdmin
      .from("stat_import_audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return Response.json(Array.isArray(data) ? data : []);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await adminFromRequest(request);
    const payload = importSchema.parse(await request.json());
    const warnings = [
      ...payload.warnings,
      ...Object.keys(payload.values).filter((key) => !knownFields.includes(key)).map((key) => `Unknown field: ${key}`)
    ];

    if (demoModeEnabled) {
      const store = demoStore();
      const before = store.stats[payload.nation_id] ?? {};
      const after = {
        ...before,
        ...payload.values,
        imported: true,
        updated_at: new Date().toISOString()
      };
      store.stats[payload.nation_id] = after as (typeof store.stats)[string];
      const log = {
        id: crypto.randomUUID(),
        admin_profile_id: admin.id,
        nation_id: payload.nation_id,
        before_summary: before,
        after_summary: after,
        warnings,
        created_at: new Date().toISOString()
      };
      store.auditLogs.unshift(log);
      return Response.json({ stats: after, audit: log });
    }

    const before = await supabaseAdmin.from("nation_stats").select("*").eq("nation_id", payload.nation_id).maybeSingle();
    const { data, error } = await supabaseAdmin
      .from("nation_stats")
      .upsert({
        nation_id: payload.nation_id,
        fuel: Number(payload.values.fuel ?? 0),
        bp: Number(payload.values.bp ?? 0),
        rp: Number(payload.values.rp ?? 0),
        gold: Number(payload.values.gold ?? 0),
        tungsten: Number(payload.values.tungsten ?? 0),
        uranium: Number(payload.values.uranium ?? 0),
        money: Number(payload.values.currency ?? payload.values.money ?? 0),
        morale: Number(payload.values.morale ?? 0),
        raw_private_json: payload.values
      })
      .select()
      .single();
    if (error) throw error;
    await supabaseAdmin.from("stat_import_audit_logs").insert({
      admin_profile_id: admin.id,
      nation_id: payload.nation_id,
      before_summary: before.data ?? {},
      after_summary: data,
      warnings
    });
    return Response.json({ stats: data });
  } catch (error) {
    return errorResponse(error);
  }
}
