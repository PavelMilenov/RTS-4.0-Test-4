import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-server";
import { demoModeEnabled, demoStore, demoStatsForNation, demoTechTrees } from "@/lib/demo";
import { notifyAdminIdeologyBonusNeeded } from "@/lib/admin-notifications";
import { cleanResourceBonus, emptyCapitalBonusSets, parseCapitalBonusSets } from "@/lib/resource-bonuses";

const statsSchema = z.object({
  nation_id: z.string().min(1),
  fuel: z.number().min(0).default(0),
  manpower: z.number().min(0).default(0),
  industry: z.number().min(0).default(0),
  money: z.number().min(0).default(0),
  bp: z.number().min(0).default(0),
  rp: z.number().min(0).default(0),
  gold: z.number().min(0).default(0),
  currency: z.number().min(0).default(0),
  morale: z.number().default(0),
  tungsten: z.number().min(0).optional(),
  uranium: z.number().min(0).optional(),
  raw_private_json: z.record(z.unknown()).default({})
});

const ideologyChangeSchema = z.object({
  action: z.literal("change-ideology"),
  nation_id: z.string().min(1),
  ideology: z.string().min(1),
  no_penalty: z.boolean().default(false)
});

const resourceKeys = ["bp", "rp", "gold", "fuel", "currency", "tungsten", "uranium"] as const;
const resourceKeySet = new Set<string>(resourceKeys);

function cardCosts(card: { cost_bp?: number; cost_rp?: number; cost_gold?: number; cost_fuel?: number; costs?: Record<string, unknown> }) {
  const merged: Record<string, number> = {
    bp: Number(card.cost_bp ?? 0),
    rp: Number(card.cost_rp ?? 0),
    gold: Number(card.cost_gold ?? 0),
    fuel: Number(card.cost_fuel ?? 0),
    ...Object.fromEntries(Object.entries(card.costs ?? {}).map(([key, value]) => [key, Number(value ?? 0)]))
  };
  return Object.fromEntries(Object.entries(merged).filter(([key, value]) => resourceKeySet.has(key) && Number(value) > 0));
}

function addRefund(stats: Record<string, unknown>, refund: Record<string, number>) {
  for (const [resource, amount] of Object.entries(refund)) {
    stats[resource] = Number(stats[resource] ?? 0) + amount;
    if (resource === "currency") stats.money = Number(stats.money ?? 0) + amount;
  }
}

function normalizedCapitalBonusSignature(raw: Record<string, unknown>) {
  return JSON.stringify(parseCapitalBonusSets(raw));
}

function notifyCapitalBonusAssignedDemo(nationId: string) {
  const store = demoStore();
  const nation = store.nations.find((item) => item.id === nationId);
  store.diplomaticMail.unshift({
    id: crypto.randomUUID(),
    from_nation_id: nationId,
    to_nation_id: nationId,
    subject: "Capital construction complete!",
    body: "Capital construction complete! Admin has assigned or updated your Capital bonus.",
    request_type: "general",
    status: "accepted",
    created_at: new Date().toISOString(),
    responded_at: new Date().toISOString()
  });
  store.messages.unshift({
    id: crypto.randomUUID(),
    channel: "global_events",
    body: `${nation?.name ?? nationId} Capital bonus updated.`,
    created_at: new Date().toISOString(),
    profile_id: null,
    nation_id: nationId
  });
}

async function notifyCapitalBonusAssignedStored(nationId: string) {
  const { error } = await supabaseAdmin.from("diplomatic_mail").insert({
    from_nation_id: nationId,
    to_nation_id: nationId,
    subject: "Capital construction complete!",
    body: "Capital construction complete! Admin has assigned or updated your Capital bonus.",
    request_type: "general",
    status: "accepted",
    created_at: new Date().toISOString(),
    responded_at: new Date().toISOString()
  });
  if (error) throw error;
}

