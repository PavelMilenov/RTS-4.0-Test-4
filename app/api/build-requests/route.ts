import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import type { VehicleBuildRequest } from "@/lib/types";
import { CAPITAL_CONSTRUCTION_COST, CAPITAL_UPGRADE_COSTS, MAX_CAPITAL_LEVEL, capitalLevelForTile, capitalTilesForNation, tileHasCapital } from "@/lib/capital";
import { notifyAdminIdeologyBonusNeeded } from "@/lib/admin-notifications";
import { normalizeVehicleModernisations, vehicleEraOptions } from "@/lib/vehicle-metadata";
import { capitalEventBody, postDemoPoliticsEvent } from "@/lib/politics-events";

const requestSchema = z.object({
  request_type: z.enum(["vehicle", "structure", "division"]).default("vehicle"),
  tech_card_id: z.string().nullable().optional(),
  name: z.string().min(1),
  quantity: z.number().int().min(1),
  tile_id: z.string().nullable().optional(),
  structure_type: z.string().nullable().optional(),
  vehicle_composition: z.record(z.number()).optional(),
  reserved_cost: z.record(z.number()).optional(),
  production_cost: z.record(z.number()).optional(),
  vehicle_class: z.string().nullable().optional(),
  model_name: z.string().nullable().optional(),
  map_icon: z.enum(["tank", "truck", "infantry", "armored_car", "artillery", "anti_tank"]).optional(),
  existing_model: z.boolean().optional(),
  capital_name: z.string().optional().nullable(),
  design_description: z.string().max(2000).optional().nullable(),
  special_feature: z.string().optional().nullable(),
  special_feature_value: z.number().int().min(1).optional().nullable()
});

const decisionSchema = z.object({
  id: z.string(),
  status: z.enum(["approved", "denied"]),
  admin_note: z.string().optional().nullable(),
  fuel_turns: z.number().min(0).optional(),
  speed_kph: z.number().min(0).optional(),
  fuel_per_second: z.number().min(0).optional(),
  vehicle_attributes: z.object({
    production_cost: z.record(z.number().min(0)),
    sub_1bp_price: z.object({
      enabled: z.boolean().default(true),
      resource_cost: z.record(z.number().positive()),
      vehicles_per_cost: z.number().int().positive()
    }).nullable().optional(),
    vehicle_class_description: z.string().max(500).optional().nullable(),
    speed_kph: z.number().min(0),
    fuel_consumption_per_tile: z.number().min(0),
    view_range_pixels: z.number().positive(),
    can_capture_tiles: z.boolean(),
    is_amphibious: z.boolean(),
    is_naval_vessel: z.boolean().optional().default(false),
    is_cargo_ship: z.boolean().optional().default(false),
    ship_hp: z.number().positive().optional(),
    ship_damage: z.number().positive().optional(),
    ship_reload_seconds: z.number().min(0.1).optional(),
    ship_multi_target_max: z.number().int().min(1).max(4).optional(),
    vehicle_era: z.string().optional().nullable(),
    vehicleEra: z.string().optional().nullable(),
    production_year: z.union([z.string(), z.number()]).optional().nullable(),
    productionYear: z.union([z.string(), z.number()]).optional().nullable(),
    is_extended_service: z.boolean().optional(),
    isExtendedService: z.boolean().optional(),
    is_modernized: z.boolean().optional(),
    isModernized: z.boolean().optional(),
    original_era: z.string().optional().nullable(),
    originalEra: z.string().optional().nullable(),
    modernized_era: z.string().optional().nullable(),
    modernizedEra: z.string().optional().nullable(),
    modernisation_year: z.union([z.string(), z.number()]).optional().nullable(),
    modernisationYear: z.union([z.string(), z.number()]).optional().nullable(),
    modernization_year: z.union([z.string(), z.number()]).optional().nullable(),
    modernizationYear: z.union([z.string(), z.number()]).optional().nullable(),
    modernisations: z.array(z.object({
      modernizedEra: z.string().optional().nullable(),
      modernized_era: z.string().optional().nullable(),
      modernisationYear: z.union([z.string(), z.number()]).optional().nullable(),
      modernisation_year: z.union([z.string(), z.number()]).optional().nullable(),
      modernizationYear: z.union([z.string(), z.number()]).optional().nullable(),
      modernization_year: z.union([z.string(), z.number()]).optional().nullable()
    })).optional(),
    modernizations: z.array(z.object({
      modernizedEra: z.string().optional().nullable(),
      modernized_era: z.string().optional().nullable(),
      modernisationYear: z.union([z.string(), z.number()]).optional().nullable(),
      modernisation_year: z.union([z.string(), z.number()]).optional().nullable(),
      modernizationYear: z.union([z.string(), z.number()]).optional().nullable(),
      modernization_year: z.union([z.string(), z.number()]).optional().nullable()
    })).optional()
  }).optional()
});

