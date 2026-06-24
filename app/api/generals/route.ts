import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { supabaseAdmin } from "@/lib/supabase-server";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { GENERAL_MAX_ASSIGNED_DIVISIONS, cleanGeneralTemplate, parseGeneralState, writeGeneralState } from "@/lib/generals";

const bonusSchema = z.object({
  id: z.string().optional(),
  type: z.enum(["speed_kph", "view_range_pixels", "fuel_consumption", "production_price", "ship_hp", "ship_damage"]),
  target: z.enum(["ground_all", "ships_all", "specific_model"]).default("ground_all"),
  value: z.number(),
  modelName: z.string().optional().nullable(),
  resource: z.string().optional().nullable()
});

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("grant-template"),
    nation_id: z.string().min(1),
    template: z.object({
      id: z.string().optional(),
      name: z.string().min(1).max(120),
      description: z.string().max(2000).optional().default(""),
      cost_currency: z.number().min(0).default(0),
      max_divisions: z.number().int().min(1).max(GENERAL_MAX_ASSIGNED_DIVISIONS).default(GENERAL_MAX_ASSIGNED_DIVISIONS),
      bonuses: z.array(bonusSchema).default([])
    })
  }),
  z.object({ action: z.literal("hire"), nation_id: z.string().min(1).optional(), template_id: z.string().min(1) }),
  z.object({ action: z.literal("update-general"), nation_id: z.string().min(1).optional(), general_id: z.string().min(1), name: z.string().max(120).optional(), portrait_url: z.string().max(1_000_000).optional() }),
  z.object({ action: z.literal("assign"), nation_id: z.string().min(1).optional(), general_id: z.string().min(1), unit_id: z.string().min(1) }),
  z.object({ action: z.literal("unassign"), nation_id: z.string().min(1).optional(), general_id: z.string().min(1), unit_id: z.string().min(1) })
]);

function targetNationIdFor(profile: { role: string; nation_id?: string | null }, requested?: string | null) {
  const nationId = profile.role === "admin" ? requested ?? profile.nation_id : profile.nation_id;
  if (!nationId) throw new Error("Nation account required.");
  if (nationId === BLANK_TILE_FACTION_ID) throw new Error("Blank Tile Nation cannot use generals.");
  return nationId;
}

function currencyValue(stats: Record<string, unknown>) {
  return Number(stats.currency ?? stats.money ?? 0);
}

function setCurrency(stats: Record<string, unknown>, value: number) {
  stats.currency = value;
  stats.money = value;
}

async function loadStoredRaw(nationId: string) {
  const { data, error } = await supabaseAdmin.from("nation_stats").select("*").eq("nation_id", nationId).maybeSingle();
  if (error) throw error;
  return (data ?? { nation_id: nationId, raw_private_json: {} }) as Record<string, unknown>;
}

async function saveStoredRaw(nationId: string, row: Record<string, unknown>) {
  const { error } = await supabaseAdmin.from("nation_stats").upsert({
    ...row,
    nation_id: nationId
  }, { onConflict: "nation_id" });
  if (error) throw error;
}

async function assertStoredUnitOwned(nationId: string, unitId: string) {
  const { data, error } = await supabaseAdmin.from("units").select("id, nation_id, kind, vehicle_composition").eq("id", unitId).maybeSingle();
  if (error) throw error;
  if (!data || data.nation_id !== nationId) throw new Error("You can only assign your own divisions.");
  return data;
}

function unitSummary(unit: Record<string, unknown>) {
  const composition = (unit.vehicle_composition && typeof unit.vehicle_composition === "object" ? unit.vehicle_composition : {}) as Record<string, number>;
  const total = Object.values(composition).reduce((sum, count) => sum + Number(count), 0);
  return { id: String(unit.id), kind: String(unit.kind ?? "Division"), total, vehicle_composition: composition };
}

function demoGeneralUnits(nationId: string) {
  const store = demoStore();
  return store.units.filter((unit) => unit.nation_id === nationId && unit.unit_role !== "ship").map((unit) => unitSummary(unit as unknown as Record<string, unknown>));
}

