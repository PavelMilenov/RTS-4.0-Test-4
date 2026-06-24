import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import type { Tile, Unit } from "@/lib/types";

type RegionNamedTile = Tile & {
  region_name?: unknown;
  regionName?: unknown;
  region_id?: unknown;
  regionId?: unknown;
  region?: {
    name?: unknown;
    label?: unknown;
    id?: unknown;
  } | null;
};

export type BlankDefenderTemplate = {
  id?: string;
  name: string;
  strength: "weak" | "medium" | "strong";
  manpower: number;
  vehicle_composition: Record<string, number>;
  notes?: string;
};

export const defaultBlankDefenderTemplates: BlankDefenderTemplate[] = [
  {
    id: "blank-weak-patrol",
    name: "Neutral Patrol",
    strength: "weak",
    manpower: 20,
    vehicle_composition: { "Neutral Militia": 8 }
  },
  {
    id: "blank-medium-garrison",
    name: "Neutral Garrison",
    strength: "medium",
    manpower: 60,
    vehicle_composition: { "Neutral Militia": 24, "Field Gun": 2 }
  },
  {
    id: "blank-strong-defense",
    name: "Neutral Defense Column",
    strength: "strong",
    manpower: 120,
    vehicle_composition: { "Neutral Militia": 48, "Armored Car": 6, "Field Gun": 4 }
  }
];

export function normalizeBlankTemplates(value: unknown): BlankDefenderTemplate[] {
  if (!Array.isArray(value)) return defaultBlankDefenderTemplates;
  const templates = value
    .map((item) => item && typeof item === "object" ? item as Record<string, unknown> : null)
    .filter(Boolean)
    .map((item) => ({
      id: String(item?.id ?? crypto.randomUUID()),
      name: String(item?.name ?? "Blank Tile Defender"),
      strength: ["weak", "medium", "strong"].includes(String(item?.strength)) ? String(item?.strength) as "weak" | "medium" | "strong" : "medium",
      manpower: Math.max(1, Number(item?.manpower ?? 20)),
      vehicle_composition: item?.vehicle_composition && typeof item.vehicle_composition === "object"
        ? Object.fromEntries(Object.entries(item.vehicle_composition as Record<string, unknown>)
          .map(([key, count]): [string, number] => [key, Math.max(0, Number(count))])
          .filter(([, count]) => count > 0))
        : { "Neutral Militia": 8 },
      notes: item?.notes ? String(item.notes) : ""
    }));
  return templates.length ? templates : defaultBlankDefenderTemplates;
}

export function pickBlankTemplate(templates: BlankDefenderTemplate[], mode: "weak" | "medium" | "strong" | "random" = "random") {
  const candidates = mode === "random" ? templates : templates.filter((template) => template.strength === mode);
  const pool = candidates.length ? candidates : templates.length ? templates : defaultBlankDefenderTemplates;
  return pool[Math.floor(Math.random() * pool.length)] ?? defaultBlankDefenderTemplates[0];
}