function cleanOptionalText(value: unknown) {
  const text = String(value ?? "").trim();
  return text.length ? text : null;
}

function validEraOrNull(value: unknown) {
  const text = cleanOptionalText(value);
  if (!text) return null;
  if (!vehicleEraOptions.includes(text as typeof vehicleEraOptions[number])) throw new Error(`Invalid vehicle era: ${text}`);
  return text;
}

function parseLeveledStructure(value: string | null | undefined) {
  const text = String(value ?? "").trim().toLowerCase();
  const match = text.match(/^(warehouse|city|fortification|capital)\s+(i{1,4}|iv|[1-4])$/i);
  if (!match) return null;
  const roman: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4 };
  return {
    base: match[1],
    level: roman[match[2]] ?? Number(match[2])
  };
}

function structureLevels(tile: Record<string, unknown>) {
  return ((tile.structure_levels as Record<string, number> | undefined) ?? {}) as Record<string, number>;
}

function validateStructureProgression(tile: Record<string, unknown>, structureType: string) {
  const parsed = parseLeveledStructure(structureType);
  if (!parsed || parsed.level <= 1) return;
  const currentLevel = Number(structureLevels(tile)[parsed.base] ?? 0);
  if (currentLevel < parsed.level - 1) {
    throw new Error(`Build ${parsed.base} Level ${parsed.level - 1} before buying Level ${parsed.level}.`);
  }
}

function applyStructureToTile(tile: Record<string, unknown>, structureType: string, capitalName?: string | null) {
  const parsed = parseLeveledStructure(structureType);
  const base = parsed?.base ?? structureType.split(" ")[0];
  const level = parsed?.level ?? 1;
  const icons = Array.isArray(tile.icons) ? tile.icons as string[] : [];
  if (!icons.includes(base)) tile.icons = [...icons, base];
  tile.structure_levels = {
    ...structureLevels(tile),
    [base]: Math.max(Number(structureLevels(tile)[base] ?? 0), level)
  };
  if (base === "capital" && capitalName) tile.capital_name = capitalName;
}

function isCapitalStructure(structureType: string | null | undefined) {
  const parsed = parseLeveledStructure(structureType);
  return parsed?.base === "capital" || String(structureType ?? "").trim().toLowerCase() === "capital";
}

function capitalCostForStructure(structureType: string | null | undefined): Record<string, number> {
  const level = parseLeveledStructure(structureType)?.level ?? 1;
  return { ...(CAPITAL_UPGRADE_COSTS[Math.min(MAX_CAPITAL_LEVEL, Math.max(1, level)) as 1 | 2 | 3 | 4] ?? CAPITAL_CONSTRUCTION_COST) };
}