async function storedGeneralUnits(nationId: string) {
  const { data, error } = await supabaseAdmin.from("units").select("id, kind, vehicle_composition, unit_role").eq("nation_id", nationId);
  if (error) throw error;
  return (data ?? []).filter((unit) => unit.unit_role !== "ship").map((unit) => unitSummary(unit as Record<string, unknown>));
}

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const nationId = targetNationIdFor(profile, request.nextUrl.searchParams.get("nation_id"));
    if (demoModeEnabled) {
      const store = demoStore();
      const raw = store.stats[nationId] as Record<string, unknown> | undefined;
      if (!raw) throw new Error("Nation stats not found.");
      const state = parseGeneralState(raw);
      return Response.json({ nation_id: nationId, ...state, units: demoGeneralUnits(nationId), currency: currencyValue(raw) });
    }
    const row = await loadStoredRaw(nationId);
    const state = parseGeneralState(row.raw_private_json);
    return Response.json({ nation_id: nationId, ...state, units: await storedGeneralUnits(nationId), currency: currencyValue(row) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const payload = actionSchema.parse(await request.json());
    if (payload.action === "grant-template") await adminFromRequest(request);
    const nationId = targetNationIdFor(profile, "nation_id" in payload ? payload.nation_id : undefined);

    if (demoModeEnabled) {
      const store = demoStore();
      const raw = store.stats[nationId] as Record<string, unknown> | undefined;
      if (!raw) throw new Error("Nation stats not found.");
      const state = parseGeneralState(raw);
      if (payload.action === "grant-template") {
        const template = cleanGeneralTemplate({ ...payload.template, id: payload.template.id ?? crypto.randomUUID() });
        if (!template) throw new Error("General template is invalid.");
        state.templates = [...state.templates.filter((item) => item.id !== template.id), template];
      }
      if (payload.action === "hire") {
        const template = state.templates.find((item) => item.id === payload.template_id);
        if (!template) throw new Error("General template not found.");
        const cost = Number(template.cost_currency ?? 0);
        const available = currencyValue(raw);
        if (available < cost) throw new Error(`Not enough Currency. Required ${cost}.`);
        setCurrency(raw, available - cost);
        state.generals.push({ id: crypto.randomUUID(), template_id: template.id, template_name: template.name, name: template.name, portrait_url: "", assigned_unit_ids: [] });
      }
      if (payload.action === "update-general") {
        const general = state.generals.find((item) => item.id === payload.general_id);
        if (!general) throw new Error("General not found.");
        if (payload.name !== undefined) general.name = payload.name.trim().slice(0, 120) || general.template_name;
        if (payload.portrait_url !== undefined) general.portrait_url = payload.portrait_url.trim().slice(0, 1_000_000);
      }
      if (payload.action === "assign") {
        const unit = store.units.find((item) => item.id === payload.unit_id && item.nation_id === nationId);
        if (!unit) throw new Error("You can only assign your own divisions.");
        const general = state.generals.find((item) => item.id === payload.general_id);
        const template = state.templates.find((item) => item.id === general?.template_id);
        if (!general || !template) throw new Error("General not found.");
        if (!general.assigned_unit_ids.includes(payload.unit_id) && general.assigned_unit_ids.length >= template.max_divisions) throw new Error("This general already has 32 divisions assigned.");
        for (const item of state.generals) item.assigned_unit_ids = item.assigned_unit_ids.filter((id) => id !== payload.unit_id);
        general.assigned_unit_ids = Array.from(new Set([...general.assigned_unit_ids, payload.unit_id])).slice(0, template.max_divisions);
      }
      if (payload.action === "unassign") {
        const general = state.generals.find((item) => item.id === payload.general_id);
        if (!general) throw new Error("General not found.");
        general.assigned_unit_ids = general.assigned_unit_ids.filter((id) => id !== payload.unit_id);
      }
      writeGeneralState(raw, state);
      return Response.json({ nation_id: nationId, ...state, units: demoGeneralUnits(nationId), currency: currencyValue(raw) });
    }

    const row = await loadStoredRaw(nationId);
    const raw = (row.raw_private_json ?? {}) as Record<string, unknown>;
    const state = parseGeneralState(raw);
    if (payload.action === "grant-template") {
      const template = cleanGeneralTemplate({ ...payload.template, id: payload.template.id ?? crypto.randomUUID() });
      if (!template) throw new Error("General template is invalid.");
      state.templates = [...state.templates.filter((item) => item.id !== template.id), template];
    }
    if (payload.action === "hire") {
      const template = state.templates.find((item) => item.id === payload.template_id);
      if (!template) throw new Error("General template not found.");
      const cost = Number(template.cost_currency ?? 0);
      const available = currencyValue(row);
      if (available < cost) throw new Error(`Not enough Currency. Required ${cost}.`);
      setCurrency(row, available - cost);
      state.generals.push({ id: crypto.randomUUID(), template_id: template.id, template_name: template.name, name: template.name, portrait_url: "", assigned_unit_ids: [] });
    }
    if (payload.action === "update-general") {
      const general = state.generals.find((item) => item.id === payload.general_id);
      if (!general) throw new Error("General not found.");
      if (payload.name !== undefined) general.name = payload.name.trim().slice(0, 120) || general.template_name;
      if (payload.portrait_url !== undefined) general.portrait_url = payload.portrait_url.trim().slice(0, 1_000_000);
    }
    if (payload.action === "assign") {
      await assertStoredUnitOwned(nationId, payload.unit_id);
      const general = state.generals.find((item) => item.id === payload.general_id);
      const template = state.templates.find((item) => item.id === general?.template_id);
      if (!general || !template) throw new Error("General not found.");
      if (!general.assigned_unit_ids.includes(payload.unit_id) && general.assigned_unit_ids.length >= template.max_divisions) throw new Error("This general already has 32 divisions assigned.");
      for (const item of state.generals) item.assigned_unit_ids = item.assigned_unit_ids.filter((id) => id !== payload.unit_id);
      general.assigned_unit_ids = Array.from(new Set([...general.assigned_unit_ids, payload.unit_id])).slice(0, template.max_divisions);
    }
    if (payload.action === "unassign") {
      const general = state.generals.find((item) => item.id === payload.general_id);
      if (!general) throw new Error("General not found.");
      general.assigned_unit_ids = general.assigned_unit_ids.filter((id) => id !== payload.unit_id);
    }
    row.raw_private_json = writeGeneralState(raw, state);
    await saveStoredRaw(nationId, row);
    return Response.json({ nation_id: nationId, ...state, units: await storedGeneralUnits(nationId), currency: currencyValue(row) });
  } catch (error) {
    return errorResponse(error);
  }
}
