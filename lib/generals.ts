import type { DoctrineModifier } from "@/lib/doctrines";

export const GENERAL_MAX_ASSIGNED_DIVISIONS = 32;

export type GeneralTemplate = {
  id: string;
  name: string;
  description: string;
  cost_currency: number;
  max_divisions: number;
  bonuses: DoctrineModifier[];
};

export type GeneralInstance = {
  id: string;
  template_id: string;
  template_name: string;
  name: string;
  portrait_url: string;
  assigned_unit_ids: string[];
};

export type GeneralState = {
  templates: GeneralTemplate[];
  generals: GeneralInstance[];
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function cleanBonus(raw: unknown): DoctrineModifier | null {
  const record = asRecord(raw);
  const type = String(record.type ?? "");
  if (!["speed_kph", "view_range_pixels", "fuel_consumption", "production_price", "ship_hp", "ship_damage"].includes(type)) return null;
  const value = Number(record.value ?? 0);
  if (!Number.isFinite(value) || value === 0) return null;
  const target = String(record.target ?? (type === "ship_hp" || type === "ship_damage" ? "ships_all" : "ground_all"));
  return {
    id: record.id ? String(record.id) : crypto.randomUUID(),
    type: type as DoctrineModifier["type"],
    target: ["ground_all", "ships_all", "specific_model"].includes(target) ? target as DoctrineModifier["target"] : "ground_all",
    value,
    modelName: record.modelName ? String(record.modelName) : record.model_name ? String(record.model_name) : null,
    resource: record.resource ? String(record.resource) : null
  };
}

export function cleanGeneralTemplate(raw: unknown): GeneralTemplate | null {
  const record = asRecord(raw);
  const name = String(record.name ?? record.template_name ?? "").trim().slice(0, 120);
  if (!name) return null;
  const bonuses = Array.isArray(record.bonuses) ? record.bonuses.map(cleanBonus).filter((item): item is DoctrineModifier => !!item) : [];
  return {
    id: String(record.id ?? crypto.randomUUID()),
    name,
    description: String(record.description ?? "").trim().slice(0, 2000),
    cost_currency: Math.max(0, Number(record.cost_currency ?? record.costCurrency ?? 0) || 0),
    max_divisions: Math.min(GENERAL_MAX_ASSIGNED_DIVISIONS, Math.max(1, Math.floor(Number(record.max_divisions ?? record.maxDivisions ?? GENERAL_MAX_ASSIGNED_DIVISIONS) || GENERAL_MAX_ASSIGNED_DIVISIONS))),
    bonuses
  };
}

export function cleanGeneralInstance(raw: unknown, templates: GeneralTemplate[]): GeneralInstance | null {
  const record = asRecord(raw);
  const templateId = String(record.template_id ?? record.templateId ?? "");
  const template = templates.find((item) => item.id === templateId);
  if (!template) return null;
  const rawAssigned = record.assigned_unit_ids ?? record.assignedUnitIds;
  const assigned = Array.isArray(rawAssigned) ? rawAssigned.map(String).filter(Boolean) : [];
  return {
    id: String(record.id ?? crypto.randomUUID()),
    template_id: template.id,
    template_name: template.name,
    name: String(record.name ?? template.name).trim().slice(0, 120) || template.name,
    portrait_url: String(record.portrait_url ?? record.portraitUrl ?? "").trim().slice(0, 1_000_000),
    assigned_unit_ids: Array.from(new Set(assigned)).slice(0, template.max_divisions)
  };
}

export function parseGeneralState(rawInput: unknown): GeneralState {
  const raw = asRecord(rawInput);
  const templatesRaw = raw.general_templates ?? raw.generalTemplates ?? [];
  const generalsRaw = raw.generals ?? [];
  const templates = Array.isArray(templatesRaw) ? templatesRaw.map(cleanGeneralTemplate).filter((item): item is GeneralTemplate => !!item) : [];
  const generals = Array.isArray(generalsRaw) ? generalsRaw.map((item) => cleanGeneralInstance(item, templates)).filter((item): item is GeneralInstance => !!item) : [];
  return { templates, generals };
}

export function writeGeneralState(rawInput: unknown, state: GeneralState) {
  const raw = asRecord(rawInput);
  raw.general_templates = state.templates;
  raw.generals = state.generals;
  return raw;
}

export function assignedGeneralModifiers(rawInput: unknown, unitId: string | null | undefined) {
  if (!unitId) return [];
  const state = parseGeneralState(rawInput);
  const assigned = state.generals.find((general) => general.assigned_unit_ids.includes(unitId));
  if (!assigned) return [];
  const template = state.templates.find((item) => item.id === assigned.template_id);
  return template?.bonuses ?? [];
}