function assertCapitalBuildOrUpgradeAllowed(tiles: Array<{ id: string; owner_nation_id: string | null; icons: string[]; structure_levels?: Record<string, number>; capital_name?: string | null }>, tile: { id: string; icons: string[]; structure_levels?: Record<string, number>; capital_name?: string | null }, nationId: string, structureType: string) {
  const requestedLevel = parseLeveledStructure(structureType)?.level ?? 1;
  const existingCapital = capitalTilesForNation(tiles, nationId)[0];
  const selectedLevel = capitalLevelForTile(tile);
  if (requestedLevel === 1) {
    if (existingCapital) throw new Error("You can only have one Capital.");
    return;
  }
  if (!existingCapital) throw new Error("You must own a Capital before upgrading it.");
  if (existingCapital.id !== tile.id) throw new Error("Select your Capital tile to upgrade it.");
  if (selectedLevel >= MAX_CAPITAL_LEVEL) throw new Error("Capital is already Level IV.");
  if (requestedLevel !== selectedLevel + 1) throw new Error(`Upgrade Capital to Level ${selectedLevel + 1} next.`);
}

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (demoModeEnabled) {
      const requests = demoStore().buildRequests;
      const store = demoStore();
      const visible = profile.role === "admin" ? requests : requests.filter((item) => item.nation_id === profile.nation_id);
      return Response.json(visible.map((item) => {
        const nation = store.nations.find((nation) => nation.id === item.nation_id);
        return {
          ...item,
          nation,
          player: nation?.player_profile_id ? { id: nation.player_profile_id, display_name: nation.name } : null
        };
      }));
    }
    return Response.json([]);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const payload = await request.json();

    if ("status" in payload) {
      await adminFromRequest(request);
      const decision = decisionSchema.parse(payload);
      if (demoModeEnabled) {
        const store = demoStore();
        const existing = store.buildRequests.find((item) => item.id === decision.id);
        if (!existing) throw new Error("Build request not found.");
        if (existing.request_type === "vehicle" && decision.status === "approved") {
          if (!existing.name?.trim()) throw new Error("Vehicle name is required before approval.");
          if (!existing.design_description?.trim()) throw new Error("Vehicle description is required before approval.");
          if (!decision.vehicle_attributes) throw new Error("Vehicle attributes are required before approval.");
          if (!Object.keys(decision.vehicle_attributes.production_cost).length) throw new Error("Add at least one production/build cost resource.");
        }
        existing.status = decision.status;
        existing.admin_note = decision.admin_note ?? null;
        if (decision.status === "denied" && existing.reserved_cost) {
          const stats = store.stats[existing.nation_id];
          if (stats) {
            stats.bp += Number(existing.reserved_cost.bp ?? 0);
            stats.rp += Number(existing.reserved_cost.rp ?? 0);
            stats.gold += Number(existing.reserved_cost.gold ?? 0);
            stats.currency = Number(stats.currency ?? stats.money ?? 0) + Number(existing.reserved_cost.currency ?? 0);
            stats.money = Number(stats.money ?? 0) + Number(existing.reserved_cost.currency ?? 0);
            stats.fuel += Number(existing.reserved_cost.fuel ?? 0);
          }
          if (existing.request_type === "vehicle") {
            store.buildRequests = store.buildRequests.filter((item) => item.id !== existing.id);
            store.messages.unshift({
              id: crypto.randomUUID(),
              channel: "global_events",
              body: `${existing.name} vehicle design was rejected by Pavel.`,
              created_at: new Date().toISOString(),
              profile_id: null,
              nation_id: existing.nation_id
            });
            return Response.json({ ...existing, deleted: true });
          }
        }
        if (decision.status === "approved") {
          if (existing.request_type === "structure" && existing.tile_id && existing.structure_type) {
            const tile = store.tiles.find((item) => item.id === existing.tile_id);
            if (tile) applyStructureToTile(tile as unknown as Record<string, unknown>, existing.structure_type, (existing as Record<string, unknown>).capital_name as string | null | undefined);
          } else if (existing.request_type === "vehicle") {
            const stats = store.stats[existing.nation_id];
            if (stats) {
              const inventory = { ...(((stats as Record<string, unknown>).tank_models as Record<string, unknown> | undefined) ?? (stats.vehicle_inventory as Record<string, unknown> ?? {})) };
              const key = existing.model_name ?? existing.name;
              const attributes = decision.vehicle_attributes;
              const classDescription = attributes?.vehicle_class_description?.trim() || null;
              const subOneBpPrice = attributes?.sub_1bp_price?.enabled ? {
                enabled: true,
                resource_cost: attributes.sub_1bp_price.resource_cost,
                resourceCost: attributes.sub_1bp_price.resource_cost,
                units_per_batch: attributes.sub_1bp_price.vehicles_per_cost,
                unitsPerBatch: attributes.sub_1bp_price.vehicles_per_cost,
                vehicles_per_cost: attributes.sub_1bp_price.vehicles_per_cost,
                vehiclesPerCost: attributes.sub_1bp_price.vehicles_per_cost
              } : null;
              const viewRangePixels = Number(attributes?.view_range_pixels);
              const vehicleEra = validEraOrNull(attributes?.vehicle_era ?? attributes?.vehicleEra);
              const productionYear = cleanOptionalText(attributes?.production_year ?? attributes?.productionYear);
              const isExtendedService = Boolean(attributes?.is_extended_service ?? attributes?.isExtendedService ?? attributes?.is_modernized ?? attributes?.isModernized);
              const originalEra = validEraOrNull(attributes?.original_era ?? attributes?.originalEra ?? vehicleEra);
              const firstModernizedEra = validEraOrNull(attributes?.modernized_era ?? attributes?.modernizedEra);
              const firstModernisationYear = cleanOptionalText(attributes?.modernisation_year ?? attributes?.modernisationYear ?? attributes?.modernization_year ?? attributes?.modernizationYear);
              const modernisations = normalizeVehicleModernisations([
                ...(isExtendedService && (firstModernizedEra || firstModernisationYear) ? [{ modernizedEra: firstModernizedEra, modernisationYear: firstModernisationYear }] : []),
                ...normalizeVehicleModernisations(attributes?.modernisations ?? attributes?.modernizations)
              ]).map((entry) => ({
                modernizedEra: validEraOrNull(entry.modernizedEra ?? entry.modernized_era),
                modernized_era: validEraOrNull(entry.modernized_era ?? entry.modernizedEra),
                modernisationYear: cleanOptionalText(entry.modernisationYear ?? entry.modernisation_year ?? entry.modernizationYear ?? entry.modernization_year),
                modernisation_year: cleanOptionalText(entry.modernisation_year ?? entry.modernisationYear ?? entry.modernizationYear ?? entry.modernization_year)
              })).filter((entry) => entry.modernizedEra || entry.modernisationYear);
              inventory[key] = {
                count: Number((inventory[key] as { count?: number } | undefined)?.count ?? 0),
                class: existing.vehicle_class ?? "light",
                tech_card_id: existing.tech_card_id,
                fuel_class: existing.vehicle_class ?? "light",
                production_cost: attributes?.production_cost ?? existing.production_cost ?? existing.reserved_cost ?? { bp: 1, gold: 1, fuel: 0, currency: 0 },
                sub_1bp_price: subOneBpPrice,
                subOneBpPrice,
                sub1BpEnabled: Boolean(subOneBpPrice),
                sub_1bp_enabled: Boolean(subOneBpPrice),
                sub1BpUnitsPerBatch: subOneBpPrice?.vehicles_per_cost ?? null,
                sub_1bp_units_per_batch: subOneBpPrice?.vehicles_per_cost ?? null,
                fuel_turns: Number(decision.fuel_turns ?? existing.production_cost?.fuel_turns ?? 1),
                speed_kph: Number(attributes?.speed_kph ?? decision.speed_kph ?? existing.production_cost?.speed_kph ?? 35),
                fuel_per_second: Number(decision.fuel_per_second ?? existing.production_cost?.fuel_per_second ?? 0.02),
                fuel_consumption_per_tile: Number(attributes?.fuel_consumption_per_tile ?? decision.fuel_per_second ?? existing.production_cost?.fuel_per_second ?? 0.02),
                view_range_pixels: viewRangePixels,
                viewRangePixels,
                view_range: viewRangePixels,
                view_range_tiles: null,
                can_capture_tiles: attributes?.can_capture_tiles ?? true,
                canCaptureTiles: attributes?.can_capture_tiles ?? true,
                is_amphibious: attributes?.is_amphibious ?? false,
                isAmphibious: attributes?.is_amphibious ?? false,
                can_travel_outside_tiles: attributes?.is_amphibious ?? false,
                canTravelOutsideTiles: attributes?.is_amphibious ?? false,
                is_naval_vessel: Boolean(attributes?.is_naval_vessel || attributes?.is_cargo_ship),
                isNavalVessel: Boolean(attributes?.is_naval_vessel || attributes?.is_cargo_ship),
                unit_type: attributes?.is_naval_vessel || attributes?.is_cargo_ship ? "ship" : "ground",
                is_cargo_ship: attributes?.is_cargo_ship ?? false,
                isCargoShip: attributes?.is_cargo_ship ?? false,
                ship_hp: Number(attributes?.ship_hp ?? 100),
                ship_max_hp: Number(attributes?.ship_hp ?? 100),
                ship_damage: Number(attributes?.ship_damage ?? 20),
                ship_reload_seconds: Number(attributes?.ship_reload_seconds ?? 10),
                ship_multi_target_max: Number(attributes?.ship_multi_target_max ?? 1),
                design_description: existing.design_description ?? null,
                vehicle_class_description: classDescription,
                class_description: classDescription,
                vehicle_era: vehicleEra,
                vehicleEra,
                production_year: productionYear,
                productionYear,
                is_extended_service: isExtendedService,
                isExtendedService,
                is_modernized: isExtendedService,
                isModernized: isExtendedService,
                original_era: originalEra,
                originalEra,
                modernisations,
                modernizations: modernisations,
                approved_at: new Date().toISOString()
              };
              (stats as Record<string, unknown>).tank_models = inventory;
              (stats as Record<string, unknown>).vehicle_inventory = inventory;
            }
          } else {
            store.units.push({
              id: crypto.randomUUID(),
              nation_id: existing.nation_id,
              tile_id: existing.request_type === "division" ? "unplaced" : existing.tile_id ?? "unplaced",
              kind: existing.name,
              strength: existing.quantity,
              fuel: 0,
              immobile: false,
              vehicle_composition: existing.vehicle_composition ?? { light: existing.quantity },
              map_icon: existing.map_icon
            });
          }
        }
        return Response.json(existing);
      }
    }

    if (!profile.nation_id) throw new Error("Only nation players can request vehicles.");
    const body = requestSchema.parse(payload);
    const card = body.tech_card_id ? demoStore().techCards.find((item) => item.id === body.tech_card_id) : null;
    if (body.request_type === "vehicle" && body.tech_card_id && !card) throw new Error("Tech unlock not found.");
    if (demoModeEnabled) {
      const store = demoStore();
      const stats = store.stats[profile.nation_id];
      if (body.request_type === "vehicle" && body.tech_card_id && !(store.researched[profile.nation_id] ?? []).includes(body.tech_card_id)) {
        throw new Error("That optional tech/module has not been researched yet.");
      }
      if (body.request_type === "division") {
        const inventory = (((stats as Record<string, unknown>).tank_models ?? (stats as Record<string, unknown>).vehicle_inventory ?? {}) as Record<string, unknown>);
        for (const [modelName, amount] of Object.entries(body.vehicle_composition ?? {})) {
          const model = inventory[modelName];
          const available = typeof model === "number" ? model : Number((model as Record<string, unknown> | undefined)?.count ?? 0);
          if (available < Number(amount)) throw new Error(`${modelName} only has ${available} available.`);
        }
      }
      const isCapitalRequest = body.request_type === "structure" && isCapitalStructure(body.structure_type);
      const reserved: Record<string, number> = isCapitalRequest
        ? capitalCostForStructure(body.structure_type)
        : body.reserved_cost ?? body.production_cost ?? (body.request_type === "structure" ? { bp: 5, rp: 0, gold: 0 } : body.request_type === "division" ? { bp: 3, rp: 0, gold: 0 } : { bp: body.quantity * 2, rp: 0, gold: 0 });
      if (Number(stats.bp ?? 0) < Number(reserved.bp ?? 0)) throw new Error(`Not enough BP. Required ${reserved.bp ?? 0}.`);
      if (Number(stats.rp ?? 0) < Number(reserved.rp ?? 0)) throw new Error(`Not enough RP. Required ${reserved.rp ?? 0}.`);
      if (Number(stats.gold ?? 0) < Number(reserved.gold ?? 0)) throw new Error(`Not enough Gold. Required ${reserved.gold ?? 0}.`);
      if (Number(stats.currency ?? stats.money ?? 0) < Number(reserved.currency ?? 0)) throw new Error(`Not enough Currency. Required ${reserved.currency ?? 0}.`);
      if (Number(stats.fuel ?? 0) < Number(reserved.fuel ?? 0)) throw new Error(`Not enough Fuel. Required ${reserved.fuel ?? 0}.`);
      if (Number(stats.tungsten ?? 0) < Number(reserved.tungsten ?? 0)) throw new Error(`Not enough Tungsten. Required ${reserved.tungsten ?? 0}.`);
      if (body.tile_id) {
        const tile = store.tiles.find((item) => item.id === body.tile_id);
        if (!tile || tile.owner_nation_id !== profile.nation_id) throw new Error("You can only build on owned tiles.");
        if (body.request_type === "structure" && body.structure_type) {
          validateStructureProgression(tile as unknown as Record<string, unknown>, body.structure_type);
          if (isCapitalStructure(body.structure_type)) assertCapitalBuildOrUpgradeAllowed(store.tiles, tile, profile.nation_id, body.structure_type);
        }
      }
      stats.bp -= Number(reserved.bp ?? 0);
      stats.rp -= Number(reserved.rp ?? 0);
      stats.gold -= Number(reserved.gold ?? 0);
      stats.currency = Number(stats.currency ?? stats.money ?? 0) - Number(reserved.currency ?? 0);
      stats.money = Number(stats.money ?? 0) - Number(reserved.currency ?? 0);
      stats.fuel -= Number(reserved.fuel ?? 0);
      stats.tungsten = Number(stats.tungsten ?? 0) - Number(reserved.tungsten ?? 0);
      const item: VehicleBuildRequest = {
        id: crypto.randomUUID(),
        nation_id: profile.nation_id,
        tech_card_id: body.tech_card_id ?? null,
        name: body.name,
        quantity: body.quantity,
        status: "pending" as const,
        admin_note: null,
        created_at: new Date().toISOString(),
        request_type: body.request_type,
        tile_id: body.tile_id ?? null,
        structure_type: body.structure_type ?? null,
        vehicle_composition: body.vehicle_composition ?? { light: body.quantity },
        map_icon: body.map_icon,
        reserved_cost: reserved,
        production_cost: isCapitalRequest ? reserved : body.production_cost ?? reserved,
        vehicle_class: body.vehicle_class ?? null,
        model_name: body.model_name ?? body.name,
        design_description: body.design_description ?? null,
        special_feature: body.special_feature ?? null,
        special_feature_value: body.special_feature_value ?? null
      };
      if (body.capital_name) (item as Record<string, unknown>).capital_name = body.capital_name;
      if (body.request_type === "structure" || body.request_type === "division") {
        item.status = "approved";
        item.admin_note = "Auto-approved: resources and rules validated.";
        if (body.request_type === "structure" && item.tile_id && item.structure_type) {
          const tile = store.tiles.find((tile) => tile.id === item.tile_id);
          const wasCapital = tileHasCapital(tile);
          if (tile) applyStructureToTile(tile as unknown as Record<string, unknown>, item.structure_type, body.capital_name);
          store.messages.unshift({
            id: crypto.randomUUID(),
            channel: "global_events",
            body: `${profile.display_name} constructed ${item.structure_type}.`,
            created_at: new Date().toISOString(),
            profile_id: profile.id,
            nation_id: profile.nation_id
          });
          if (tile && isCapitalStructure(item.structure_type)) {
            const nation = store.nations.find((item) => item.id === profile.nation_id);
            const level = capitalLevelForTile(tile);
            await notifyAdminIdeologyBonusNeeded(profile.nation_id, nation?.name ?? profile.display_name, `${wasCapital ? `upgraded to Capital Level ${level}` : `constructed Capital Level ${level}`} and needs a Capital bonus assigned.`);
            postDemoPoliticsEvent(
              store,
              capitalEventBody(nation?.name ?? profile.display_name, level, wasCapital ? "upgraded" : "constructed"),
              profile.nation_id,
              profile.id
            );
          }
        }
        if (body.request_type === "division") {
          const inventory = { ...(((stats as Record<string, unknown>).tank_models ?? (stats as Record<string, unknown>).vehicle_inventory ?? {}) as Record<string, unknown>) };
          for (const [modelName, amount] of Object.entries(item.vehicle_composition ?? {})) {
            const model = inventory[modelName];
            if (typeof model === "number") {
              inventory[modelName] = Math.max(0, model - Number(amount));
            } else if (model && typeof model === "object") {
              inventory[modelName] = { ...model, count: Math.max(0, Number((model as Record<string, unknown>).count ?? 0) - Number(amount)) };
            }
          }
          (stats as Record<string, unknown>).tank_models = inventory;
          (stats as Record<string, unknown>).vehicle_inventory = inventory;
          store.units.push({
            id: crypto.randomUUID(),
            nation_id: item.nation_id,
            tile_id: "unplaced",
            kind: item.name,
            strength: item.quantity,
            fuel: 0,
            immobile: false,
            vehicle_composition: item.vehicle_composition ?? { light: item.quantity },
            map_icon: item.map_icon
          });
          store.messages.unshift({
            id: crypto.randomUUID(),
            channel: "global_events",
            body: `${profile.display_name} formed ${item.name}.`,
            created_at: new Date().toISOString(),
            profile_id: profile.id,
            nation_id: profile.nation_id
          });
        }
        store.auditLogs.unshift({
          id: crypto.randomUUID(),
          type: `${body.request_type}_auto_approved`,
          nation_id: profile.nation_id,
          request_id: item.id,
          created_at: new Date().toISOString()
        });
        store.buildRequests.push(item);
        return Response.json(item);
      }
      store.buildRequests.push(item);
      if (body.request_type === "vehicle" && body.design_description) {
        const submittingNation = store.nations.find((nation) => nation.id === profile.nation_id);
        store.diplomaticMail.unshift({
          id: crypto.randomUUID(),
          from_nation_id: profile.nation_id,
          to_nation_id: profile.nation_id,
          subject: `Approval needed: ${body.model_name ?? body.name}`,
          body: [
            `${profile.display_name} submitted a new vehicle design for Pavel/admin approval.`,
            `Faction: ${submittingNation?.name ?? profile.nation_id}`,
            "",
            `Vehicle name: ${body.model_name ?? body.name}`,
            "",
            "Submitted player description:",
            body.design_description,
            "",
            "Open the approval queue to approve this request and add the new vehicle class."
          ].join("\n"),
          request_type: "general",
          status: "pending",
          created_at: new Date().toISOString(),
          responded_at: null,
          admin_only: true
        });
      }
      return Response.json(item);
    }
    return Response.json(body);
  } catch (error) {
    return errorResponse(error);
  }
}
