import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { defaultTechEras, defaultUnitEras, demoModeEnabled, demoStore, demoTechTrees, treeForNation } from "@/lib/demo";
import { cleanGeneralTemplate, parseGeneralState, writeGeneralState } from "@/lib/generals";

const techSections = ["Autocannons", "Light Cannons", "Medium Cannons", "Heavy Cannons", "Howitzers", "Special techs", "Doctrines"] as const;
const unitSections = ["Light Classes", "Medium Classes", "Heavy Classes", "Superheavy Classes", "Utility Vehicles", "Towed/Infantry guns/artillery"] as const;

const resourceKeys = ["bp", "rp", "gold", "fuel", "currency", "tungsten", "uranium"] as const;
const resourceKeySet = new Set<string>(resourceKeys);

function approvedVehicleModelNamesFromStats(statsRows: Record<string, unknown>[]) {
  const names = new Set<string>();
  for (const stats of statsRows) {
    const raw = ((stats.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
    const models = {
      ...(((raw.tank_models ?? raw.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {}),
      ...(((stats.tank_models ?? stats.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {})
    };
    for (const name of Object.keys(models)) names.add(name);
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

const cardSchema = z.object({
  id: z.string().optional().transform((value) => value?.trim() || undefined),
  tree_id: z.string(),
  era: z.string().min(1),
  category: z.enum(techSections),
  name: z.string().min(1).max(180),
  preset: z.string().default("tech"),
  tier: z.string().optional().nullable(),
  cost_bp: z.number().min(0).default(0),
  cost_rp: z.number().min(0).default(0),
  cost_gold: z.number().min(0).default(0),
  cost_fuel: z.number().min(0).default(0),
  costs: z.record(z.number().min(0)).default({}),
  origin_country: z.string().nullable().optional(),
  fictional_inspiration: z.string().nullable().optional(),
  special_features: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  penetration: z.string().nullable().optional(),
  stats: z.record(z.unknown()).default({}),
  prerequisites: z.array(z.string()).default([]),
  x: z.number().optional(),
  y: z.number().optional(),
  reviewed: z.boolean().optional(),
  unclear: z.boolean().optional(),
  reference_image: z.string().nullable().optional()
});

const unitSchema = z.object({
  id: z.string().optional().transform((value) => value?.trim() || undefined),
  tree_id: z.string(),
  era: z.string().min(1),
  section: z.enum(unitSections),
  name: z.string().min(1).max(180),
  origin_country: z.string().nullable().optional(),
  description: z.string().min(1),
  extra_info: z.string().nullable().optional(),
  tier: z.string().optional().nullable(),
  required_tech_ids: z.array(z.string()).max(10).default([]),
  x: z.number().optional()
});

function cardCosts(card: { cost_bp?: number; cost_rp?: number; cost_gold?: number; cost_fuel?: number; costs?: Record<string, number> }) {
  const merged: Record<string, number> = {
    bp: Number(card.cost_bp ?? 0),
    rp: Number(card.cost_rp ?? 0),
    gold: Number(card.cost_gold ?? 0),
    fuel: Number(card.cost_fuel ?? 0),
    ...(card.costs ?? {})
  };
  return Object.fromEntries(Object.entries(merged).filter(([key, value]) => resourceKeySet.has(key) && Number(value) > 0));
}

function tierNumber(value: unknown) {
  const match = String(value ?? "").match(/\d+/);
  return match ? Number(match[0]) : 1;
}

function lowerTierRequirements(card: { id: string; tree_id: string; era: string; category: string; tier?: string | null; stats?: Record<string, unknown> }, cards: Array<{ id: string; tree_id: string; era: string; category: string; tier?: string | null; stats?: Record<string, unknown> }>) {
  const tier = tierNumber(card.tier ?? card.stats?.tier);
  if (tier <= 1) return [];
  return cards.filter((item) =>
    item.id !== card.id &&
    item.tree_id === card.tree_id &&
    item.era === card.era &&
    item.category === card.category &&
    tierNumber(item.tier ?? item.stats?.tier) < tier
  );
}

function applyCardCosts(card: ReturnType<typeof cardSchema.parse>) {
  const costs = cardCosts(card);
  return {
    ...card,
    costs,
    cost_bp: Number(costs.bp ?? 0),
    cost_rp: Number(costs.rp ?? 0),
    cost_gold: Number(costs.gold ?? 0),
    cost_fuel: Number(costs.fuel ?? 0)
  };
}

function defaultTechX(cards: Array<{ id: string; tree_id: string; era: string; category: string; x?: number }>, card: { id?: string; tree_id: string; era: string; category: string; x?: number }) {
  if (Number.isFinite(Number(card.x))) return Number(card.x);
  const row = cards.filter((item) =>
    item.id !== card.id &&
    item.tree_id === card.tree_id &&
    item.era === card.era &&
    item.category === card.category
  );
  const maxX = row.reduce((max, item, index) => Math.max(max, Number.isFinite(Number(item.x)) ? Number(item.x) : index * 236), -236);
  return maxX + 236;
}

function uniqueById<T extends { id?: string | null }>(items: T[]) {
  const seen = new Set<string>();
  return items.filter((item, index) => {
    const key = item.id || `missing-id-${index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (demoModeEnabled) {
      const store = demoStore();
      const assignedTree = treeForNation(profile.nation_id);
      return Response.json({
        trees: uniqueById(demoTechTrees),
        eras: uniqueById(store.techEras),
        unit_eras: uniqueById(store.unitEras),
        sections: techSections,
        unit_sections: unitSections,
        resourceKeys,
        cards: uniqueById(store.techCards),
        units: uniqueById(store.unitClasses),
        approved_vehicle_models: approvedVehicleModelNamesFromStats(Object.values(store.stats) as Record<string, unknown>[]),
        assigned_tree_id: assignedTree.id,
        researched: profile.nation_id ? store.researched[profile.nation_id] ?? [] : [],
        unlocked_units: profile.nation_id ? store.unlockedUnits[profile.nation_id] ?? [] : [],
        reviewedTrees: store.reviewedTrees
      });
    }
    return Response.json({ trees: [], eras: [], unit_eras: [], sections: techSections, unit_sections: unitSections, resourceKeys, cards: [], units: [], approved_vehicle_models: [], assigned_tree_id: null, researched: [], unlocked_units: [] });
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const payload = await request.json();

    if (payload.action === "research") {
      if (!profile.nation_id) throw new Error("Only nation players can research.");
      if (demoModeEnabled) {
        const assignedTree = treeForNation(profile.nation_id);
        const store = demoStore();
        const card = store.techCards.find((item) => item.id === payload.cardId);
        if (!card) throw new Error("Tech card not found.");
        if (card.tree_id !== assignedTree.id) throw new Error("Players can only research their assigned ideology tech tree.");
        const current = store.researched[profile.nation_id] ?? [];
        if (current.includes(card.id)) return Response.json({ researched: current });
        const missingLowerTier = lowerTierRequirements(card, store.techCards).find((item) => !current.includes(item.id));
        if (missingLowerTier) throw new Error("Research previous tier techs first.");
        const stats = store.stats[profile.nation_id];
        if (!stats) throw new Error("Nation stats not found.");
        const costs = cardCosts(card);
        for (const [resource, cost] of Object.entries(costs)) {
          const balance = Number((stats as Record<string, unknown>)[resource] ?? 0);
          if (balance < Number(cost)) throw new Error(`Insufficient ${resource.toUpperCase()}. Need ${cost}, have ${balance}.`);
        }
        for (const [resource, cost] of Object.entries(costs)) {
          (stats as unknown as Record<string, number>)[resource] = Number((stats as Record<string, unknown>)[resource] ?? 0) - Number(cost);
        }
        const raw = ((stats as Record<string, unknown>).raw_private_json as Record<string, unknown> | undefined) ?? {};
        const generalTemplate = cleanGeneralTemplate((card.stats as Record<string, unknown> | undefined)?.general_template);
        if (generalTemplate) {
          const generalState = parseGeneralState(raw);
          if (!generalState.templates.some((template) => template.id === generalTemplate.id)) {
            generalState.templates.push(generalTemplate);
            writeGeneralState(raw, generalState);
          }
        }
        const spent = ((raw.researched_tech_costs as Record<string, Record<string, number>> | undefined) ?? {}) as Record<string, Record<string, number>>;
        (stats as Record<string, unknown>).raw_private_json = {
          ...raw,
          researched_tech_costs: {
            ...spent,
            [card.id]: costs
          }
        };
        store.researched[profile.nation_id] = Array.from(new Set([...current, card.id]));
        return Response.json({ researched: store.researched[profile.nation_id] });
      }
    }

    if (payload.action === "unlock-unit") {
      if (!profile.nation_id) throw new Error("Only nation players can unlock units.");
      if (demoModeEnabled) {
        const assignedTree = treeForNation(profile.nation_id);
        const store = demoStore();
        const unit = store.unitClasses.find((item) => item.id === payload.unitId);
        if (!unit) throw new Error("Unit class not found.");
        if (unit.tree_id !== assignedTree.id) throw new Error("Players can only unlock units from their assigned ideology.");
        const researched = store.researched[profile.nation_id] ?? [];
        const missing = (unit.required_tech_ids ?? []).find((id) => !researched.includes(id));
        if (missing) throw new Error("Required techs must be researched first.");
        const current = store.unlockedUnits[profile.nation_id] ?? [];
        store.unlockedUnits[profile.nation_id] = Array.from(new Set([...current, unit.id]));
        return Response.json({ unlocked_units: store.unlockedUnits[profile.nation_id] });
      }
    }

    await adminFromRequest(request);

    if (demoModeEnabled) {
      const store = demoStore();
      if (payload.action === "delete") {
        store.techCards = store.techCards.filter((card) => card.id !== payload.cardId);
        return Response.json({ ok: true });
      }
      if (payload.action === "add-era") {
        const treeId = z.string().parse(payload.treeId);
        const name = z.string().min(1).parse(payload.name ?? `Era ${store.techEras.filter((era) => era.tree_id === treeId).length + 1}`);
        const era = { id: crypto.randomUUID(), tree_id: treeId, name };
        store.techEras.push(era);
        return Response.json(era);
      }
      if (payload.action === "add-unit-era") {
        const treeId = z.string().parse(payload.treeId);
        const name = z.string().min(1).parse(payload.name ?? `Era ${store.unitEras.filter((era) => era.tree_id === treeId).length + 1}`);
        const era = { id: crypto.randomUUID(), tree_id: treeId, name };
        store.unitEras.push(era);
        return Response.json(era);
      }
      if (payload.action === "rename-era") {
        const era = store.techEras.find((item) => item.id === payload.eraId);
        if (!era) throw new Error("Era not found.");
        era.name = z.string().min(1).parse(payload.name);
        return Response.json(era);
      }
      if (payload.action === "rename-unit-era") {
        const era = store.unitEras.find((item) => item.id === payload.eraId);
        if (!era) throw new Error("Unit era not found.");
        era.name = z.string().min(1).parse(payload.name);
        return Response.json(era);
      }
      if (payload.action === "delete-unit") {
        store.unitClasses = store.unitClasses.filter((unit) => unit.id !== payload.unitId);
        for (const nationId of Object.keys(store.unlockedUnits)) {
          store.unlockedUnits[nationId] = store.unlockedUnits[nationId].filter((id) => id !== payload.unitId);
        }
        return Response.json({ ok: true });
      }
      if (payload.action === "rename-tree") {
        const tree = demoTechTrees.find((item) => item.id === payload.treeId);
        if (!tree) throw new Error("Tech tree not found.");
        tree.name = z.string().min(1).parse(payload.name);
        return Response.json(tree);
      }
      if (payload.action === "update-tech-positions") {
        const positions = z.array(z.object({ id: z.string().min(1), x: z.number().finite() })).parse(payload.positions ?? []);
        const positionsById = new Map(positions.map((item) => [item.id, item.x]));
        store.techCards = store.techCards.map((card) => positionsById.has(card.id) ? { ...card, x: Math.max(0, positionsById.get(card.id) ?? 0) } : card);
        return Response.json({ ok: true, updated: positions.length });
      }
      if (payload.action === "import-backup") {
        const backup = z.object({
          trees: z.array(z.object({ id: z.string(), name: z.string(), ideology: z.string(), color: z.string() })).optional(),
          eras: z.array(z.object({ id: z.string(), tree_id: z.string(), name: z.string() })).default(defaultTechEras),
          unit_eras: z.array(z.object({ id: z.string(), tree_id: z.string(), name: z.string() })).default(defaultUnitEras),
          cards: z.array(cardSchema).default([]),
          units: z.array(unitSchema).default([]),
          researched: z.record(z.array(z.string())).optional()
        }).parse(payload.backup);
        if (backup.trees) {
          for (const incoming of backup.trees) {
            const tree = demoTechTrees.find((item) => item.id === incoming.id);
            if (tree) tree.name = incoming.name;
          }
        }
        store.techEras = backup.eras;
        store.unitEras = backup.unit_eras;
        store.techCards = backup.cards.map((card) => ({
          ...applyCardCosts(card),
          id: card.id ?? crypto.randomUUID(),
          origin_country: card.origin_country ?? null,
          fictional_inspiration: card.fictional_inspiration ?? null,
          special_features: card.special_features ?? card.description ?? null,
          description: card.description ?? card.special_features ?? null,
          penetration: card.penetration ?? null,
          reference_image: null,
          reviewed: card.reviewed ?? false,
          unclear: false
        }));
        store.unitClasses = backup.units.map((unit) => ({
          ...unit,
          id: unit.id ?? crypto.randomUUID(),
          origin_country: unit.origin_country ?? null,
          extra_info: unit.extra_info ?? null,
          tier: unit.tier ?? null,
          required_tech_ids: unit.required_tech_ids ?? [],
          created_at: new Date().toISOString()
        }));
        if (backup.researched) store.researched = backup.researched;
        return Response.json({ ok: true });
      }
    }

    if (payload.action === "save-unit") {
      const parsedUnit = unitSchema.parse(payload);
      if (demoModeEnabled) {
        const store = demoStore();
        const saved = {
          ...parsedUnit,
          id: parsedUnit.id ?? crypto.randomUUID(),
          origin_country: parsedUnit.origin_country ?? null,
          extra_info: parsedUnit.extra_info ?? null,
          tier: parsedUnit.tier ?? null,
          required_tech_ids: parsedUnit.required_tech_ids ?? [],
          created_at: new Date().toISOString()
        };
        store.unitClasses = [...store.unitClasses.filter((unit) => unit.id !== saved.id), saved];
        if (!store.unitEras.some((era) => era.id === saved.era)) {
          store.unitEras.push({ id: saved.era, tree_id: saved.tree_id, name: saved.era });
        }
        return Response.json(saved);
      }
      return Response.json(parsedUnit);
    }

    const parsed = applyCardCosts(cardSchema.parse(payload));
    if (demoModeEnabled) {
      const store = demoStore();
      const saved = {
        ...parsed,
        id: parsed.id ?? crypto.randomUUID(),
        x: defaultTechX(store.techCards, parsed),
        origin_country: parsed.origin_country ?? null,
        fictional_inspiration: parsed.fictional_inspiration ?? null,
        special_features: parsed.special_features ?? parsed.description ?? null,
        description: parsed.description ?? parsed.special_features ?? null,
        penetration: parsed.penetration ?? null,
        reference_image: null,
        reviewed: parsed.reviewed ?? true,
        unclear: parsed.unclear ?? false
      };
      store.techCards = [...store.techCards.filter((item) => item.id !== saved.id), saved];
      if (!store.techEras.some((era) => era.id === saved.era)) {
        store.techEras.push({ id: saved.era, tree_id: saved.tree_id, name: saved.era });
      }
      return Response.json(saved);
    }
    return Response.json(parsed);
  } catch (error) {
    return errorResponse(error);
  }
}