function cleanName(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

export function blankTileRegionName(tile: Tile) {
  const regionTile = tile as RegionNamedTile;
  const explicitName =
    cleanName(regionTile.region_name) ||
    cleanName(regionTile.regionName) ||
    cleanName(regionTile.region?.name) ||
    cleanName(regionTile.region?.label) ||
    cleanName(tile.label);
  if (explicitName) return explicitName;

  const regionId = regionTile.region_id ?? regionTile.regionId ?? regionTile.region?.id;
  if (regionId !== undefined && regionId !== null && String(regionId).trim()) {
    return `Region ${String(regionId).trim()}`;
  }
  return "Unknown Region";
}

function blankUnitName(tile: Tile, unitType: string) {
  return `${blankTileRegionName(tile)} - ${unitType}`;
}

function clampPercent(value: number) {
  return Math.max(0, Math.min(100, value));
}

function tilePolygon(tile: Tile) {
  if (Array.isArray(tile.polygon) && tile.polygon.length >= 3) return tile.polygon;
  return [
    { x: tile.x - 1, y: tile.y - 1 },
    { x: tile.x + 1, y: tile.y - 1 },
    { x: tile.x + 1, y: tile.y + 1 },
    { x: tile.x - 1, y: tile.y + 1 }
  ];
}

function pointInPolygon(point: { x: number; y: number }, polygon: Array<{ x: number; y: number }>) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const current = polygon[i];
    const previous = polygon[j];
    const intersects = (current.y > point.y) !== (previous.y > point.y) &&
      point.x < ((previous.x - current.x) * (point.y - current.y)) / (previous.y - current.y || 0.000001) + current.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function polygonCentroid(points: Array<{ x: number; y: number }>) {
  if (!points.length) return { x: 50, y: 50 };
  const total = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
  return { x: total.x / points.length, y: total.y / points.length };
}

function pointToSegmentDistance(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= 0.000001) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}

function distanceToPolygonBorder(point: { x: number; y: number }, polygon: Array<{ x: number; y: number }>) {
  if (!polygon.length) return 0;
  let distance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < polygon.length; index += 1) {
    distance = Math.min(distance, pointToSegmentDistance(point, polygon[index], polygon[(index + 1) % polygon.length]));
  }
  return Number.isFinite(distance) ? distance : 0;
}

function seededAngle(seedValue: string) {
  let hash = 0;
  for (const char of seedValue) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0;
  const normalized = Math.abs(Math.sin(hash * 12.9898) * 43758.5453123) % 1;
  return normalized * Math.PI * 2;
}

function safeBlankDefenderSpawnPoint(tile: Tile, seedValue: string) {
  const polygon = tilePolygon(tile).map((point) => ({ x: Number(point.x), y: Number(point.y) }));
  const xs = polygon.map((point) => point.x);
  const ys = polygon.map((point) => point.y);
  const bounds = {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys)
  };
  const candidates: Array<{ x: number; y: number }> = [];
  const centroid = polygonCentroid(polygon);
  if (pointInPolygon(centroid, polygon)) candidates.push(centroid);
  const tilePoint = { x: Number(tile.x), y: Number(tile.y) };
  if (pointInPolygon(tilePoint, polygon)) candidates.push(tilePoint);
  for (let y = 1; y <= 7; y += 1) {
    for (let x = 1; x <= 7; x += 1) {
      const point = {
        x: bounds.minX + (bounds.maxX - bounds.minX) * (x / 8),
        y: bounds.minY + (bounds.maxY - bounds.minY) * (y / 8)
      };
      if (pointInPolygon(point, polygon)) candidates.push(point);
    }
  }
  const center = candidates
    .sort((a, b) => distanceToPolygonBorder(b, polygon) - distanceToPolygonBorder(a, polygon))[0] ??
    { x: clampPercent(tile.x), y: clampPercent(tile.y) };
  const safeDistance = distanceToPolygonBorder(center, polygon);
  const offsetRadius = Math.min(Math.max(0, safeDistance * 0.22), Math.max(0.03, Math.min(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) * 0.08));
  if (offsetRadius <= 0.0001) return { x: clampPercent(center.x), y: clampPercent(center.y) };
  const angle = seededAngle(seedValue);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const attemptAngle = angle + attempt * (Math.PI / 4);
    const radius = offsetRadius * (1 - attempt * 0.08);
    const point = {
      x: clampPercent(center.x + Math.cos(attemptAngle) * radius),
      y: clampPercent(center.y + Math.sin(attemptAngle) * radius)
    };
    if (pointInPolygon(point, polygon) && distanceToPolygonBorder(point, polygon) >= safeDistance * 0.45) return point;
  }
  return { x: clampPercent(center.x), y: clampPercent(center.y) };
}

