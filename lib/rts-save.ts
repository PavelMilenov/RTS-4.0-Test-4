import type { DemoStore } from "@/lib/demo";

export const RTS_SAVE_VERSION = 1;

export type RtsSaveFile = {
  saveVersion: number;
  exportedAt: string;
  appVersion?: string;
  storageMode: "demo-mongo";
  state: DemoStore;
};

const arraySections = [
  "tiles",
  "edges",
  "units",
  "nations",
  "battles",
  "buildRequests",
  "messages",
  "diplomaticMail",
  "militaryAccess",
  "warDeclarations",
  "auditLogs",
  "battleHistory",
  "puppetRelations",
  "techCards",
  "techEras",
  "unitClasses",
  "unitEras"
] as const;

const recordSections = ["stats", "researched", "unlockedUnits", "reviewedTrees"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function plainSavePoint(point: unknown) {
  const raw = point as { x?: unknown; y?: unknown };
  return {
    x: Number(raw?.x ?? 0),
    y: Number(raw?.y ?? 0)
  };
}

function plainSaveTile(tile: unknown) {
  const raw = tile as Record<string, unknown>;
  return {
    id: String(raw.id ?? ""),
    label: String(raw.label ?? "Tile"),
    x: Number(raw.x ?? 0),
    y: Number(raw.y ?? 0),
    polygon: Array.isArray(raw.polygon) ? raw.polygon.map(plainSavePoint) : undefined,
    owner_nation_id: typeof raw.owner_nation_id === "string" ? raw.owner_nation_id : raw.owner_nation_id ?? null,
    terrain_type: String(raw.terrain_type ?? "blank"),
    resource_type: String(raw.resource_type ?? "blank"),
    icons: Array.isArray(raw.icons) ? raw.icons.map(String) : [],
    notes: typeof raw.notes === "string" ? raw.notes : raw.notes ?? null,
    structure_levels: isRecord(raw.structure_levels)
      ? Object.fromEntries(Object.entries(raw.structure_levels).map(([key, value]) => [key, Number(value ?? 0)]))
      : {},
    capital_name: typeof raw.capital_name === "string" ? raw.capital_name : raw.capital_name ?? null
  };
}

function flattenKnownSections<T>(value: T): T {
  if (!isRecord(value)) return value;
  const output = value as Record<string, unknown>;
  if (Array.isArray(output.tiles)) {
    output.tiles = output.tiles.map(plainSaveTile).filter((tile) => tile.id);
  }
  return output as T;
}

export function cloneRtsData<T>(value: T): T {
  const seen = new WeakMap<object, unknown>();
  const clone = (item: unknown, pathLabel = "root", depth = 0): unknown => {
    if (item === null || typeof item !== "object") return item;
    if (item instanceof Date) return item.toISOString();
    if (depth > 64) {
      console.error(`[persistence:rts-save] skipped overly deep field while serializing path=${pathLabel}`);
      return undefined;
    }
    if (seen.has(item)) {
      console.error(`[persistence:rts-save] skipped circular field while serializing path=${pathLabel}`);
      return undefined;
    }
    if (Array.isArray(item)) {
      const output: unknown[] = [];
      seen.set(item, output);
      for (let index = 0; index < item.length; index += 1) {
        const next = clone(item[index], `${pathLabel}[${index}]`, depth + 1);
        if (typeof next !== "undefined") output.push(next);
      }
      return output;
    }
    const output: Record<string, unknown> = {};
    seen.set(item, output);
    for (const [key, child] of Object.entries(item as Record<string, unknown>)) {
      if (typeof child === "function" || typeof child === "symbol" || typeof child === "undefined") continue;
      const next = clone(child, `${pathLabel}.${key}`, depth + 1);
      if (typeof next !== "undefined") output[key] = next;
    }
    return output;
  };
  return flattenKnownSections(clone(value) as T);
}

function validateUniqueIds(errors: string[], section: string, rows: unknown[]) {
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    if (!isRecord(row)) {
      errors.push(`${section}[${index}] must be an object.`);
      continue;
    }
    const id = row.id;
    if (typeof id !== "string" || !id.trim()) {
      errors.push(`${section}[${index}] is missing a stable id.`);
      continue;
    }
    if (seen.has(id)) errors.push(`${section} contains duplicate id "${id}".`);
    seen.add(id);
  }
}