export async function GET(request: NextRequest) {
  try {
    await adminFromRequest(request);
    if (demoModeEnabled) return Response.json(demoStore().nations.map((nation) => ({ ...demoStatsForNation(nation.id), nations: { name: nation.name } })));
    const { data, error } = await supabaseAdmin.from("nation_stats").select("*, nations(name)");
    if (error) throw error;
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const body = await request.json();
    if (body?.action === "change-ideology") {
      const payload = ideologyChangeSchema.parse(body);
      const tree = demoTechTrees.find((item) =>
        item.id === payload.ideology ||
        item.ideology === payload.ideology ||
        item.name.toLowerCase() === payload.ideology.toLowerCase()
      );
      if (!tree) throw new Error("Invalid ideology value.");
      if (demoModeEnabled) {
        const store = demoStore();
        const current = (store.stats[payload.nation_id] ?? demoStatsForNation(payload.nation_id)) as Record<string, unknown>;
        const currentRaw = ((current.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
        const spentLedger = ((currentRaw.researched_tech_costs as Record<string, Record<string, number>> | undefined) ?? {}) as Record<string, Record<string, number>>;
        const researched = store.researched[payload.nation_id] ?? [];
        const rate = payload.no_penalty ? 1 : 0.5;
        const refund: Record<string, number> = {};
        for (const cardId of researched) {
          const card = store.techCards.find((item) => item.id === cardId);
          const costs = spentLedger[cardId] ?? (card ? cardCosts(card) : {});
          for (const [resource, cost] of Object.entries(costs)) {
            refund[resource] = Number(refund[resource] ?? 0) + Number(cost) * rate;
          }
        }
        const raw = {
          ...currentRaw,
          ideology: tree.ideology,
          ideology_bonus: {},
          capital_bonuses: emptyCapitalBonusSets(),
          researched_tech_costs: {}
        };
        addRefund(current, refund);
        current.ideology = tree.ideology;
        current.raw_private_json = raw;
        current.updated_at = new Date().toISOString();
        current.imported = true;
        store.stats[payload.nation_id] = current as (typeof store.stats)[string];
        store.researched[payload.nation_id] = [];
        const nation = store.nations.find((item) => item.id === payload.nation_id);
        await notifyAdminIdeologyBonusNeeded(payload.nation_id, nation?.name ?? payload.nation_id, "changed ideology and needs their Ideology Bonus reassigned.");
        return Response.json({ stats: current, ideology: tree.ideology, researched_reset: researched.length, refund });
      }
      const { data: current, error: fetchError } = await supabaseAdmin.from("nation_stats").select("*").eq("nation_id", payload.nation_id).maybeSingle();
      if (fetchError) throw fetchError;
      const raw = {
        ...((current?.raw_private_json as Record<string, unknown> | undefined) ?? {}),
        ideology: tree.ideology,
        ideology_bonus: {},
        capital_bonuses: emptyCapitalBonusSets()
      };
      const { data, error } = await supabaseAdmin
        .from("nation_stats")
        .upsert({ ...(current ?? {}), nation_id: payload.nation_id, raw_private_json: raw, updated_at: new Date().toISOString() })
        .select()
        .single();
      if (error) throw error;
      const { data: nation } = await supabaseAdmin.from("nations").select("name").eq("id", payload.nation_id).maybeSingle();
      await notifyAdminIdeologyBonusNeeded(payload.nation_id, nation?.name ?? payload.nation_id, "changed ideology and needs their Ideology Bonus reassigned.");
      return Response.json({ stats: data, ideology: tree.ideology, researched_reset: 0, refund: {} });
    }
    const payload = statsSchema.parse(body);
    if (demoModeEnabled) {
      const store = demoStore();
      const current = (store.stats[payload.nation_id] ?? demoStatsForNation(payload.nation_id)) as Record<string, unknown>;
      const previousRaw = ((current.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
      const previousBonusSignature = normalizedCapitalBonusSignature(previousRaw);
      const incomingRaw: Record<string, unknown> = {
        ...payload.raw_private_json,
        capital_bonuses: parseCapitalBonusSets(payload.raw_private_json),
        ideology_bonus: cleanResourceBonus(parseCapitalBonusSets(payload.raw_private_json)[1])
      };
      const raw = {
        ...previousRaw,
        ...incomingRaw,
        tungsten: payload.tungsten ?? incomingRaw.tungsten ?? current.tungsten ?? 0,
        uranium: payload.uranium ?? incomingRaw.uranium ?? current.uranium ?? 0
      };
      (store.stats as Record<string, Record<string, unknown>>)[payload.nation_id] = {
        ...current,
        ...payload,
        raw_private_json: raw,
        tungsten: Number(payload.tungsten ?? raw.tungsten ?? current.tungsten ?? 0),
        uranium: Number(payload.uranium ?? raw.uranium ?? current.uranium ?? 0),
        updated_at: new Date().toISOString(),
        imported: true
      };
      if (previousBonusSignature !== normalizedCapitalBonusSignature(raw)) notifyCapitalBonusAssignedDemo(payload.nation_id);
      return Response.json(store.stats[payload.nation_id]);
    }
    const { tungsten, uranium, ...dbPayload } = payload;
    const currentForCompare = await supabaseAdmin.from("nation_stats").select("raw_private_json").eq("nation_id", payload.nation_id).maybeSingle();
    const previousRaw = (currentForCompare.data?.raw_private_json ?? {}) as Record<string, unknown>;
    const previousBonusSignature = normalizedCapitalBonusSignature(previousRaw);
    const parsedCapitalBonuses = parseCapitalBonusSets(payload.raw_private_json);
    const raw_private_json = {
      ...payload.raw_private_json,
      capital_bonuses: parsedCapitalBonuses,
      ideology_bonus: cleanResourceBonus(parsedCapitalBonuses[1]),
      tungsten: tungsten ?? payload.raw_private_json.tungsten ?? 0,
      uranium: uranium ?? payload.raw_private_json.uranium ?? 0
    };
    const { data, error } = await supabaseAdmin
      .from("nation_stats")
      .upsert({ ...dbPayload, raw_private_json })
      .select()
      .single();
    if (error) throw error;
    if (previousBonusSignature !== normalizedCapitalBonusSignature(raw_private_json)) await notifyCapitalBonusAssignedStored(payload.nation_id);
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}