export function makeBlankDefender(tile: Tile, template: BlankDefenderTemplate): Unit {
  const total = Object.values(template.vehicle_composition).reduce((sum, count) => sum + Number(count), 0);
  const id = crypto.randomUUID();
  const spawnPoint = safeBlankDefenderSpawnPoint(tile, id);
  return {
    id,
    nation_id: BLANK_TILE_FACTION_ID,
    tile_id: tile.id,
    kind: blankUnitName(tile, template.name),
    strength: Math.max(1, total),
    manpower: template.manpower,
    fuel: 0,
    immobile: false,
    vehicle_composition: template.vehicle_composition,
    map_x: spawnPoint.x,
    map_y: spawnPoint.y,
    movement_order: null,
    planned_movement_order: null,
    movement_group: null
  };
}

type BlankLineup = {
  name: string;
  weight: number;
  composition: () => Record<string, number>;
  map_icon?: Unit["map_icon"];
};

function randomInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

const blankLineups: BlankLineup[] = [
  { name: "Militia", weight: 23, map_icon: "armored_car", composition: () => ({ "Light Tanks": 5, "Armored Cars": 11 }) },
  { name: "Light Armored Brigade", weight: 18, map_icon: "tank", composition: () => ({ "Light Tanks": 16 }) },
  { name: "Medium Armored Brigade", weight: 15, map_icon: "tank", composition: () => ({ "Light Tanks": 5, "Medium Tanks": 11 }) },
  { name: "Heavy Armored Brigade", weight: 11, map_icon: "tank", composition: () => ({ "Medium Tanks": 5, "Heavy Tanks": 11 }) },
  { name: "Artillery", weight: 13, map_icon: "artillery", composition: () => ({ "Light Tanks": 3, "Howitzers/Artillery": 13 }) },
  { name: "Supply Convoy", weight: 4, map_icon: "truck", composition: () => ({ "Supply Trucks": randomInt(2, 16) }) },
  { name: "Mechanized Infantry", weight: 9, map_icon: "truck", composition: () => ({ "Light Tanks": 5, "Supply Trucks": 10 }) },
  { name: "Offensive Army", weight: 7, map_icon: "tank", composition: () => ({ "Armored Cars": 13, "Light Tanks": 11, "Medium Tanks": 10, "Heavy Tanks": 8, "Supply Trucks": randomInt(6, 16) }) }
];

function pickBlankLineup() {
  const total = blankLineups.reduce((sum, lineup) => sum + lineup.weight, 0);
  let roll = Math.random() * total;
  for (const lineup of blankLineups) {
    roll -= lineup.weight;
    if (roll <= 0) return lineup;
  }
  return blankLineups[0];
}

export function makeRandomBlankDefender(tile: Tile, options?: { forceSpawn?: boolean }): Unit | null {
  if (!options?.forceSpawn && Math.random() < 0.3) return null;
  const lineup = pickBlankLineup();
  const vehicleComposition = lineup.composition();
  const total = Object.values(vehicleComposition).reduce((sum, count) => sum + Number(count), 0);
  const id = crypto.randomUUID();
  const spawnPoint = safeBlankDefenderSpawnPoint(tile, id);
  return {
    id,
    nation_id: BLANK_TILE_FACTION_ID,
    tile_id: tile.id,
    kind: blankUnitName(tile, lineup.name),
    unit_role: "division",
    map_icon: lineup.map_icon,
    strength: Math.max(1, total),
    manpower: Math.max(1, total),
    fuel: 0,
    immobile: false,
    vehicle_composition: vehicleComposition,
    map_x: spawnPoint.x,
    map_y: spawnPoint.y,
    movement_order: null,
    planned_movement_order: null,
    movement_group: null
  };
}

export function isBlankTile(tile: { owner_nation_id?: string | null }) {
  return !tile.owner_nation_id || tile.owner_nation_id === BLANK_TILE_FACTION_ID;
}