export function normalizeAndValidateDemoSnapshot(input: unknown): DemoStore {
  const payload = isRecord(input) && isRecord(input.state) ? input.state : input;
  if (!isRecord(payload)) {
    throw new Error("Uploaded RTS data must be a JSON object.");
  }

  const normalized: Record<string, unknown> = { ...payload };
  for (const section of arraySections) {
    normalized[section] = Array.isArray(normalized[section]) ? cloneRtsData(normalized[section]) : [];
  }
  for (const section of recordSections) {
    normalized[section] = isRecord(normalized[section]) ? cloneRtsData(normalized[section]) : {};
  }

  const errors: string[] = [];
  if ((normalized.nations as unknown[]).length === 0) errors.push("nations is required and must contain at least one faction.");
  if (Object.keys(normalized.stats as Record<string, unknown>).length === 0) errors.push("stats is required and must contain faction stats.");

  for (const section of [
    "tiles",
    "edges",
    "units",
    "nations",
    "battles",
    "buildRequests",
    "messages",
    "diplomaticMail",
    "militaryAccess",
    "techCards",
    "techEras",
    "unitClasses",
    "unitEras"
  ]) {
    validateUniqueIds(errors, section, normalized[section] as unknown[]);
  }

  const nationIds = new Set((normalized.nations as Array<Record<string, unknown>>).map((nation) => nation.id).filter((id): id is string => typeof id === "string"));
  const tileIds = new Set((normalized.tiles as Array<Record<string, unknown>>).map((tile) => tile.id).filter((id): id is string => typeof id === "string"));
  const unitIds = new Set((normalized.units as Array<Record<string, unknown>>).map((unit) => unit.id).filter((id): id is string => typeof id === "string"));
  const techIds = new Set((normalized.techCards as Array<Record<string, unknown>>).map((tech) => tech.id).filter((id): id is string => typeof id === "string"));

  for (const nationId of Object.keys(normalized.stats as Record<string, unknown>)) {
    if (!nationIds.has(nationId)) errors.push(`stats contains nation "${nationId}" that is missing from nations.`);
  }
  for (const tile of normalized.tiles as Array<Record<string, unknown>>) {
    const ownerId = tile.owner_nation_id;
    if (ownerId !== null && typeof ownerId !== "undefined" && (typeof ownerId !== "string" || !nationIds.has(ownerId))) {
      errors.push(`tile "${tile.id}" references missing owner nation "${String(ownerId)}".`);
    }
  }
  for (const edge of normalized.edges as Array<Record<string, unknown>>) {
    for (const key of ["tile_a_id", "tile_b_id"]) {
      const tileId = edge[key];
      if (typeof tileId !== "string" || !tileIds.has(tileId)) {
        errors.push(`edge "${edge.id}" references missing ${key} "${String(tileId)}".`);
      }
    }
  }
  for (const unit of normalized.units as Array<Record<string, unknown>>) {
    if (typeof unit.nation_id !== "string" || !nationIds.has(unit.nation_id)) {
      errors.push(`unit "${unit.id}" references missing nation "${String(unit.nation_id)}".`);
    }
    const tileId = unit.tile_id;
    const role = unit.unit_role;
    if (typeof tileId === "string" && tileId && tileId !== "unplaced" && role !== "ship" && !tileIds.has(tileId)) {
      errors.push(`unit "${unit.id}" references missing tile "${tileId}".`);
    }
  }
  for (const battle of normalized.battles as Array<Record<string, unknown>>) {
    if (typeof battle.tile_id === "string" && battle.tile_id && !tileIds.has(battle.tile_id)) {
      errors.push(`battle "${battle.id}" references missing tile "${battle.tile_id}".`);
    }
    for (const key of ["attacker_unit_id", "defender_unit_id"]) {
      const unitId = battle[key];
      if (typeof unitId !== "string" || !unitIds.has(unitId)) {
        errors.push(`battle "${battle.id}" references missing ${key} "${String(unitId)}".`);
      }
    }
  }
  for (const unitClass of normalized.unitClasses as Array<Record<string, unknown>>) {
    const required = unitClass.required_tech_ids;
    if (!Array.isArray(required)) continue;
    for (const techId of required) {
      if (typeof techId !== "string" || !techIds.has(techId)) {
        errors.push(`unit class "${unitClass.id}" references missing required tech "${String(techId)}".`);
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(`RTS data validation failed: ${errors.slice(0, 8).join(" ")}${errors.length > 8 ? ` (${errors.length - 8} more)` : ""}`);
  }

  return normalized as DemoStore;
}

export function createRtsSaveFile(state: DemoStore): RtsSaveFile {
  return {
    saveVersion: RTS_SAVE_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion: process.env.NEXT_PUBLIC_APP_VERSION,
    storageMode: "demo-mongo",
    state: cloneRtsData(state)
  };
}
