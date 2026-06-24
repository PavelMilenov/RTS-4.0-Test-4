"use client";

import { CSSProperties, PointerEvent, WheelEvent as ReactWheelEvent, useEffect, useMemo, useRef, useState } from "react";
import { Anchor, Castle, Coins, Crosshair, Droplets, Factory, FlaskConical, Gem, MapPin, Pickaxe, Route, Save, Ship, Swords, Tent, Trash2, Truck, Warehouse } from "lucide-react";
import { BLANK_TILE_FACTION_ID, resourceTypes, terrainTypes, tileIcons } from "@/lib/nations";
import type { ActiveBattle, Nation, Tile, TileEdge, Unit } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { useFeedback } from "@/components/FeedbackProvider";
import { LoadingSpinner } from "@/components/command";
import { estimateMovementFuelCost } from "@/lib/fuel";
import { SPEED_PIXEL_SCALE, speedScaleOptions } from "@/lib/movement";
import type { TechCard } from "@/lib/types";
import { activeDoctrineModifiers, addDoctrineValue } from "@/lib/doctrines";
import { CAPITAL_CONSTRUCTION_COST, CAPITAL_UPGRADE_COSTS, MAX_CAPITAL_LEVEL, capitalLevelForTile, capitalTilesForNation } from "@/lib/capital";
import { vehicleMetadataLines } from "@/lib/vehicle-metadata";
import { resourceTileCurrentYield, resourceTileNextUpgrade } from "@/lib/resource-tile-upgrades";
import { assignedGeneralModifiers } from "@/lib/generals";

type PublicNation = Nation & {
  canonical_leader?: string;
  flag_url?: string;
  lore?: string;
  player_name?: string;
  ideology?: string;
  relations?: {
    allyNationIds?: string[];
    warNationIds?: string[];
  };
};

const iconMap: Record<string, React.ComponentType<{ size?: number; className?: string; style?: CSSProperties }>> = {
  capital: Castle,
  city: Factory,
  factory: Factory,
  warehouse: Warehouse,
  fortification: Tent,
  cannon: Crosshair,
  harbour: Ship,
  army: Swords,
  division: Swords,
  artillery: Crosshair,
  "superheavy artillery": Crosshair,
  "active battle": Swords
};

const traceTileTypes = [
  { value: "blank", label: "Blank" },
  { value: "factory", label: "Factory" },
  { value: "iron", label: "Iron mine" },
  { value: "research", label: "Research facility" },
  { value: "gold", label: "Gold mine" },
  { value: "oil", label: "Oil field" },
  { value: "harbour", label: "Harbour" },
  { value: "tungsten", label: "Tungsten mine" }
];

const traceStructureOptions = [
  { value: "", label: "None" },
  { value: "city", label: "City" },
  { value: "capital", label: "Capital" },
  { value: "warehouse", label: "Warehouse" },
  { value: "fortification", label: "Fortification" },
  { value: "harbour", label: "Harbour" },
  { value: "cannon", label: "Cannon" },
  { value: "artillery", label: "Artillery" },
  { value: "superheavy artillery", label: "Superheavy artillery" },
  { value: "division", label: "Division" },
  { value: "active battle", label: "Active battle" }
];

const ownerPaintTileTypeOptions = [
  { value: "keep", label: "Keep current type" },
  { value: "normal", label: "Normal/default tile" },
  ...traceTileTypes.filter((type) => type.value !== "blank").map((type) => ({ value: `resource:${type.value}`, label: type.label })),
  ...traceStructureOptions.filter((option) => option.value).map((option) => ({ value: `structure:${option.value}`, label: option.label }))
];

const subdivisionTileCounts = [4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512];
const MAP_MIN_SCALE = 1;
const MAP_MAX_SCALE = 150;
const GAMEPLAY_MAP_WIDTH_PX = 7000;
const GAMEPLAY_MAP_HEIGHT_PX = 3250;
const MOVEMENT_GAP_TOLERANCE_PX = 10;
const MAX_SUBDIVISION_TILE_SIDES = 128;
const MAP_VIEWPORT_LAST_STORAGE_KEY = "rts_map_viewport:last";
const MAP_GROUND_ICON_SCALE_STORAGE_KEY = "rts_map_ground_icon_scale";
const MAP_NAVAL_ICON_SCALE_STORAGE_KEY = "rts_map_naval_icon_scale";
type MapViewportState = { scale: number; pan: { x: number; y: number } };
const mapViewportMemory = new Map<string, MapViewportState>();
let groundIconScaleMemory = 7;
let navalIconScaleMemory = 7;
const DEFAULT_MAP_VIEWPORT_STATE: MapViewportState = { scale: 1, pan: { x: 0, y: 0 } };

function clampMapScale(value: number) {
  return Math.max(MAP_MIN_SCALE, Math.min(MAP_MAX_SCALE, value));
}

function parseStoredMapViewport(value: string | null): MapViewportState | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as { scale?: unknown; pan?: { x?: unknown; y?: unknown } };
    const savedScale = Number(parsed.scale);
    const savedPan = { x: Number(parsed.pan?.x), y: Number(parsed.pan?.y) };
    if (!Number.isFinite(savedScale) || !Number.isFinite(savedPan.x) || !Number.isFinite(savedPan.y)) return null;
    return { scale: clampMapScale(savedScale), pan: savedPan };
  } catch {
    return null;
  }
}

function readInitialMapViewport(): MapViewportState {
  const cached = mapViewportMemory.get(MAP_VIEWPORT_LAST_STORAGE_KEY);
  if (cached) return cached;
  if (typeof window === "undefined") return DEFAULT_MAP_VIEWPORT_STATE;
  const stored =
    parseStoredMapViewport(window.localStorage.getItem(MAP_VIEWPORT_LAST_STORAGE_KEY)) ??
    parseStoredMapViewport(window.sessionStorage.getItem(MAP_VIEWPORT_LAST_STORAGE_KEY)) ??
    parseStoredMapViewport(window.localStorage.getItem("rts_map_viewport:session")) ??
    parseStoredMapViewport(window.sessionStorage.getItem("rts_map_viewport:session"));
  return stored ?? DEFAULT_MAP_VIEWPORT_STATE;
}

function parseStoredIconScale(value: string | null) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(2, Math.min(28, parsed)) : null;
}

const constructionCosts: Record<string, { bp: number; rp: number; gold: number; currency?: number; fuel?: number; tungsten?: number }> = {
  "warehouse I": { bp: 1, rp: 1, gold: 1 },
  "warehouse II": { bp: 2, rp: 2, gold: 1 },
  "warehouse III": { bp: 5, rp: 5, gold: 5 },
  "city I": { bp: 5, rp: 5, gold: 5 },
  "city II": { bp: 10, rp: 10, gold: 10 },
  "fortification I": { bp: 1, rp: 1, gold: 0.5 },
  "fortification II": { bp: 2, rp: 2, gold: 1 },
  "fortification III": { bp: 3, rp: 3, gold: 2 },
  "capital I": CAPITAL_CONSTRUCTION_COST,
  "capital II": CAPITAL_UPGRADE_COSTS[2],
  "capital III": CAPITAL_UPGRADE_COSTS[3],
  "capital IV": CAPITAL_UPGRADE_COSTS[4],
  artillery: { bp: 3, rp: 2, gold: 1 }
};

const resourceIconMap: Record<string, React.ComponentType<{ size?: number; className?: string; style?: CSSProperties }>> = {
  factory: Factory,
  oil: Droplets,
  iron: Pickaxe,
  research: FlaskConical,
  gold: Coins,
  harbour: Anchor,
  tungsten: Gem
};

const resourceVisualColors: Record<string, string> = {
  factory: "#67407f",
  research: "#4f7f5a",
  oil: "#050505",
  gold: "#8f7535",
  harbour: "#5b7f9a",
  tungsten: "#5f6066",
  iron: "#5f6066"
};

const resourceOutlineRules = [
  { key: "capital", color: "#7f3333", matches: ["capital", "imperialcapital"] },
  { key: "harbour", color: resourceVisualColors.harbour, matches: ["harbour", "harbor"] },
  { key: "factory", color: resourceVisualColors.factory, matches: ["factory"] },
  { key: "research", color: resourceVisualColors.research, matches: ["research", "researchfacility"] },
  { key: "oil", color: resourceVisualColors.oil, matches: ["oil", "oilfield", "fuel", "fueltile"] },
  { key: "gold", color: resourceVisualColors.gold, matches: ["gold", "goldmine"] },
  { key: "tungsten", color: resourceVisualColors.tungsten, matches: ["tungsten", "tungstenmine"] }
] as const;

function normalizeResourceMarker(value: unknown) {
  return String(value ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function svgSafeId(value: string) {
  return value.replace(/[^A-Za-z0-9_-]/g, "_");
}

function tileResourceMarkers(tile: Tile) {
  const markers = new Set<string>();
  const rawTile = tile as Tile & { resourceType?: unknown; buildingType?: unknown; tileType?: unknown; structureType?: unknown };
  const add = (value: unknown) => {
    const normalized = normalizeResourceMarker(value);
    if (!normalized || normalized === "blank" || normalized === "none" || normalized === "normal" || normalized === "default" || normalized === "water") return;
    markers.add(normalized);
  };
  add(tile.resource_type);
  add(tile.terrain_type);
  add(rawTile.resourceType);
  add(rawTile.buildingType);
  add(rawTile.tileType);
  add(rawTile.structureType);
  for (const icon of tile.icons ?? []) add(icon);
  for (const [key, value] of Object.entries(tile.structure_levels ?? {})) {
    if (Number(value) > 0) add(key);
  }
  if (tile.capital_name) add("capital");
  return markers;
}

function tileResourceIconKey(tile: Tile) {
  const markers = tileResourceMarkers(tile);
  for (const key of Object.keys(resourceIconMap)) {
    if (markers.has(normalizeResourceMarker(key))) return key;
  }
  if (markers.has("harbor")) return "harbour";
  if (markers.has("oilfield") || markers.has("fuel") || markers.has("fueltile")) return "oil";
  if (markers.has("researchfacility")) return "research";
  if (markers.has("goldmine")) return "gold";
  if (markers.has("tungstenmine")) return "tungsten";
  return "";
}

function tileResourceOutlineColor(tile: Tile) {
  const markers = tileResourceMarkers(tile);
  for (const rule of resourceOutlineRules) {
    if (rule.matches.some((marker) => markers.has(marker))) return rule.color;
  }
  return null;
}

const shipIconPaths = {
  cargoShip: "/ship-icons/CargoShip.png",
  gunboat: "/ship-icons/Gunboat.png",
  destroyer: "/ship-icons/Destroyer.png",
  cruiser: "/ship-icons/Cruiser.png",
  heavyCruiser: "/ship-icons/HeavyCruiser.png",
  dreadnought: "/ship-icons/Dreadnought.png"
} as const;

function shipIconPathFor(kind: string | null | undefined, cargoShip = false) {
  const normalized = String(kind ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (cargoShip || normalized.includes("cargoship")) return shipIconPaths.cargoShip;
  if (normalized.includes("dreadnought")) return shipIconPaths.dreadnought;
  if (normalized.includes("heavycruiser")) return shipIconPaths.heavyCruiser;
  if (normalized.includes("destroyer")) return shipIconPaths.destroyer;
  if (normalized.includes("gunboat")) return shipIconPaths.gunboat;
  if (normalized.includes("cruiser")) return shipIconPaths.cruiser;
  return null;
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

type Bounds = { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number };
type TileGeometry = { polygon: Array<{ x: number; y: number }>; bounds: Bounds; centroid: { x: number; y: number }; polygonText: string };

function sameCollectionBySignature<T extends { id?: string | null }>(current: T[], next: T[], signature: (item: T) => string) {
  if (current.length !== next.length) return false;
  const currentById = new Map(current.map((item) => [item.id ?? "", signature(item)]));
  for (const item of next) {
    const id = item.id ?? "";
    if (!id || currentById.get(id) !== signature(item)) return false;
  }
  return true;
}

function tileSignature(tile: Tile) {
  return [
    tile.id,
    tile.x,
    tile.y,
    tile.owner_nation_id,
    tile.terrain_type,
    tile.resource_type,
    tile.capital_name,
    JSON.stringify(tile.icons ?? []),
    JSON.stringify(tile.structure_levels ?? {}),
    JSON.stringify(tile.polygon ?? [])
  ].join("|");
}

function edgeSignature(edge: TileEdge) {
  return [edge.id, edge.tile_a_id, edge.tile_b_id].join("|");
}

function unitSignature(unit: Unit) {
  return [
    unit.id,
    unit.kind,
    unit.nation_id,
    unit.tile_id,
    unit.map_x,
    unit.map_y,
    unit.immobile,
    unit.battle_lock_id,
    JSON.stringify(unit.vehicle_composition ?? {}),
    JSON.stringify(unit.movement_order ?? null),
    JSON.stringify(unit.planned_movement_order ?? null),
    JSON.stringify(unit.convoy_cargo ?? null),
    unit.is_cargo_ship,
    JSON.stringify(unit.cargo_ship ?? null),
    unit.ship_hp,
    unit.ship_max_hp,
    unit.ship_damage,
    unit.ship_reload_seconds,
    unit.ship_multi_target_max,
    unit.ship_selected_multi_target,
    unit.ship_target_id,
    unit.ship_last_fired_at
  ].join("|");
}

function nationSignature(nation: Nation) {
  return JSON.stringify(nation);
}

function boundsOverlapWithPadding(a: Bounds, b: Bounds, paddingX: number, paddingY: number) {
  return a.minX <= b.maxX + paddingX &&
    a.maxX >= b.minX - paddingX &&
    a.minY <= b.maxY + paddingY &&
    a.maxY >= b.minY - paddingY;
}

type IconProps = { size?: number; className?: string; style?: CSSProperties };
type MapBackgroundMetadata = {
  width: number;
  height: number;
  tileSize: number;
  columns: number;
  rows: number;
  format: "webp" | "png";
  basePath: string;
  sourceName?: string;
};
type VisibleBackgroundTile = {
  key: string;
  src: string;
  left: number;
  top: number;
  width: number;
  height: number;
};
function backgroundTileFor(metadata: MapBackgroundMetadata, row: number, col: number): VisibleBackgroundTile {
  const pixelLeft = col * metadata.tileSize;
  const pixelTop = row * metadata.tileSize;
  const pixelWidth = Math.min(metadata.tileSize, metadata.width - pixelLeft);
  const pixelHeight = Math.min(metadata.tileSize, metadata.height - pixelTop);
  return {
    key: `map-bg-${row}-${col}`,
    src: `${metadata.basePath}/z0/${row}/${col}.${metadata.format}`,
    left: (pixelLeft / metadata.width) * 100,
    top: (pixelTop / metadata.height) * 100,
    width: (pixelWidth / metadata.width) * 100,
    height: (pixelHeight / metadata.height) * 100
  };
}
function allBackgroundTiles(metadata: MapBackgroundMetadata): VisibleBackgroundTile[] {
  const tiles: VisibleBackgroundTile[] = [];
  for (let row = 0; row < metadata.rows; row += 1) {
    for (let col = 0; col < metadata.columns; col += 1) {
      tiles.push(backgroundTileFor(metadata, row, col));
    }
  }
  return tiles;
}
type TileCaptureEvent = {
  tileId: string;
  tileLabel: string;
  oldOwnerNationId: string;
  oldOwnerName: string;
  capturingNationId: string;
};
type ShipSunkEvent = {
  shipId: string;
  shipName: string;
  ownerNationId: string;
  killerShipName?: string | null;
  killerNationName?: string | null;
  cargoLost?: boolean;
};
type ShipShellEvent = {
  id: string;
  firingShipId: string;
  targetShipId: string;
  firingShipName: string;
  targetShipName: string;
  start: { x: number; y: number };
  end: { x: number; y: number };
  firedAt: string;
};
type ShellVisual = ShipShellEvent & { createdAtMs: number };
type UnitRenderState = { x: number; y: number; etaSeconds: number | null };
type UnitRenderCache = UnitRenderState & { lastTime: number; moving: boolean };
type DivisionMapIcon = "tank" | "truck" | "infantry" | "armored_car" | "artillery" | "anti_tank";

function TankSilhouette({ size = 16, className, style }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} style={style} aria-hidden="true">
      <g fill="currentColor">
        <rect x="10" y="39" width="42" height="10" rx="5" />
        <rect x="16" y="33" width="28" height="8" rx="2" />
        <path d="M25 25h19c3 0 6 3 6 6v3H21v-3c0-3 2-6 4-6Z" />
        <rect x="45" y="29" width="16" height="4" rx="1" />
        <rect x="19" y="43" width="5" height="3" rx="1" fill="#0f0f0f" opacity="0.55" />
        <rect x="29" y="43" width="5" height="3" rx="1" fill="#0f0f0f" opacity="0.55" />
        <rect x="39" y="43" width="5" height="3" rx="1" fill="#0f0f0f" opacity="0.55" />
      </g>
    </svg>
  );
}

function ArmoredCarSilhouette({ size = 16, className, style }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} style={style} aria-hidden="true">
      <g fill="currentColor">
        <path d="M10 38h7l5-10h24l7 10h4v9H10v-9Z" />
        <path d="M27 22h15c3 0 5 3 5 6v3H24v-4c0-3 1-5 3-5Z" />
        <rect x="45" y="25" width="14" height="3" rx="1" />
        <circle cx="22" cy="48" r="6" />
        <circle cx="48" cy="48" r="6" />
        <circle cx="22" cy="48" r="2.5" fill="#0f0f0f" opacity="0.7" />
        <circle cx="48" cy="48" r="2.5" fill="#0f0f0f" opacity="0.7" />
        <path d="M23 31h9l-2 6H18l2-4c1-1 2-2 3-2Z" fill="#0f0f0f" opacity="0.45" />
        <path d="M35 31h10l4 6H34l1-6Z" fill="#0f0f0f" opacity="0.45" />
      </g>
    </svg>
  );
}

function RifleSilhouette({ size = 16, className, style }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} style={style} aria-hidden="true">
      <g fill="currentColor">
        <rect x="14" y="28" width="32" height="5" rx="1" />
        <rect x="44" y="27" width="15" height="2.6" rx="1" />
        <path d="M10 32h13l-6 9H8c-2 0-3-2-2-4l4-5Z" />
        <path d="M31 32h7l4 11h-7l-4-11Z" />
        <path d="M23 33h12c-1 6-5 10-11 10h-5c4-2 5-6 4-10Z" fill="#0f0f0f" opacity="0.32" />
        <path d="M39 22h6l-2 7h-6l2-7Z" />
        <rect x="48" y="24" width="5" height="2" rx="1" />
      </g>
    </svg>
  );
}

function PakGunSilhouette({ size = 16, className, style }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} style={style} aria-hidden="true">
      <g fill="currentColor">
        <rect x="24" y="28" width="33" height="4" rx="1" />
        <rect x="54" y="27" width="7" height="2" rx="1" />
        <path d="M18 31h19l5 7H14l4-7Z" />
        <path d="M17 38h23l-7 9H10l7-9Z" />
        <circle cx="26" cy="46" r="8" />
        <circle cx="26" cy="46" r="3.5" fill="#0f0f0f" opacity="0.7" />
        <path d="M36 43l19 9h-8l-14-6 3-3Z" />
        <path d="M20 43L7 53h8l10-7-5-3Z" />
        <path d="M16 32l-6 5h8l5-5h-7Z" fill="#0f0f0f" opacity="0.35" />
      </g>
    </svg>
  );
}

function isConvoyUnit(unit: Unit | null | undefined) {
  return Boolean(unit?.unit_role === "convoy" || unit?.convoy_cargo || /convoy/i.test(unit?.kind ?? ""));
}

function isShipUnit(unit: Unit | null | undefined) {
  return Boolean(unit?.unit_role === "ship" || Number(unit?.ship_max_hp ?? unit?.ship_hp ?? 0) > 0 || /ship|destroyer|cruiser|battleship|naval/i.test(unit?.kind ?? ""));
}

function isCargoShipUnit(unit: Unit | null | undefined) {
  return Boolean(unit && isShipUnit(unit) && (unit.is_cargo_ship || unit.cargo_ship || /cargo\s*ship/i.test(unit.kind ?? "")));
}

const cargoResourceKeys = ["bp", "rp", "gold", "currency", "fuel", "tungsten", "uranium"] as const;

function isMilitaryConvoyUnit(unit: Unit | null | undefined) {
  return Boolean(unit?.convoy_cargo?.military || unit?.convoy_cargo?.escort_unit_ids?.length);
}

function convoyIconFor(unit: Unit) {
  const resource = String(unit.convoy_cargo?.resource_type ?? "").toLowerCase();
  if (resource === "fuel") return Droplets;
  if (resource === "gold" || resource === "currency") return Coins;
  return Truck;
}

function divisionLabelFor(unit: Unit) {
  if (unit.map_icon === "truck") return "TiR";
  if (unit.map_icon === "infantry") return "MI";
  if (unit.map_icon === "armored_car") return "AC";
  if (unit.map_icon === "artillery") return "HW";
  if (unit.map_icon === "anti_tank") return "AT";
  if (unit.map_icon === "tank") return "T";
  const entries = Object.entries(unit.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
  const totals = entries.reduce((acc, [modelName, count]) => {
    const haystack = modelName.toLowerCase();
    const amount = Number(count);
    if (/anti[- ]?tank|at gun|pak|tank destroyer|jagdpanzer/.test(haystack)) acc.anti_tank += amount;
    else if (/artillery|howitzer|field gun|cannon|spg|gun crew/.test(haystack)) acc.artillery += amount;
    else if (/armou?red car|scout car|recon car/.test(haystack)) acc.armored_car += amount;
    else if (/truck|transport|lorry/.test(haystack)) acc.truck += amount;
    else if (/infantry|militia|foot|rifle/.test(haystack)) acc.infantry += amount;
    else acc.tank += amount;
    return acc;
  }, { tank: 0, truck: 0, infantry: 0, armored_car: 0, artillery: 0, anti_tank: 0 } satisfies Record<DivisionMapIcon, number>);
  const icon = Object.entries(totals).sort((a, b) => b[1] - a[1])[0]?.[0] as DivisionMapIcon | undefined;
  if (icon === "truck") return "TiR";
  if (icon === "infantry") return "MI";
  if (icon === "armored_car") return "AC";
  if (icon === "artillery") return "HW";
  if (icon === "anti_tank") return "AT";
  return "T";
}

async function authedFetch(token: string | null, url: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${url}: ${data.error ?? "Request failed."}`);
  return data;
}

export function MapBoard() {
  const { profile, token, loading: authLoading } = useAuth();
  const { notify } = useFeedback();
  const [hasHydrated, setHasHydrated] = useState(false);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const convoyEventSeen = useRef(new Set<string>());
  const captureEventSeen = useRef(new Set<string>());
  const shipSunkEventSeen = useRef(new Set<string>());
  const panStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const dragPoint = useRef<number | null>(null);
  const dragPolygon = useRef<{ tileId: string; start: { x: number; y: number }; points: Array<{ x: number; y: number }>; currentPoints: Array<{ x: number; y: number }> } | null>(null);
  const tracePointAddedOnPointerDown = useRef(false);
  const lastRightPointerDown = useRef<{ x: number; y: number } | null>(null);
  const lastSavedTileSettings = useRef<Partial<Tile> | null>(null);
  const nearbySelectionCycle = useRef<{ x: number; y: number; ids: string[]; index: number } | null>(null);
  const suppressNextTileClick = useRef(false);
  const unitRenderCache = useRef(new Map<string, UnitRenderCache>());
  const [nations, setNations] = useState<PublicNation[]>([]);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [edges, setEdges] = useState<TileEdge[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [shellVisuals, setShellVisuals] = useState<ShellVisual[]>([]);
  const [activeBattles, setActiveBattles] = useState<Array<ActiveBattle & { tiles?: { label: string }; attacker?: Unit | null; defender?: Unit | null }>>([]);
  const [selectedBattleId, setSelectedBattleId] = useState<string | null>(null);
  const [militaryAccess, setMilitaryAccess] = useState<Array<{ from_nation_id: string; to_nation_id: string; active: boolean }>>([]);
  const [nationStats, setNationStats] = useState<Record<string, unknown> | null>(null);
  const [techCards, setTechCards] = useState<TechCard[]>([]);
  const [researchedTechIds, setResearchedTechIds] = useState<string[]>([]);
  const activeDoctrineMods = useMemo(() => activeDoctrineModifiers(techCards, researchedTechIds), [techCards, researchedTechIds]);

  function modifiersForDisplayedUnit(unit?: Unit | null) {
    if (!unit?.id) return activeDoctrineMods;
    const rawGeneralState = nationStats?.raw_private_json && typeof nationStats.raw_private_json === "object"
      ? nationStats.raw_private_json
      : nationStats;
    return [
      ...activeDoctrineMods,
      ...assignedGeneralModifiers(rawGeneralState, unit.id)
    ];
  }

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [selectedTileIds, setSelectedTileIds] = useState<string[]>([]);
  const [edgeStartId, setEdgeStartId] = useState<string | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);
  const [selectedUnplacedId, setSelectedUnplacedId] = useState<string | null>(null);
  const [selectionBox, setSelectionBox] = useState<{ startX: number; startY: number; currentX: number; currentY: number } | null>(null);
  const [moveRoute, setMoveRoute] = useState<string[]>([]);
  const [divisionMoveMode, setDivisionMoveMode] = useState(false);
  const [shipTargetSelectMode, setShipTargetSelectMode] = useState(false);
  const [failedShipIconPaths, setFailedShipIconPaths] = useState<Record<string, true>>({});
  const [foreignMovePrompt, setForeignMovePrompt] = useState<{ tile: Tile; owner: Nation } | null>(null);
  const [diplomacyDraft, setDiplomacyDraft] = useState({ request_type: "military_access", subject: "", body: "" });
  const [declaredWarTargets, setDeclaredWarTargets] = useState<string[]>([]);
  const [pendingRightClickPoint, setPendingRightClickPoint] = useState<{ x: number; y: number } | null>(null);
  const [animationNow, setAnimationNow] = useState(Date.now());
  const [editMode, setEditMode] = useState(false);
  const [drawPolygonMode, setDrawPolygonMode] = useState(false);
  const [traceSetupOpen, setTraceSetupOpen] = useState(false);
  const [mapTool, setMapTool] = useState<"select" | "create" | "draw" | "move" | "paintOwner" | "paintResource" | "paintStructure" | "neighbor" | "delete">("select");
  const [polygonPoints, setPolygonPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [traceCursor, setTraceCursor] = useState<{ x: number; y: number } | null>(null);
  const [polygonImportText, setPolygonImportText] = useState("");
  const [brushOwnerId, setBrushOwnerId] = useState(BLANK_TILE_FACTION_ID);
  const [ownerPaintTileType, setOwnerPaintTileType] = useState("keep");
  const [brushResource, setBrushResource] = useState("blank");
  const [brushStructure, setBrushStructure] = useState("warehouse");
  const [simpleRegionShape, setSimpleRegionShape] = useState<"circle" | "hex" | "square">("hex");
  const [simpleRegionSize, setSimpleRegionSize] = useState<"small" | "medium" | "large">("medium");
  const [autoTileCount, setAutoTileCount] = useState(12);
  const [mapIconSize, setMapIconSize] = useState(groundIconScaleMemory);
  const [navalIconSize, setNavalIconSize] = useState(navalIconScaleMemory);
  const [showUnitsOnMap, setShowUnitsOnMap] = useState(true);
  const [hideResourceIcons, setHideResourceIcons] = useState(false);
  const [showMapReference, setShowMapReference] = useState(true);
  const [mapBackground, setMapBackground] = useState<MapBackgroundMetadata | null>(null);
  const [mapBackgroundError, setMapBackgroundError] = useState("");
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "error">("saved");
  const [precisionMode, setPrecisionMode] = useState(false);
  const [scale, setScale] = useState(DEFAULT_MAP_VIEWPORT_STATE.scale);
  const [pan, setPan] = useState(DEFAULT_MAP_VIEWPORT_STATE.pan);
  const [viewportReady, setViewportReady] = useState(false);
  const viewportRef = useRef(DEFAULT_MAP_VIEWPORT_STATE);
  const restoredViewportKey = useRef<string | null>(null);
  const [construction, setConstruction] = useState("fortification I");
  const [capitalName, setCapitalName] = useState("");
  const [artilleryDraft, setArtilleryDraft] = useState({ attacker_unit_id: "", howitzer_class: "normal" });
  const [speedMultiplier, setSpeedMultiplier] = useState(1);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitComposition, setSplitComposition] = useState<Record<string, number>>({});
  const [escortUnitId, setEscortUnitId] = useState("");
  const [cargoDivisionId, setCargoDivisionId] = useState("");
  const [cargoDropTileId, setCargoDropTileId] = useState("");
  const [cargoResourceDraft, setCargoResourceDraft] = useState<Record<string, number>>({});
  const [message, setMessage] = useState("");
  const [actionBusy, setActionBusy] = useState("");
  const [draft, setDraft] = useState({
    label: "New tile",
    terrain_type: "blank",
    resource_type: "blank",
    owner_nation_id: BLANK_TILE_FACTION_ID,
    icons: [] as string[],
    notes: "",
    structure_levels: {} as Record<string, number>,
    capital_name: null as string | null
  });

  useEffect(() => {
    setHasHydrated(true);
  }, []);

  useEffect(() => {
    try {
      const savedGroundScale = parseStoredIconScale(window.localStorage.getItem(MAP_GROUND_ICON_SCALE_STORAGE_KEY));
      const savedNavalScale = parseStoredIconScale(window.localStorage.getItem(MAP_NAVAL_ICON_SCALE_STORAGE_KEY));
      if (savedGroundScale !== null) {
        groundIconScaleMemory = savedGroundScale;
        setMapIconSize(savedGroundScale);
      }
      if (savedNavalScale !== null) {
        navalIconScaleMemory = savedNavalScale;
        setNavalIconSize(savedNavalScale);
      }
    } catch {
      // Icon scale persistence is optional; defaults keep the map usable.
    }
  }, []);

  useEffect(() => {
    if (!hasHydrated) return;
    groundIconScaleMemory = mapIconSize;
    try {
      window.localStorage.setItem(MAP_GROUND_ICON_SCALE_STORAGE_KEY, String(mapIconSize));
    } catch {
      // Ignore storage failures in restricted previews.
    }
  }, [hasHydrated, mapIconSize]);

  useEffect(() => {
    if (!hasHydrated) return;
    navalIconScaleMemory = navalIconSize;
    try {
      window.localStorage.setItem(MAP_NAVAL_ICON_SCALE_STORAGE_KEY, String(navalIconSize));
    } catch {
      // Ignore storage failures in restricted previews.
    }
  }, [hasHydrated, navalIconSize]);

  function copiedTileDraft() {
    const previous = lastSavedTileSettings.current;
    return {
      label: `Region ${safeTiles.length + 1}`,
      terrain_type: String(previous?.terrain_type ?? "blank"),
      resource_type: String(previous?.resource_type ?? "blank"),
      owner_nation_id: previous?.owner_nation_id ?? brushOwnerId ?? BLANK_TILE_FACTION_ID,
      icons: Array.isArray(previous?.icons) ? previous.icons : [],
      notes: previous?.notes ?? "",
      structure_levels: { ...((previous?.structure_levels ?? {}) as Record<string, number>) },
      capital_name: previous?.capital_name ?? null
    };
  }

  const isAdmin = profile?.role === "admin";
  const safeTiles = useMemo(() => uniqueById(Array.isArray(tiles) ? tiles : []), [tiles]);
  const safeEdges = useMemo(() => uniqueById(Array.isArray(edges) ? edges : []), [edges]);
  const safeUnits = useMemo(() => uniqueById(Array.isArray(units) ? units : []), [units]);
  const tileById = useMemo(() => new Map(safeTiles.map((tile) => [tile.id, tile])), [safeTiles]);
  const unitById = useMemo(() => new Map(safeUnits.map((unit) => [unit.id, unit])), [safeUnits]);
  const nationById = useMemo(() => new Map(nations.map((nation) => [nation.id, nation])), [nations]);
  const neighborMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const ensure = (id: string) => {
      let set = map.get(id);
      if (!set) {
        set = new Set<string>();
        map.set(id, set);
      }
      return set;
    };
    for (const edge of safeEdges) {
      ensure(edge.tile_a_id).add(edge.tile_b_id);
      ensure(edge.tile_b_id).add(edge.tile_a_id);
    }
    return map;
  }, [safeEdges]);
  const tileGeometryById = useMemo(() => {
    const map = new Map<string, TileGeometry>();
    for (const tile of safeTiles) {
      const polygon = Array.isArray(tile.polygon) && tile.polygon.length >= 3
        ? tile.polygon
        : [
            { x: tile.x - 0.18, y: tile.y - 0.14 },
            { x: tile.x + 0.18, y: tile.y - 0.14 },
            { x: tile.x + 0.18, y: tile.y + 0.14 },
            { x: tile.x - 0.18, y: tile.y + 0.14 }
          ];
      map.set(tile.id, {
        polygon,
        bounds: polygonBounds(polygon),
        centroid: polygonCentroid(polygon),
        polygonText: polygonString(polygon)
      });
    }
    return map;
  }, [safeTiles]);
  const movementAdjacencyMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const ensure = (id: string) => {
      let set = map.get(id);
      if (!set) {
        set = new Set<string>();
        map.set(id, set);
      }
      return set;
    };
    const connect = (a: string, b: string) => {
      if (!a || !b || a === b) return;
      ensure(a).add(b);
      ensure(b).add(a);
    };
    for (const tile of safeTiles) ensure(tile.id);
    for (const edge of safeEdges) connect(edge.tile_a_id, edge.tile_b_id);

    const bucketSize = 2;
    const toleranceX = (MOVEMENT_GAP_TOLERANCE_PX / GAMEPLAY_MAP_WIDTH_PX) * 100;
    const toleranceY = (MOVEMENT_GAP_TOLERANCE_PX / GAMEPLAY_MAP_HEIGHT_PX) * 100;
    const buckets = new Map<string, string[]>();
    const bucketKey = (x: number, y: number) => `${x}:${y}`;
    for (const tile of safeTiles) {
      const geometry = tileGeometryById.get(tile.id);
      if (!geometry) continue;
      const minX = Math.floor((geometry.bounds.minX - toleranceX) / bucketSize);
      const maxX = Math.floor((geometry.bounds.maxX + toleranceX) / bucketSize);
      const minY = Math.floor((geometry.bounds.minY - toleranceY) / bucketSize);
      const maxY = Math.floor((geometry.bounds.maxY + toleranceY) / bucketSize);
      for (let bx = minX; bx <= maxX; bx += 1) {
        for (let by = minY; by <= maxY; by += 1) {
          const key = bucketKey(bx, by);
          const list = buckets.get(key) ?? [];
          list.push(tile.id);
          buckets.set(key, list);
        }
      }
    }

    const checked = new Set<string>();
    for (const tile of safeTiles) {
      const geometry = tileGeometryById.get(tile.id);
      if (!geometry) continue;
      const candidates = new Set<string>();
      const minX = Math.floor((geometry.bounds.minX - toleranceX) / bucketSize);
      const maxX = Math.floor((geometry.bounds.maxX + toleranceX) / bucketSize);
      const minY = Math.floor((geometry.bounds.minY - toleranceY) / bucketSize);
      const maxY = Math.floor((geometry.bounds.maxY + toleranceY) / bucketSize);
      for (let bx = minX; bx <= maxX; bx += 1) {
        for (let by = minY; by <= maxY; by += 1) {
          for (const candidateId of buckets.get(bucketKey(bx, by)) ?? []) candidates.add(candidateId);
        }
      }
      for (const candidateId of candidates) {
        if (candidateId === tile.id || map.get(tile.id)?.has(candidateId)) continue;
        const pairKey = tile.id < candidateId ? `${tile.id}|${candidateId}` : `${candidateId}|${tile.id}`;
        if (checked.has(pairKey)) continue;
        checked.add(pairKey);
        const candidate = tileById.get(candidateId);
        const candidateGeometry = candidate ? tileGeometryById.get(candidate.id) : null;
        if (!candidate || !candidateGeometry) continue;
        if (!boundsOverlapWithPadding(geometry.bounds, candidateGeometry.bounds, toleranceX, toleranceY)) continue;
        if (tileEdgeDistancePixels(tile, candidate) <= MOVEMENT_GAP_TOLERANCE_PX) connect(tile.id, candidate.id);
      }
    }
    return map;
  }, [safeEdges, safeTiles, tileById, tileGeometryById]);
  function canControlUnit(unit: Unit | null | undefined) {
    return Boolean(unit && (isAdmin || unit.nation_id === profile?.nation_id));
  }
  function canSelectUnit(unit: Unit | null | undefined) {
    return Boolean(unit && unit.tile_id !== "unplaced");
  }
  const selectedTile = selectedTileId ? tileById.get(selectedTileId) ?? null : null;
  const selectedTiles = selectedTileIds.flatMap((id) => {
    const tile = tileById.get(id);
    return tile ? [tile] : [];
  });
  const selectedResourceYield = resourceTileCurrentYield(selectedTile);
  const selectedResourceUpgrade = selectedResourceYield ? resourceTileNextUpgrade(selectedTile) : null;
  const canUpgradeSelectedResourceTile = Boolean(selectedTile && selectedResourceYield && (isAdmin || selectedTile.owner_nation_id === profile?.nation_id));
  const selectedUnit = (selectedUnitIds[0] ?? selectedUnitId) ? unitById.get(selectedUnitIds[0] ?? selectedUnitId ?? "") ?? null : null;
  const selectedUnits = selectedUnitIds.flatMap((id) => {
    const unit = unitById.get(id);
    return unit ? [unit] : [];
  });
  const selectedMovementUnits = (selectedUnits.length > 1 ? selectedUnits : selectedUnit ? [selectedUnit] : [])
    .filter((unit) => !isConvoyUnit(unit) && canControlUnit(unit));
  const selectedMovementUnitIds = selectedMovementUnits.map((unit) => unit.id).join("|");
  const selectedMovementPlanKey = selectedMovementUnits.map((unit) => `${unit.id}:${unit.planned_movement_order ? "planned" : "idle"}`).join("|");
  const selectedMovementPositionKey = selectedMovementUnits.map((unit) => `${unit.id}:${unit.tile_id}:${unit.planned_movement_order?.destination_tile_id ?? ""}`).join("|");
  const artilleryUnits = useMemo(() => safeUnits.filter((unit) => /spg|artillery/i.test(unit.kind)), [safeUnits]);
  const selectedArtilleryUnit = unitById.get(artilleryDraft.attacker_unit_id) ?? null;
  const playerUnits = useMemo(() => safeUnits.filter((unit) => unit.nation_id === profile?.nation_id && unit.tile_id !== "unplaced"), [profile?.nation_id, safeUnits]);
  const unplacedUnits = useMemo(() => safeUnits.filter((unit) => unit.nation_id === profile?.nation_id && unit.tile_id === "unplaced"), [profile?.nation_id, safeUnits]);
  const selectedTilePlaceableDivisions = useMemo(() => safeUnits.filter((unit) => {
    if (unit.tile_id !== "unplaced") return false;
    if (!selectedTile) return false;
    if (isShipUnit(unit)) {
      return selectedTile.resource_type === "harbour" || selectedTile.terrain_type === "harbour" || selectedTile.icons.includes("harbour");
    }
    if (isAdmin) return !selectedTile.owner_nation_id || unit.nation_id === selectedTile.owner_nation_id;
    return unit.nation_id === profile?.nation_id && selectedTile.owner_nation_id === profile?.nation_id;
  }), [isAdmin, profile?.nation_id, safeUnits, selectedTile]);
  const blankTileFaction = nationById.get(BLANK_TILE_FACTION_ID) ?? null;
  function tilesConnected(a: string | null | undefined, b: string | null | undefined) {
    return Boolean(a && b && neighborMap.get(a)?.has(b));
  }
  function canAddRouteTile(tileId: string) {
    if (!divisionMoveMode || !selectedMovementUnits.length) return false;
    const routeStartTileId = moveRoute.at(-1) ?? null;
    if (routeStartTileId) return tilesAdjacentForMovement(routeStartTileId, tileId);
    return selectedMovementUnits.every((unit) => tilesAdjacentForMovement(unit.tile_id, tileId));
  }
  const validNeighborIds = useMemo(() => new Set(
    divisionMoveMode && selectedMovementUnits.length
      ? safeTiles.filter((tile) => canAddRouteTile(tile.id)).map((tile) => tile.id)
      : []
  ), [divisionMoveMode, safeTiles, selectedMovementPositionKey, moveRoute, movementAdjacencyMap]);
  const rawStats = ((nationStats?.raw_private_json ?? {}) as Record<string, unknown>) ?? {};
  const tankModels = {
    ...(((rawStats.tank_models ?? rawStats.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {}),
    ...(((nationStats?.tank_models ?? nationStats?.vehicle_inventory ?? {}) as Record<string, unknown>) ?? {})
  };
  const enemyNationIds = Array.isArray(nationStats?.enemies)
    ? nationStats.enemies as string[]
    : Array.isArray(rawStats.enemies)
      ? rawStats.enemies as string[]
      : [];
  const safeEnemyNationIds = enemyNationIds.filter((id) => id && id !== profile?.nation_id);
  const alliedNationIds = Array.from(new Set([
    ...(Array.isArray(nationStats?.alliances) ? nationStats.alliances as string[] : []),
    ...(Array.isArray(rawStats.alliances) ? rawStats.alliances as string[] : []),
    ...(Array.isArray(nationStats?.alliance) ? nationStats.alliance as string[] : []),
    ...(Array.isArray(rawStats.alliance) ? rawStats.alliance as string[] : [])
  ]));
  const routeDistance = moveRoute.length;
  const routeCaptureTargets = selectedUnit ? moveRoute.filter((tileId) => {
    const tile = tileById.get(tileId);
    return Boolean(tile?.owner_nation_id && tile.owner_nation_id !== selectedUnit.nation_id);
  }).length : 0;
  const availableFuel = Number(nationStats?.fuel ?? 0);
  const visibleBackgroundTiles = useMemo<VisibleBackgroundTile[]>(() => {
    if (!mapBackground) return [];
    if (
      frameSize.width <= 0 ||
      frameSize.height <= 0 ||
      !Number.isFinite(scale) ||
      scale <= 0 ||
      !Number.isFinite(pan.x) ||
      !Number.isFinite(pan.y)
    ) {
      return allBackgroundTiles(mapBackground);
    }
    const bufferPercent = 8;
    const left = Math.max(0, ((-pan.x) / (frameSize.width * scale)) * 100 - bufferPercent);
    const top = Math.max(0, ((-pan.y) / (frameSize.height * scale)) * 100 - bufferPercent);
    const right = Math.min(100, (((frameSize.width - pan.x) / (frameSize.width * scale)) * 100) + bufferPercent);
    const bottom = Math.min(100, (((frameSize.height - pan.y) / (frameSize.height * scale)) * 100) + bufferPercent);
    const tileWidthPercent = (mapBackground.tileSize / mapBackground.width) * 100;
    const tileHeightPercent = (mapBackground.tileSize / mapBackground.height) * 100;
    if (
      !Number.isFinite(left) ||
      !Number.isFinite(top) ||
      !Number.isFinite(right) ||
      !Number.isFinite(bottom) ||
      !Number.isFinite(tileWidthPercent) ||
      !Number.isFinite(tileHeightPercent) ||
      tileWidthPercent <= 0 ||
      tileHeightPercent <= 0
    ) {
      return allBackgroundTiles(mapBackground);
    }
    const startCol = Math.max(0, Math.floor(left / tileWidthPercent));
    const endCol = Math.min(mapBackground.columns - 1, Math.floor(right / tileWidthPercent));
    const startRow = Math.max(0, Math.floor(top / tileHeightPercent));
    const endRow = Math.min(mapBackground.rows - 1, Math.floor(bottom / tileHeightPercent));
    if (startCol > endCol || startRow > endRow) return allBackgroundTiles(mapBackground);
    const tilesToRender: VisibleBackgroundTile[] = [];
    for (let row = startRow; row <= endRow; row += 1) {
      for (let col = startCol; col <= endCol; col += 1) {
        tilesToRender.push(backgroundTileFor(mapBackground, row, col));
      }
    }
    return tilesToRender.length ? tilesToRender : allBackgroundTiles(mapBackground);
  }, [frameSize.height, frameSize.width, mapBackground, pan.x, pan.y, scale]);
  const artilleryRange = artilleryDraft.howitzer_class === "superheavy-fixed" ? 4 : artilleryDraft.howitzer_class === "superheavy-mobile" ? 3 : 2;
  const artilleryTargetDistance = selectedArtilleryUnit && selectedTile ? connectedDistance(selectedArtilleryUnit.tile_id, selectedTile.id) : null;
  const selectedUnitComposition = Object.entries(selectedUnit?.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
  const selectedUnitTotal = selectedUnitComposition.reduce((sum, [, count]) => sum + Number(count), 0);
  const selectedUnitIsConvoy = isConvoyUnit(selectedUnit);
  const selectedUnitIsShip = isShipUnit(selectedUnit);
  const selectedUnitIsCargoShip = isCargoShipUnit(selectedUnit);
  const selectedUnitIsMine = canControlUnit(selectedUnit);
  const selectedConvoyEscortIds = selectedUnit?.convoy_cargo?.escort_unit_ids ?? [];
  const sameTileEscortOptions = useMemo(() => selectedUnitIsConvoy && selectedUnit
    ? safeUnits.filter((unit) =>
      unit.id !== selectedUnit.id &&
      unit.tile_id === selectedUnit.tile_id &&
      unit.nation_id === selectedUnit.nation_id &&
      !isConvoyUnit(unit) &&
      !unit.immobile &&
      !unit.battle_lock_id
    )
    : [], [safeUnits, selectedUnit, selectedUnitIsConvoy]);
  const controllableMapUnits = useMemo(
    () => (isAdmin ? safeUnits.filter((unit) => unit.tile_id !== "unplaced") : playerUnits),
    [isAdmin, playerUnits, safeUnits]
  );
  const visibleMovementOrderUnits = useMemo(
    () => safeUnits.filter((unit) => !isConvoyUnit(unit) && unit.movement_order && (isAdmin || unit.nation_id === profile?.nation_id)),
    [isAdmin, profile?.nation_id, safeUnits]
  );
  const visiblePlannedMovementUnits = useMemo(
    () => safeUnits.filter((unit) => !isConvoyUnit(unit) && unit.planned_movement_order && (isAdmin || unit.nation_id === profile?.nation_id)),
    [isAdmin, profile?.nation_id, safeUnits]
  );
  const placedUnits = useMemo(() => safeUnits.filter((unit) => unit.tile_id !== "unplaced"), [safeUnits]);
  const selectedViewRangeUnits = useMemo(() => {
    const selectedIds = new Set([selectedUnitId, ...selectedUnitIds].filter(Boolean));
    if (!selectedIds.size) return [];
    return safeUnits.filter((unit) =>
      unit.tile_id !== "unplaced" &&
      !isConvoyUnit(unit) &&
      selectedIds.has(unit.id) &&
      (isAdmin || unit.nation_id === profile?.nation_id)
    );
  }, [isAdmin, profile?.nation_id, safeUnits, selectedUnitId, selectedUnitIds]);
  const unitRenderStates = useMemo(() => {
    const states = new Map<string, UnitRenderState>();
    for (const unit of safeUnits) states.set(unit.id, calculateUnitRenderState(unit));
    return states;
  }, [safeUnits, safeTiles, animationNow]);
  const cargoLoadableDivisions = useMemo(() => {
    if (!selectedUnit || !selectedUnitIsCargoShip || selectedUnit.cargo_ship?.mode && selectedUnit.cargo_ship.mode !== "empty") return [];
    const shipPoint = unitRenderStates.get(selectedUnit.id);
    if (!shipPoint) return [];
    const range = viewRangePixelsForUnit(selectedUnit);
    return safeUnits.filter((unit) => {
      if (unit.id === selectedUnit.id || unit.nation_id !== selectedUnit.nation_id || isShipUnit(unit) || isConvoyUnit(unit) || unit.immobile || unit.battle_lock_id || unit.movement_order) return false;
      const point = unitRenderStates.get(unit.id);
      if (!point) return false;
      return Math.hypot(((shipPoint.x - point.x) / 100) * GAMEPLAY_MAP_WIDTH_PX, ((shipPoint.y - point.y) / 100) * GAMEPLAY_MAP_HEIGHT_PX) <= range;
    });
  }, [safeUnits, selectedUnit, selectedUnitIsCargoShip, unitRenderStates]);
  const cargoDropoffTiles = useMemo(() => {
    if (!selectedUnit || !selectedUnitIsCargoShip || selectedUnit.cargo_ship?.mode !== "units") return [];
    const shipPoint = unitRenderStates.get(selectedUnit.id);
    if (!shipPoint) return [];
    const range = viewRangePixelsForUnit(selectedUnit);
    return safeTiles.filter((tile) => Math.hypot(((shipPoint.x - tile.x) / 100) * GAMEPLAY_MAP_WIDTH_PX, ((shipPoint.y - tile.y) / 100) * GAMEPLAY_MAP_HEIGHT_PX) <= range);
  }, [safeTiles, selectedUnit, selectedUnitIsCargoShip, unitRenderStates]);
  const mapViewportStorageKey = `rts_map_viewport:${profile?.id ?? "session"}`;
  const mapZoomStorageKey = `rts_map_zoom:${profile?.id ?? "session"}`;
  const playerActiveBattle = activeBattles.find((battle) =>
    battle.status === "active" &&
    (battle.attacker?.nation_id === profile?.nation_id || battle.defender?.nation_id === profile?.nation_id)
  );
  const selectedBattle = activeBattles.find((battle) => battle.id === selectedBattleId) ?? null;

  function announce(tone: "success" | "error" | "info", title: string, detail?: string) {
    setMessage(detail ?? title);
    notify({ tone, title, detail });
  }

  function compositionEntries(unit: Unit | null | undefined) {
    return Object.entries(unit?.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
  }

  function showCaptureNotice(event: TileCaptureEvent) {
    if (!event.capturingNationId || (profile?.role !== "admin" && event.capturingNationId !== profile?.nation_id)) return;
    const eventKey = `${event.tileId}:${event.oldOwnerNationId}:${event.capturingNationId}`;
    if (captureEventSeen.current.has(eventKey)) return;
    captureEventSeen.current.add(eventKey);
    notify({
      tone: "success",
      title: "Tile captured",
      detail: `You have captured a tile from ${event.oldOwnerName}.`
    });
    window.setTimeout(() => captureEventSeen.current.delete(eventKey), 7000);
  }

  async function load(options: { silent?: boolean } = {}) {
    if (authLoading) return;
    if (!profile) {
      if (!options.silent) {
        setLoading(false);
        setLoadError("Log in to load the strategic map.");
      }
      return;
    }
    if (!options.silent) {
      setLoading(true);
      setLoadError("");
    }
    try {
      const [nationData, tileData, edgeData, unitData, meData, accessData, battleData, techData] = await Promise.all([
        authedFetch(token, "/api/nations"),
        authedFetch(token, "/api/tiles"),
        authedFetch(token, "/api/edges"),
        authedFetch(token, "/api/units"),
        authedFetch(token, "/api/me"),
        authedFetch(token, "/api/military-access").catch(() => []),
        authedFetch(token, "/api/battles").catch(() => []),
        authedFetch(token, "/api/tech").catch(() => ({ cards: [], researched: [] }))
      ]);
      const nextNations = uniqueById(Array.isArray(nationData) ? nationData : []);
      const nextTiles = uniqueById(Array.isArray(tileData) ? tileData : []);
      const nextEdges = uniqueById(Array.isArray(edgeData) ? edgeData : []);
      const nextUnits = uniqueById(Array.isArray(unitData) ? unitData : []);
      setNations((current) => sameCollectionBySignature(current, nextNations, nationSignature) ? current : nextNations);
      setTiles((current) => sameCollectionBySignature(current, nextTiles, tileSignature) ? current : nextTiles);
      setEdges((current) => sameCollectionBySignature(current, nextEdges, edgeSignature) ? current : nextEdges);
      setUnits((current) => sameCollectionBySignature(current, nextUnits, unitSignature) ? current : nextUnits);
      setMilitaryAccess(Array.isArray(accessData) ? accessData : []);
      setActiveBattles(Array.isArray(battleData) ? battleData : []);
      setNationStats((meData?.stats ?? null) as Record<string, unknown> | null);
      setTechCards(Array.isArray(techData.cards) ? techData.cards : []);
      setResearchedTechIds(Array.isArray(techData.researched) ? techData.researched : []);
    } catch (error) {
      if (!options.silent) {
        setLoadError(error instanceof Error ? error.message : "Could not load map data.");
        setNations([]);
        setTiles([]);
        setEdges([]);
        setUnits([]);
      }
    } finally {
      if (!options.silent) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [authLoading, token, profile?.id, profile?.role, profile?.nation_id]);

  useEffect(() => {
    if (authLoading || !profile) return;
    const timer = window.setInterval(() => {
      void load({ silent: true });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [authLoading, token, profile?.id, profile?.role, profile?.nation_id]);

  useEffect(() => {
    if (authLoading || !profile) return;
    if (restoredViewportKey.current === mapViewportStorageKey) {
      setViewportReady(true);
      return;
    }
    try {
      setViewportReady(false);
      const cachedViewport = mapViewportMemory.get(mapViewportStorageKey) ?? mapViewportMemory.get(MAP_VIEWPORT_LAST_STORAGE_KEY);
      const savedViewport =
        cachedViewport ??
        parseStoredMapViewport(window.localStorage.getItem(mapViewportStorageKey)) ??
        parseStoredMapViewport(window.sessionStorage.getItem(mapViewportStorageKey)) ??
        parseStoredMapViewport(window.localStorage.getItem(MAP_VIEWPORT_LAST_STORAGE_KEY)) ??
        parseStoredMapViewport(window.sessionStorage.getItem(MAP_VIEWPORT_LAST_STORAGE_KEY)) ??
        parseStoredMapViewport(window.localStorage.getItem("rts_map_viewport:session")) ??
        parseStoredMapViewport(window.sessionStorage.getItem("rts_map_viewport:session"));
      if (savedViewport) {
        viewportRef.current = savedViewport;
        setScale(savedViewport.scale);
        setPan(savedViewport.pan);
      } else {
        const saved = window.localStorage.getItem(mapZoomStorageKey) ?? window.localStorage.getItem("rts_map_zoom");
        const parsed = Number(saved);
        if (Number.isFinite(parsed)) {
          const nextViewport = { scale: clampMapScale(parsed), pan: viewportRef.current.pan };
          viewportRef.current = nextViewport;
          setScale(nextViewport.scale);
          setPan(nextViewport.pan);
        }
      }
      restoredViewportKey.current = mapViewportStorageKey;
      setViewportReady(true);
    } catch {
      restoredViewportKey.current = mapViewportStorageKey;
      setViewportReady(true);
      // Zoom persistence is a convenience; map rendering should continue if storage is unavailable.
    }
  }, [authLoading, profile?.id, mapViewportStorageKey, mapZoomStorageKey]);

  useEffect(() => {
    if (authLoading || !profile || !viewportReady) return;
    const viewportState = { scale, pan };
    viewportRef.current = viewportState;
    mapViewportMemory.set(mapViewportStorageKey, viewportState);
    mapViewportMemory.set(MAP_VIEWPORT_LAST_STORAGE_KEY, viewportState);
    try {
      const viewport = JSON.stringify(viewportState);
      window.localStorage.setItem(mapViewportStorageKey, viewport);
      window.sessionStorage.setItem(mapViewportStorageKey, viewport);
      window.localStorage.setItem(MAP_VIEWPORT_LAST_STORAGE_KEY, viewport);
      window.sessionStorage.setItem(MAP_VIEWPORT_LAST_STORAGE_KEY, viewport);
      window.localStorage.setItem(mapZoomStorageKey, String(scale));
      window.localStorage.setItem("rts_map_zoom", String(scale));
    } catch {
      // Ignore private browsing/storage failures.
    }
  }, [authLoading, profile?.id, viewportReady, mapViewportStorageKey, mapZoomStorageKey, scale, pan]);

  useEffect(() => {
    if (authLoading || !profile || !viewportReady) return;
    function persistBeforeLeavingMap() {
      const viewportState = viewportRef.current;
      mapViewportMemory.set(mapViewportStorageKey, viewportState);
      mapViewportMemory.set(MAP_VIEWPORT_LAST_STORAGE_KEY, viewportState);
      try {
        const viewport = JSON.stringify(viewportState);
        window.localStorage.setItem(mapViewportStorageKey, viewport);
        window.sessionStorage.setItem(mapViewportStorageKey, viewport);
        window.localStorage.setItem(MAP_VIEWPORT_LAST_STORAGE_KEY, viewport);
        window.sessionStorage.setItem(MAP_VIEWPORT_LAST_STORAGE_KEY, viewport);
        window.localStorage.setItem(mapZoomStorageKey, String(scale));
        window.localStorage.setItem("rts_map_zoom", String(scale));
      } catch {
        // Storage may be disabled in restricted previews; the module cache still handles SPA tab switches.
      }
    }
    function persistWhenHidden() {
      if (document.visibilityState === "hidden") persistBeforeLeavingMap();
    }
    window.addEventListener("pagehide", persistBeforeLeavingMap);
    window.addEventListener("beforeunload", persistBeforeLeavingMap);
    document.addEventListener("visibilitychange", persistWhenHidden);
    return () => {
      persistBeforeLeavingMap();
      window.removeEventListener("pagehide", persistBeforeLeavingMap);
      window.removeEventListener("beforeunload", persistBeforeLeavingMap);
      document.removeEventListener("visibilitychange", persistWhenHidden);
    };
  }, [authLoading, profile?.id, viewportReady, mapViewportStorageKey, mapZoomStorageKey]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const blockPageScroll = (event: globalThis.WheelEvent) => {
      event.preventDefault();
    };
    frame.addEventListener("wheel", blockPageScroll, { passive: false });
    return () => frame.removeEventListener("wheel", blockPageScroll);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/map-background/metadata.json", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((metadata) => {
        if (cancelled) return;
        if (metadata && Number(metadata.width) > 0 && Number(metadata.height) > 0 && Number(metadata.tileSize) > 0) {
          setMapBackground({
            width: Number(metadata.width),
            height: Number(metadata.height),
            tileSize: Number(metadata.tileSize),
            columns: Number(metadata.columns),
            rows: Number(metadata.rows),
            format: metadata.format === "png" ? "png" : "webp",
            basePath: String(metadata.basePath || "/map-background"),
            sourceName: metadata.sourceName ? String(metadata.sourceName) : undefined
          });
          setMapBackgroundError("");
        } else {
          setMapBackground(null);
          setMapBackgroundError("");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMapBackground(null);
          setMapBackgroundError("No tiled map background metadata found. Using placeholder map.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const updateFrameSize = () => {
      const rect = frame.getBoundingClientRect();
      setFrameSize({ width: rect.width, height: rect.height });
    };
    updateFrameSize();
    const observer = new ResizeObserver(updateFrameSize);
    observer.observe(frame);
    window.addEventListener("resize", updateFrameSize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateFrameSize);
    };
  }, []);

  useEffect(() => {
    if (!viewportReady) return;
    commitViewport(viewportRef.current);
  }, [frameSize.width, frameSize.height, mapBackground?.width, mapBackground?.height, viewportReady]);

  const hasMovementTickWork = useMemo(() => {
    if (safeUnits.some((unit) => unit.movement_order)) return true;
    const combatShips = safeUnits.filter((unit) => isShipUnit(unit) && unit.tile_id !== "unplaced" && !unit.immobile);
    if (combatShips.some((unit) => unit.ship_target_id)) return true;
    for (let i = 0; i < combatShips.length; i += 1) {
      const ship = combatShips[i];
      const shipPoint = unitRenderStates.get(ship.id);
      if (!shipPoint) continue;
      const range = viewRangePixelsForUnit(ship);
      for (let j = i + 1; j < combatShips.length; j += 1) {
        const other = combatShips[j];
        if (!ship.nation_id || !other.nation_id || ship.nation_id === other.nation_id) continue;
        const otherPoint = unitRenderStates.get(other.id);
        if (!otherPoint) continue;
        const otherRange = viewRangePixelsForUnit(other);
        const distance = Math.hypot(shipPoint.x - otherPoint.x, shipPoint.y - otherPoint.y);
        if (distance <= Math.max(range, otherRange)) return true;
      }
    }
    return false;
  }, [safeUnits, unitRenderStates]);

  useEffect(() => {
    if (!hasMovementTickWork) return;
    let frame = 0;
    let lastAnimationUpdate = 0;
    function animate() {
      const now = Date.now();
      if (now - lastAnimationUpdate >= 50) {
        lastAnimationUpdate = now;
        setAnimationNow(now);
      }
      frame = window.requestAnimationFrame(animate);
    }
    frame = window.requestAnimationFrame(animate);
    const timer = window.setInterval(async () => {
      try {
        const payload = await authedFetch(token, "/api/units", { method: "POST", body: JSON.stringify({ action: "movement-tick" }) });
        if (Array.isArray(payload.units)) {
          if (Array.isArray(payload.capturedTiles)) {
            for (const event of payload.capturedTiles as TileCaptureEvent[]) showCaptureNotice(event);
          }
          if (Array.isArray(payload.noFuelEvents) && payload.noFuelEvents.length) {
            notify({ tone: "error", title: "No Fuel!", detail: "Capture cancelled. The unit remained at its current valid position." });
          }
          if (Array.isArray(payload.shipSunkEvents)) {
            for (const event of payload.shipSunkEvents as ShipSunkEvent[]) {
              if (event.ownerNationId !== profile?.nation_id || shipSunkEventSeen.current.has(event.shipId)) continue;
              shipSunkEventSeen.current.add(event.shipId);
              const killerText = event.killerShipName
                ? ` by ${event.killerShipName}${event.killerNationName ? `, ${event.killerNationName}` : ""}`
                : "";
              notify({ tone: "error", title: "Ship sunk", detail: `${event.shipName} has been sunk${killerText}.${event.cargoLost ? " All cargo was lost." : ""}` });
            }
          }
          if (Array.isArray(payload.shellEvents) && payload.shellEvents.length) {
            setShellVisuals((current) => [
              ...current.filter((shell) => Date.now() - shell.createdAtMs < 1000),
              ...(payload.shellEvents as ShipShellEvent[]).map((event) => ({
                ...event,
                createdAtMs: new Date(event.firedAt).getTime() || Date.now()
              }))
            ]);
          }
          for (const unit of payload.units as Unit[]) {
            if (!unit.convoy_cargo) continue;
            const status = unit.convoy_cargo.status;
            const eventKey = `${unit.id}:${status}:${unit.convoy_cargo.delivered_at ?? unit.convoy_cargo.intercepted_at ?? ""}`;
            if (convoyEventSeen.current.has(eventKey)) continue;
            if (status === "returning" && unit.convoy_cargo.delivered_at) {
              convoyEventSeen.current.add(eventKey);
              notify({ tone: "success", title: "Convoy delivered", detail: `${unit.convoy_cargo.amount} ${unit.convoy_cargo.resource_type.toUpperCase()} reached its destination.` });
              window.setTimeout(() => convoyEventSeen.current.delete(eventKey), 7000);
            }
            if (status === "intercepted") {
              convoyEventSeen.current.add(eventKey);
              notify({ tone: "error", title: "Convoy intercepted", detail: "An enemy division has stopped a supply convoy." });
              window.setTimeout(() => convoyEventSeen.current.delete(eventKey), 7000);
            }
          }
          const nextUnits = uniqueById(payload.units as Unit[]);
          setUnits((current) => sameCollectionBySignature(current, nextUnits, unitSignature) ? current : nextUnits);
        }
      } catch {
        // Movement ticking is best-effort in local/demo mode.
      }
    }, 100);
    return () => {
      window.clearInterval(timer);
      window.cancelAnimationFrame(frame);
    };
  }, [safeUnits, token]);

  useEffect(() => {
    if (!shellVisuals.length) return;
    const frame = window.requestAnimationFrame(() => {
      const now = Date.now();
      setAnimationNow(now);
      setShellVisuals((current) => current.filter((shell) => now - shell.createdAtMs < 1000));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [shellVisuals, animationNow]);

  useEffect(() => {
    function refreshWhenVisible() {
      if (document.visibilityState === "visible") void load();
    }
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [authLoading, token]);

  useEffect(() => {
    if (loading || authLoading) return;
    const payload = {
      saved_at: new Date().toISOString(),
      tiles: safeTiles,
      edges: safeEdges
    };
    try {
      setSaveStatus("saving");
      window.localStorage.setItem("rts_map_autosave", JSON.stringify(payload));
      const timer = window.setTimeout(() => setSaveStatus("saved"), 220);
      return () => window.clearTimeout(timer);
    } catch {
      setSaveStatus("error");
    }
  }, [authLoading, loading, safeEdges, safeTiles]);

  useEffect(() => {
    if (!selectedTile) return;
    setDraft({
      label: selectedTile.label,
      terrain_type: selectedTile.terrain_type,
      resource_type: selectedTile.resource_type,
      owner_nation_id: selectedTile.owner_nation_id ?? BLANK_TILE_FACTION_ID,
      icons: selectedTile.icons ?? [],
      notes: selectedTile.notes ?? "",
      structure_levels: { ...((selectedTile.structure_levels ?? {}) as Record<string, number>) },
      capital_name: selectedTile.capital_name ?? null
    });
    setPolygonPoints(selectedTile.polygon ?? []);
  }, [selectedTile]);

  useEffect(() => {
    if (!drawPolygonMode || !isAdmin || !editMode) return;
    function isTypingTarget(target: EventTarget | null) {
      const element = target instanceof Element ? target : null;
      return Boolean(element?.closest("input, textarea, select, button, [contenteditable='true'], form"));
    }
    function onKeyDown(event: KeyboardEvent) {
      if (isTypingTarget(event.target)) return;
      if (event.key === "Enter" || event.code === "Space" || event.key === " ") {
        event.preventDefault();
        const draftOverride = traceSetupOpen ? draft : copiedTileDraft();
        void saveNewPolygonTile({
          deselectAfter: true,
          exitTraceAfter: event.code === "Space" || event.key === " ",
          draftOverride
        });
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        cancelTrace();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawPolygonMode, editMode, isAdmin, polygonPoints.length, traceSetupOpen, draft, safeTiles.length, brushOwnerId]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typingTarget = Boolean(target?.closest("input, textarea, select, [contenteditable='true'], [role='dialog']"));
      if (typingTarget) return;
      if (isAdmin && editMode && event.key === "Delete" && (selectedTileId || selectedTileIds.length)) {
        event.preventDefault();
        void deleteTile();
        return;
      }
      if (isAdmin && !editMode && event.key === "Delete" && (selectedUnitId || selectedUnitIds.length)) {
        event.preventDefault();
        void deleteSelectedUnits();
        return;
      }
      if (drawPolygonMode) return;
      if (event.key === "Enter" && moveRoute.length && selectedMovementUnits.length) {
        event.preventDefault();
        void moveUnit();
        return;
      }
      if (event.key === "Enter" && selectedMovementUnits.some((unit) => unit.planned_movement_order)) {
        event.preventDefault();
        void executeSelectedMovement();
        return;
      }
      if (event.key !== "Escape") return;
      if (selectedUnitIsMine && selectedUnit?.movement_order) {
        event.preventDefault();
        void clearSelectedMovementOrder();
      } else if (selectedUnitIsMine && selectedUnit?.planned_movement_order) {
        event.preventDefault();
        void clearSelectedPlannedMovement();
      } else if (moveRoute.length) {
        event.preventDefault();
        setMoveRoute([]);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawPolygonMode, editMode, isAdmin, selectedTileId, selectedTileIds, selectedUnitId, selectedUnitIds, selectedUnit?.id, selectedUnit?.movement_order, selectedUnit?.planned_movement_order, selectedUnitIsConvoy, selectedUnitIsMine, selectedMovementUnitIds, selectedMovementPlanKey, moveRoute.length, actionBusy]);

  const tileChunks = useMemo(() => {
    const chunkSize = 350;
    const chunks: Tile[][] = [];
    for (let index = 0; index < safeTiles.length; index += chunkSize) {
      chunks.push(safeTiles.slice(index, index + chunkSize));
    }
    return chunks;
  }, [safeTiles]);

  function nationFor(id: string | null | undefined) {
    return nationById.get(id || BLANK_TILE_FACTION_ID) ?? null;
  }

  function publicRelationFor(nation: PublicNation | null | undefined) {
    if (!nation || !profile?.nation_id) return "Public";
    if (nation.id === profile.nation_id) return "Your nation";
    const allyFromRelations = nation.relations?.allyNationIds?.includes(profile.nation_id);
    const warFromRelations = nation.relations?.warNationIds?.includes(profile.nation_id);
    const accessAlliance = militaryAccess.some((access) =>
      access.active &&
      ((access.from_nation_id === profile.nation_id && access.to_nation_id === nation.id) ||
        (access.from_nation_id === nation.id && access.to_nation_id === profile.nation_id))
    );
    if (allyFromRelations || accessAlliance) return "Allied";
    if (warFromRelations || declaredWarTargets.includes(nation.id)) return "At war";
    return "Neutral";
  }

  function publicFlagFor(nation: PublicNation | null | undefined) {
    return nation?.flag_url ? (
      <img src={nation.flag_url} alt={`${nation.name} flag`} className="h-10 w-14 rounded border border-zinc-700 object-cover" />
    ) : (
      <span className="flex h-10 w-14 items-center justify-center rounded border border-zinc-700 bg-zinc-950 text-[10px] font-black text-zinc-500">FLAG</span>
    );
  }

  function unitSizeName(total: number) {
    if (total >= 100) return "Division";
    if (total >= 64) return "Brigade";
    if (total >= 32) return "Company";
    if (total >= 16) return "Squadron";
    if (total >= 8) return "Platoon";
    return "Single";
  }

  function vehicleModel(modelName: string) {
    const model = tankModels[modelName];
    return model && typeof model === "object" ? model as Record<string, unknown> : null;
  }

  function vehicleClassFor(modelName: string) {
    const model = vehicleModel(modelName);
    return String(model?.class ?? model?.vehicle_class ?? model?.fuel_class ?? modelName).toLowerCase().replace(/\s+/g, "_");
  }

  function vehicleClassDescriptionFor(modelName: string) {
    const model = vehicleModel(modelName);
    return String(model?.vehicle_class_description ?? model?.class_description ?? "").trim();
  }

  function vehicleMetadataLinesFor(modelName: string, unit?: Unit | null) {
    if (unit?.nation_id === BLANK_TILE_FACTION_ID) return [];
    return vehicleMetadataLines(vehicleModel(modelName));
  }

  function vehicleSpeedFor(modelName: string, unit?: Unit | null) {
    const model = vehicleModel(modelName);
    const fallback: Record<string, number> = { wheeled: 60, tankette: 55, light: 50, medium: 40, heavy: 30, super_heavy: 18 };
    const base = Number(model?.speed_kph ?? model?.speedKph ?? model?.kph ?? model?.speed ?? fallback[vehicleClassFor(modelName)] ?? 35);
    return addDoctrineValue(base, modifiersForDisplayedUnit(unit), "speed_kph", modelName, model, false).value;
  }

  function vehicleSpeedDisplayFor(modelName: string, unit?: Unit | null) {
    const model = vehicleModel(modelName);
    const fallback: Record<string, number> = { wheeled: 60, tankette: 55, light: 50, medium: 40, heavy: 30, super_heavy: 18 };
    const base = Number(model?.speed_kph ?? model?.speedKph ?? model?.kph ?? model?.speed ?? fallback[vehicleClassFor(modelName)] ?? 35);
    const result = addDoctrineValue(base, modifiersForDisplayedUnit(unit), "speed_kph", modelName, model, false);
    return result.delta ? `${result.base} ${result.delta > 0 ? "+" : "-"} ${Math.abs(result.delta)} kph` : `${result.base} kph`;
  }

  function vehicleFuelBurnFor(modelName: string, unit?: Unit | null) {
    const model = vehicleModel(modelName);
    const fallback: Record<string, number> = { wheeled: 0.01, tankette: 0.01, light: 0.015, medium: 0.025, heavy: 0.04, super_heavy: 0.06 };
    const base = Number(model?.fuel_consumption_per_tile ?? model?.fuel_per_second ?? model?.fuelPerSecond ?? model?.fuel_burn ?? fallback[vehicleClassFor(modelName)] ?? 0.02);
    return addDoctrineValue(base, modifiersForDisplayedUnit(unit), "fuel_consumption", modelName, model, false).value;
  }

  function vehicleFuelDisplayFor(modelName: string, unit?: Unit | null) {
    const model = vehicleModel(modelName);
    const fallback: Record<string, number> = { wheeled: 0.01, tankette: 0.01, light: 0.015, medium: 0.025, heavy: 0.04, super_heavy: 0.06 };
    const base = Number(model?.fuel_consumption_per_tile ?? model?.fuel_per_second ?? model?.fuelPerSecond ?? model?.fuel_burn ?? fallback[vehicleClassFor(modelName)] ?? 0.02);
    const result = addDoctrineValue(base, modifiersForDisplayedUnit(unit), "fuel_consumption", modelName, model, false);
    return result.delta ? `${result.base} ${result.delta > 0 ? "+" : "-"} ${Math.abs(result.delta)}` : `${result.base}`;
  }

  function shipStatDisplay(unit: Unit, stat: "ship_hp" | "ship_damage") {
    const model = vehicleModel(unit.kind);
    const base = stat === "ship_hp" ? Number(model?.ship_max_hp ?? model?.ship_hp ?? unit.ship_max_hp ?? unit.ship_hp ?? 0) : Number(model?.ship_damage ?? unit.ship_damage ?? 0);
    const result = addDoctrineValue(base, modifiersForDisplayedUnit(unit), stat, unit.kind, model, true);
    return result.delta ? `${result.base} ${result.delta > 0 ? "+" : "-"} ${Math.abs(result.delta)}` : `${result.base}`;
  }

  function vehicleViewRangePixelsFor(modelName: string, unit?: Unit | null) {
    const model = vehicleModel(modelName);
    const explicit = Number(model?.view_range_pixels ?? model?.viewRangePixels ?? model?.view_range ?? model?.viewRange);
    if (Number.isFinite(explicit) && explicit > 0) return addDoctrineValue(explicit, modifiersForDisplayedUnit(unit), "view_range_pixels", modelName, model, isShipUnit(unit)).value;
    const legacyTiles = Number(model?.view_range_tiles ?? model?.viewRangeTiles);
    if (Number.isFinite(legacyTiles) && legacyTiles > 0) return addDoctrineValue(legacyTiles * 40, modifiersForDisplayedUnit(unit), "view_range_pixels", modelName, model, isShipUnit(unit)).value;
    return null;
  }

  function unitIsAmphibious(unit: Unit | null | undefined) {
    if (isShipUnit(unit)) return false;
    const flagEnabled = (value: unknown) => value === true || String(value).toLowerCase() === "true" || String(value).toLowerCase() === "yes";
    if (flagEnabled((unit as Record<string, unknown> | null | undefined)?.is_amphibious ?? (unit as Record<string, unknown> | null | undefined)?.isAmphibious)) return true;
    const entries = Object.entries(unit?.vehicle_composition ?? {}).filter(([, count]) => Number(count) > 0);
    if (!entries.length || isConvoyUnit(unit)) return false;
    return entries.every(([modelName]) => {
      const model = vehicleModel(modelName);
      return flagEnabled(
        model?.is_amphibious ??
        model?.isAmphibious ??
        model?.amphibious ??
        model?.can_travel_outside_tiles ??
        model?.canTravelOutsideTiles ??
        model?.canTravelOutside
      );
    });
  }

  function advancePointByPixels(origin: { x: number; y: number }, destination: { x: number; y: number }, travelPixels: number) {
    const distance = percentMapDistance(origin, destination);
    if (distance <= 0 || travelPixels <= 0) return { point: origin, leftover: travelPixels, arrived: distance <= 0 };
    if (travelPixels >= distance) return { point: destination, leftover: travelPixels - distance, arrived: true };
    const ratio = travelPixels / distance;
    return {
      point: {
        x: origin.x + (destination.x - origin.x) * ratio,
        y: origin.y + (destination.y - origin.y) * ratio
      },
      leftover: 0,
      arrived: false
    };
  }

  function queuedDistanceFrom(point: { x: number; y: number }, order: NonNullable<Unit["movement_order"]>) {
    const destination = { x: Number(order.destination_x), y: Number(order.destination_y) };
    return percentMapDistance(point, destination) + (order.waypoints ?? []).reduce((sum, waypoint, index, list) => {
      const previous = index === 0 ? destination : list[index - 1];
      return sum + percentMapDistance(previous, waypoint);
    }, 0);
  }

  function calculateUnitRenderState(unit: Unit): UnitRenderState {
    const tile = tileById.get(unit.tile_id);
    const fallback = tile ? tileGeometryById.get(tile.id)?.centroid ?? polygonCentroid(tilePolygon(tile)) : { x: 50, y: 50 };
    const order = unit.movement_order;
    if (!order) {
      const resting = {
        x: Number(unit.map_x ?? fallback.x),
        y: Number(unit.map_y ?? fallback.y),
        etaSeconds: null
      };
      unitRenderCache.current.set(unit.id, { ...resting, lastTime: animationNow, moving: false });
      return resting;
    }
    const previous = unitRenderCache.current.get(unit.id);
    const current = previous?.moving
      ? { x: previous.x, y: previous.y }
      : {
          x: Number(order.origin_x ?? unit.map_x ?? fallback.x),
          y: Number(order.origin_y ?? unit.map_y ?? fallback.y)
        };
    const deltaSeconds = previous?.moving ? Math.max(0, Math.min(0.25, (animationNow - previous.lastTime) / 1000)) : 0;
    const speed = Math.max(0, Number(order.speed_px_per_second ?? 0));
    const destination = { x: Number(order.destination_x), y: Number(order.destination_y) };
    const advanced = advancePointByPixels(current, destination, speed * deltaSeconds);
    const point = advanced.point;
    const etaSeconds = speed > 0 ? Math.max(0, queuedDistanceFrom(point, order) / speed) : null;
    const state = {
      x: point.x,
      y: point.y,
      etaSeconds
    };
    unitRenderCache.current.set(unit.id, { ...state, lastTime: animationNow, moving: true });
    return state;
  }

  function rawUnitPosition(unit: Unit) {
    const tile = tileById.get(unit.tile_id);
    const fallback = tile ? tileGeometryById.get(tile.id)?.centroid ?? polygonCentroid(tilePolygon(tile)) : { x: 50, y: 50 };
    return {
      x: Number(unit.map_x ?? fallback.x),
      y: Number(unit.map_y ?? fallback.y)
    };
  }

  function unitRenderState(unit: Unit) {
    return unitRenderStates.get(unit.id) ?? calculateUnitRenderState(unit);
  }

  function unitMarker(unit: Unit) {
    const state = unitRenderState(unit);
    return {
      x: state.x,
      y: state.y
    };
  }

  function unitScreenPoint(unit: Unit) {
    const rect = frameRef.current?.getBoundingClientRect();
    const state = unitRenderState(unit);
    if (!rect) return null;
    return {
      x: rect.left + pan.x + (state.x / 100) * rect.width * scale,
      y: rect.top + pan.y + (state.y / 100) * rect.height * scale
    };
  }

  function percentToScreenPoint(point: { x: number; y: number }) {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      x: rect.left + pan.x + (point.x / 100) * rect.width * scale,
      y: rect.top + pan.y + (point.y / 100) * rect.height * scale
    };
  }

  function tileIntersectsScreenBox(tile: Tile, box: { left: number; right: number; top: number; bottom: number }) {
    const polygon = tileGeometryById.get(tile.id)?.polygon ?? tilePolygon(tile);
    const screenPoints = polygon.map(percentToScreenPoint).filter((point): point is { x: number; y: number } => Boolean(point));
    if (!screenPoints.length) return false;
    const insideBox = (point: { x: number; y: number }) => point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;
    if (screenPoints.some(insideBox)) return true;
    const centroid = percentToScreenPoint(tileGeometryById.get(tile.id)?.centroid ?? polygonCentroid(polygon));
    if (centroid && insideBox(centroid)) return true;
    const minX = Math.min(...screenPoints.map((point) => point.x));
    const maxX = Math.max(...screenPoints.map((point) => point.x));
    const minY = Math.min(...screenPoints.map((point) => point.y));
    const maxY = Math.max(...screenPoints.map((point) => point.y));
    return maxX >= box.left && minX <= box.right && maxY >= box.top && minY <= box.bottom;
  }

  function percentToMapPixels(point: { x: number; y: number }) {
    return {
      x: (point.x / 100) * GAMEPLAY_MAP_WIDTH_PX,
      y: (point.y / 100) * GAMEPLAY_MAP_HEIGHT_PX
    };
  }

  function pointToSegmentDistance(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (dx === 0 && dy === 0) return Math.hypot(point.x - a.x, point.y - a.y);
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
  }

  function pointToPolygonDistance(point: { x: number; y: number }, polygon: Array<{ x: number; y: number }>, transform: (point: { x: number; y: number }) => { x: number; y: number }) {
    if (!polygon.length) return Number.POSITIVE_INFINITY;
    const mappedPoint = transform(point);
    const mappedPolygon = polygon.map(transform);
    return mappedPolygon.reduce((best, current, index) => Math.min(best, pointToSegmentDistance(mappedPoint, current, mappedPolygon[(index + 1) % mappedPolygon.length])), Number.POSITIVE_INFINITY);
  }

  function destinationOffset(index: number, total: number) {
    if (total <= 1) return { x: 0, y: 0 };
    const ring = Math.floor((index - 1) / 8) + 1;
    const angle = ((index - 1) % 8 / 8) * Math.PI * 2;
    const spacingPixels = 7 * ring;
    return {
      x: (Math.cos(angle) * spacingPixels / 7000) * 100,
      y: (Math.sin(angle) * spacingPixels / 3250) * 100
    };
  }

  function selectableUnitsNearClick(clientX: number, clientY: number, radius = 18) {
    return safeUnits
      .filter(canSelectUnit)
      .map((unit) => ({ unit, point: unitScreenPoint(unit) }))
      .filter((item): item is { unit: Unit; point: { x: number; y: number } } => Boolean(item.point))
      .filter(({ point }) => Math.hypot(point.x - clientX, point.y - clientY) <= radius)
      .sort((a, b) => Math.hypot(a.point.x - clientX, a.point.y - clientY) - Math.hypot(b.point.x - clientX, b.point.y - clientY))
      .map(({ unit }) => unit);
  }

  function selectUnitFromMapClick(unit: Unit, clientX: number, clientY: number) {
    if (suppressNextTileClick.current) {
      suppressNextTileClick.current = false;
      return;
    }
    const nearby = selectableUnitsNearClick(clientX, clientY);
    const ids = nearby.length ? nearby.map((item) => item.id) : [unit.id];
    const previous = nearbySelectionCycle.current;
    const sameClickCluster = previous && Math.hypot(previous.x - clientX, previous.y - clientY) <= 18 && previous.ids.length === ids.length && previous.ids.every((id, index) => ids[index] === id);
    const index = ids.length > 1 ? (sameClickCluster ? (previous.index + 1) % ids.length : 0) : 0;
    nearbySelectionCycle.current = { x: clientX, y: clientY, ids, index };
    const selected = unitById.get(ids[index]) ?? unit;
    if (!canSelectUnit(selected)) return;
    setSelectedUnitId(selected.id);
    setSelectedUnitIds([selected.id]);
    setSelectedTileId(null);
    setSelectedTileIds([]);
    setPolygonPoints([]);
    setSelectedUnplacedId(null);
    setMoveRoute([]);
    setDivisionMoveMode(false);
    setShipTargetSelectMode(false);
    setSplitOpen(false);
    setMessage(canControlUnit(selected)
      ? `${selected.kind} selected. Open the division panel and click Move Division to plot a route.`
      : `${selected.kind} selected for read-only inspection.`
    );
  }

  function clearMapSelection() {
    setSelectedUnitId(null);
    setSelectedUnitIds([]);
    setSelectedTileId(null);
    setSelectedTileIds([]);
    setPolygonPoints([]);
    setSelectedUnplacedId(null);
    setMoveRoute([]);
    setDivisionMoveMode(false);
    setShipTargetSelectMode(false);
    setSplitOpen(false);
  }

  function movementEtaLabel(seconds: number | null | undefined) {
    if (seconds == null || !Number.isFinite(seconds)) return null;
    const clamped = Math.max(0, Math.ceil(seconds));
    const minutes = Math.floor(clamped / 60);
    const remainingSeconds = clamped % 60;
    return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
  }

  function unitDisplayMarker(unit: Unit, includePlanned = false) {
    const order = includePlanned ? unit.movement_order : null;
    if (!order) {
      const tile = tileById.get(unit.tile_id);
      const fallback = tile ? tileGeometryById.get(tile.id)?.centroid ?? polygonCentroid(tilePolygon(tile)) : { x: 50, y: 50 };
      return {
        x: Number(unit.map_x ?? fallback.x),
        y: Number(unit.map_y ?? fallback.y)
      };
    }
    return unitMarker(unit);
  }

  function percentMapDistance(a: { x: number; y: number }, b: { x: number; y: number }) {
    const ax = (a.x / 100) * GAMEPLAY_MAP_WIDTH_PX;
    const ay = (a.y / 100) * GAMEPLAY_MAP_HEIGHT_PX;
    const bx = (b.x / 100) * GAMEPLAY_MAP_WIDTH_PX;
    const by = (b.y / 100) * GAMEPLAY_MAP_HEIGHT_PX;
    return Math.hypot(bx - ax, by - ay);
  }

  function viewRangePixelsForUnit(unit: Unit) {
    const explicitRange = Number(unit.view_range_pixels ?? (unit as Record<string, unknown>).viewRangePixels ?? unit.view_range ?? (unit as Record<string, unknown>).viewRange);
    if (Number.isFinite(explicitRange) && explicitRange > 0) return addDoctrineValue(explicitRange, modifiersForDisplayedUnit(unit), "view_range_pixels", unit.kind ?? "Unit", vehicleModel(unit.kind ?? ""), isShipUnit(unit)).value;
    const modelRanges = Object.entries(unit.vehicle_composition ?? {})
      .filter(([, count]) => Number(count) > 0)
      .map(([modelName]) => vehicleViewRangePixelsFor(modelName, unit))
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
    if (modelRanges.length) return Math.max(...modelRanges);
    if (isShipUnit(unit)) {
      const kind = String(unit.kind ?? "").toLowerCase();
      const fallback = /dreadnought/.test(kind) ? 160
        : /heavy cruiser/.test(kind) ? 160
          : /cruiser/.test(kind) ? 120
            : /destroyer/.test(kind) ? 80
              : /gun boat|gunboat/.test(kind) ? 40
                : 120;
      return addDoctrineValue(fallback, modifiersForDisplayedUnit(unit), "view_range_pixels", unit.kind ?? "Ship", vehicleModel(unit.kind ?? ""), true).value;
    }
    if (isConvoyUnit(unit)) return 20;
    const haystack = `${unit.kind} ${Object.keys(unit.vehicle_composition ?? {}).join(" ")}`.toLowerCase();
    const scoutAircraft = /(?:scout|recon|observation|patrol).*(?:aircraft|plane)|(?:aircraft|plane).*(?:scout|recon|observation|patrol)/.test(haystack);
    if (/helicopter/.test(haystack)) return 30;
    if (scoutAircraft) return 45;
    if (/aircraft/.test(haystack)) return 180;
    if (/armou?red car|scout car|recon car/.test(haystack)) return 48;
    if (/scout|recon|observation|patrol/.test(haystack)) return 80;
    return 20;
  }

  function connectedDistance(startId: string, targetId: string) {
    if (startId === targetId) return 0;
    const visited = new Set([startId]);
    const queue: Array<{ id: string; distance: number }> = [{ id: startId, distance: 0 }];
    while (queue.length) {
      const current = queue.shift();
      if (!current) break;
      const neighbors = neighborMap.get(current.id) ?? new Set<string>();
      for (const neighbor of neighbors) {
        if (visited.has(neighbor)) continue;
        if (neighbor === targetId) return current.distance + 1;
        visited.add(neighbor);
        queue.push({ id: neighbor, distance: current.distance + 1 });
      }
    }
    return Number.POSITIVE_INFINITY;
  }

  function neighborTileIds(tileId: string) {
    return Array.from(movementAdjacencyMap.get(tileId) ?? []);
  }

  function tileEdgeDistancePixels(a: Tile, b: Tile) {
    const aPolygon = tileGeometryById.get(a.id)?.polygon ?? tilePolygon(a);
    const bPolygon = tileGeometryById.get(b.id)?.polygon ?? tilePolygon(b);
    if (aPolygon.some((point) => pointInPolygon(point, bPolygon)) || bPolygon.some((point) => pointInPolygon(point, aPolygon))) return 0;
    let best = Number.POSITIVE_INFINITY;
    for (let aIndex = 0; aIndex < aPolygon.length; aIndex += 1) {
      const a1 = percentToMapPixels(aPolygon[aIndex]);
      const a2 = percentToMapPixels(aPolygon[(aIndex + 1) % aPolygon.length]);
      for (let bIndex = 0; bIndex < bPolygon.length; bIndex += 1) {
        const b1 = percentToMapPixels(bPolygon[bIndex]);
        const b2 = percentToMapPixels(bPolygon[(bIndex + 1) % bPolygon.length]);
        best = Math.min(best, pointToSegmentDistance(a1, b1, b2), pointToSegmentDistance(a2, b1, b2), pointToSegmentDistance(b1, a1, a2), pointToSegmentDistance(b2, a1, a2));
      }
    }
    return best;
  }

  function tilesAdjacentForMovement(a: string | null | undefined, b: string | null | undefined) {
    if (!a || !b) return false;
    if (a === b) return true;
    return Boolean(movementAdjacencyMap.get(a)?.has(b));
  }

  function connectedTilePath(startId: string | null | undefined, targetId: string | null | undefined) {
    if (!startId || !targetId) return null;
    if (startId === targetId) return [startId];
    const visited = new Set([startId]);
    const queue: Array<{ id: string; path: string[] }> = [{ id: startId, path: [startId] }];
    while (queue.length) {
      const current = queue.shift();
      if (!current) break;
      for (const neighbor of neighborTileIds(current.id)) {
        if (visited.has(neighbor)) continue;
        const path = [...current.path, neighbor];
        if (neighbor === targetId) return path;
        visited.add(neighbor);
        queue.push({ id: neighbor, path });
      }
    }
    return null;
  }

  function tilePolygon(tile: Tile) {
    const cached = tileGeometryById.get(tile.id)?.polygon;
    if (cached) return cached;
    if (Array.isArray(tile.polygon) && tile.polygon.length >= 3) return tile.polygon;
    const w = 0.18;
    const h = 0.14;
    return [
      { x: tile.x - w, y: tile.y - h },
      { x: tile.x + w, y: tile.y - h },
      { x: tile.x + w, y: tile.y + h },
      { x: tile.x - w, y: tile.y + h }
    ];
  }

  function polygonString(points: Array<{ x: number; y: number }>) {
    return points.map((point) => `${point.x},${point.y}`).join(" ");
  }

  function simpleRegionPoints(center: { x: number; y: number }, shape: "circle" | "hex" | "square", size: "small" | "medium" | "large") {
    const radius = size === "small" ? 0.45 : size === "large" ? 1.25 : 0.75;
    if (shape === "square") {
      return [
        { x: clampPercent(center.x - radius), y: clampPercent(center.y - radius) },
        { x: clampPercent(center.x + radius), y: clampPercent(center.y - radius) },
        { x: clampPercent(center.x + radius), y: clampPercent(center.y + radius) },
        { x: clampPercent(center.x - radius), y: clampPercent(center.y + radius) }
      ];
    }
    const sides = shape === "circle" ? 18 : 6;
    return Array.from({ length: sides }, (_, index) => {
      const angle = -Math.PI / 2 + (index / sides) * Math.PI * 2;
      return {
        x: clampPercent(center.x + Math.cos(angle) * radius),
        y: clampPercent(center.y + Math.sin(angle) * radius)
      };
    });
  }

  function polygonCentroid(points: Array<{ x: number; y: number }>) {
    if (!points.length) return { x: 50, y: 50 };
    return {
      x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
      y: points.reduce((sum, point) => sum + point.y, 0) / points.length
    };
  }

  function safePointInsideTile(tile: Tile) {
    const geometry = tileGeometryById.get(tile.id);
    const polygon = geometry?.polygon ?? tilePolygon(tile);
    const centroid = geometry?.centroid ?? polygonCentroid(polygon);
    if (pointInPolygon(centroid, polygon)) return centroid;
    const tilePoint = { x: tile.x, y: tile.y };
    if (pointInPolygon(tilePoint, polygon)) return tilePoint;
    const bounds = geometry?.bounds ?? polygonBounds(polygon);
    let best: { point: { x: number; y: number }; distance: number } | null = null;
    for (let row = 1; row < 6; row += 1) {
      for (let col = 1; col < 6; col += 1) {
        const point = {
          x: bounds.minX + (bounds.width * col) / 6,
          y: bounds.minY + (bounds.height * row) / 6
        };
        if (!pointInPolygon(point, polygon)) continue;
        const distance = Math.hypot(point.x - centroid.x, point.y - centroid.y);
        if (!best || distance < best.distance) best = { point, distance };
      }
    }
    return best?.point ?? centroid;
  }

  function polygonBounds(points: Array<{ x: number; y: number }>) {
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return {
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys)
    };
  }

  function pointInPolygon(point: { x: number; y: number }, polygon: Array<{ x: number; y: number }>) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].x;
      const yi = polygon[i].y;
      const xj = polygon[j].x;
      const yj = polygon[j].y;
      const intersects = yi > point.y !== yj > point.y && point.x < ((xj - xi) * (point.y - yi)) / (yj - yi || 0.000001) + xi;
      if (intersects) inside = !inside;
    }
    return inside;
  }

  function tileAtPoint(point: { x: number; y: number }) {
    return safeTiles.find((tile) => {
      const geometry = tileGeometryById.get(tile.id);
      if (!geometry) return pointInPolygon(point, tilePolygon(tile));
      const { bounds } = geometry;
      if (point.x < bounds.minX || point.x > bounds.maxX || point.y < bounds.minY || point.y > bounds.maxY) return false;
      return pointInPolygon(point, geometry.polygon);
    }) ?? null;
  }

  function nearestTileWithinScreenPixels(point: { x: number; y: number }, maxDistance = MOVEMENT_GAP_TOLERANCE_PX) {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return null;
    let best: { tile: Tile; distance: number } | null = null;
    const toScreen = (item: { x: number; y: number }) => ({
      x: rect.left + pan.x + (item.x / 100) * rect.width * scale,
      y: rect.top + pan.y + (item.y / 100) * rect.height * scale
    });
    const pointScreen = toScreen(point);
    for (const tile of safeTiles) {
      const geometry = tileGeometryById.get(tile.id);
      if (geometry) {
        const min = toScreen({ x: geometry.bounds.minX, y: geometry.bounds.minY });
        const max = toScreen({ x: geometry.bounds.maxX, y: geometry.bounds.maxY });
        if (
          pointScreen.x < Math.min(min.x, max.x) - maxDistance ||
          pointScreen.x > Math.max(min.x, max.x) + maxDistance ||
          pointScreen.y < Math.min(min.y, max.y) - maxDistance ||
          pointScreen.y > Math.max(min.y, max.y) + maxDistance
        ) continue;
      }
      const distance = pointToPolygonDistance(point, geometry?.polygon ?? tilePolygon(tile), toScreen);
      if (distance > maxDistance) continue;
      if (!best || distance < best.distance) best = { tile, distance };
    }
    return best?.tile ?? null;
  }

  function resolveMovementDestination(point: { x: number; y: number }, preferredTileId?: string | null) {
    const preferredTile = preferredTileId ? tileById.get(preferredTileId) ?? null : null;
    if (preferredTile && pointInPolygon(point, tilePolygon(preferredTile))) return { tile: preferredTile, point };
    const containingTile = tileAtPoint(point);
    if (containingTile) return { tile: containingTile, point };
    const nearbyTile = preferredTile ?? nearestTileWithinScreenPixels(point);
    if (!nearbyTile) return null;
    return { tile: nearbyTile, point: safePointInsideTile(nearbyTile) };
  }

  function rejectInvalidMovementTarget() {
    setMoveRoute([]);
    setPendingRightClickPoint(null);
    announce("error", "Unit cannot move here");
  }

  function polygonSignedArea(points: Array<{ x: number; y: number }>) {
    if (points.length < 3) return 0;
    return points.reduce((sum, point, index) => {
      const next = points[(index + 1) % points.length];
      return sum + point.x * next.y - next.x * point.y;
    }, 0) / 2;
  }

  function polygonArea(points: Array<{ x: number; y: number }>) {
    return Math.abs(polygonSignedArea(points));
  }

  function polygonMinimumInteriorAngle(points: Array<{ x: number; y: number }>) {
    if (points.length < 3) return 0;
    let minimum = 180;
    for (let index = 0; index < points.length; index += 1) {
      const previous = points[(index - 1 + points.length) % points.length];
      const current = points[index];
      const next = points[(index + 1) % points.length];
      const ax = previous.x - current.x;
      const ay = previous.y - current.y;
      const bx = next.x - current.x;
      const by = next.y - current.y;
      const denominator = Math.hypot(ax, ay) * Math.hypot(bx, by);
      if (denominator <= 0.000001) continue;
      const cosine = Math.max(-1, Math.min(1, (ax * bx + ay * by) / denominator));
      const angle = Math.acos(cosine) * (180 / Math.PI);
      minimum = Math.min(minimum, angle);
    }
    return minimum;
  }

  function dedupePolygonPoints(points: Array<{ x: number; y: number }>) {
    const cleaned: Array<{ x: number; y: number }> = [];
    for (const point of points) {
      const previous = cleaned.at(-1);
      if (!previous || Math.hypot(previous.x - point.x, previous.y - point.y) > 0.001) {
        cleaned.push({ x: clampPercent(point.x), y: clampPercent(point.y) });
      }
    }
    if (cleaned.length > 1) {
      const first = cleaned[0];
      const last = cleaned.at(-1);
      if (last && Math.hypot(first.x - last.x, first.y - last.y) <= 0.001) cleaned.pop();
    }
    return cleaned;
  }

  function pointKey(point: { x: number; y: number }) {
    return `${point.x.toFixed(5)},${point.y.toFixed(5)}`;
  }

  function edgeKey(a: { x: number; y: number }, b: { x: number; y: number }) {
    return `${pointKey(a)}|${pointKey(b)}`;
  }

  function unorderedEdgeKey(a: { x: number; y: number }, b: { x: number; y: number }) {
    const first = pointKey(a);
    const second = pointKey(b);
    return first < second ? `${first}|${second}` : `${second}|${first}`;
  }

  function sharePolygonBorder(a: Array<{ x: number; y: number }>, b: Array<{ x: number; y: number }>) {
    const aKeys = new Set(a.map(pointKey));
    return b.filter((point) => aKeys.has(pointKey(point))).length >= 2;
  }

  function seededNoise(seed: number) {
    const raw = Math.sin(seed * 12.9898) * 43758.5453123;
    return raw - Math.floor(raw);
  }

  function stableSeed(value: string) {
    return value.split("").reduce((hash, char) => ((hash << 5) - hash + char.charCodeAt(0)) | 0, 0);
  }

  function lineIntersection(
    a: { x: number; y: number },
    b: { x: number; y: number },
    c: { x: number; y: number },
    d: { x: number; y: number }
  ) {
    const divisor = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x);
    if (Math.abs(divisor) < 0.000001) return { x: b.x, y: b.y };
    const pre = a.x * b.y - a.y * b.x;
    const post = c.x * d.y - c.y * d.x;
    return {
      x: clampPercent((pre * (c.x - d.x) - (a.x - b.x) * post) / divisor),
      y: clampPercent((pre * (c.y - d.y) - (a.y - b.y) * post) / divisor)
    };
  }

  function segmentsIntersect(
    a: { x: number; y: number },
    b: { x: number; y: number },
    c: { x: number; y: number },
    d: { x: number; y: number }
  ) {
    const orientation = (p: typeof a, q: typeof a, r: typeof a) => (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
    const onSegment = (p: typeof a, q: typeof a, r: typeof a) =>
      q.x <= Math.max(p.x, r.x) + 0.000001 &&
      q.x + 0.000001 >= Math.min(p.x, r.x) &&
      q.y <= Math.max(p.y, r.y) + 0.000001 &&
      q.y + 0.000001 >= Math.min(p.y, r.y);
    const o1 = orientation(a, b, c);
    const o2 = orientation(a, b, d);
    const o3 = orientation(c, d, a);
    const o4 = orientation(c, d, b);
    if (o1 * o2 < 0 && o3 * o4 < 0) return true;
    if (Math.abs(o1) <= 0.000001 && onSegment(a, c, b)) return true;
    if (Math.abs(o2) <= 0.000001 && onSegment(a, d, b)) return true;
    if (Math.abs(o3) <= 0.000001 && onSegment(c, a, d)) return true;
    if (Math.abs(o4) <= 0.000001 && onSegment(c, b, d)) return true;
    return false;
  }

  function polygonIsSimple(points: Array<{ x: number; y: number }>) {
    if (points.length < 3 || points.length > MAX_SUBDIVISION_TILE_SIDES) return false;
    for (let a = 0; a < points.length; a += 1) {
      const aNext = (a + 1) % points.length;
      for (let b = a + 1; b < points.length; b += 1) {
        const bNext = (b + 1) % points.length;
        if (a === b || aNext === b || bNext === a) continue;
        if (segmentsIntersect(points[a], points[aNext], points[b], points[bNext])) return false;
      }
    }
    return true;
  }

  function polygonIsUsable(points: Array<{ x: number; y: number }>) {
    return points.length >= 4 && points.length <= MAX_SUBDIVISION_TILE_SIDES && polygonArea(points) > 0.00005 && polygonIsSimple(points);
  }

  function clipPolygonToConvexCell(subject: Array<{ x: number; y: number }>, rawClipCell: Array<{ x: number; y: number }>) {
    const clipCell = polygonSignedArea(rawClipCell) < 0 ? [...rawClipCell].reverse() : rawClipCell;
    let output = dedupePolygonPoints(subject);
    for (let edgeIndex = 0; edgeIndex < clipCell.length && output.length; edgeIndex += 1) {
      const clipA = clipCell[edgeIndex];
      const clipB = clipCell[(edgeIndex + 1) % clipCell.length];
      const input = output;
      output = [];
      const isInside = (point: { x: number; y: number }) =>
        (clipB.x - clipA.x) * (point.y - clipA.y) - (clipB.y - clipA.y) * (point.x - clipA.x) >= -0.000001;
      let previous = input.at(-1);
      if (!previous) continue;
      for (const current of input) {
        const currentInside = isInside(current);
        const previousInside = isInside(previous);
        if (currentInside) {
          if (!previousInside) output.push(lineIntersection(previous, current, clipA, clipB));
          output.push(current);
        } else if (previousInside) {
          output.push(lineIntersection(previous, current, clipA, clipB));
        }
        previous = current;
      }
      output = dedupePolygonPoints(output);
    }
    return polygonSignedArea(output) < 0 ? output.reverse() : output;
  }

  function distanceSquared(a: { x: number; y: number }, b: { x: number; y: number }) {
    return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  }

  function clipPolygonToVoronoiSide(subject: Array<{ x: number; y: number }>, site: { x: number; y: number }, other: { x: number; y: number }) {
    const score = (point: { x: number; y: number }) => distanceSquared(point, site) - distanceSquared(point, other);
    let output: Array<{ x: number; y: number }> = [];
    const input = dedupePolygonPoints(subject);
    let previous = input.at(-1);
    if (!previous) return output;
    for (const current of input) {
      const previousPoint = previous;
      const currentScore = score(current);
      const previousScore = score(previousPoint);
      const currentInside = currentScore <= 0.000001;
      const previousInside = previousScore <= 0.000001;
      const intersection = () => {
        const denominator = previousScore - currentScore;
        const t = Math.abs(denominator) <= 0.000001 ? 0.5 : Math.max(0, Math.min(1, previousScore / denominator));
        return {
          x: clampPercent(previousPoint.x + (current.x - previousPoint.x) * t),
          y: clampPercent(previousPoint.y + (current.y - previousPoint.y) * t)
        };
      };
      if (currentInside) {
        if (!previousInside) output.push(intersection());
        output.push(current);
      } else if (previousInside) {
        output.push(intersection());
      }
      previous = current;
    }
    output = dedupePolygonPoints(output);
    return polygonSignedArea(output) < 0 ? output.reverse() : output;
  }

  function seededPointInBounds(bounds: ReturnType<typeof polygonBounds>, seed: number, index: number) {
    const angle = index * 2.399963229728653 + seededNoise(seed + index * 37) * 0.42;
    const radius = Math.sqrt(seededNoise(seed + index * 97 + 19));
    const ovalX = Math.cos(angle) * radius * 0.5 + 0.5;
    const ovalY = Math.sin(angle) * radius * 0.5 + 0.5;
    const blend = seededNoise(seed + index * 131 + 23);
    return {
      x: bounds.minX + bounds.width * (blend < 0.72 ? ovalX : seededNoise(seed + index * 173 + 31)),
      y: bounds.minY + bounds.height * (blend < 0.72 ? ovalY : seededNoise(seed + index * 191 + 43))
    };
  }

  function polygonInteriorFallbackPoint(subject: Array<{ x: number; y: number }>) {
    const centroid = polygonCentroid(subject);
    if (pointInPolygon(centroid, subject)) return centroid;
    const bounds = polygonBounds(subject);
    for (let ring = 0; ring < 9; ring += 1) {
      const steps = 5 + ring * 2;
      for (let y = 0; y <= steps; y += 1) {
        for (let x = 0; x <= steps; x += 1) {
          const point = {
            x: bounds.minX + bounds.width * ((x + 0.5) / (steps + 1)),
            y: bounds.minY + bounds.height * ((y + 0.5) / (steps + 1))
          };
          if (pointInPolygon(point, subject)) return point;
        }
      }
    }
    return subject[0] ?? { x: 50, y: 50 };
  }

  function organicSeedPoints(subject: Array<{ x: number; y: number }>, count: number, seed: number) {
    const bounds = polygonBounds(subject);
    const centroid = polygonInteriorFallbackPoint(subject);
    const points: Array<{ x: number; y: number }> = [];
    const attempts = Math.max(count * 18, 80);
    for (let attempt = 0; attempt < attempts && points.length < count; attempt += 1) {
      const point = seededPointInBounds(bounds, seed, attempt);
      if (!pointInPolygon(point, subject)) continue;
      const nearestDistance = points.reduce((best, existing) => Math.min(best, Math.hypot(existing.x - point.x, existing.y - point.y)), Number.POSITIVE_INFINITY);
      const relaxedSpacing = Math.min(bounds.width, bounds.height) / Math.sqrt(count) * (0.16 + seededNoise(seed + attempt * 17) * 0.16);
      if (nearestDistance < relaxedSpacing && points.length > count * 0.35) continue;
      points.push(point);
    }
    let guard = 0;
    while (points.length < count && guard < count * 4) {
      guard += 1;
      const angle = (points.length / Math.max(1, count)) * Math.PI * 2 + seededNoise(seed + guard * 211);
      const radius = Math.min(bounds.width, bounds.height) * (0.04 + seededNoise(seed + guard * 223) * 0.38);
      const point = {
        x: clampPercent(centroid.x + Math.cos(angle) * radius),
        y: clampPercent(centroid.y + Math.sin(angle) * radius)
      };
      points.push(pointInPolygon(point, subject) ? point : centroid);
    }
    return points;
  }

  function buildVoronoiCellsInsideRegion(subject: Array<{ x: number; y: number }>, seeds: Array<{ x: number; y: number }>) {
    const cells: Array<{ polygon: Array<{ x: number; y: number }>; area: number; center: { x: number; y: number } }> = [];
    for (let siteIndex = 0; siteIndex < seeds.length; siteIndex += 1) {
      let polygon = subject;
      for (let otherIndex = 0; otherIndex < seeds.length && polygon.length; otherIndex += 1) {
        if (siteIndex === otherIndex) continue;
        polygon = clipPolygonToVoronoiSide(polygon, seeds[siteIndex], seeds[otherIndex]);
      }
      const fitted = ensureMinimumPolygonCorners(polygon);
      if (polygonIsUsable(fitted)) cells.push({ polygon: fitted, area: polygonArea(fitted), center: polygonCentroid(fitted) });
    }
    return cells;
  }

  function jitteredGridPoint(
    row: number,
    col: number,
    rows: number,
    cols: number,
    bounds: ReturnType<typeof polygonBounds>,
    seed: number,
    cellWidth: number,
    cellHeight: number,
    options?: { jitter?: number; warp?: number }
  ) {
    const x = bounds.minX + col * cellWidth;
    const y = bounds.minY + row * cellHeight;
    if (row === 0 || col === 0 || row === rows || col === cols) return { x, y };
    const jitter = options?.jitter ?? 0.42;
    const warp = options?.warp ?? 0;
    const waveX = Math.sin((row + seededNoise(seed + col * 31) * 2) * 1.37) * cellWidth * warp;
    const waveY = Math.cos((col + seededNoise(seed + row * 37) * 2) * 1.21) * cellHeight * warp;
    const jitterX = (seededNoise(seed + row * 97 + col * 131) - 0.5) * cellWidth * jitter;
    const jitterY = (seededNoise(seed + row * 149 + col * 173) - 0.5) * cellHeight * jitter;
    return { x: clampPercent(x + jitterX + waveX), y: clampPercent(y + jitterY + waveY) };
  }

  function ensureMinimumPolygonCorners(points: Array<{ x: number; y: number }>) {
    const fitted = dedupePolygonPoints(points);
    if (fitted.length === 3) {
      let longestIndex = 0;
      let longestDistance = -1;
      for (let index = 0; index < fitted.length; index += 1) {
        const next = fitted[(index + 1) % fitted.length];
        const distance = Math.hypot(fitted[index].x - next.x, fitted[index].y - next.y);
        if (distance > longestDistance) {
          longestDistance = distance;
          longestIndex = index;
        }
      }
      const next = fitted[(longestIndex + 1) % fitted.length];
      fitted.splice(longestIndex + 1, 0, { x: (fitted[longestIndex].x + next.x) / 2, y: (fitted[longestIndex].y + next.y) / 2 });
    }
    return dedupePolygonPoints(fitted);
  }

  function addSharedBorderNoise(
    cells: Array<{ polygon: Array<{ x: number; y: number }>; area: number; center: { x: number; y: number } }>,
    seed: number,
    cellScale: number,
    options?: { strength?: number; maxInsertions?: number; frequency?: number }
  ) {
    const edges = new Map<string, Array<{ cellIndex: number; edgeIndex: number; a: { x: number; y: number }; b: { x: number; y: number } }>>();
    for (let cellIndex = 0; cellIndex < cells.length; cellIndex += 1) {
      const polygon = cells[cellIndex].polygon;
      for (let edgeIndex = 0; edgeIndex < polygon.length; edgeIndex += 1) {
        const a = polygon[edgeIndex];
        const b = polygon[(edgeIndex + 1) % polygon.length];
        const key = unorderedEdgeKey(a, b);
        edges.set(key, [...(edges.get(key) ?? []), { cellIndex, edgeIndex, a, b }]);
      }
    }
    const insertions = new Map<string, Array<{ x: number; y: number }>>();
    const capacity = cells.map((cell) => Math.max(0, MAX_SUBDIVISION_TILE_SIDES - cell.polygon.length));
    for (const entries of edges.values()) {
      if (entries.length !== 2) continue;
      const [first, second] = entries;
      if (capacity[first.cellIndex] <= 0 || capacity[second.cellIndex] <= 0) continue;
      const dx = first.b.x - first.a.x;
      const dy = first.b.y - first.a.y;
      const length = Math.hypot(dx, dy);
      if (length < 0.08) continue;
      if (options?.frequency !== undefined && seededNoise(seed + first.cellIndex * 71 + second.cellIndex * 89 + first.edgeIndex * 17) > options.frequency) continue;
      const noise = seededNoise(seed + first.cellIndex * 257 + second.cellIndex * 311 + first.edgeIndex * 43);
      const sign = noise > 0.5 ? 1 : -1;
      const maxInsertionCap = options?.maxInsertions ?? 3;
      const maxInsertions = Math.min(
        capacity[first.cellIndex],
        capacity[second.cellIndex],
        length > cellScale * 1.45 ? maxInsertionCap : length > cellScale * 0.72 ? Math.min(maxInsertionCap, 3) : Math.min(maxInsertionCap, 2)
      );
      const insertionCount = Math.max(1, Math.min(maxInsertions, 1 + Math.floor(seededNoise(seed + first.edgeIndex * 101 + second.edgeIndex * 137) * 3)));
      const points = Array.from({ length: insertionCount }, (_, pointIndex) => {
        const t = (pointIndex + 1) / (insertionCount + 1);
        const wave = Math.sin(t * Math.PI);
        const pointNoise = seededNoise(seed + first.cellIndex * 409 + second.cellIndex * 463 + first.edgeIndex * 53 + pointIndex * 29);
        const pointSign = pointIndex % 2 === 0 ? sign : -sign;
        const strength = options?.strength ?? 1;
        const amplitude = Math.min(length * 0.18 * strength, cellScale * 0.28 * strength) * wave * (0.35 + pointNoise * 0.75);
        return {
          x: clampPercent(first.a.x + dx * t + (-dy / length) * amplitude * pointSign),
          y: clampPercent(first.a.y + dy * t + (dx / length) * amplitude * pointSign)
        };
      });
      insertions.set(edgeKey(first.a, first.b), points);
      insertions.set(edgeKey(second.a, second.b), [...points].reverse());
      capacity[first.cellIndex] -= insertionCount;
      capacity[second.cellIndex] -= insertionCount;
    }
    return cells.map((cell) => {
      const polygon: Array<{ x: number; y: number }> = [];
      for (let index = 0; index < cell.polygon.length; index += 1) {
        const current = cell.polygon[index];
        const next = cell.polygon[(index + 1) % cell.polygon.length];
        polygon.push(current);
        const inserted = insertions.get(edgeKey(current, next));
        if (inserted?.length) polygon.push(...inserted);
      }
      const fitted = ensureMinimumPolygonCorners(polygon);
      if (!polygonIsUsable(fitted)) return cell;
      return { ...cell, polygon: fitted, area: polygonArea(fitted), center: polygonCentroid(fitted) };
    });
  }

  function buildCellNeighbors(cells: Array<{ polygon: Array<{ x: number; y: number }> }>) {
    const neighbors = cells.map(() => new Set<number>());
    for (let a = 0; a < cells.length; a += 1) {
      for (let b = a + 1; b < cells.length; b += 1) {
        if (!sharePolygonBorder(cells[a].polygon, cells[b].polygon)) continue;
        neighbors[a].add(b);
        neighbors[b].add(a);
      }
    }
    return neighbors;
  }

  function groupNetCells(cells: Array<{ polygon: Array<{ x: number; y: number }>; area: number; center: { x: number; y: number } }>, targetCount: number, options?: { seed?: number; organic?: boolean }) {
    const neighbors = buildCellNeighbors(cells);
    const groups = cells.map((_, index) => [index]);
    const groupArea = (group: number[]) => group.reduce((sum, cellIndex) => sum + cells[cellIndex].area, 0);
    const groupCenter = (group: number[]) => {
      const area = Math.max(0.000001, groupArea(group));
      return group.reduce((sum, cellIndex) => ({
        x: sum.x + cells[cellIndex].center.x * cells[cellIndex].area / area,
        y: sum.y + cells[cellIndex].center.y * cells[cellIndex].area / area
      }), { x: 0, y: 0 });
    };
    const groupsTouch = (a: number[], b: number[]) => a.some((cellIndex) => b.some((otherIndex) => neighbors[cellIndex].has(otherIndex)));
    while (groups.length > targetCount) {
      let best: { a: number; b: number; polygon: Array<{ x: number; y: number }>; score: number } | null = null;
      for (let a = 0; a < groups.length; a += 1) {
        for (let b = a + 1; b < groups.length; b += 1) {
          if (!groupsTouch(groups[a], groups[b])) continue;
          const mergedGroup = [...groups[a], ...groups[b]];
          const polygon = dedupePolygonPoints(polygonFromNetCellGroup(cells, mergedGroup));
          if (!polygonIsUsable(polygon)) continue;
          const organicNoise = options?.organic ? seededNoise((options.seed ?? 0) + a * 421 + b * 577 + groups.length * 13) : 0.5;
          const centerA = groupCenter(groups[a]);
          const centerB = groupCenter(groups[b]);
          const centerDistance = Math.hypot(centerA.x - centerB.x, centerA.y - centerB.y);
          const cornerTarget = options?.organic ? 18 + Math.floor(organicNoise * 16) : 14;
          const cornerPreference = Math.abs(cornerTarget - polygon.length) * (options?.organic ? 0.008 : 0.025);
          const anglePenalty = options?.organic ? Math.max(0, 42 - polygonMinimumInteriorAngle(polygon)) * 0.015 : 0;
          const lopsidedness = Math.abs(groups[a].length - groups[b].length) * (options?.organic ? 0.018 : 0.08);
          const sizeBias = groupArea(mergedGroup) * (options?.organic ? 0.72 + organicNoise * 0.55 : 1);
          const score = sizeBias + lopsidedness + cornerPreference + anglePenalty - (options?.organic ? centerDistance * 0.015 * organicNoise : 0);
          if (!best || score < best.score) best = { a, b, polygon, score };
        }
      }
      if (!best) break;
      groups[best.a] = [...groups[best.a], ...groups[best.b]];
      groups.splice(best.b, 1);
    }
    return groups;
  }

  function polygonFromNetCellGroup(cells: Array<{ polygon: Array<{ x: number; y: number }> }>, group: number[]) {
    const edges = new Map<string, { a: { x: number; y: number }; b: { x: number; y: number } }>();
    for (const cellIndex of group) {
      const polygon = cells[cellIndex].polygon;
      for (let index = 0; index < polygon.length; index += 1) {
        const a = polygon[index];
        const b = polygon[(index + 1) % polygon.length];
        const reverse = edgeKey(b, a);
        if (edges.has(reverse)) edges.delete(reverse);
        else edges.set(edgeKey(a, b), { a, b });
      }
    }
    if (!edges.size) return [];
    const starts = new Map<string, Array<{ a: { x: number; y: number }; b: { x: number; y: number } }>>();
    for (const edge of edges.values()) {
      const key = pointKey(edge.a);
      starts.set(key, [...(starts.get(key) ?? []), edge]);
    }
    const unused = new Set([...edges.keys()]);
    const loops: Array<Array<{ x: number; y: number }>> = [];
    while (unused.size) {
      const firstKey = [...unused][0];
      const first = edges.get(firstKey);
      if (!first) break;
      const loop = [first.a];
      let current = first;
      unused.delete(firstKey);
      let guard = 0;
      while (guard < edges.size + 4) {
        guard += 1;
        loop.push(current.b);
        const nextEdges = starts.get(pointKey(current.b)) ?? [];
        const next = nextEdges.find((edge) => unused.has(edgeKey(edge.a, edge.b)));
        if (!next) break;
        current = next;
        unused.delete(edgeKey(current.a, current.b));
        if (pointKey(current.b) === pointKey(loop[0])) break;
      }
      loops.push(dedupePolygonPoints(loop));
    }
    return loops.sort((a, b) => polygonArea(b) - polygonArea(a))[0] ?? [];
  }

  function subdivideRegionWithLegacyNet(boundary: Array<{ x: number; y: number }>, targetCount: number, seedValue: string) {
    const subject = polygonSignedArea(boundary) < 0 ? dedupePolygonPoints(boundary).reverse() : dedupePolygonPoints(boundary);
    if (subject.length < 3) return [];
    const bounds = polygonBounds(subject);
    if (bounds.width <= 0.001 || bounds.height <= 0.001) return [];
    const aspect = Math.max(0.25, Math.min(4, bounds.width / bounds.height));
    const density = targetCount <= 16 ? 4 : targetCount <= 64 ? 2.65 : targetCount <= 128 ? 1.9 : targetCount <= 256 ? 1.45 : 1.22;
    const desiredCells = Math.max(targetCount + 2, Math.ceil(targetCount * density));
    const cols = Math.max(1, Math.ceil(Math.sqrt(desiredCells * aspect)));
    const rows = Math.max(1, Math.ceil(desiredCells / cols));
    const cellWidth = bounds.width / cols;
    const cellHeight = bounds.height / rows;
    const seed = stableSeed(seedValue);
    const grid = Array.from({ length: rows + 1 }, (_, row) =>
      Array.from({ length: cols + 1 }, (_, col) => jitteredGridPoint(row, col, rows, cols, bounds, seed, cellWidth, cellHeight))
    );
    let cells: Array<{ polygon: Array<{ x: number; y: number }>; area: number; center: { x: number; y: number } }> = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const rawCell = [grid[row][col], grid[row][col + 1], grid[row + 1][col + 1], grid[row + 1][col]];
        const clipped = ensureMinimumPolygonCorners(clipPolygonToConvexCell(subject, rawCell));
        const area = polygonArea(clipped);
        if (polygonIsUsable(clipped)) cells.push({ polygon: clipped, area, center: polygonCentroid(clipped) });
      }
    }
    cells = addSharedBorderNoise(cells, seed, Math.min(cellWidth, cellHeight), { strength: 0.55, maxInsertions: 3, frequency: 0.62 });
    if (cells.length <= targetCount) return cells.map((cell) => cell.polygon);
    return groupNetCells(cells, targetCount).flatMap((group) => {
      const merged = dedupePolygonPoints(polygonFromNetCellGroup(cells, group));
      if (polygonIsUsable(merged)) return [merged];
      return group.map((cellIndex) => cells[cellIndex].polygon).filter(polygonIsUsable);
    });
  }

  function subdivideRegionWithOrganicNet(boundary: Array<{ x: number; y: number }>, targetCount: number, seedValue: string) {
    const subject = polygonSignedArea(boundary) < 0 ? dedupePolygonPoints(boundary).reverse() : dedupePolygonPoints(boundary);
    if (subject.length < 3) return [];
    const bounds = polygonBounds(subject);
    if (bounds.width <= 0.001 || bounds.height <= 0.001) return [];
    const seed = stableSeed(`${seedValue}:organic`);
    if (targetCount <= 128) {
      const microCellCount = Math.max(targetCount + 2, Math.ceil(targetCount * (targetCount <= 16 ? 4.4 : targetCount <= 64 ? 2.8 : 2.05)));
      let cells = buildVoronoiCellsInsideRegion(subject, organicSeedPoints(subject, microCellCount, seed));
      const averageScale = Math.sqrt(Math.max(0.000001, polygonArea(subject)) / Math.max(1, microCellCount));
      cells = addSharedBorderNoise(cells, seed, averageScale, { strength: 0.62, maxInsertions: 4, frequency: 0.7 });
      if (cells.length <= targetCount) return cells.map((cell) => cell.polygon);
      const grouped = groupNetCells(cells, targetCount, { seed, organic: true }).flatMap((group) => {
        const merged = dedupePolygonPoints(polygonFromNetCellGroup(cells, group));
        if (polygonIsUsable(merged)) return [merged];
        return group.map((cellIndex) => cells[cellIndex].polygon).filter(polygonIsUsable);
      });
      if (grouped.length) return grouped;
    }
    const aspect = Math.max(0.18, Math.min(5.5, bounds.width / bounds.height));
    const density = targetCount <= 16 ? 7.5 : targetCount <= 64 ? 5.25 : targetCount <= 128 ? 3.55 : targetCount <= 256 ? 2.55 : 1.85;
    const desiredCells = Math.max(targetCount + 4, Math.ceil(targetCount * density));
    const cols = Math.max(2, Math.ceil(Math.sqrt(desiredCells * aspect) * (0.92 + seededNoise(seed + 11) * 0.22)));
    const rows = Math.max(2, Math.ceil(desiredCells / cols));
    const cellWidth = bounds.width / cols;
    const cellHeight = bounds.height / rows;
    const grid = Array.from({ length: rows + 1 }, (_, row) =>
      Array.from({ length: cols + 1 }, (_, col) => jitteredGridPoint(row, col, rows, cols, bounds, seed, cellWidth, cellHeight, { jitter: 0.46, warp: 0.07 }))
    );
    let cells: Array<{ polygon: Array<{ x: number; y: number }>; area: number; center: { x: number; y: number } }> = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const rawCell = [grid[row][col], grid[row][col + 1], grid[row + 1][col + 1], grid[row + 1][col]];
        const clipped = ensureMinimumPolygonCorners(clipPolygonToConvexCell(subject, rawCell));
        const area = polygonArea(clipped);
        if (polygonIsUsable(clipped)) cells.push({ polygon: clipped, area, center: polygonCentroid(clipped) });
      }
    }
    cells = addSharedBorderNoise(cells, seed, Math.min(cellWidth, cellHeight), { strength: 0.68, maxInsertions: 4, frequency: 0.72 });
    if (cells.length <= targetCount) return cells.map((cell) => cell.polygon);
    return groupNetCells(cells, targetCount, { seed, organic: true }).flatMap((group) => {
      const merged = dedupePolygonPoints(polygonFromNetCellGroup(cells, group));
      if (polygonIsUsable(merged)) return [merged];
      return group.map((cellIndex) => cells[cellIndex].polygon).filter(polygonIsUsable);
    });
  }

  function subdivideRegionWithJitteredNet(boundary: Array<{ x: number; y: number }>, targetCount: number, seedValue: string) {
    const seed = stableSeed(seedValue);
    const useLegacy = seededNoise(seed + targetCount * 19) < 0.15;
    return useLegacy
      ? subdivideRegionWithLegacyNet(boundary, targetCount, `${seedValue}:legacy`)
      : subdivideRegionWithOrganicNet(boundary, targetCount, seedValue);
  }

  function tileDisplayIconSize(tile: Tile, extra = 0, iconScale = mapIconSize) {
    const bounds = tileGeometryById.get(tile.id)?.bounds ?? polygonBounds(tilePolygon(tile));
    const base = Math.max(bounds.width, bounds.height) * 12;
    const scaled = (base + extra) * (iconScale / 10);
    const readableMinimum = Math.max(5, iconScale * 1.35);
    return Math.max(readableMinimum, Math.min(36, scaled));
  }

  function iconCounterScale() {
    return 1 / Math.pow(Math.max(1, scale), 0.72);
  }

  function waypointIconScale() {
    return mapIconSize / 7;
  }

  function waypointIconStyle(label: string, point: { x: number; y: number }): CSSProperties {
    const sizeScale = waypointIconScale();
    const baseFontSize = 10 * 0.25;
    const height = 14 * 0.25 * sizeScale;
    const width = Math.max(height, (label.length * 7 + 6) * 0.25 * sizeScale);
    return {
      left: `${point.x}%`,
      top: `${point.y}%`,
      width,
      height,
      fontSize: baseFontSize * sizeScale,
      lineHeight: 1,
      transform: `translate(-50%, -50%) scale(${iconCounterScale()})`
    };
  }

  function clampPercent(value: number) {
    return Math.max(0, Math.min(100, value));
  }

  function clampPanToMapBounds(nextPan: { x: number; y: number }, nextScale = scale) {
    const rect = frameRef.current?.getBoundingClientRect();
    const viewportWidth = frameSize.width || rect?.width || 0;
    const viewportHeight = frameSize.height || rect?.height || 0;
    if (viewportWidth <= 0 || viewportHeight <= 0) return nextPan;

    const scaledMapWidth = viewportWidth * nextScale;
    const scaledMapHeight = viewportHeight * nextScale;
    const x = scaledMapWidth <= viewportWidth
      ? (viewportWidth - scaledMapWidth) / 2
      : Math.max(viewportWidth - scaledMapWidth, Math.min(0, nextPan.x));
    const y = scaledMapHeight <= viewportHeight
      ? (viewportHeight - scaledMapHeight) / 2
      : Math.max(viewportHeight - scaledMapHeight, Math.min(0, nextPan.y));
    return { x, y };
  }

  function commitViewport(nextViewport: MapViewportState) {
    const nextScale = clampMapScale(nextViewport.scale);
    const clampedPan = clampPanToMapBounds(nextViewport.pan, nextScale);
    const committed = { scale: nextScale, pan: clampedPan };
    viewportRef.current = committed;
    setScale((current) => (Math.abs(current - committed.scale) < 0.0001 ? current : committed.scale));
    setPan((current) => (
      Math.abs(current.x - committed.pan.x) < 0.01 && Math.abs(current.y - committed.pan.y) < 0.01
        ? current
        : committed.pan
    ));
  }

  function applyClampedPan(nextPan: { x: number; y: number }, nextScale = scale) {
    const clamped = clampPanToMapBounds(nextPan, nextScale);
    viewportRef.current = { scale: clampMapScale(nextScale), pan: clamped };
    setPan((current) => (
      Math.abs(current.x - clamped.x) < 0.01 && Math.abs(current.y - clamped.y) < 0.01
        ? current
        : clamped
    ));
  }

  function pointToPercent(clientX: number, clientY: number) {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return { x: 50, y: 50 };
    return {
      x: Math.max(0, Math.min(100, ((clientX - rect.left - pan.x) / (rect.width * scale)) * 100)),
      y: Math.max(0, Math.min(100, ((clientY - rect.top - pan.y) / (rect.height * scale)) * 100))
    };
  }

  function onWheel(event: ReactWheelEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    const rect = frameRef.current?.getBoundingClientRect();
    const currentViewport = viewportRef.current;
    const current = currentViewport.scale;
    const currentPan = currentViewport.pan;
    const direction = event.deltaY > 0 ? -1 : 1;
    const multiplier = direction > 0 ? 1.18 : 1 / 1.18;
    const next = clampMapScale(current * multiplier);
    if (!rect || next === current) {
      commitViewport({ scale: next, pan: currentPan });
      return;
    }
    const cursorX = event.clientX - rect.left;
    const cursorY = event.clientY - rect.top;
    const mapX = (cursorX - currentPan.x) / current;
    const mapY = (cursorY - currentPan.y) / current;
    commitViewport({
      scale: next,
      pan: {
        x: cursorX - mapX * next,
        y: cursorY - mapY * next
      }
    });
  }

  function zoomFromViewportCenter(multiplier: number) {
    const rect = frameRef.current?.getBoundingClientRect();
    const currentViewport = viewportRef.current;
    const current = currentViewport.scale;
    const next = clampMapScale(current * multiplier);
    if (!rect || next === current) {
      commitViewport({ scale: next, pan: currentViewport.pan });
      return;
    }
    const cursorX = rect.width / 2;
    const cursorY = rect.height / 2;
    const mapX = (cursorX - currentViewport.pan.x) / current;
    const mapY = (cursorY - currentViewport.pan.y) / current;
    commitViewport({
      scale: next,
      pan: {
        x: cursorX - mapX * next,
        y: cursorY - mapY * next
      }
    });
  }

  function startPan(event: PointerEvent<HTMLDivElement>) {
    const pointerTarget = event.target as HTMLElement;
    if (pointerTarget.closest("button") && !pointerTarget.closest("[data-unit-marker]")) return;
    if (
      event.button === 0 &&
      !drawPolygonMode
    ) {
      setSelectionBox({ startX: event.clientX, startY: event.clientY, currentX: event.clientX, currentY: event.clientY });
      return;
    }
    if (drawPolygonMode && isAdmin && editMode && !event.shiftKey) {
      tracePointAddedOnPointerDown.current = true;
      const point = pointToPercent(event.clientX, event.clientY);
      setPolygonPoints((current) => [...current, point]);
      setTraceSetupOpen(false);
      return;
    }
    if (event.button !== 2 && !(drawPolygonMode && event.shiftKey)) return;
    event.preventDefault();
    if (event.button === 2) lastRightPointerDown.current = { x: event.clientX, y: event.clientY };
    const currentPan = viewportRef.current.pan;
    panStart.current = { x: event.clientX, y: event.clientY, panX: currentPan.x, panY: currentPan.y };
  }

  function movePointer(event: PointerEvent<HTMLDivElement>) {
    if (selectionBox) {
      setSelectionBox((box) => box ? { ...box, currentX: event.clientX, currentY: event.clientY } : null);
      return;
    }
    if (drawPolygonMode && isAdmin && editMode) {
      setTraceCursor(pointToPercent(event.clientX, event.clientY));
    }
    if (dragPoint.current !== null && isAdmin) {
      const point = pointToPercent(event.clientX, event.clientY);
      const index = dragPoint.current;
      setPolygonPoints((current) => current.map((item, itemIndex) => itemIndex === index ? point : item));
      return;
    }
    if (dragPolygon.current && isAdmin) {
      const point = pointToPercent(event.clientX, event.clientY);
      const dx = point.x - dragPolygon.current.start.x;
      const dy = point.y - dragPolygon.current.start.y;
      const movedPoints = dragPolygon.current.points.map((item) => ({
        x: clampPercent(item.x + dx),
        y: clampPercent(item.y + dy)
      }));
      dragPolygon.current.currentPoints = movedPoints;
      const centroid = polygonCentroid(movedPoints);
      setTiles((current) => current.map((item) => item.id === dragPolygon.current?.tileId ? { ...item, x: centroid.x, y: centroid.y, polygon: movedPoints } : item));
      if (selectedTileId === dragPolygon.current.tileId) setPolygonPoints(movedPoints);
      return;
    }
    if (!panStart.current) return;
    applyClampedPan({
      x: panStart.current.panX + event.clientX - panStart.current.x,
      y: panStart.current.panY + event.clientY - panStart.current.y
    }, viewportRef.current.scale);
  }

  async function orderSelectedUnitTo(point: { x: number; y: number }, tileId?: string | null) {
    const unitsToOrder = selectedMovementUnits.length
      ? selectedMovementUnits
      : selectedUnit && !isConvoyUnit(selectedUnit) && canControlUnit(selectedUnit)
        ? [selectedUnit]
        : [];
    if (!unitsToOrder.length) return;
    const destinationTarget = resolveMovementDestination(point, tileId);
    if (unitsToOrder.some((unit) => unit.immobile || unit.battle_lock_id)) {
      setMessage("Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.");
      return;
    }
    const waterCapableUnits = unitsToOrder.filter((unit) => unitIsAmphibious(unit) || isShipUnit(unit));
    if (!destinationTarget && !waterCapableUnits.length) {
      rejectInvalidMovementTarget();
      return;
    }
    const targetTile = destinationTarget?.tile ?? null;
    const targetPoint = destinationTarget?.point ?? point;
    const plannedRoutes = unitsToOrder.map((unit) => {
      if (isShipUnit(unit)) return { unit, path: null as string[] | null, amphibious: true };
      if (unitIsAmphibious(unit)) return { unit, path: null as string[] | null, amphibious: true };
      if (!targetTile) return { unit, path: null as string[] | null, amphibious: false };
      const startTileId = unit.planned_movement_order
        ? unit.planned_movement_order.waypoints?.at(-1)?.tile_id ?? unit.planned_movement_order.destination_tile_id ?? unit.tile_id
        : unit.tile_id;
      return { unit, path: connectedTilePath(startTileId, targetTile.id), amphibious: false };
    });
    const reachableRoutes = plannedRoutes.filter((route): route is { unit: Unit; path: string[] | null; amphibious: boolean } => route.amphibious || Boolean(route.path));
    const blockedRoutes = plannedRoutes.filter((route) => !route.amphibious && !route.path);
    if (!reachableRoutes.length) {
      rejectInvalidMovementTarget();
      return;
    }
    const destinationScreen = percentToScreenPoint(targetPoint);
    if (destinationScreen && reachableRoutes.some(({ unit }) => {
      const currentScreen = unitScreenPoint(unit);
      return currentScreen && Math.hypot(currentScreen.x - destinationScreen.x, currentScreen.y - destinationScreen.y) <= 2;
    })) {
      setMessage("Waypoint ignored because it is too close to the selected division.");
      return;
    }
    try {
      const payloads = await Promise.all(reachableRoutes.map(async ({ unit, path, amphibious }, index) => {
        const offset = destinationOffset(index, reachableRoutes.length);
        const offsetPoint = { x: clampPercent(targetPoint.x + offset.x), y: clampPercent(targetPoint.y + offset.y) };
        const finalDestination = targetTile ? (pointInPolygon(offsetPoint, tilePolygon(targetTile)) ? offsetPoint : targetPoint) : offsetPoint;
        const waypointTiles = path?.slice(1) ?? [];
        const waypointCommands = amphibious
          ? [{ point: finalDestination, tileId: targetTile?.id ?? null }]
          : waypointTiles.length
          ? waypointTiles.map((pathTileId, pathIndex) => {
            const pathTile = tileById.get(pathTileId) ?? targetTile!;
            const isFinal = pathIndex === waypointTiles.length - 1;
            const waypoint = isFinal ? finalDestination : safePointInsideTile(pathTile);
            return { point: waypoint, tileId: pathTile.id };
          })
          : targetTile ? [{ point: finalDestination, tileId: targetTile.id }] : [];
        let payload: { unit?: Unit; appended?: boolean } | null = null;
        for (let commandIndex = 0; commandIndex < waypointCommands.length; commandIndex += 1) {
          const command = waypointCommands[commandIndex];
          payload = await authedFetch(token, "/api/units", {
            method: "POST",
            body: JSON.stringify({
              action: "plan-movement-order",
              unitId: unit.id,
              destination_x: command.point.x,
              destination_y: command.point.y,
              destination_tile_id: command.tileId,
              speedMultiplier,
              append: commandIndex > 0 || Boolean(unit.planned_movement_order)
            })
          });
        }
        return payload;
      }));
      setUnits((current) => current.map((unit) => {
        const payload = payloads.find((item) => item?.unit?.id === unit.id);
        return payload?.unit ?? unit;
      }));
      const maxGeneratedWaypoints = Math.max(...reachableRoutes.map((route) => Math.max(1, (route.path?.length ?? 2) - 1)));
      const primaryPayload = payloads[0];
      const primaryKind = primaryPayload?.unit?.kind ?? reachableRoutes[0]?.unit.kind ?? "Division";
      const blockedText = blockedRoutes.length ? ` ${blockedRoutes.length} division${blockedRoutes.length === 1 ? "" : "s"} could not reach that destination.` : "";
      setMessage(reachableRoutes.length > 1
        ? `${reachableRoutes.length} divisions received ${maxGeneratedWaypoints > 1 ? "auto-routed " : ""}movement plans.${blockedText}`
        : primaryPayload?.appended
          ? `${primaryKind} ${maxGeneratedWaypoints > 1 ? `auto-route with ${maxGeneratedWaypoints} waypoints appended.` : "planned waypoint added."}${blockedText}`
          : `${primaryKind} ${maxGeneratedWaypoints > 1 ? `auto-route planned through ${maxGeneratedWaypoints} tiles.` : "movement planned."} Execute its group or all planned movements to begin.${blockedText}`
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not issue movement order.");
    }
  }

  async function clearSelectedMovementOrder() {
    if (!selectedUnit || !canControlUnit(selectedUnit)) return;
    try {
      const payload = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "clear-movement-order", unitId: selectedUnit.id })
      });
      setUnits((current) => current.map((unit) => unit.id === payload.unit.id ? payload.unit : unit));
      announce("info", "Movement path cleared", `${selectedUnit.kind} has no active waypoint order.`);
    } catch (error) {
      announce("error", "Could not clear path", error instanceof Error ? error.message : "Clear failed.");
    }
  }

  async function haltSelectedConvoy() {
    if (!selectedUnit?.convoy_cargo) return;
    try {
      const payload = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "halt-convoy", unitId: selectedUnit.id })
      });
      setUnits((current) => current.map((unit) => unit.id === payload.unit.id ? payload.unit : unit));
      announce("error", "Convoy halted", "Set new tile waypoints, then continue the convoy.");
    } catch (error) {
      announce("error", "Could not halt convoy", error instanceof Error ? error.message : "Halt failed.");
    }
  }

  async function executeSelectedMovement() {
    const unitsToExecute = selectedMovementUnits.filter((unit) => unit.planned_movement_order && canControlUnit(unit));
    if (!unitsToExecute.length) return;
    try {
      const payloads = await Promise.all(unitsToExecute.map((unit) => authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "execute-movement", unitId: unit.id })
      })));
      setUnits((current) => current.map((unit) => {
        const payload = payloads.find((item) => item.unit?.id === unit.id);
        return payload?.unit ?? unit;
      }));
      announce("success", "Movement started", unitsToExecute.length > 1 ? `${unitsToExecute.length} divisions are following their planned waypoints.` : `${unitsToExecute[0].kind} is following its planned waypoints.`);
    } catch (error) {
      announce("error", "Could not start movement", error instanceof Error ? error.message : "Execute failed.");
    }
  }

  async function clearSelectedPlannedMovement() {
    if (!selectedUnit || !canControlUnit(selectedUnit)) return;
    try {
      const payload = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "clear-planned-movement", unitId: selectedUnit.id })
      });
      setUnits((current) => current.map((unit) => unit.id === payload.unit.id ? payload.unit : unit));
      announce("info", "Planned movement cleared", `${selectedUnit.kind} has no planned route.`);
    } catch (error) {
      announce("error", "Could not clear planned route", error instanceof Error ? error.message : "Clear failed.");
    }
  }

  async function setSelectedMovementGroup(group: number | null) {
    if (!selectedUnit || !canControlUnit(selectedUnit)) return;
    try {
      const payload = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "set-movement-group", unitId: selectedUnit.id, group })
      });
      setUnits((current) => current.map((unit) => unit.id === payload.unit.id ? payload.unit : unit));
      announce("success", group ? `Assigned to Group ${group}` : "Removed from movement group");
    } catch (error) {
      announce("error", "Group update failed", error instanceof Error ? error.message : "Could not update movement group.");
    }
  }

  async function setSelectedShipTarget(targetId: string | null) {
    if (!selectedUnit || !selectedUnitIsShip || !canControlUnit(selectedUnit)) return;
    try {
      const payload = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "set-ship-target", unitId: selectedUnit.id, targetId })
      });
      setUnits((current) => current.map((unit) => unit.id === payload.unit.id ? payload.unit : unit));
      announce("success", targetId ? "Ship target selected" : "Ship target cleared");
    } catch (error) {
      announce("error", "Target failed", error instanceof Error ? error.message : "Could not set ship target.");
    }
  }

  async function setSelectedShipMultiTarget(multiTarget: number) {
    if (!selectedUnit || !selectedUnitIsShip || !canControlUnit(selectedUnit)) return;
    try {
      const payload = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "set-ship-multi-target", unitId: selectedUnit.id, multiTarget })
      });
      setUnits((current) => current.map((unit) => unit.id === payload.unit.id ? payload.unit : unit));
      announce("success", "Ship Multi-Target updated");
    } catch (error) {
      announce("error", "Multi-Target failed", error instanceof Error ? error.message : "Could not update ship Multi-Target.");
    }
  }

  async function runCargoShipCommand(action: "load-cargo-division" | "unload-cargo-division" | "load-cargo-resources" | "deliver-cargo-resources") {
    if (!selectedUnit || !selectedUnitIsCargoShip || !canControlUnit(selectedUnit)) return;
    setActionBusy(action);
    try {
      const body: Record<string, unknown> = { action, unitId: selectedUnit.id };
      if (action === "load-cargo-division") body.divisionId = cargoDivisionId;
      if (action === "unload-cargo-division") body.tileId = cargoDropTileId;
      if (action === "load-cargo-resources") body.resources = Object.fromEntries(Object.entries(cargoResourceDraft).filter(([, amount]) => Number(amount) > 0));
      const payload = await authedFetch(token, "/api/units", { method: "POST", body: JSON.stringify(body) });
      await load({ silent: true });
      if (payload.capturedTile) showCaptureNotice(payload.capturedTile as TileCaptureEvent);
      setCargoDivisionId("");
      setCargoDropTileId("");
      if (action === "load-cargo-resources") setCargoResourceDraft({});
      const messages: Record<typeof action, string> = {
        "load-cargo-division": "Division loaded into Cargo Ship.",
        "unload-cargo-division": payload.battleCreated ? "Division unloaded and battle started." : "Division unloaded onto the selected tile.",
        "load-cargo-resources": "Resources loaded into Cargo Ship.",
        "deliver-cargo-resources": "Resources delivered to the nearest valid Harbour."
      };
      announce("success", "Cargo Ship updated", messages[action]);
    } catch (error) {
      announce("error", "Cargo action failed", error instanceof Error ? error.message : "Cargo action failed.");
    } finally {
      setActionBusy("");
    }
  }

  async function executePlannedMovement(group: number | "all") {
    setActionBusy(`execute-${group}`);
    try {
      const payload = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "execute-group", group })
      });
      if (Array.isArray(payload.units)) setUnits(payload.units);
      await load();
      announce("success", "Movement executed", `${payload.started ?? 0} planned division movement(s) started.`);
    } catch (error) {
      announce("error", "Execution failed", error instanceof Error ? error.message : "Could not execute planned movement.");
    } finally {
      setActionBusy("");
    }
  }

  function tileFromEventTarget(target: EventTarget | null) {
    const element = target instanceof Element ? target.closest("[data-province-id]") : null;
    const tileId = element?.getAttribute("data-province-id");
    return tileId ? tileById.get(tileId) ?? null : null;
  }

  function handleMapContextMenu(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const start = lastRightPointerDown.current;
    lastRightPointerDown.current = null;
    const dragged = start ? Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6 : false;
    if (dragged) return;
    if (!selectedUnit || editMode) return;
    const point = pointToPercent(event.clientX, event.clientY);
    const target = resolveMovementDestination(point, tileFromEventTarget(event.target)?.id ?? null);
    if (target?.tile) {
      const tile = target.tile;
      const foreignOwner = foreignMovementOwner(tile);
      if (foreignOwner) {
        setPendingRightClickPoint(target.point);
        openDiplomacyWindow(tile, foreignOwner);
        return;
      }
    }
    void orderSelectedUnitTo(point, target?.tile.id ?? tileFromEventTarget(event.target)?.id ?? null);
  }

  async function endPointer(event: PointerEvent<HTMLDivElement>) {
    if (selectionBox) {
      const box = selectionBox;
      setSelectionBox(null);
      const left = Math.min(box.startX, box.currentX);
      const right = Math.max(box.startX, box.currentX);
      const top = Math.min(box.startY, box.currentY);
      const bottom = Math.max(box.startY, box.currentY);
      const dragDistance = Math.hypot(box.currentX - box.startX, box.currentY - box.startY);
      if (dragDistance > 5) {
        suppressNextTileClick.current = true;
        if (isAdmin && editMode) {
          const ids = safeTiles
            .filter((tile) => tileIntersectsScreenBox(tile, { left, right, top, bottom }))
            .map((tile) => tile.id);
          setSelectedTileIds(ids);
          setSelectedTileId(ids[0] ?? null);
          const firstTile = ids[0] ? tileById.get(ids[0]) : null;
          setPolygonPoints(firstTile ? tileGeometryById.get(firstTile.id)?.polygon ?? tilePolygon(firstTile) : []);
          setSelectedUnitId(null);
          setSelectedUnitIds([]);
          setSelectedUnplacedId(null);
          setMoveRoute([]);
          setDivisionMoveMode(false);
          setMessage(ids.length ? `${ids.length} tile${ids.length === 1 ? "" : "s"} selected.` : "No tiles selected.");
          return;
        }
        const ids = safeUnits
          .filter((unit) => unit.tile_id !== "unplaced" && !isConvoyUnit(unit) && canControlUnit(unit))
          .filter((unit) => {
            const point = unitScreenPoint(unit);
            return point && point.x >= left && point.x <= right && point.y >= top && point.y <= bottom;
          })
          .map((unit) => unit.id);
        setSelectedUnitIds(ids);
        setSelectedUnitId(ids[0] ?? null);
        setSelectedUnplacedId(null);
        setSelectedTileId(null);
        setSelectedTileIds([]);
        setPolygonPoints([]);
        setMoveRoute([]);
        setDivisionMoveMode(false);
      } else if (!(event.target as HTMLElement).closest("[data-unit-marker]")) {
        const nearby = selectableUnitsNearClick(event.clientX, event.clientY);
        if (nearby.length) {
          selectUnitFromMapClick(nearby[0], event.clientX, event.clientY);
          return;
        }
        if (!(event.target as HTMLElement).closest("[data-province-id]")) {
          setSelectedTileId(null);
          setSelectedTileIds([]);
          setPolygonPoints([]);
        }
        clearMapSelection();
      }
      return;
    }
    if (dragPoint.current !== null) {
      dragPoint.current = null;
    }
    if (dragPolygon.current && isAdmin) {
      const dragged = dragPolygon.current;
      dragPolygon.current = null;
      const tile = tileById.get(dragged.tileId);
      if (tile) {
        const centroid = polygonCentroid(dragged.currentPoints);
        await saveTilePayload({ ...tile, x: centroid.x, y: centroid.y, polygon: dragged.currentPoints });
      }
    }
    panStart.current = null;
    if (drawPolygonMode) setTraceCursor(null);
  }

  async function createTile(event: React.MouseEvent<HTMLDivElement>) {
    if (suppressNextTileClick.current) {
      suppressNextTileClick.current = false;
      return;
    }
    if (!(event.target as HTMLElement).closest("button") && !(event.target as HTMLElement).closest("[data-province-id]") && !(event.target as HTMLElement).closest("[data-unit-marker]")) {
      if (!(isAdmin && editMode)) {
        const nearby = selectableUnitsNearClick(event.clientX, event.clientY);
        if (nearby.length) {
          selectUnitFromMapClick(nearby[0], event.clientX, event.clientY);
          return;
        }
      }
      if (!drawPolygonMode) {
        clearMapSelection();
      }
    }
    if (!isAdmin || !editMode || (event.target as HTMLElement).closest("button")) return;
    const point = pointToPercent(event.clientX, event.clientY);
    if (drawPolygonMode) {
      if (tracePointAddedOnPointerDown.current) {
        tracePointAddedOnPointerDown.current = false;
        return;
      }
      setPolygonPoints((current) => [...current, point]);
      setTraceSetupOpen(false);
      return;
    }
    if (mapTool === "create") {
      const points = simpleRegionPoints(point, simpleRegionShape, simpleRegionSize);
      setPolygonPoints(points);
      setTraceSetupOpen(true);
      setSelectedTileId(null);
      setDraft({
        ...copiedTileDraft()
      });
      setMessage("Simple region staged. Assign details, then save.");
    }
  }

  function confirmBlankDefenderSpawn(tiles: Array<Pick<Tile, "owner_nation_id">>) {
    if (!isAdmin) return false;
    const hasBlankTiles = tiles.some((tile) => !tile.owner_nation_id || tile.owner_nation_id === BLANK_TILE_FACTION_ID);
    if (!hasBlankTiles) return false;
    return window.confirm("Spawn Blank Tile Nation units on generated blank tiles?");
  }

  function blankSplitResourceRoll() {
    const roll = Math.random() * 100;
    if (roll < 69) return { resource_type: "blank", icons: [] as string[] };
    if (roll < 88) return { resource_type: "factory", icons: [] as string[] };
    if (roll < 92) return { resource_type: "research", icons: [] as string[] };
    if (roll < 96) return { resource_type: "oil", icons: [] as string[] };
    if (roll < 99) return { resource_type: "gold", icons: [] as string[] };
    return { resource_type: "tungsten", icons: [] as string[] };
  }

  function flatTilePayload(tile: Partial<Tile> & { spawn_blank_defender?: boolean }) {
    return {
      ...(tile.id ? { id: String(tile.id) } : {}),
      label: String(tile.label ?? "Tile"),
      x: Number(tile.x ?? 0),
      y: Number(tile.y ?? 0),
      polygon: Array.isArray(tile.polygon)
        ? tile.polygon.map((point) => ({ x: Number(point.x), y: Number(point.y) }))
        : undefined,
      owner_nation_id: tile.owner_nation_id ?? null,
      terrain_type: String(tile.terrain_type ?? "blank"),
      resource_type: String(tile.resource_type ?? "blank"),
      icons: Array.isArray(tile.icons) ? tile.icons.map(String) : [],
      notes: typeof tile.notes === "string" ? tile.notes : tile.notes ?? null,
      structure_levels: tile.structure_levels && typeof tile.structure_levels === "object"
        ? Object.fromEntries(Object.entries(tile.structure_levels).map(([key, value]) => [key, Number(value ?? 0)]))
        : {},
      capital_name: typeof tile.capital_name === "string" ? tile.capital_name : tile.capital_name ?? null,
      spawn_blank_defender: Boolean(tile.spawn_blank_defender)
    };
  }

  async function saveTilePayload(tile: Partial<Tile> & { spawn_blank_defender?: boolean }) {
    return authedFetch(token, "/api/tiles", { method: "POST", body: JSON.stringify(flatTilePayload(tile)) });
  }

  async function upgradeSelectedResourceTile() {
    if (!selectedTile || !selectedResourceYield || !selectedResourceUpgrade) return;
    setActionBusy("upgradeResourceTile");
    try {
      const payload = await authedFetch(token, "/api/tiles/upgrade-resource", {
        method: "POST",
        body: JSON.stringify({ tile_id: selectedTile.id })
      });
      const updatedTile = payload.tile as Tile | undefined;
      if (updatedTile?.id) setTiles((current) => current.map((tile) => tile.id === updatedTile.id ? updatedTile : tile));
      await load({ silent: true });
      announce("success", "Tile upgraded", `${selectedTile.label} upgraded to Level ${payload.level ?? selectedResourceUpgrade.nextLevel}.`);
    } catch (error) {
      announce("error", "Tile upgrade failed", error instanceof Error ? error.message : "Could not upgrade resource tile.");
    } finally {
      setActionBusy("");
    }
  }

  function ownerPaintPayload(tile: Tile): Partial<Tile> {
    const ownerPayload = { ...tile, owner_nation_id: brushOwnerId || null };
    if (ownerPaintTileType === "keep") return ownerPayload;
    if (ownerPaintTileType === "normal") {
      return {
        ...ownerPayload,
        resource_type: "blank",
        icons: [],
        structure_levels: {},
        capital_name: null
      };
    }
    if (ownerPaintTileType.startsWith("resource:")) {
      return {
        ...ownerPayload,
        resource_type: ownerPaintTileType.replace("resource:", ""),
        icons: [],
        structure_levels: {},
        capital_name: null
      };
    }
    if (ownerPaintTileType.startsWith("structure:")) {
      const structure = ownerPaintTileType.replace("structure:", "");
      return {
        ...ownerPayload,
        resource_type: "blank",
        icons: structure ? [structure] : [],
        structure_levels: {},
        capital_name: null
      };
    }
    return ownerPayload;
  }

  async function saveTile() {
    if (!selectedTile) return;
    setActionBusy("saveTile");
    try {
      const centroid = polygonCentroid(polygonPoints.length >= 3 ? polygonPoints : tilePolygon(selectedTile));
      const tile = await saveTilePayload({
        ...selectedTile,
        ...draft,
        x: centroid.x,
        y: centroid.y,
        polygon: polygonPoints.length >= 3 ? polygonPoints : selectedTile.polygon,
        owner_nation_id: draft.owner_nation_id || null,
        notes: draft.notes || null
      });
      if (draft.owner_nation_id !== brushOwnerId) setBrushOwnerId(draft.owner_nation_id);
      lastSavedTileSettings.current = tile;
      setTiles((current) => current.map((item) => item.id === tile.id ? tile : item));
      announce("success", "Tile saved", `${tile.label} updated.`);
    } catch (error) {
      announce("error", "Tile save failed", error instanceof Error ? error.message : "Could not save tile.");
    } finally {
      setActionBusy("");
    }
  }

  async function connectTile(tileId: string) {
    if (!isAdmin) return;
    if (!edgeStartId) {
      setEdgeStartId(tileId);
      setMessage("First node selected. Click another node to connect.");
      return;
    }
    if (edgeStartId === tileId) {
      setEdgeStartId(null);
      return;
    }
    const edge = await authedFetch(token, "/api/edges", { method: "POST", body: JSON.stringify({ tile_a_id: edgeStartId, tile_b_id: tileId }) });
    setEdges((current) => [...current.filter((item) => item.id !== edge.id), edge]);
    setEdgeStartId(null);
    setMessage("Neighbor connection saved.");
  }

  async function paintTile(tile: Tile) {
    if (!isAdmin || !editMode) return false;
    if (mapTool === "paintOwner") {
      const updated = await saveTilePayload(ownerPaintPayload(tile));
      setTiles((current) => current.map((item) => item.id === updated.id ? updated : item));
      setSelectedTileId(tile.id);
      setSelectedTileIds([tile.id]);
      const selectedType = ownerPaintTileTypeOptions.find((option) => option.value === ownerPaintTileType)?.label ?? "current type";
      setMessage(`${tile.label} painted as ${selectedType}.`);
      return true;
    }
    if (mapTool === "paintResource") {
      const updated = await saveTilePayload({ ...tile, resource_type: brushResource });
      setTiles((current) => current.map((item) => item.id === updated.id ? updated : item));
      setSelectedTileId(tile.id);
      setSelectedTileIds([tile.id]);
      setMessage(`${tile.label} resource set to ${brushResource}.`);
      return true;
    }
    if (mapTool === "paintStructure") {
      const icons = tile.icons.includes(brushStructure) ? tile.icons : [...tile.icons, brushStructure];
      const updated = await saveTilePayload({ ...tile, icons });
      setTiles((current) => current.map((item) => item.id === updated.id ? updated : item));
      setSelectedTileId(tile.id);
      setSelectedTileIds([tile.id]);
      setMessage(`${brushStructure} placed on ${tile.label}.`);
      return true;
    }
    if (mapTool === "neighbor") {
      await connectTile(tile.id);
      setSelectedTileId(tile.id);
      setSelectedTileIds([tile.id]);
      return true;
    }
    if (mapTool === "delete") {
      if (!window.confirm(`Delete ${tile.label}? This removes the region, neighbor links, and any stationed units.`)) return true;
      await authedFetch(token, `/api/tiles?id=${tile.id}`, { method: "DELETE" });
      setSelectedTileId(null);
      setSelectedTileIds([]);
      await load();
      announce("success", "Tile deleted", `${tile.label} deleted.`);
      return true;
    }
    return false;
  }

  async function saveNewPolygonTile(options?: { deselectAfter?: boolean; exitTraceAfter?: boolean; draftOverride?: typeof draft }) {
    if (!isAdmin || polygonPoints.length < 3) return;
    setActionBusy("saveNewPolygon");
    try {
      const activeDraft = options?.draftOverride ?? draft;
      const centroid = polygonCentroid(polygonPoints);
      const ownerNationId = activeDraft.owner_nation_id || null;
      const spawnBlankDefender = confirmBlankDefenderSpawn([{ owner_nation_id: ownerNationId }]);
      const tile = await saveTilePayload({
        label: activeDraft.label || `Region ${safeTiles.length + 1}`,
        x: centroid.x,
        y: centroid.y,
        polygon: polygonPoints,
        owner_nation_id: ownerNationId,
        terrain_type: activeDraft.terrain_type,
        resource_type: activeDraft.resource_type,
        icons: activeDraft.icons,
        structure_levels: activeDraft.structure_levels,
        capital_name: activeDraft.capital_name,
        notes: activeDraft.notes || null,
        spawn_blank_defender: spawnBlankDefender
      });
      if (activeDraft.owner_nation_id !== brushOwnerId) setBrushOwnerId(activeDraft.owner_nation_id);
      lastSavedTileSettings.current = tile;
      setTiles((current) => [...current, tile]);
      setSelectedTileId(options?.deselectAfter ? null : tile.id);
      setSelectedTileIds(options?.deselectAfter ? [] : [tile.id]);
      setPolygonPoints([]);
      setTraceCursor(null);
      setTraceSetupOpen(false);
      if (options?.exitTraceAfter) {
        setDrawPolygonMode(false);
        setEditMode(false);
        setMapTool("select");
      }
      announce("success", "Map region saved", `${tile.label} is now editable.`);
    } catch (error) {
      announce("error", "Region save failed", error instanceof Error ? error.message : "Could not save region.");
    } finally {
      setActionBusy("");
    }
  }

  async function createTilesInsideSelectedRegion() {
    if (!isAdmin || !selectedTile) return;
    setActionBusy("generateTiles");
    try {
      const boundary = tilePolygon(selectedTile);
      const candidates = subdivideRegionWithJitteredNet(boundary, autoTileCount, selectedTile.id).map((polygon, index) => ({
        index,
        center: polygonCentroid(polygon),
        polygon
      }));
      if (!candidates.length) throw new Error("No province cells could be generated inside this region.");
      const spawnBlankDefenders = confirmBlankDefenderSpawn([{ owner_nation_id: selectedTile.owner_nation_id }]);
      const useBlankSplitResources = !selectedTile.owner_nation_id || selectedTile.owner_nation_id === BLANK_TILE_FACTION_ID;
      const created: Tile[] = [];
      for (const candidate of candidates) {
        const blankSplitResource = useBlankSplitResources ? blankSplitResourceRoll() : null;
        const saved = await saveTilePayload({
          label: `${selectedTile.label} tile ${created.length + 1}`,
          x: candidate.center.x,
          y: candidate.center.y,
          polygon: candidate.polygon,
          owner_nation_id: selectedTile.owner_nation_id,
          terrain_type: selectedTile.terrain_type,
          resource_type: blankSplitResource?.resource_type ?? selectedTile.resource_type,
          icons: blankSplitResource?.icons ?? [],
          notes: `Generated inside ${selectedTile.label}. Editable province tile.`,
          spawn_blank_defender: spawnBlankDefenders
        });
        created.push(saved);
      }
      const generatedEdges: TileEdge[] = [];
      for (let a = 0; a < candidates.length; a += 1) {
        for (let b = a + 1; b < candidates.length; b += 1) {
          if (!sharePolygonBorder(candidates[a].polygon, candidates[b].polygon)) continue;
          const edge = await authedFetch(token, "/api/edges", { method: "POST", body: JSON.stringify({ tile_a_id: created[a].id, tile_b_id: created[b].id }) });
          generatedEdges.push(edge);
        }
      }
      await authedFetch(token, `/api/tiles?id=${selectedTile.id}`, { method: "DELETE" });
      setTiles((current) => [...current.filter((tile) => tile.id !== selectedTile.id), ...created]);
      setEdges((current) => [...current.filter((edge) => edge.tile_a_id !== selectedTile.id && edge.tile_b_id !== selectedTile.id), ...generatedEdges]);
      setSelectedTileId(created[0]?.id ?? null);
      setSelectedTileIds(created.map((tile) => tile.id));
      setMessage(`Created ${created.length} tiles.`);
      announce("success", "Region subdivided", `Created ${created.length} tiles.`);
    } catch (error) {
      announce("error", "Tile generation failed", error instanceof Error ? error.message : "Could not generate tiles.");
    } finally {
      setActionBusy("");
    }
  }

  async function importPolygons() {
    if (!isAdmin) return;
    try {
      const parsed = parsePolygonImport(polygonImportText);
      const payload = Array.isArray(parsed) ? { tiles: parsed } : parsed;
      const spawnBlankDefenders = confirmBlankDefenderSpawn(Array.isArray(payload.tiles) ? payload.tiles : []);
      const result = await authedFetch(token, "/api/tiles/import", { method: "POST", body: JSON.stringify({ ...payload, spawn_blank_defenders: spawnBlankDefenders }) });
      await load();
      announce("success", "Map import complete", `Imported ${result.tilesImported ?? 0} polygon provinces${result.edgesImported ? ` and ${result.edgesImported} neighbor links` : ""}.`);
    } catch (error) {
      announce("error", "Polygon import failed", error instanceof Error ? error.message : "Polygon import failed.");
    }
  }

  function exportPolygons() {
    setPolygonImportText(JSON.stringify({ tiles: safeTiles, edges: safeEdges }, null, 2));
    setMessage("Current polygon map exported into the import box.");
  }

  function createBackupSnapshot() {
    const snapshot = {
      saved_at: new Date().toISOString(),
      tiles: safeTiles,
      edges: safeEdges
    };
    const key = `rts_map_backup_${new Date().toISOString()}`;
    window.localStorage.setItem(key, JSON.stringify(snapshot));
    setPolygonImportText(JSON.stringify(snapshot, null, 2));
    setMessage(`Backup snapshot saved locally: ${key}`);
  }

  function loadAutosaveIntoImportBox() {
    const backup = window.localStorage.getItem("rts_map_autosave");
    if (!backup) {
      setMessage("No local map autosave exists yet.");
      return;
    }
    setPolygonImportText(backup);
    setMessage("Local autosave loaded into the import box. Use Import JSON/SVG to restore it.");
  }

  function exportSvgPolygons() {
    const svg = [
      '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" data-coordinate-system="percent">',
      ...safeTiles.map((tile) => `  <polygon id="${tile.id}" data-label="${escapeAttribute(tile.label)}" data-owner="${tile.owner_nation_id ?? ""}" data-terrain="${tile.terrain_type}" data-resource="${tile.resource_type}" data-icons="${tile.icons.join(",")}" data-notes="${escapeAttribute(tile.notes ?? "")}" points="${tileGeometryById.get(tile.id)?.polygonText ?? polygonString(tilePolygon(tile))}" />`),
      "</svg>"
    ].join("\n");
    setPolygonImportText(svg);
    setMessage("Current polygon map exported as SVG into the import box.");
  }

  function parsePolygonImport(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) throw new Error("Paste JSON or SVG polygon data first.");
    if (trimmed.startsWith("<svg") || trimmed.includes("<polygon")) {
      const document = new DOMParser().parseFromString(trimmed, "image/svg+xml");
      const polygons = Array.from(document.querySelectorAll("polygon"));
      if (!polygons.length) throw new Error("No SVG polygon elements found.");
      return {
        tiles: polygons.map((polygon, index) => {
          const points = parseSvgPoints(polygon.getAttribute("points") ?? "");
          const centroid = polygonCentroid(points);
          return {
            id: polygon.getAttribute("id") || `traced-svg-${Date.now()}-${index}`,
            label: polygon.getAttribute("data-label") || `Imported SVG Province ${index + 1}`,
            x: centroid.x,
            y: centroid.y,
            polygon: points,
            owner_nation_id: polygon.getAttribute("data-owner") || null,
            terrain_type: polygon.getAttribute("data-terrain") || "blank",
            resource_type: polygon.getAttribute("data-resource") || "blank",
            icons: (polygon.getAttribute("data-icons") || "").split(",").map((item) => item.trim()).filter(Boolean),
            notes: polygon.getAttribute("data-notes") || null
          };
        }).filter((tile) => tile.polygon.length >= 3),
        edges: []
      };
    }
    return JSON.parse(trimmed);
  }

  function parseSvgPoints(points: string) {
    const values = points.trim().split(/\s+/).map((pair) => pair.split(",").map(Number));
    return values
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
      .map(([x, y]) => ({ x: clampPercent(x), y: clampPercent(y) }));
  }

  function parseLeveledStructure(value: string) {
    const match = value.trim().toLowerCase().match(/^(warehouse|city|fortification|capital)\s+(i{1,4}|iv|[1-4])$/);
    if (!match) return null;
    const roman: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4 };
    return { base: match[1], level: roman[match[2]] ?? Number(match[2]) };
  }

  function structureLevelsFor(tile: Tile | null) {
    return ((tile?.structure_levels ?? {}) as Record<string, number>) ?? {};
  }

  function constructionBlockedReason() {
    const parsed = parseLeveledStructure(construction);
    if (!parsed || !selectedTile) return "";
    if (parsed.base === "capital") {
      const existingCapital = capitalTilesForNation(safeTiles, profile?.nation_id)[0];
      const selectedCapitalLevel = capitalLevelForTile(selectedTile);
      if (parsed.level === 1) {
        if (existingCapital) return "You can only have one Capital.";
        return "";
      }
      if (!existingCapital) return "You must own a Capital before upgrading it.";
      if (existingCapital.id !== selectedTile.id) return "Select your Capital tile to upgrade it.";
      if (selectedCapitalLevel >= MAX_CAPITAL_LEVEL) return "Capital is already Level IV.";
      if (parsed.level !== selectedCapitalLevel + 1) return `Upgrade Capital to Level ${selectedCapitalLevel + 1} next.`;
    }
    const current = Number(structureLevelsFor(selectedTile)[parsed.base] ?? 0);
    if (parsed.level > 1 && current < parsed.level - 1) return `Build ${parsed.base} Level ${parsed.level - 1} before buying Level ${parsed.level}.`;
    return "";
  }

  function escapeAttribute(value: string) {
    return value.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  }

  function duplicateAdjacentDraft() {
    const source = polygonPoints.length >= 3 ? polygonPoints : selectedTile ? tilePolygon(selectedTile) : [];
    if (!source.length) return;
    setPolygonPoints(source.map((point) => ({ x: clampPercent(point.x + 0.35), y: point.y })));
    setMessage("Duplicated polygon points as a draft. Adjust every vertex to the neighboring MapChart border before saving.");
  }

  function finishTrace() {
    if (polygonPoints.length < 3) {
      announce("error", "Trace needs more points", "Trace at least 3 vertices before finishing a polygon.");
      return;
    }
    setTraceSetupOpen(true);
    setTraceCursor(null);
    setDraft({
      ...copiedTileDraft()
    });
    announce("info", "Polygon closed", "Assign region details, then save. Press Enter next time to finish faster.");
  }

  function startTraceNewTile() {
    setMapTool("draw");
    setDrawPolygonMode(true);
    setPolygonPoints([]);
    setTraceCursor(null);
    setTraceSetupOpen(false);
    setSelectedTileId(null);
    setSelectedTileIds([]);
    announce("info", "Trace New Tile armed", "Click points around the region border. Enter finishes, Escape cancels, Shift-drag pans.");
  }

  function stageSimpleRegion() {
    const point = selectedTile ? { x: selectedTile.x, y: selectedTile.y } : { x: 50, y: 50 };
    const points = simpleRegionPoints(point, simpleRegionShape, simpleRegionSize);
    setMapTool("select");
    setDrawPolygonMode(false);
    setPolygonPoints(points);
    setTraceSetupOpen(true);
    setDraft({
      ...copiedTileDraft()
    });
    setSelectedTileId(null);
    setSelectedTileIds([]);
    setMessage("Simple region staged at map center/selected tile. Drag vertices to position it, then save.");
  }

  async function clearDemoMap() {
    if (!isAdmin) return;
    if (!window.confirm("Clear all current demo/editor regions and connections?")) return;
    try {
      await Promise.all(safeTiles.map((tile) => authedFetch(token, `/api/tiles?id=${tile.id}`, { method: "DELETE" })));
      setTiles([]);
      setEdges([]);
      setSelectedTileId(null);
      setSelectedTileIds([]);
      setPolygonPoints([]);
      announce("success", "Map regions cleared", "All current editor regions were removed.");
    } catch (error) {
      announce("error", "Could not clear map", error instanceof Error ? error.message : "Could not clear map regions.");
    }
  }

  function cancelTrace() {
    setPolygonPoints([]);
    setTraceCursor(null);
    setTraceSetupOpen(false);
    announce("info", "Trace cancelled");
  }

  function editSelectedVertices() {
    if (!selectedTile) return;
    setPolygonPoints(tilePolygon(selectedTile));
    setTraceSetupOpen(false);
    setMapTool("select");
    setDrawPolygonMode(false);
    setMessage("Vertex edit mode ready. Drag yellow handles, then Save.");
  }

  function addPointAfter(index: number) {
    const current = polygonPoints.length >= 3 ? polygonPoints : selectedTile ? tilePolygon(selectedTile) : [];
    if (!current.length) return;
    const currentPoint = current[index];
    const nextPoint = current[(index + 1) % current.length];
    const midpoint = { x: (currentPoint.x + nextPoint.x) / 2, y: (currentPoint.y + nextPoint.y) / 2 };
    setPolygonPoints([...current.slice(0, index + 1), midpoint, ...current.slice(index + 1)]);
  }

  function deletePoint(index: number) {
    setPolygonPoints((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  async function deleteTile() {
    const targets = selectedTiles.length ? selectedTiles : selectedTile ? [selectedTile] : [];
    if (!targets.length) return;
    const label = targets.length === 1 ? targets[0].label : `${targets.length} selected tiles`;
    if (!window.confirm(`Delete ${label}? This removes the region(s), neighbor links, and any units stationed there.`)) return;
    setActionBusy("deleteTile");
    try {
      await Promise.all(targets.map((tile) => authedFetch(token, `/api/tiles?id=${tile.id}`, { method: "DELETE" })));
      const targetIds = new Set(targets.map((tile) => tile.id));
      setTiles((current) => current.filter((tile) => !targetIds.has(tile.id)));
      setEdges((current) => current.filter((edge) => !targetIds.has(edge.tile_a_id) && !targetIds.has(edge.tile_b_id)));
      setUnits((current) => current.filter((unit) => !targetIds.has(unit.tile_id)));
      setSelectedTileId(null);
      setSelectedTileIds([]);
      setPolygonPoints([]);
      await load();
      announce("success", targets.length === 1 ? "Tile deleted" : "Tiles deleted", targets.length === 1 ? `${targets[0].label} deleted.` : `${targets.length} tiles deleted.`);
    } catch (error) {
      announce("error", "Delete failed", error instanceof Error ? error.message : "Could not delete tile.");
    } finally {
      setActionBusy("");
    }
  }

  async function deleteSelectedUnits() {
    if (!isAdmin) return;
    const unitIds = Array.from(new Set(selectedUnitIds.length ? selectedUnitIds : selectedUnitId ? [selectedUnitId] : []));
    if (!unitIds.length) return;
    setActionBusy("deleteUnits");
    try {
      const payload = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "delete-units", unitIds })
      });
      if (Array.isArray(payload.units)) {
        setUnits(payload.units);
      } else {
        setUnits((current) => current
          .filter((unit) => !unitIds.includes(unit.id))
          .map((unit) => ({
            ...unit,
            ship_target_id: unit.ship_target_id && unitIds.includes(unit.ship_target_id) ? null : unit.ship_target_id,
            convoy_cargo: unit.convoy_cargo
              ? { ...unit.convoy_cargo, escort_unit_ids: (unit.convoy_cargo.escort_unit_ids ?? []).filter((id) => !unitIds.includes(id)) }
              : unit.convoy_cargo
          })));
      }
      setActiveBattles((current) => current.filter((battle) => !unitIds.includes(battle.attacker_unit_id) && !unitIds.includes(battle.defender_unit_id)));
      setShellVisuals((current) => current.filter((shell) => !unitIds.includes(shell.firingShipId) && !unitIds.includes(shell.targetShipId)));
      setSelectedUnitId(null);
      setSelectedUnitIds([]);
      setMoveRoute([]);
      setDivisionMoveMode(false);
      setShipTargetSelectMode(false);
      setSplitOpen(false);
      await load({ silent: true });
      announce("success", unitIds.length === 1 ? "Unit deleted" : "Units deleted", unitIds.length === 1 ? "Selected unit deleted." : `${unitIds.length} selected units deleted.`);
    } catch (error) {
      announce("error", "Unit delete failed", error instanceof Error ? error.message : "Could not delete selected units.");
    } finally {
      setActionBusy("");
    }
  }


  async function moveUnit() {
    const unitsToMove = selectedMovementUnits.length
      ? selectedMovementUnits
      : selectedUnit && !selectedUnitIsConvoy && canControlUnit(selectedUnit)
        ? [selectedUnit]
        : [];
    if (!unitsToMove.length || !moveRoute.length) return;
    if (unitsToMove.some((unit) => unit.immobile || unit.battle_lock_id)) {
      announce("error", "Unit locked", "Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.");
      return;
    }
    const validUnitsToMove = unitsToMove.filter((unit) => {
      let currentTileId = unit.tile_id ?? null;
      for (const tileId of moveRoute) {
        const tile = tileById.get(tileId);
        const connected = tilesAdjacentForMovement(currentTileId, tileId);
        if (!tile || !connected) {
          return false;
        }
        currentTileId = tileId;
      }
      return true;
    });
    const invalidRouteCount = unitsToMove.length - validUnitsToMove.length;
    if (!validUnitsToMove.length) {
      rejectInvalidMovementTarget();
      return;
    }
    setActionBusy("moveUnit");
    try {
      const results = await Promise.all(validUnitsToMove.map((unit) => authedFetch(token, "/api/move", {
        method: "POST",
        body: JSON.stringify({ unitId: unit.id, routeTileIds: moveRoute, override: isAdmin, declareWar: declaredWarTargets.length > 0 })
      })));
      setSelectedUnitId(null);
      setSelectedUnitIds([]);
      setDivisionMoveMode(false);
      setMoveRoute([]);
      setDeclaredWarTargets([]);
      await load();
      const battlesCreated = results.filter((result) => result.battleCreated).length;
      const fuelUsed = results.reduce((sum, result) => sum + Number(result.fuelUsed ?? 0), 0);
      for (const result of results) {
        if (result.capturedTile) showCaptureNotice(result.capturedTile as TileCaptureEvent);
      }
      announce(
        battlesCreated ? "error" : "success",
        battlesCreated ? "Active battle created" : "Route complete",
        `${validUnitsToMove.length} division${validUnitsToMove.length === 1 ? "" : "s"} ordered. Capture fuel used: ${fuelUsed}F.${invalidRouteCount ? ` ${invalidRouteCount} selected division${invalidRouteCount === 1 ? "" : "s"} could not use that route.` : ""}`
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Move failed.";
      announce("error", detail === "No Fuel!" ? "No Fuel!" : "Move failed", detail);
    } finally {
      setActionBusy("");
    }
  }

  async function escortSelectedConvoy(remove = false) {
    if (!selectedUnit?.convoy_cargo) return;
    if (!escortUnitId) {
      announce("error", "Choose an escort", "Select a division on the same tile as the convoy.");
      return;
    }
    setActionBusy(remove ? "unescortConvoy" : "escortConvoy");
    try {
      await authedFetch(token, "/api/convoys", {
        method: "PATCH",
        body: JSON.stringify({
          action: remove ? "unescort" : "escort",
          convoy_id: selectedUnit.id,
          escort_unit_id: escortUnitId
        })
      });
      announce(
        "success",
        remove ? "Escort removed" : "Escort assigned",
        remove ? "The convoy is civilian again if no escorts remain." : "The convoy is now treated as a military convoy in foreign territory."
      );
      setEscortUnitId("");
      await load();
    } catch (error) {
      announce("error", "Escort update failed", error instanceof Error ? error.message : "Could not update convoy escort.");
    } finally {
      setActionBusy("");
    }
  }

  function hasMilitaryAccess(fromNationId: string | null | undefined, toNationId: string | null | undefined) {
    if (!fromNationId || !toNationId || fromNationId === toNationId) return true;
    if (alliedNationIds.includes(toNationId)) return true;
    if (toNationId === fromNationId || toNationId === profile?.nation_id) return true;
    if (safeEnemyNationIds.includes(toNationId) || declaredWarTargets.filter((id) => id !== profile?.nation_id).includes(toNationId)) return true;
    return militaryAccess.some((access) => access.active && access.from_nation_id === fromNationId && access.to_nation_id === toNationId);
  }

  function foreignMovementOwner(tile: Tile) {
    if (isAdmin || !selectedUnit || !tile.owner_nation_id || tile.owner_nation_id === selectedUnit.nation_id) return null;
    if (isConvoyUnit(selectedUnit) && !isMilitaryConvoyUnit(selectedUnit)) return null;
    if (tile.owner_nation_id === BLANK_TILE_FACTION_ID) return null;
    if (hasMilitaryAccess(selectedUnit.nation_id, tile.owner_nation_id)) return null;
    return nationFor(tile.owner_nation_id) ?? null;
  }

  function openDiplomacyWindow(tile: Tile, owner: Nation) {
    const fromNation = nationFor(selectedUnit?.nation_id);
    setDiplomacyDraft({
      request_type: "military_access",
      subject: `${fromNation?.name ?? "A nation"} requests military access`,
      body: `${fromNation?.name ?? "A nation"} requests military access through ${owner.name} near ${tile.label} to move divisions toward the front.`
    });
    setForeignMovePrompt({ tile, owner });
  }

  async function requestMilitaryAccess() {
    if (!foreignMovePrompt || !selectedUnit) return;
    setActionBusy("requestAccess");
    try {
      await authedFetch(token, "/api/mail", {
        method: "POST",
        body: JSON.stringify({
          to_nation_id: foreignMovePrompt.owner.id,
          request_type: diplomacyDraft.request_type,
          subject: diplomacyDraft.subject.trim(),
          body: diplomacyDraft.body.trim()
        })
      });
      setPendingRightClickPoint(null);
      setForeignMovePrompt(null);
      announce("success", "Access request sent", `${foreignMovePrompt.owner.name} can accept or deny it in Mail.`);
    } catch (error) {
      announce("error", "Could not send access request", error instanceof Error ? error.message : "Request failed.");
    } finally {
      setActionBusy("");
    }
  }

  function declareWarForPrompt() {
    if (!foreignMovePrompt) return;
    const target = foreignMovePrompt.owner;
    const tile = foreignMovePrompt.tile;
    const point = pendingRightClickPoint;
    if (target.id === profile?.nation_id || target.id === selectedUnit?.nation_id) {
      announce("error", "War declaration failed", "Cannot declare war on yourself.");
      setForeignMovePrompt(null);
      setPendingRightClickPoint(null);
      return;
    }
    setActionBusy("declareWar");
    void authedFetch(token, "/api/war", { method: "POST", body: JSON.stringify({ target_nation_id: target.id }) })
      .then(() => {
        setDeclaredWarTargets((current) => current.includes(target.id) ? current : [...current, target.id]);
        if (point) {
          void orderSelectedUnitTo(point, tile.id);
          setPendingRightClickPoint(null);
          setMessage(`War declared on ${target.name}. Movement waypoint into enemy territory added.`);
        } else {
          setMoveRoute((current) => current.includes(tile.id) ? current : [...current, tile.id]);
          setMessage(`War declared on ${target.name}. ${tile.label} added to the route.`);
        }
        setForeignMovePrompt(null);
        void load();
      })
      .catch((error) => announce("error", "War declaration failed", error instanceof Error ? error.message : "Could not declare war."))
      .finally(() => setActionBusy(""));
  }

  async function placeUnplacedDivision(tile: Tile) {
    const unit = selectedUnplacedId ? unitById.get(selectedUnplacedId) : null;
    if (!unit) return;
    if (unit.tile_id !== "unplaced") {
      announce("error", "Placement blocked", "That division is already placed on the map.");
      setSelectedUnplacedId(null);
      return;
    }
    if (!isAdmin && tile.owner_nation_id !== profile?.nation_id) {
      announce("error", "Placement blocked", "Divisions can only be placed on owned tiles.");
      return;
    }
    if (isShipUnit(unit) && !(tile.resource_type === "harbour" || tile.terrain_type === "harbour" || tile.icons.includes("harbour"))) {
      announce("error", "Placement blocked", "Ships can only be placed on Harbour tiles.");
      return;
    }
    if (!isAdmin && tile.icons.includes("active battle")) {
      announce("error", "Placement blocked", "Cannot place into an active battle tile.");
      return;
    }
    setActionBusy("placeDivision");
    try {
      await authedFetch(token, "/api/units", { method: "POST", body: JSON.stringify({ ...unit, tile_id: tile.id }) });
      setSelectedUnplacedId(null);
      await load();
      announce("success", "Division placed", `${unit.kind} placed on ${tile.label}.`);
    } catch (error) {
      announce("error", "Division placement failed", error instanceof Error ? error.message : "Could not place division.");
    } finally {
      setActionBusy("");
    }
  }

  async function submitConstruction() {
    if (!selectedTile || !profile?.nation_id) return;
    if (selectedTile.owner_nation_id !== profile.nation_id) {
      announce("error", "Construction blocked", "You can only build on owned tiles.");
      return;
    }
    const blocked = constructionBlockedReason();
    if (blocked) {
      announce("error", "Upgrade blocked", blocked);
      return;
    }
    const cost = constructionCosts[construction];
    setActionBusy("construction");
    const response = await fetch("/api/build-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        request_type: "structure",
        name: construction,
        quantity: 1,
        tile_id: selectedTile.id,
        structure_type: construction,
        reserved_cost: cost,
        capital_name: construction.startsWith("capital") ? capitalName.trim() || null : null
      })
    });
    const payload = await response.json().catch(() => ({}));
    setActionBusy("");
    if (response.ok) {
      announce("success", "Construction applied", `${construction} order applied automatically.`);
      await load();
      if (selectedTileId) setSelectedTileId(selectedTileId);
    } else {
      announce("error", "Construction failed", payload.error ?? "Construction request failed.");
    }
  }

  async function fireArtilleryFromMap() {
    if (!selectedTile || !artilleryDraft.attacker_unit_id) {
      announce("error", "Artillery blocked", "Select artillery and a target tile first.");
      return;
    }
    setActionBusy("artillery");
    try {
      const result = await authedFetch(token, "/api/artillery", {
        method: "POST",
        body: JSON.stringify({
          attacker_unit_id: artilleryDraft.attacker_unit_id,
          target_tile_id: selectedTile.id,
          howitzer_class: artilleryDraft.howitzer_class
        })
      });
      await load();
      announce("success", "Artillery strike resolved", `Distance ${result.distance}, range ${result.range}, damage ${result.damage}, affected ${result.affectedUnits}.`);
    } catch (error) {
      announce("error", "Artillery strike failed", error instanceof Error ? error.message : "Artillery strike failed.");
    } finally {
      setActionBusy("");
    }
  }

  function openSplitWindow() {
    if (!selectedUnit || !canControlUnit(selectedUnit)) return;
    if (selectedUnit.immobile || selectedUnit.battle_lock_id) {
      announce("error", "Unit locked", "Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.");
      return;
    }
    setSplitComposition(Object.fromEntries(Object.entries(selectedUnit.vehicle_composition ?? {}).map(([modelName]) => [modelName, 0])));
    setSplitOpen(true);
  }

  async function splitSelectedUnit() {
    if (!selectedUnit || !canControlUnit(selectedUnit)) return;
    if (selectedUnit.immobile || selectedUnit.battle_lock_id) {
      announce("error", "Unit locked", "Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.");
      return;
    }
    try {
      const payload = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({ action: "split", unitId: selectedUnit.id, composition: splitComposition })
      });
      setUnits((current) => [
        ...current.filter((unit) => unit.id !== payload.original.id && unit.id !== payload.split.id),
        payload.original,
        payload.split
      ]);
      setSelectedUnitId(payload.split.id);
      setSelectedUnitIds([payload.split.id]);
      setSplitOpen(false);
      announce("success", "Unit split", `${payload.split.kind} split from ${payload.original.kind}.`);
    } catch (error) {
      announce("error", "Could not split unit", error instanceof Error ? error.message : "Could not split unit.");
    }
  }

  async function applySpeedMultiplier(value: number) {
    setSpeedMultiplier(value);
    if (!isAdmin) return;
    try {
      await authedFetch(token, "/api/units", { method: "POST", body: JSON.stringify({ action: "speed-multiplier", speedMultiplier: value }) });
      announce("success", "Speed multiplier updated", `Pavel speed multiplier set to ${value}x.`);
    } catch (error) {
      announce("error", "Speed update failed", error instanceof Error ? error.message : "Could not update speed multiplier.");
    }
  }

  async function seedArtilleryTestUnit() {
    if (!selectedTile) {
      announce("error", "Sandbox blocked", "Select a tile before creating a sandbox artillery battery.");
      return;
    }
    try {
      const result = await authedFetch(token, "/api/artillery", {
        method: "POST",
        body: JSON.stringify({ action: "seed-artillery-test", tile_id: selectedTile.id })
      });
      await load();
      setArtilleryDraft((current) => ({ ...current, attacker_unit_id: result.unit?.id ?? current.attacker_unit_id }));
      announce("success", "Sandbox artillery ready", "Sandbox artillery battery created on selected tile.");
    } catch (error) {
      announce("error", "Sandbox artillery failed", error instanceof Error ? error.message : "Could not create sandbox artillery.");
    }
  }

  async function createBlankTileDefender() {
    if (!selectedTile || !isAdmin) return;
    const marker = tileGeometryById.get(selectedTile.id)?.centroid ?? polygonCentroid(tilePolygon(selectedTile));
    try {
      const unit = await authedFetch(token, "/api/units", {
        method: "POST",
        body: JSON.stringify({
          nation_id: BLANK_TILE_FACTION_ID,
          tile_id: selectedTile.id,
          kind: "Blank Tile Defender",
          strength: 1,
          fuel: 0,
          immobile: false,
          vehicle_composition: { "Neutral Guard": 1 },
          map_x: marker.x,
          map_y: marker.y,
          movement_group: null
        })
      });
      setUnits((current) => [...current.filter((item) => item.id !== unit.id), unit]);
      announce("success", "Blank defender placed", `Neutral defender placed on ${selectedTile.label}.`);
    } catch (error) {
      announce("error", "Could not place blank defender", error instanceof Error ? error.message : "Placement failed.");
    }
  }

  async function assignBlankTilesToFaction() {
    if (!isAdmin) return;
    const blanks = safeTiles.filter((tile) => !tile.owner_nation_id);
    if (!blanks.length) {
      announce("info", "No null blank tiles", "All loaded blank tiles already have a faction owner.");
      return;
    }
    setActionBusy("assignBlankTiles");
    try {
      await Promise.all(blanks.map((tile) => saveTilePayload({ ...tile, owner_nation_id: BLANK_TILE_FACTION_ID })));
      await load();
      announce("success", "Blank tiles assigned", `${blanks.length} tile(s) assigned to Blank Tile Faction.`);
    } catch (error) {
      announce("error", "Blank assignment failed", error instanceof Error ? error.message : "Could not assign blank tiles.");
    } finally {
      setActionBusy("");
    }
  }

  function tileClick(tile: Tile, event?: React.MouseEvent<SVGPolygonElement>) {
    if (suppressNextTileClick.current) {
      suppressNextTileClick.current = false;
      return;
    }
    if (event && !(isAdmin && editMode)) {
      const nearby = selectableUnitsNearClick(event.clientX, event.clientY);
      if (nearby.length) {
        selectUnitFromMapClick(nearby[0], event.clientX, event.clientY);
        return;
      }
    }
    if (isAdmin && editMode && mapTool !== "select" && mapTool !== "draw") {
      void paintTile(tile);
      return;
    }
    const anyUnitSelected = Boolean(selectedUnitId || selectedUnitIds.length);
    if (anyUnitSelected && divisionMoveMode) {
      const point = event ? pointToPercent(event.clientX, event.clientY) : safePointInsideTile(tile);
      const routePlans = selectedMovementUnits.map((unit) => ({
        unit,
        path: connectedTilePath(unit.tile_id, tile.id)
      }));
      if (!routePlans.length || routePlans.some((plan) => !plan.path)) {
        rejectInvalidMovementTarget();
        return;
      }
      if (tile.terrain_type === "water" && !isAdmin) {
        setMessage("Movement is limited to connected land tiles until harbour/sea rules are added.");
        return;
      }
      const sameTileOnly = routePlans.every((plan) => (plan.path?.length ?? 0) <= 1);
      if (sameTileOnly) {
        void orderSelectedUnitTo(point, tile.id);
        return;
      }
      const foreignOwner = foreignMovementOwner(tile);
      if (foreignOwner) {
        openDiplomacyWindow(tile, foreignOwner);
        return;
      }
      const routeWithoutStarts = routePlans.map((plan) => plan.path?.slice(1) ?? []);
      const firstRoute = routeWithoutStarts[0] ?? [];
      const sharedRoute = routeWithoutStarts.every((route) => route.length === firstRoute.length && route.every((id, index) => id === firstRoute[index]));
      if (sharedRoute) {
        setMoveRoute((current) => {
          const startId = current.at(-1) ?? selectedMovementUnits[0]?.tile_id ?? null;
          const path = connectedTilePath(startId, tile.id);
          if (!path) return current;
          return [...current, ...path.slice(1).filter((id) => !current.includes(id))];
        });
        setMessage(firstRoute.length > 1 ? `Auto-route added through ${firstRoute.length} tiles. Confirm movement when ready.` : "Route point added. Confirm movement when ready.");
      } else {
        void orderSelectedUnitTo(point, tile.id);
      }
      return;
    }
    if (anyUnitSelected) {
      setSelectedTileId(null);
      setSelectedTileIds([]);
      setPolygonPoints([]);
      if (event) void orderSelectedUnitTo(pointToPercent(event.clientX, event.clientY), tile.id);
      return;
    }
    setSelectedTileId(tile.id);
    setSelectedTileIds([tile.id]);
    if (selectedUnplacedId) {
      void placeUnplacedDivision(tile);
      return;
    }
  }

  const selectedConstructionCost = constructionCosts[construction];
  const vertexHandleRadius = precisionMode ? Math.max(0.018, 0.08 / scale) : Math.max(0.025, 0.12 / scale);
  const modeLabel = drawPolygonMode
    ? "Trace Mode"
    : divisionMoveMode
      ? "Move Division"
      : editMode && mapTool === "create"
        ? "Create Region"
        : editMode && mapTool === "paintOwner"
          ? "Paint Owner"
          : editMode && mapTool === "paintResource"
            ? "Paint Resource"
            : editMode && mapTool === "paintStructure"
              ? "Place Structure"
              : editMode && mapTool === "neighbor"
                ? "Neighbor Edit"
                : editMode && mapTool === "delete"
                  ? "Delete Mode"
                  : editMode && mapTool === "move"
                    ? "Move Polygon"
                    : "View Mode";

  if (!hasHydrated) {
    return (
      <div className="grid min-h-[calc(100vh-92px)] gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
        <section className="rounded border border-emerald-500/30 bg-black shadow-[0_0_35px_rgba(16,185,129,0.18)]">
          <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-400">
            <span>Blank MapChart RTS editor</span>
            <span>Editable regions: 0 | Autosave saved | Zoom 100%</span>
          </div>
          <div className="relative isolate h-[68dvh] min-h-[460px] max-h-[900px] overflow-hidden bg-[#42b6d4] lg:h-[calc(100dvh-128px)]">
            <div className="absolute inset-0 flex items-center justify-center bg-black/75 text-sm font-semibold text-emerald-200">Loading MapChart map...</div>
          </div>
        </section>
        <aside className="rounded border border-zinc-700 bg-[#121715]/95 p-4 text-zinc-100 shadow-[0_0_30px_rgba(0,0,0,0.35)]">
          <h1 className="text-xl font-black uppercase tracking-wide text-emerald-300">Map Control</h1>
          <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-950/10 px-3 py-2">
            <p className="text-[11px] font-black uppercase tracking-[0.22em] text-emerald-300">Mode</p>
            <p className="mt-1 text-sm font-black text-zinc-100">View Mode</p>
          </div>
        </aside>
      </div>
    );
  }

  return (
    <div className="grid min-h-[calc(100vh-92px)] gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
      <section className="rounded border border-emerald-500/30 bg-black shadow-[0_0_35px_rgba(16,185,129,0.18)]">
        <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-400">
          <span>Blank MapChart RTS editor</span>
          <span>Editable regions: {safeTiles.length} | Autosave {saveStatus} | Zoom {(scale * 100).toFixed(0)}%</span>
        </div>
        <div
          ref={frameRef}
          data-map-frame="true"
          onWheel={onWheel}
          onPointerDown={startPan}
          onPointerMove={movePointer}
          onPointerUp={endPointer}
          onPointerLeave={endPointer}
          onClick={createTile}
          onContextMenu={handleMapContextMenu}
          className={`relative isolate h-[68dvh] min-h-[460px] max-h-[900px] overflow-hidden overscroll-none bg-[#42b6d4] touch-none lg:h-[calc(100dvh-128px)] ${drawPolygonMode ? "cursor-crosshair" : "cursor-default"}`}
        >
          {drawPolygonMode ? (
            <div className="pointer-events-auto absolute left-4 top-4 z-30 rounded border border-amber-400/70 bg-zinc-950/95 p-3 text-xs text-amber-100 shadow-[0_0_24px_rgba(245,158,11,0.25)]">
              <p className="font-black uppercase tracking-[0.2em] text-amber-300">Drawing active</p>
              <p className="mt-1 text-zinc-300">{polygonPoints.length} points. Enter finishes, Escape cancels.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={finishTrace} disabled={polygonPoints.length < 3} className="rounded border border-emerald-400/70 bg-emerald-500 px-3 py-2 font-black text-black disabled:opacity-40">
                  Finish Current Tile
                </button>
                <button type="button" onClick={() => setPolygonPoints((points) => points.slice(0, -1))} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 font-bold text-zinc-100">
                  Undo point
                </button>
                <button type="button" onClick={cancelTrace} className="rounded border border-red-500/70 bg-red-950 px-3 py-2 font-bold text-red-100">
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
          <div
            className="absolute inset-0 h-full w-full origin-top-left"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}
          >
            {showMapReference ? (
              mapBackground ? (
                visibleBackgroundTiles.length ? (
                  <div className="pointer-events-none absolute inset-0 z-[1] overflow-hidden" data-layer="tiled-map-background" aria-hidden="true" style={{ pointerEvents: "none" }}>
                    {visibleBackgroundTiles.map((tile) => (
                      <img
                        key={tile.key}
                        src={tile.src}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        className="pointer-events-none absolute select-none"
                        style={{
                          left: `${tile.left}%`,
                          top: `${tile.top}%`,
                          width: `${tile.width}%`,
                          height: `${tile.height}%`,
                          opacity: 1,
                          pointerEvents: "none"
                        }}
                      />
                    ))}
                  </div>
                ) : null
              ) : (
                <img
                  src="/blank-mapchart-map.png"
                  alt="Blank MapChart world map"
                  className="pointer-events-none absolute inset-0 z-0 h-full w-full select-none object-fill transition-opacity"
                  style={{ opacity: 0.68, width: "100%", height: "100%", pointerEvents: "none" }}
                  draggable={false}
                />
              )
            ) : null}
            <div className="pointer-events-none absolute inset-0 z-[5] border border-emerald-400/20 shadow-[inset_0_0_45px_rgba(16,185,129,0.16)]" />
            <svg className="absolute inset-0 z-10 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ zIndex: 10 }}>
              <defs>
                {tileChunks.map((chunk, chunkIndex) => (
                  <g key={`resource-outline-clip-defs-${chunkIndex}`}>
                    {chunk.map((tile) => {
                      const outlineColor = tileResourceOutlineColor(tile);
                      if (!outlineColor) return null;
                      const points = tileGeometryById.get(tile.id)?.polygonText ?? polygonString(tilePolygon(tile));
                      return (
                        <clipPath key={`resource-outline-clip-${tile.id}`} id={`resource-outline-clip-${svgSafeId(tile.id)}`} clipPathUnits="userSpaceOnUse">
                          <polygon points={points} />
                        </clipPath>
                      );
                    })}
                  </g>
                ))}
              </defs>
              <g id="svg-province-layer" data-layer="traced-province-geometry">
                {tileChunks.map((chunk, chunkIndex) => (
                  <g key={`province-chunk-${chunkIndex}`} data-map-chunk={chunkIndex}>
                    {chunk.map((tile) => {
                      const owner = nationFor(tile.owner_nation_id);
                      const active = tile.id === selectedTileId || selectedTileIds.includes(tile.id);
                      const isValidMove = validNeighborIds.has(tile.id);
                      const inRoute = moveRoute.includes(tile.id);
                      const canPlace = selectedUnplacedId && (isAdmin || tile.owner_nation_id === profile?.nation_id);
                      const fill = owner?.color ?? "#71717a";
                      return (
                        <polygon
                          key={tile.id}
                          data-province-id={tile.id}
                          points={tileGeometryById.get(tile.id)?.polygonText ?? polygonString(tilePolygon(tile))}
                          onPointerDown={(event) => {
                            if (!isAdmin || !editMode || mapTool !== "move") return;
                            event.stopPropagation();
                            const start = pointToPercent(event.clientX, event.clientY);
                            const points = tileGeometryById.get(tile.id)?.polygon ?? tilePolygon(tile);
                            dragPolygon.current = { tileId: tile.id, start, points, currentPoints: points };
                            setSelectedTileId(tile.id);
                            setSelectedTileIds([tile.id]);
                            setPolygonPoints(points);
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            tileClick(tile, event);
                          }}
                          onDoubleClick={(event) => {
                            event.stopPropagation();
                            if (isAdmin && editMode && mapTool === "neighbor") void connectTile(tile.id);
                          }}
                          className={mapTool === "move" && isAdmin && editMode ? "cursor-move transition hover:brightness-125" : "cursor-pointer transition hover:brightness-125"}
                          fill={fill}
                          fillOpacity={active ? 0.45 : inRoute ? 0.43 : isValidMove || canPlace ? 0.39 : tile.owner_nation_id ? 0.45 : 0.08}
                          stroke={active ? "#fbbf24" : inRoute ? "#f97316" : isValidMove || canPlace ? "#34d399" : "#111827"}
                          strokeOpacity={active || inRoute || isValidMove || canPlace ? 0.95 : 0.58}
                          strokeWidth={active || inRoute || isValidMove || canPlace ? 0.18 : 0.1}
                          vectorEffect="non-scaling-stroke"
                        />
                      );
                    })}
                  </g>
                ))}
              </g>
              <g id="svg-resource-outline-layer" data-layer="resource-tile-outline-overlay" pointerEvents="none">
                {tileChunks.map((chunk, chunkIndex) => (
                  <g key={`resource-outline-chunk-${chunkIndex}`} data-map-chunk={chunkIndex}>
                    {chunk.map((tile) => {
                      const outlineColor = tileResourceOutlineColor(tile);
                      const points = tileGeometryById.get(tile.id)?.polygonText ?? polygonString(tilePolygon(tile));
                      return outlineColor ? (
                        <polygon
                          key={`resource-outline-${tile.id}`}
                          data-resource-outline-tile-id={tile.id}
                          points={points}
                          fill="none"
                          stroke={outlineColor}
                          strokeOpacity="0.92"
                          strokeWidth="0.36"
                          clipPath={`url(#resource-outline-clip-${svgSafeId(tile.id)})`}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                      ) : null;
                    })}
                  </g>
                ))}
              </g>
              <g id="svg-province-border-layer" data-layer="province-border-overlay" pointerEvents="none">
                {tileChunks.map((chunk, chunkIndex) => (
                  <g key={`province-border-chunk-${chunkIndex}`} data-map-chunk={chunkIndex}>
                    {chunk.map((tile) => {
                      const active = tile.id === selectedTileId || selectedTileIds.includes(tile.id);
                      const isValidMove = validNeighborIds.has(tile.id);
                      const inRoute = moveRoute.includes(tile.id);
                      const canPlace = selectedUnplacedId && (isAdmin || tile.owner_nation_id === profile?.nation_id);
                      return (
                        <polygon
                          key={`province-border-${tile.id}`}
                          points={tileGeometryById.get(tile.id)?.polygonText ?? polygonString(tilePolygon(tile))}
                          fill="none"
                          stroke={active ? "#fbbf24" : inRoute ? "#f97316" : isValidMove || canPlace ? "#34d399" : "#111827"}
                          strokeOpacity={active || inRoute || isValidMove || canPlace ? 0.95 : 0.58}
                          strokeWidth={active || inRoute || isValidMove || canPlace ? 0.18 : 0.1}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                        />
                      );
                    })}
                  </g>
                ))}
              </g>
              <g id="svg-neighbor-layer" data-layer="movement-neighbor-links" />
              <g id="svg-tracing-layer" data-layer="active-trace-and-vertex-handles">
              {polygonPoints.length ? (
                <>
                  <polygon points={polygonString(polygonPoints)} fill="#f59e0b" fillOpacity={polygonPoints.length >= 3 ? "0.12" : "0"} stroke="#fbbf24" strokeWidth="0.2" vectorEffect="non-scaling-stroke" />
                  {drawPolygonMode && traceCursor ? (
                    <polyline points={polygonString([...polygonPoints, traceCursor])} fill="none" stroke="#fde68a" strokeWidth="0.125" strokeDasharray="0.7 0.35" vectorEffect="non-scaling-stroke" />
                  ) : null}
                  {isAdmin && editMode ? polygonPoints.map((point, index) => (
                    <circle
                      key={`${point.x}-${point.y}-${index}`}
                      cx={point.x}
                      cy={point.y}
                      r={vertexHandleRadius}
                      fill="#fbbf24"
                      stroke="#111827"
                      strokeWidth="0.18"
                      opacity={scale < 2 ? 0.35 : 0.95}
                      vectorEffect="non-scaling-stroke"
                      className="cursor-move transition hover:opacity-100"
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        dragPoint.current = index;
                      }}
                    />
                  )) : null}
                </>
              ) : null}
              </g>
            </svg>
            {!loading && !loadError && !safeTiles.length ? (
              <div className="pointer-events-none absolute inset-x-8 top-8 rounded border border-amber-400/50 bg-zinc-950/90 px-4 py-3 text-sm text-amber-100 shadow-[0_0_24px_rgba(251,191,36,0.18)]">
                No regions yet. Pavel can click Create Region for a quick marker, or Polygon Tracing for custom borders.
              </div>
            ) : null}
            <div className="pointer-events-none absolute inset-0 z-20" data-layer="private-movement-orders-layer">
              {visibleMovementOrderUnits.map((unit) => {
                const marker = unitMarker(unit);
                const order = unit.movement_order;
                if (!order) return null;
                const nation = nationFor(unit.nation_id);
                const destination = { x: Number(order.destination_x), y: Number(order.destination_y) };
                const waypointPoints = [destination, ...(order.waypoints ?? [])];
                const pathPoints = [marker, ...waypointPoints].map((point) => `${point.x},${point.y}`).join(" ");
                return (
                  <div key={`${unit.id}-movement-order`} className="pointer-events-none absolute inset-0">
                    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                      <polyline
                        points={pathPoints}
                        fill="none"
                        stroke={nation?.color ?? "#f59e0b"}
                        strokeWidth="0.16"
                        strokeDasharray="0.5 0.35"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                    {waypointPoints.map((point, index) => {
                      const label = String(index + 1 === waypointPoints.length ? "X" : index + 1);
                      return (
                        <span
                          key={`${unit.id}-waypoint-${index}`}
                          className="absolute grid place-items-center rounded-sm border border-zinc-400 bg-zinc-950/80 p-0 font-black leading-none text-zinc-300"
                          style={waypointIconStyle(label, point)}
                        >
                          {label}
                        </span>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div className="pointer-events-none absolute inset-0 z-20" data-layer="planned-movement-orders-layer">
              {visiblePlannedMovementUnits.map((unit) => {
                const plan = unit.planned_movement_order;
                if (!plan) return null;
                const marker = unitMarker(unit);
                const nation = nationFor(unit.nation_id);
                const waypointPoints = [
                  { x: plan.destination_x, y: plan.destination_y },
                  ...(plan.waypoints ?? [])
                ];
                const pathPoints = [marker, ...waypointPoints].map((point) => `${point.x},${point.y}`).join(" ");
                return (
                  <div key={`${unit.id}-planned-order`} className="pointer-events-none absolute inset-0">
                    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                      <polyline
                        points={pathPoints}
                        fill="none"
                        stroke={nation?.color ?? "#f59e0b"}
                        strokeWidth="0.13"
                        strokeDasharray="0.35 0.3"
                        opacity="0.7"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                    {waypointPoints.map((point, index) => {
                      const label = `P${index + 1}`;
                      return (
                        <span
                          key={`${unit.id}-planned-waypoint-${index}`}
                          className="absolute grid place-items-center rounded-sm border border-amber-300 bg-black/80 p-0 font-black leading-none text-amber-200"
                          style={waypointIconStyle(label, point)}
                        >
                          {label}
                        </span>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div className="pointer-events-none absolute inset-0 z-30" data-layer="structures-layer">
              {safeTiles.map((tile) => {
                const resourceIconKey = tileResourceIconKey(tile);
                const tileResourceIcon = resourceIconKey ? resourceIconMap[resourceIconKey] : null;
                const shouldShowResourceIcon = Boolean(tileResourceIcon);
                const visibleIcons = [
                  ...(shouldShowResourceIcon ? [`resource:${resourceIconKey}`] : []),
                  ...tile.icons
                ].filter((icon) => !hideResourceIcons || !icon.startsWith("resource:"));
                if (!visibleIcons.length) return null;
                const marker = tileGeometryById.get(tile.id)?.centroid ?? polygonCentroid(tilePolygon(tile));
                const iconSize = tileDisplayIconSize(tile);
                return (
                  <div
                    key={tile.id}
                    className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-0.5"
                    style={{ left: `${marker.x}%`, top: `${marker.y}%`, transform: `translate(-50%, -50%) scale(${iconCounterScale()})` }}
                    title={`${tile.label} structures`}
                  >
                    {visibleIcons.slice(0, 4).map((icon, iconIndex) => {
                      const resourceKey = icon.startsWith("resource:") ? icon.replace("resource:", "") : "";
                      const Icon = resourceKey ? resourceIconMap[resourceKey] ?? MapPin : iconMap[icon] ?? MapPin;
                      const owner = nationFor(tile.owner_nation_id);
                      const iconColor = resourceKey ? resourceVisualColors[resourceKey] ?? "#67e8f9" : owner?.color ?? "#fde68a";
                      const isOilIcon = resourceKey === "oil";
                      return (
                        <span
                          key={`structure-${tile.id}-${icon}-${iconIndex}`}
                          className="grid place-items-center rounded-sm border bg-zinc-950/95 shadow-[0_0_8px_rgba(251,191,36,0.38)]"
                          style={{
                            width: iconSize,
                            height: iconSize,
                            borderColor: isOilIcon ? "#050505" : resourceKey ? iconColor : owner?.color ?? "#fcd34d",
                            color: isOilIcon ? "#050505" : iconColor,
                            backgroundColor: isOilIcon ? "#f8fafc" : undefined,
                            boxShadow: isOilIcon ? "0 0 0 1px rgba(5,5,5,0.9), 0 0 8px rgba(255,255,255,0.72)" : undefined
                          }}
                          title={resourceKey ? `${tile.resource_type} resource` : icon}
                        >
                          <Icon size={Math.max(8, iconSize * 0.64)} />
                        </span>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div className="pointer-events-none absolute inset-0 z-[45]" data-layer="divisions-and-battles-layer">
              {activeBattles.filter((battle) => battle.status === "active").map((battle) => {
                const battleTile = tileById.get(battle.tile_id);
                if (!battleTile) return null;
                const marker = tileGeometryById.get(battleTile.id)?.centroid ?? polygonCentroid(tilePolygon(battleTile));
                const iconSize = Math.max(16, Math.min(30, tileDisplayIconSize(battleTile, 5)));
                return (
                  <button
                    key={`battle-marker-${battle.id}`}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelectedBattleId(battle.id);
                      setSelectedTileId(null);
                      setSelectedUnitId(null);
                      setSelectedUnitIds([]);
                      setMoveRoute([]);
                    }}
                    className="pointer-events-auto absolute grid place-items-center rounded-full border border-red-300/80 bg-red-950/90 text-red-100 shadow-[0_0_14px_rgba(220,38,38,0.5)] transition hover:scale-110 hover:border-red-100"
                    style={{
                      left: `${marker.x}%`,
                      top: `${marker.y}%`,
                      width: iconSize,
                      height: iconSize,
                      transform: `translate(-50%, -50%) scale(${iconCounterScale()})`,
                      transformOrigin: "center center"
                    }}
                    title={`Inspect battle at ${battle.tiles?.label ?? battleTile.label}`}
                  >
                    <Swords size={Math.max(10, iconSize * 0.62)} strokeWidth={2.4} />
                  </button>
                );
              })}
            </div>
            <div className="pointer-events-none absolute inset-0 z-40" data-layer="unit-view-ranges">
              {selectedViewRangeUnits.map((unit) => {
                const renderState = unitRenderState(unit);
                const marker = { x: renderState.x, y: renderState.y };
                const range = viewRangePixelsForUnit(unit);
                const nation = nationFor(unit.nation_id);
                const rangeColor = nation?.color ?? "#22d3ee";
                const diameterPercent = (range / 7000) * 200;
                return (
                  <div
                    key={`${unit.id}-view-range`}
                    className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
                    style={{
                      left: `${marker.x}%`,
                      top: `${marker.y}%`,
                      width: `${diameterPercent}%`,
                      aspectRatio: "1 / 1",
                      backgroundColor: `color-mix(in srgb, ${rangeColor} 8%, transparent)`,
                      borderColor: rangeColor,
                      borderStyle: "solid",
                      borderWidth: `${0.0625 / Math.max(1, scale)}px`,
                      opacity: 0.2
                    }}
                  />
                );
              })}
            </div>
            <div className="pointer-events-none absolute inset-0 z-[70]" data-layer="division-icons-layer" style={{ zIndex: 70 }}>
              {showUnitsOnMap ? placedUnits.map((unit) => {
                const tile = tileById.get(unit.tile_id);
                if (!tile && !isShipUnit(unit)) return null;
                const renderState = unitRenderState(unit);
                const marker = { x: renderState.x, y: renderState.y };
                const nation = nationFor(unit.nation_id);
                const selected = unit.id === selectedUnitId || selectedUnitIds.includes(unit.id);
                const ConvoyIcon = convoyIconFor(unit);
                const divisionLabel = divisionLabelFor(unit);
                const militaryConvoy = isMilitaryConvoyUnit(unit);
                const isConvoy = isConvoyUnit(unit);
                const isShip = isShipUnit(unit);
                const iconSize = isShip
                  ? (tile ? tileDisplayIconSize(tile, 2, navalIconSize) : Math.max(8, navalIconSize * 2))
                  : (tile ? tileDisplayIconSize(tile, 2, mapIconSize) : Math.max(8, mapIconSize * 2));
                const shipIconPath = isShip ? shipIconPathFor(unit.kind, isCargoShipUnit(unit)) : null;
                const shipIconFailed = Boolean(shipIconPath && failedShipIconPaths[shipIconPath]);
                const finalShipGroundIconHeight = iconSize * 0.5;
                const shipIconHeight = finalShipGroundIconHeight;
                const shipIconWidth = finalShipGroundIconHeight * 2;
                const shipHpBarHeight = Math.max(4, shipIconHeight * 0.16);
                const shipHpBarGap = Math.max(2, shipIconHeight * 0.2);
                const etaLabel = selected && unit.movement_order ? movementEtaLabel(renderState.etaSeconds) : null;
                const rawShipMaxHp = Number(unit.ship_max_hp ?? unit.ship_hp ?? 1);
                const shipMaxHp = Number.isFinite(rawShipMaxHp) ? Math.max(1, rawShipMaxHp) : 1;
                const rawShipHp = Number(unit.ship_hp ?? shipMaxHp);
                const shipHp = Number.isFinite(rawShipHp) ? Math.max(0, rawShipHp) : shipMaxHp;
                const shipHpPercent = Math.max(0, Math.min(100, (shipHp / shipMaxHp) * 100));
                return (
                  <div
                    key={`map-unit-${unit.id}`}
                    data-unit-marker={unit.id}
                    className="pointer-events-none absolute overflow-visible"
                    style={{
                      left: `${marker.x}%`,
                      top: `${marker.y}%`,
                      width: isShip ? shipIconWidth : iconSize,
                      height: isShip ? shipIconHeight : iconSize,
                      transform: `translate(-50%, -50%) scale(${iconCounterScale()})`,
                      transformOrigin: "center center",
                      zIndex: 75
                    }}
                  >
                    <div
                      className="pointer-events-auto absolute overflow-visible"
                      style={{
                        left: 0,
                        top: 0,
                        width: "100%",
                        height: "100%"
                      }}
                    >
                      {isShip ? (
                        <span
                          className="pointer-events-none absolute left-1/2 -translate-x-1/2 overflow-hidden rounded-sm"
                          style={{
                            top: -(shipHpBarHeight + shipHpBarGap),
                            width: shipIconWidth,
                            height: shipHpBarHeight,
                            backgroundColor: "#111827"
                          }}
                        >
                          <span
                            className="absolute bottom-0 left-0 top-0"
                            style={{
                              width: `${shipHpPercent}%`,
                              backgroundColor: "#22c55e"
                            }}
                          />
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (isAdmin && editMode && !shipTargetSelectMode) return;
                          if (shipTargetSelectMode && selectedUnit && selectedUnitIsShip && canControlUnit(selectedUnit) && unit.id !== selectedUnit.id) {
                            void setSelectedShipTarget(unit.id);
                            setShipTargetSelectMode(false);
                            return;
                          }
                          selectUnitFromMapClick(unit, event.clientX, event.clientY);
                        }}
                        className={`relative flex h-full w-full items-center justify-center rounded-sm border bg-zinc-950 p-0 text-center text-[9px] leading-none ${isShip ? "shadow-[0_0_14px_rgba(34,211,238,0.55)]" : isConvoy ? "shadow-[0_0_14px_rgba(34,211,238,0.48)]" : "shadow-[0_0_12px_rgba(251,191,36,0.5)]"}`}
                        style={{
                          borderColor: isShip ? nation?.color ?? "#22d3ee" : isConvoy ? (militaryConvoy ? "#f97316" : "#22d3ee") : nation?.color ?? "#f59e0b",
                          outline: selected ? `${Math.max(1, 2 / Math.max(1, scale))}px solid ${isShip || isConvoy ? "#22d3ee" : nation?.color ?? "#f59e0b"}` : "none",
                          color: isShip ? nation?.color ?? "#67e8f9" : isConvoy ? (unit.convoy_cargo?.resource_type === "gold" ? "#facc15" : unit.convoy_cargo?.resource_type === "fuel" ? "#38bdf8" : "#67e8f9") : nation?.color ?? "#fbbf24"
                        }}
                        title={isShip ? `${unit.kind} (ship)` : isConvoy ? `${unit.kind}${militaryConvoy ? " (escorted military convoy)" : " (civilian convoy)"}` : unit.kind}
                      >
                        {isShip ? (
                          <span className="relative m-0 flex h-full w-full items-center justify-center overflow-hidden p-0 text-center font-black leading-none tracking-normal" style={{ fontSize: Math.max(3.5, iconSize * 0.24) }}>
                            {shipIconPath && !shipIconFailed ? (
                              <img
                                src={shipIconPath}
                                alt=""
                                draggable={false}
                                className="relative z-10 block h-full w-full object-contain"
                                style={{
                                  filter: `drop-shadow(0 0 ${Math.max(1, shipIconHeight * 0.1)}px ${nation?.color ?? "#22d3ee"})`,
                                  padding: Math.max(0.75, shipIconHeight * 0.05)
                                }}
                                onError={() => {
                                  console.warn(`[MapBoard] Missing ship icon for ${unit.kind}: ${shipIconPath}`);
                                  setFailedShipIconPaths((current) => ({ ...current, [shipIconPath]: true }));
                                }}
                              />
                            ) : (
                              <span className="absolute inset-0 flex items-center justify-center text-[0.72em] text-cyan-100/80">SHIP</span>
                            )}
                          </span>
                        ) : isConvoy ? <ConvoyIcon size={Math.max(4, iconSize * 0.66)} /> : divisionLabel === "T" ? (
                          <img
                            src="/tank-division-icon.png"
                            alt=""
                            draggable={false}
                            className="block object-contain"
                            style={{ width: "78%", height: "78%" }}
                          />
                        ) : (
                          <span className="m-0 flex h-full w-full items-center justify-center p-0 text-center font-black leading-none tracking-normal" style={{ fontSize: Math.max(3.5, iconSize * (divisionLabel.length > 2 ? 0.16 : 0.22)) }}>
                            {divisionLabel}
                          </span>
                        )}
                        {isConvoy && unit.convoy_cargo?.status === "intercepted" && unit.convoy_cargo.intercepted_at ? (
                          <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 rounded border border-red-500 bg-red-950 px-1 text-[9px] font-black text-red-100">
                            {Math.max(0, 120 - Math.floor((Date.now() - new Date(unit.convoy_cargo.intercepted_at).getTime()) / 1000))}s
                          </span>
                        ) : null}
                        {etaLabel ? (
                          <span
                            className="pointer-events-none absolute left-1/2 top-full mt-1 -translate-x-1/2 rounded-sm border bg-black px-1.5 py-0.5 text-[10px] font-black leading-none text-white shadow-[0_0_8px_rgba(0,0,0,0.75)]"
                            style={{ minWidth: Math.max(iconSize + 6, 34), borderColor: nation?.color ?? "#f59e0b" }}
                          >
                            {etaLabel}
                          </span>
                        ) : null}
                      </button>
                    </div>
                  </div>
                );
              }) : null}
            </div>
            <div className="pointer-events-none absolute inset-0 z-[55]" data-layer="naval-shells-layer" aria-hidden="true">
              {shellVisuals.map((shell) => {
                const elapsed = Math.max(0, animationNow - shell.createdAtMs);
                const progress = Math.min(1, elapsed / 1000);
                const x = shell.start.x + (shell.end.x - shell.start.x) * progress;
                const y = shell.start.y + (shell.end.y - shell.start.y) * progress;
                const angle = Math.atan2((shell.end.y - shell.start.y) * GAMEPLAY_MAP_HEIGHT_PX, (shell.end.x - shell.start.x) * GAMEPLAY_MAP_WIDTH_PX) * (180 / Math.PI);
                return (
                  <span
                    key={shell.id}
                    className="pointer-events-none absolute block rounded-full bg-yellow-300 shadow-[0_0_10px_rgba(250,204,21,0.95)]"
                    style={{
                      left: `${x}%`,
                      top: `${y}%`,
                      width: 10,
                      height: 3,
                      opacity: Math.max(0, 1 - progress * 0.65),
                      transform: `translate(-50%, -50%) rotate(${angle}deg) scale(${iconCounterScale()})`,
                      transformOrigin: "center center"
                    }}
                    title="Shell"
                  />
                );
              })}
            </div>
          </div>
          {selectionBox ? (() => {
            const rect = frameRef.current?.getBoundingClientRect();
            const left = Math.min(selectionBox.startX, selectionBox.currentX) - (rect?.left ?? 0);
            const top = Math.min(selectionBox.startY, selectionBox.currentY) - (rect?.top ?? 0);
            const width = Math.abs(selectionBox.currentX - selectionBox.startX);
            const height = Math.abs(selectionBox.currentY - selectionBox.startY);
            return (
              <div
                className="pointer-events-none absolute z-30 border border-emerald-300/80 bg-emerald-300/10 shadow-[0_0_12px_rgba(52,211,153,0.35)]"
                style={{ left, top, width, height }}
              />
            );
          })() : null}
          {loading ? <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/75 text-sm font-semibold text-emerald-200">Loading MapChart map...</div> : null}
          {!loading && loadError ? <div className="absolute inset-x-6 top-6 z-20 rounded border border-red-500/70 bg-red-950 px-4 py-3 text-sm text-red-100">{loadError}</div> : null}
        </div>
      </section>

      {foreignMovePrompt ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 px-4">
          <div className="w-full max-w-lg rounded border border-amber-400/70 bg-zinc-950 p-5 text-zinc-100 shadow-[0_0_35px_rgba(245,158,11,0.28)]">
            <p className="text-xs font-black uppercase tracking-[0.24em] text-amber-300">Foreign territory warning</p>
            <h2 className="mt-2 text-2xl font-black">Diplomacy window</h2>
            <p className="mt-3 text-sm leading-6 text-zinc-300">
              To enter <b style={{ color: foreignMovePrompt.owner.color }}>{foreignMovePrompt.owner.name}</b> territory at <b>{foreignMovePrompt.tile.label}</b>, send a diplomatic request or declare war.
            </p>
            <label className="mt-4 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
              Request type
              <select value={diplomacyDraft.request_type} onChange={(event) => setDiplomacyDraft({ ...diplomacyDraft, request_type: event.target.value })} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                <option value="military_access">Military access</option>
                <option value="alliance_offer">Alliance offer</option>
                <option value="non_aggression_pact">Non-aggression pact</option>
                <option value="trade_agreement">Trade/resource agreement</option>
                <option value="war_declaration">War declaration</option>
                <option value="peace_offer">Peace offer</option>
                <option value="general">General diplomacy</option>
              </select>
            </label>
            <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
              Subject
              <input value={diplomacyDraft.subject} onChange={(event) => setDiplomacyDraft({ ...diplomacyDraft, subject: event.target.value })} maxLength={180} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" />
            </label>
            <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
              Message
              <textarea value={diplomacyDraft.body} onChange={(event) => setDiplomacyDraft({ ...diplomacyDraft, body: event.target.value })} maxLength={8000} className="mt-2 h-36 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm leading-6 text-zinc-100" />
            </label>
            <div className="mt-5 grid gap-2 sm:grid-cols-3">
              <button
                onClick={() => void requestMilitaryAccess()}
                disabled={actionBusy === "requestAccess" || !diplomacyDraft.subject.trim() || !diplomacyDraft.body.trim()}
                className="rounded border border-emerald-400/70 bg-emerald-500 px-3 py-2 text-xs font-black uppercase text-black disabled:opacity-50"
              >
                {actionBusy === "requestAccess" ? "Sending..." : "Send request"}
              </button>
              <button
                onClick={declareWarForPrompt}
                className="rounded border border-red-400/70 bg-red-700 px-3 py-2 text-xs font-black uppercase text-white"
              >
                Declare war
              </button>
              <button
                onClick={() => setForeignMovePrompt(null)}
                className="rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-black uppercase text-zinc-100"
              >
                Cancel movement
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <aside className="rounded border border-zinc-700 bg-[#121715]/95 p-4 text-zinc-100 shadow-[0_0_30px_rgba(0,0,0,0.35)] xl:sticky xl:top-20 xl:max-h-[calc(100vh-96px)] xl:overflow-auto">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-black uppercase tracking-wide text-emerald-300">Map Control</h1>
          <button title="Reload map data after movement, construction, or admin edits" onClick={() => void load()} className="rounded border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm font-semibold text-zinc-100 hover:border-emerald-400">Refresh</button>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button title="Zoom in. Mouse wheel over the map also zooms toward the cursor." onClick={() => zoomFromViewportCenter(1.18)} className="rounded border border-zinc-700 bg-zinc-950 py-2 text-sm hover:border-emerald-400">Zoom +</button>
          <button title="Zoom out." onClick={() => zoomFromViewportCenter(1 / 1.18)} className="rounded border border-zinc-700 bg-zinc-950 py-2 text-sm hover:border-emerald-400">Zoom -</button>
          <button title="Reset zoom and pan to the full world map." onClick={() => commitViewport({ scale: 1, pan: { x: 0, y: 0 } })} className="rounded border border-zinc-700 bg-zinc-950 py-2 text-sm hover:border-amber-400">Reset</button>
        </div>
        <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-950/10 px-3 py-2">
          <p className="text-[11px] font-black uppercase tracking-[0.22em] text-emerald-300">Mode</p>
          <p className="mt-1 text-sm font-black text-zinc-100">{modeLabel}</p>
          <p className="mt-1 text-xs text-zinc-500">Left click selects. Trace Mode adds points. Create Region places simple regions. Right click and drag pans.</p>
        </div>
        <div className="mt-3 rounded border border-sky-500/30 bg-sky-950/10 px-3 py-2">
          <p className="text-[11px] font-black uppercase tracking-[0.22em] text-sky-300">Relations</p>
          <p className="mt-1 text-xs text-zinc-300">
            Allies: {alliedNationIds.map((id) => nationFor(id)?.name ?? id).join(", ") || "none"}
          </p>
        </div>
        <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
          Ground Unit Icon Scale
          <input type="range" min={2} max={28} value={mapIconSize} onChange={(event) => setMapIconSize(Number(event.target.value))} className="mt-2 w-full accent-emerald-400" />
          <span className="mt-1 block text-[11px] normal-case tracking-normal text-zinc-500">Ground icons and ground waypoint visuals respond to this scale setting.</span>
        </label>
        <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
          Naval Unit Icon Scale
          <input type="range" min={2} max={28} value={navalIconSize} onChange={(event) => setNavalIconSize(Number(event.target.value))} className="mt-2 w-full accent-sky-400" />
          <span className="mt-1 block text-[11px] normal-case tracking-normal text-zinc-500">Ship icons and ship HP bars respond to this scale setting.</span>
        </label>
        <div className="mt-3 grid gap-2">
          <label className="flex items-center justify-between gap-3 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold uppercase tracking-[0.18em] text-zinc-300">
            Show Units: {showUnitsOnMap ? "On" : "Off"}
            <input type="checkbox" checked={showUnitsOnMap} onChange={(event) => setShowUnitsOnMap(event.target.checked)} className="accent-emerald-400" />
          </label>
          <label className="flex items-center justify-between gap-3 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold uppercase tracking-[0.18em] text-zinc-300">
            Hide Resource Icons / Show Units Only
            <input
              type="checkbox"
              checked={hideResourceIcons}
              onChange={(event) => {
                setHideResourceIcons(event.target.checked);
                if (event.target.checked) setShowUnitsOnMap(true);
              }}
              className="accent-emerald-400"
            />
          </label>
        </div>
        <label className="mt-3 flex items-center justify-between gap-3 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold uppercase tracking-[0.18em] text-zinc-300">
          Map background
          <input type="checkbox" checked={showMapReference} onChange={(event) => setShowMapReference(event.target.checked)} className="accent-emerald-400" />
        </label>
        <p className="mt-2 text-[11px] leading-5 text-zinc-500">
          {mapBackground
            ? visibleBackgroundTiles.length
              ? `Tiled background: ${mapBackground.width} x ${mapBackground.height}, ${mapBackground.columns} x ${mapBackground.rows} ${mapBackground.format.toUpperCase()} tiles.`
              : "Tiled background has no visible tiles for this viewport. Showing placeholder fallback."
            : mapBackgroundError || "Using placeholder background. Run scripts/import-map-background.py to import a TIFF."}
        </p>
        {isAdmin ? (
          <button onClick={() => setEditMode(!editMode)} className={`mt-3 w-full rounded border px-3 py-2 text-sm font-black uppercase ${editMode ? "border-amber-400 bg-amber-500 text-black" : "border-zinc-600 bg-zinc-900 text-zinc-100"}`}>
            Map Edit Mode: {editMode ? "On" : "Off"}
          </button>
        ) : null}
        {isAdmin ? (
          <div className="mt-3 rounded border border-sky-500/30 bg-sky-950/10 p-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-sky-300">Movement speed multiplier</p>
            <p className="mt-1 text-[11px] text-zinc-400">Base conversion: 1 kph = {SPEED_PIXEL_SCALE} px/s. Playtest options: {speedScaleOptions.join(", ")}.</p>
            <div className="mt-2 grid grid-cols-5 gap-1">
              {[0.25, 0.5, 1, 1.5, 2].map((value) => (
                <button
                  key={value}
                  onClick={() => void applySpeedMultiplier(value)}
                  className={`rounded border px-2 py-2 text-xs font-black ${speedMultiplier === value ? "border-sky-300 bg-sky-400 text-black" : "border-zinc-700 bg-zinc-950 text-zinc-200"}`}
                >
                  {value}x
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {isAdmin && editMode ? (
          <p className="mt-3 rounded border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs font-semibold text-amber-100">
            Create custom RTS regions on top of the blank MapChart image. Use simple placement for fast setup or polygon tracing for precise borders.
          </p>
        ) : null}
        {isAdmin && editMode ? (
          <details className="mt-3 rounded border border-zinc-700 bg-zinc-950/80 p-3">
            <summary className="cursor-pointer text-xs font-bold uppercase tracking-[0.18em] text-emerald-300">Map edit tools</summary>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              onClick={startTraceNewTile}
              className="col-span-2 rounded border border-emerald-400/70 bg-emerald-500 px-3 py-2 text-xs font-black uppercase text-black shadow-[0_0_16px_rgba(16,185,129,0.25)]"
            >
              Trace New Tile
            </button>
            <button
              onClick={() => void assignBlankTilesToFaction()}
              disabled={actionBusy === "assignBlankTiles"}
              className="col-span-2 rounded border border-zinc-500 bg-zinc-950 px-3 py-2 text-xs font-black uppercase text-zinc-100 disabled:opacity-50"
            >
              Assign null blanks to Blank Tile Faction
            </button>
            {[
              ["select", "Edit polygons"],
              ["create", "Create region"],
              ["draw", "Polygon tracing"],
              ["move", "Move polygon"],
              ["paintOwner", "Paint owner"],
              ["paintResource", "Place resource"],
              ["paintStructure", "Place structure"],
              ["neighbor", "Neighbor edit"],
              ["delete", "Delete mode"]
            ].map(([tool, label]) => (
              <button
                key={tool}
                title={`Switch map editor to ${label}.`}
                onClick={() => {
                  setMapTool(tool as typeof mapTool);
                  setDrawPolygonMode(tool === "draw");
                  setTraceSetupOpen(false);
                  if (tool !== "draw") setPolygonPoints([]);
                  setMessage(`${label} active.`);
                }}
                className={`rounded border px-3 py-2 text-xs font-bold ${mapTool === tool ? "border-amber-400 bg-amber-950 text-amber-100" : "border-zinc-700 bg-zinc-950 text-zinc-200"}`}
              >
                {label}
              </button>
            ))}
          </div>
          </details>
        ) : null}
        {isAdmin && editMode && mapTool === "create" ? (
          <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-950/10 p-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-300">Simple Region Placement</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="text-xs text-zinc-300">
                Shape
                <select value={simpleRegionShape} onChange={(event) => setSimpleRegionShape(event.target.value as typeof simpleRegionShape)} className="mt-1 w-full rounded border border-zinc-700 bg-black px-2 py-2 text-zinc-100">
                  <option value="circle">Circle</option>
                  <option value="hex">Hex</option>
                  <option value="square">Square</option>
                </select>
              </label>
              <label className="text-xs text-zinc-300">
                Size
                <select value={simpleRegionSize} onChange={(event) => setSimpleRegionSize(event.target.value as typeof simpleRegionSize)} className="mt-1 w-full rounded border border-zinc-700 bg-black px-2 py-2 text-zinc-100">
                  <option value="small">Small</option>
                  <option value="medium">Medium</option>
                  <option value="large">Large</option>
                </select>
              </label>
            </div>
            <p className="mt-2 text-xs text-zinc-400">Click the map to stage a region, then save its owner, resource, structure, and notes.</p>
            <button onClick={stageSimpleRegion} className="mt-3 w-full rounded border border-emerald-500/70 bg-emerald-500 px-3 py-2 text-xs font-black text-black">Stage Simple Region</button>
          </div>
        ) : null}
        {isAdmin && editMode ? (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              onClick={() => setPrecisionMode(!precisionMode)}
              className={`rounded border px-3 py-2 text-xs font-bold ${precisionMode ? "border-emerald-400 bg-emerald-950 text-emerald-100" : "border-zinc-700 bg-zinc-950 text-zinc-200"}`}
            >
              Precision mode: {precisionMode ? "On" : "Off"}
            </button>
            <button
              onClick={createBackupSnapshot}
              className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200 hover:border-amber-400"
            >
              Backup snapshot
            </button>
          </div>
        ) : null}
        <p className="mt-2 text-sm leading-6 text-zinc-400">{isAdmin ? "SVG province mode: every playable tile must be an accurate polygon/path traced from a visible MapChart province or imported from accurate map data. Quantity comes after border accuracy." : "Select a traced province or division on the recreated SVG map."}</p>
        {message ? <p className="mt-3 rounded border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">{message}</p> : null}
        {playerActiveBattle ? (
          <div className="mt-3 rounded border border-red-500/60 bg-red-950/70 px-3 py-2 text-sm text-red-100 shadow-[0_0_20px_rgba(220,38,38,0.24)]">
            <p className="font-black uppercase tracking-wide">Battle started</p>
            <p className="mt-1">Casualties are being reviewed by admin. Units are locked until the battle is resolved.</p>
            <p className="mt-1 text-xs text-red-200">Tile: {playerActiveBattle.tiles?.label ?? playerActiveBattle.tile_id}</p>
          </div>
        ) : null}
        {selectedBattle ? (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 px-4 py-6" onClick={() => setSelectedBattleId(null)}>
            <div className="max-h-[86vh] w-full max-w-2xl overflow-auto rounded border border-red-500/60 bg-zinc-950 p-4 text-zinc-100 shadow-[0_0_36px_rgba(220,38,38,0.28)]" onClick={(event) => event.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-black uppercase tracking-[0.2em] text-red-300">Active Battle</p>
                  <h2 className="mt-1 text-xl font-black">{selectedBattle.tiles?.label ?? tileById.get(selectedBattle.tile_id)?.label ?? "Contested tile"}</h2>
                  <p className="mt-1 text-xs text-zinc-400">Status: {selectedBattle.status}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBattleId(null)}
                  className="rounded border border-zinc-700 bg-zinc-900 px-3 py-1 text-xs font-bold uppercase text-zinc-200 hover:border-red-300"
                >
                  Close
                </button>
              </div>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {[
                  { title: "Attacker", unit: selectedBattle.attacker },
                  { title: "Defender", unit: selectedBattle.defender }
                ].map((side) => {
                  const nation = nationFor(side.unit?.nation_id);
                  const entries = compositionEntries(side.unit);
                  return (
                    <div key={`battle-side-${side.title}`} className="rounded border border-zinc-800 bg-black/35 p-3">
                      <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-300">{side.title}</p>
                      <h3 className="mt-1 font-black text-zinc-100">{side.unit?.kind ?? "Unknown division"}</h3>
                      <p className="mt-1 text-xs text-zinc-400">Nation: <span className="font-bold text-zinc-200">{nation?.name ?? side.unit?.nation_id ?? "Unknown"}</span></p>
                      <p className="mt-1 text-xs text-zinc-400">Strength: <span className="font-bold text-zinc-200">{side.unit?.strength ?? "?"}</span></p>
                      <div className="mt-3 space-y-1">
                        {entries.map(([modelName, count]) => (
                          <div key={`battle-${side.title}-${modelName}`} className="flex items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs">
                            <span className="min-w-0 text-zinc-200">
                              <span className="block truncate">{modelName}</span>
                              {vehicleClassDescriptionFor(modelName) ? <span className="block whitespace-pre-line text-[11px] leading-4 text-zinc-500">{vehicleClassDescriptionFor(modelName)}</span> : null}
                              {vehicleMetadataLinesFor(modelName, side.unit).map((line) => <span key={line} className="block text-[11px] leading-4 text-zinc-500">{line}</span>)}
                            </span>
                            <span className="font-black text-amber-200">x{count}</span>
                          </div>
                        ))}
                        {!entries.length ? <p className="text-xs text-zinc-500">No unit composition listed.</p> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-4 rounded border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300">
                {isAdmin ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p>Admin battle controls remain in the battle resolver. This map popup is for inspection without moving or cancelling the fight.</p>
                    <a href="/admin/battles" className="rounded border border-red-400/70 bg-red-500 px-3 py-2 font-black uppercase text-white hover:bg-red-400">Open Resolver</a>
                  </div>
                ) : (
                  <p>Players can inspect active battles here. Battles cannot be rejected or cancelled by players once started.</p>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {selectedUnit ? (
          <details className="mt-4 rounded border border-amber-500/40 bg-amber-950/10 p-3">
            <summary className="cursor-pointer text-xs font-bold uppercase tracking-[0.18em] text-amber-300">{selectedUnitIsMine ? (selectedUnitIsShip ? "Ship controls" : selectedUnitIsConvoy ? "Convoy controls" : "Division controls") : "Unit inspection"}</summary>
          <div className="mt-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-300">Selected Unit</p>
            <h2 className="mt-1 font-black text-zinc-100">{unitSizeName(selectedUnitTotal)} - {selectedUnit.kind}</h2>
            <p className="mt-1 text-xs text-zinc-400">Owner: <b className="text-zinc-200">{nationFor(selectedUnit.nation_id)?.name ?? selectedUnit.nation_id}</b></p>
            {!selectedUnitIsMine ? (
              <p className="mt-2 rounded border border-zinc-700 bg-zinc-950/80 px-3 py-2 text-xs font-bold text-zinc-300">
                Read-only inspection. You can view this division composition, but only its owner or Admin can issue orders.
              </p>
            ) : null}
            {selectedUnitIsConvoy ? (
              <div className="mt-3 rounded border border-cyan-500/40 bg-cyan-950/20 p-3 text-xs text-cyan-100">
                <p className="font-black uppercase tracking-[0.18em] text-cyan-300">Physical convoy</p>
                <p className="mt-1">Cargo: <b>{selectedUnit.convoy_cargo?.amount}</b> {selectedUnit.convoy_cargo?.resource_type?.toUpperCase()} / trucks: <b>{selectedUnit.convoy_cargo?.truck_count}</b></p>
                <p className="mt-1">Status: <b>{selectedUnit.convoy_cargo?.status ?? "in_transit"}</b></p>
                <p className="mt-1">Passage status: <b>{isMilitaryConvoyUnit(selectedUnit) ? "Military convoy - access/war required in foreign territory" : "Civilian convoy - neutral passage allowed"}</b></p>
                <p className="mt-1">Escorts assigned: <b>{selectedConvoyEscortIds.length}</b></p>
                {selectedUnitIsMine ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button onClick={() => void haltSelectedConvoy()} disabled={selectedUnit.convoy_cargo?.status === "intercepted"} className="rounded border border-red-500 bg-red-600 px-3 py-2 font-black uppercase text-white disabled:opacity-40">Halt!</button>
                    <button onClick={() => void executeSelectedMovement()} disabled={!selectedUnit.planned_movement_order || selectedUnit.convoy_cargo?.status === "intercepted"} className="rounded border border-emerald-400/70 bg-emerald-500 px-3 py-2 font-black uppercase text-black disabled:opacity-40">Continue</button>
                  </div>
                ) : null}
                {selectedUnit.convoy_cargo?.status === "intercepted" && selectedUnit.convoy_cargo.intercepted_at ? (
                  <p className="mt-2 rounded border border-red-500/60 bg-red-950/70 px-2 py-2 font-black text-red-100">Capture in {Math.max(0, 120 - Math.floor((Date.now() - new Date(selectedUnit.convoy_cargo.intercepted_at).getTime()) / 1000))} seconds if no guard saves it.</p>
                ) : null}
                {selectedUnitIsMine ? <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                  <select value={escortUnitId} onChange={(event) => setEscortUnitId(event.target.value)} className="rounded border border-cyan-700 bg-black px-2 py-2 text-cyan-50">
                    <option value="">Choose same-tile escort</option>
                    {sameTileEscortOptions.map((unit) => (
                      <option key={unit.id} value={unit.id}>{unit.kind} ({unit.strength})</option>
                    ))}
                  </select>
                  <button onClick={() => void escortSelectedConvoy(false)} disabled={!escortUnitId || actionBusy === "escortConvoy"} className="rounded border border-cyan-400/70 bg-cyan-500 px-3 py-2 font-black uppercase text-black disabled:opacity-40">Escort Convoy</button>
                  <button onClick={() => void escortSelectedConvoy(true)} disabled={!escortUnitId || actionBusy === "unescortConvoy"} className="rounded border border-zinc-600 bg-zinc-950 px-3 py-2 font-bold uppercase text-zinc-100 disabled:opacity-40">Remove</button>
                </div> : null}
                {selectedUnitIsMine && !sameTileEscortOptions.length ? <p className="mt-2 text-cyan-200/70">No unlocked same-tile escort divisions are available.</p> : null}
              </div>
            ) : null}
            {selectedUnitIsShip ? (
              <div className="mt-3 rounded border border-cyan-500/40 bg-cyan-950/20 p-3 text-xs text-cyan-100">
                <p className="font-black uppercase tracking-[0.18em] text-cyan-300">Naval vessel</p>
                <p className="mt-1">HP: <b>{Math.max(0, Number(selectedUnit.ship_hp ?? selectedUnit.ship_max_hp ?? 0)).toFixed(0)}</b> / <b>{shipStatDisplay(selectedUnit, "ship_hp")}</b></p>
                <p className="mt-1">Damage: <b>{shipStatDisplay(selectedUnit, "ship_damage")}</b> / Reload: <b>{Number(selectedUnit.ship_reload_seconds ?? 0)}s</b></p>
                <p className="mt-1">View range: <b>{viewRangePixelsForUnit(selectedUnit)} px</b></p>
                {selectedUnitIsCargoShip ? (
                  <div className="mt-3 rounded border border-sky-400/50 bg-black/40 p-3">
                    <p className="font-black uppercase tracking-[0.18em] text-sky-300">Cargo Ship</p>
                    <p className="mt-1">Status: <b>{selectedUnit.cargo_ship?.mode === "units" ? `Carrying Units: ${selectedUnit.cargo_ship.loaded_division?.strength ?? 0}/16` : selectedUnit.cargo_ship?.mode === "resources" ? `Carrying Resources: ${Object.values(selectedUnit.cargo_ship.resources ?? {}).reduce((sum, amount) => sum + Number(amount), 0)}/50` : "Empty"}</b></p>
                    {selectedUnit.cargo_ship?.loaded_division ? (
                      <div className="mt-2 rounded border border-zinc-700 bg-zinc-950/80 px-2 py-2 text-zinc-200">
                        <b>{selectedUnit.cargo_ship.loaded_division.kind}</b>
                        {Object.entries(selectedUnit.cargo_ship.loaded_division.vehicle_composition).map(([model, count]) => <span key={model} className="block text-zinc-400">{model}: {count}</span>)}
                      </div>
                    ) : null}
                    {selectedUnit.cargo_ship?.mode === "resources" ? (
                      <div className="mt-2 rounded border border-zinc-700 bg-zinc-950/80 px-2 py-2 text-zinc-200">
                        {Object.entries(selectedUnit.cargo_ship.resources ?? {}).filter(([, amount]) => Number(amount) > 0).map(([resource, amount]) => <span key={resource} className="block">{resource.toUpperCase()}: {amount}</span>)}
                      </div>
                    ) : null}
                    {selectedUnitIsMine && (!selectedUnit.cargo_ship || selectedUnit.cargo_ship.mode === "empty") ? (
                      <div className="mt-3 grid gap-2">
                        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                          <select value={cargoDivisionId} onChange={(event) => setCargoDivisionId(event.target.value)} className="rounded border border-sky-700 bg-black px-2 py-2 text-sky-50">
                            <option value="">Choose nearby division</option>
                            {cargoLoadableDivisions.map((unit) => <option key={unit.id} value={unit.id}>{unit.kind} ({Math.min(16, unit.strength)} loadable)</option>)}
                          </select>
                          <button onClick={() => void runCargoShipCommand("load-cargo-division")} disabled={!cargoDivisionId || Boolean(actionBusy)} className="rounded border border-sky-400/70 bg-sky-500 px-3 py-2 font-black uppercase text-black disabled:opacity-40">Load Division</button>
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {cargoResourceKeys.map((resource) => (
                            <label key={resource} className="text-[10px] font-bold uppercase text-zinc-400">{resource}
                              <input type="number" min={0} step="0.5" value={cargoResourceDraft[resource] ?? 0} onChange={(event) => setCargoResourceDraft((current) => ({ ...current, [resource]: Math.max(0, Number(event.target.value) || 0) }))} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-100" />
                            </label>
                          ))}
                        </div>
                        <button onClick={() => void runCargoShipCommand("load-cargo-resources")} disabled={!Object.values(cargoResourceDraft).some((amount) => Number(amount) > 0) || Object.values(cargoResourceDraft).reduce((sum, amount) => sum + Number(amount), 0) > 50 || Boolean(actionBusy)} className="rounded border border-emerald-400/70 bg-emerald-500 px-3 py-2 font-black uppercase text-black disabled:opacity-40">Load Resources</button>
                      </div>
                    ) : null}
                    {selectedUnitIsMine && selectedUnit.cargo_ship?.mode === "units" ? (
                      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
                        <select value={cargoDropTileId} onChange={(event) => setCargoDropTileId(event.target.value)} className="rounded border border-sky-700 bg-black px-2 py-2 text-sky-50">
                          <option value="">Choose tile in range</option>
                          {cargoDropoffTiles.map((tile) => <option key={tile.id} value={tile.id}>{tile.label}</option>)}
                        </select>
                        <button onClick={() => void runCargoShipCommand("unload-cargo-division")} disabled={!cargoDropTileId || Boolean(actionBusy)} className="rounded border border-amber-400/70 bg-amber-500 px-3 py-2 font-black uppercase text-black disabled:opacity-40">Unload Units</button>
                      </div>
                    ) : null}
                    {selectedUnitIsMine && selectedUnit.cargo_ship?.mode === "resources" ? (
                      <button onClick={() => void runCargoShipCommand("deliver-cargo-resources")} disabled={Boolean(actionBusy)} className="mt-3 w-full rounded border border-emerald-400/70 bg-emerald-500 px-3 py-2 font-black uppercase text-black disabled:opacity-40">Deliver</button>
                    ) : null}
                  </div>
                ) : null}
                <p className="mt-1">Current target: <b>{selectedUnit.ship_target_id ? unitById.get(selectedUnit.ship_target_id)?.kind ?? selectedUnit.ship_target_id : "Auto-targeting"}</b></p>
                <p className="mt-1">Multi-Target: <b>{selectedUnit.ship_selected_multi_target ?? selectedUnit.ship_multi_target_max ?? 1}</b> / max <b>{selectedUnit.ship_multi_target_max ?? 1}</b></p>
                {selectedUnitIsMine && Number(selectedUnit.ship_damage ?? 0) > 0 ? (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <button onClick={() => setShipTargetSelectMode(true)} className={`rounded border px-3 py-2 font-black uppercase ${shipTargetSelectMode ? "border-cyan-200 bg-cyan-400 text-black" : "border-cyan-400/70 bg-cyan-950 text-cyan-100"}`}>Select Target</button>
                    <button onClick={() => void setSelectedShipTarget(null)} className="rounded border border-zinc-600 bg-zinc-950 px-3 py-2 font-bold uppercase text-zinc-100">Clear Target</button>
                    <label className="sm:col-span-2 block font-bold uppercase tracking-[0.16em] text-cyan-200">
                      Multi-Target
                      <select
                        value={selectedUnit.ship_selected_multi_target ?? selectedUnit.ship_multi_target_max ?? 1}
                        onChange={(event) => void setSelectedShipMultiTarget(Number(event.target.value))}
                        className="mt-1 w-full rounded border border-cyan-700 bg-black px-2 py-2 text-cyan-50"
                      >
                        {[1, 2, 3, 4].filter((value) => value <= Number(selectedUnit.ship_multi_target_max ?? 1)).map((value) => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}
            <p className="mt-1 text-xs text-amber-200">Movement group: <b>{selectedUnit.movement_group ? `Group ${selectedUnit.movement_group}` : "None"}</b></p>
            <p className="mt-1 text-xs text-zinc-400">Vehicles: {selectedUnitTotal} / slowest speed {selectedUnitComposition.length ? Math.min(...selectedUnitComposition.map(([model]) => vehicleSpeedFor(model, selectedUnit))).toFixed(0) : "?"} kph / fuel burn {selectedUnitComposition.reduce((sum, [model, count]) => sum + vehicleFuelBurnFor(model, selectedUnit) * Number(count), 0).toFixed(3)} F/s</p>
            <p className="mt-1 text-xs text-emerald-300">Effective travel speed: {selectedUnitComposition.length ? (Math.min(...selectedUnitComposition.map(([model]) => vehicleSpeedFor(model, selectedUnit))) * SPEED_PIXEL_SCALE * speedMultiplier).toFixed(2) : "?"} px/s after scale and multiplier.</p>
            <div className="mt-3 rounded border border-zinc-700 bg-zinc-950/80 p-2">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">Vehicle Display</p>
              <div className="mt-2 max-h-44 overflow-auto space-y-2">
                {selectedUnitComposition.map(([modelName, count]) => (
                  <div key={modelName} className="grid grid-cols-[1fr_auto] gap-2 rounded border border-zinc-800 bg-black/30 px-2 py-2 text-xs">
                    <div>
                      <b className="text-zinc-100">{modelName}</b>
                      {vehicleClassDescriptionFor(modelName) ? <span className="block whitespace-pre-line text-[11px] leading-4 text-zinc-500">{vehicleClassDescriptionFor(modelName)}</span> : null}
                      {vehicleMetadataLinesFor(modelName, selectedUnit).map((line) => <span key={line} className="block text-[11px] leading-4 text-zinc-500">{line}</span>)}
                      <span className="block text-zinc-500">class {vehicleClassFor(modelName)} / speed {vehicleSpeedDisplayFor(modelName, selectedUnit)} / fuel {vehicleFuelDisplayFor(modelName, selectedUnit)} each</span>
                    </div>
                    <span className="font-black text-amber-200">x{count}</span>
                  </div>
                ))}
                {!selectedUnitComposition.length ? <p className="text-xs text-zinc-500">No vehicles listed in this unit.</p> : null}
              </div>
            </div>
            {selectedUnitIsMine ? (
              <>
            <p className="mt-2 text-xs text-zinc-400">
              Fuel available: <b className="text-emerald-200">{availableFuel.toFixed(2)}F</b> / route distance: <b className="text-amber-200">{routeDistance}</b> / potential captures: <b className="text-red-200">{routeCaptureTargets}</b>
            </p>
            <p className="mt-1 text-xs text-zinc-500">Right click the map to issue a private movement destination. Only you and Pavel see the route line/X.</p>
              </>
            ) : null}
            {selectedUnit.planned_movement_order ? (
              <p className="mt-1 text-xs text-emerald-200">
                Planned route: {1 + (selectedUnit.planned_movement_order.waypoints?.length ?? 0)} node(s). This division will wait until a group execute button is pressed.
              </p>
            ) : null}
            {selectedUnit.movement_order ? (
              <p className="mt-1 text-xs text-amber-200">
                Active waypoint queue: {1 + (selectedUnit.movement_order.waypoints?.length ?? 0)} node(s). Right-click more map points to append; Escape clears.
              </p>
            ) : null}
            {selectedUnit.immobile || selectedUnit.battle_lock_id ? (
              <p className="mt-2 rounded border border-red-500/50 bg-red-950/50 px-2 py-2 text-xs font-bold text-red-100">
                Battle started. Casualties are being reviewed by admin. Units are locked until the battle is resolved.
              </p>
            ) : null}
            {selectedUnitIsMine ? (
              <>
            <p className="mt-1 text-xs text-zinc-400">
              Movement travel uses no fuel. Fuel is charged only when a tile is captured.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button onClick={openSplitWindow} disabled={!selectedUnitIsMine || selectedUnitIsConvoy || selectedUnitIsShip || selectedUnit.immobile || Boolean(selectedUnit.battle_lock_id)} className="rounded border border-sky-500/70 bg-sky-950 px-3 py-2 text-xs font-bold text-sky-100 disabled:opacity-40">
                Split Unit
              </button>
              <button onClick={() => setMessage("Right-click map tiles/points to plan waypoints. Movement waits until you execute a group.")} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200">
                Right-click Plan
              </button>
              <button
                onClick={() => {
                  setDivisionMoveMode(true);
                  setMoveRoute([]);
                  setMessage("Move Division mode active. Click connected highlighted land tiles to build a route.");
                }}
                disabled={!selectedUnitIsMine || selectedUnitIsShip || selectedUnit.immobile || Boolean(selectedUnit.battle_lock_id)}
                className="rounded border border-amber-500/70 bg-amber-500 px-3 py-2 text-xs font-black text-black disabled:opacity-40"
              >
                Move Division
              </button>
              <button onClick={() => { setMoveRoute([]); setDivisionMoveMode(false); }} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200">Cancel route</button>
              <button onClick={() => setMoveRoute([])} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200">Clear route</button>
              <button onClick={() => void clearSelectedPlannedMovement()} disabled={!selectedUnit.planned_movement_order} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200 disabled:opacity-40">Clear planned</button>
              <button onClick={() => void clearSelectedMovementOrder()} disabled={!selectedUnit.movement_order} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200 disabled:opacity-40">Clear active</button>
              <button title="Apply the selected movement route. Fuel is consumed only when a tile is captured." onClick={() => void moveUnit()} disabled={!selectedUnitIsMine || selectedUnitIsConvoy || !moveRoute.length || actionBusy === "moveUnit"} className="rounded border border-emerald-500/70 bg-emerald-500 px-3 py-2 text-xs font-black text-black disabled:opacity-40">{actionBusy === "moveUnit" ? "Moving..." : "Confirm route"}</button>
            </div>
            <div className="mt-3 rounded border border-zinc-700 bg-zinc-950/80 p-3">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">Movement Groups</p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {[1, 2, 3, 4, 5].map((group) => (
                  <button key={group} onClick={() => void setSelectedMovementGroup(group)} className={`rounded border px-2 py-2 text-xs font-black ${selectedUnit.movement_group === group ? "border-amber-300 bg-amber-500 text-black" : "border-zinc-700 bg-black text-zinc-200"}`}>Group {group}</button>
                ))}
                <button onClick={() => void setSelectedMovementGroup(null)} className="rounded border border-red-500/60 bg-red-950 px-2 py-2 text-xs font-black text-red-100">No group</button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {[1, 2, 3, 4, 5].map((group) => (
                  <button key={group} onClick={() => void executePlannedMovement(group)} disabled={actionBusy === `execute-${group}`} className="rounded border border-emerald-500/60 bg-emerald-950 px-2 py-2 text-[11px] font-black text-emerald-100 disabled:opacity-50">Execute Group {group}</button>
                ))}
                <button onClick={() => void executePlannedMovement("all")} disabled={actionBusy === "execute-all"} className="col-span-2 rounded border border-amber-400/70 bg-amber-500 px-2 py-2 text-xs font-black text-black disabled:opacity-50">Execute All Planned Movements</button>
              </div>
            </div>
              </>
            ) : null}
            {splitOpen ? (
              <div className="mt-3 rounded border border-sky-500/40 bg-sky-950/20 p-3">
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-sky-300">Split Detachment</p>
                <div className="mt-2 space-y-2">
                  {selectedUnitComposition.map(([modelName, count]) => (
                    <label key={modelName} className="grid grid-cols-[1fr_90px] items-center gap-2 text-xs text-zinc-300">
                      <span>
                        <span className="block">{modelName} <b className="text-zinc-100">available {count}</b></span>
                        {vehicleClassDescriptionFor(modelName) ? <span className="block whitespace-pre-line text-[11px] leading-4 text-zinc-500">{vehicleClassDescriptionFor(modelName)}</span> : null}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={Number(count)}
                        value={splitComposition[modelName] ?? 0}
                        onChange={(event) => setSplitComposition((current) => ({ ...current, [modelName]: Math.max(0, Math.min(Number(count), Number(event.target.value))) }))}
                        className="rounded border border-zinc-700 bg-black px-2 py-1 text-zinc-100"
                      />
                    </label>
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button onClick={splitSelectedUnit} className="rounded border border-emerald-500/70 bg-emerald-500 px-3 py-2 text-xs font-black text-black">Create split</button>
                  <button onClick={() => setSplitOpen(false)} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200">Cancel</button>
                </div>
                <p className="mt-2 text-xs text-zinc-500">Example: split 16 vehicles from a 32-vehicle Company to create a Squadron.</p>
              </div>
            ) : null}
          </div>
          </details>
        ) : null}
        {isAdmin && editMode && mapTool === "paintOwner" ? (
          <div className="mt-3 rounded border border-zinc-700 bg-zinc-950 p-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-300">Owner Brush</p>
            <label className="mt-2 block text-xs font-semibold text-zinc-300">
              Owner / nation
            <select value={brushOwnerId} onChange={(event) => setBrushOwnerId(event.target.value)} className="mt-2 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100">
              <option value={BLANK_TILE_FACTION_ID}>Blank Tile Faction</option>
              {nations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
            </select>
            </label>
            <label className="mt-3 block text-xs font-semibold text-zinc-300">
              Tile type
              <select value={ownerPaintTileType} onChange={(event) => setOwnerPaintTileType(event.target.value)} className="mt-2 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100">
                {ownerPaintTileTypeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <p className="mt-2 text-xs text-zinc-500">Clicked tiles receive this owner and tile type. Use Normal/default to clear special resource and structure markers.</p>
          </div>
        ) : null}
        {isAdmin && editMode && mapTool === "paintResource" ? (
          <div className="mt-3 rounded border border-zinc-700 bg-zinc-950 p-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-300">Resource Brush</p>
            <select value={brushResource} onChange={(event) => setBrushResource(event.target.value)} className="mt-2 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100">
              {resourceTypes.map((resource) => <option key={resource}>{resource}</option>)}
            </select>
          </div>
        ) : null}
        {isAdmin && editMode && mapTool === "paintStructure" ? (
          <div className="mt-3 rounded border border-zinc-700 bg-zinc-950 p-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-red-300">Structure Brush</p>
            <select value={brushStructure} onChange={(event) => setBrushStructure(event.target.value)} className="mt-2 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100">
              {tileIcons.map((icon) => <option key={icon}>{icon}</option>)}
            </select>
          </div>
        ) : null}
        {isAdmin && editMode && mapTool === "neighbor" ? (
          <div className="mt-3 rounded border border-sky-500/40 bg-sky-950/20 p-3 text-sm text-sky-100">
            Neighbor edit: click one province, then click an adjacent province to connect movement.
          </div>
        ) : null}
        {isAdmin && editMode && drawPolygonMode ? (
          <div className="mt-3 rounded border border-amber-500/40 bg-amber-950/20 p-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-300">Polygon tracing mode</p>
            <p className="mt-1 text-xs text-zinc-400">{polygonPoints.length} points selected. Click around the intended RTS region border. Hold Shift and drag to pan while tracing.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button onClick={() => setPolygonPoints((points) => points.slice(0, -1))} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs">Undo point</button>
              <button onClick={cancelTrace} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs">Cancel trace</button>
              <button onClick={duplicateAdjacentDraft} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs">Duplicate adjacent draft</button>
              <button onClick={finishTrace} disabled={polygonPoints.length < 3} className="rounded border border-emerald-500/60 bg-emerald-950 px-2 py-1 text-xs text-emerald-100 disabled:opacity-40">Finish Current Tile</button>
            </div>
          </div>
        ) : null}

        {isAdmin && editMode && traceSetupOpen ? (
          <div className="mt-3 space-y-3 rounded border border-emerald-500/40 bg-emerald-950/10 p-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-300">Region Setup</p>
            <input value={draft.label} onChange={(event) => setDraft({ ...draft, label: event.target.value })} className="w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Tile name" />
            <select value={draft.owner_nation_id} onChange={(event) => { setDraft({ ...draft, owner_nation_id: event.target.value }); setBrushOwnerId(event.target.value); }} className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
              <option value={BLANK_TILE_FACTION_ID}>Blank Tile Faction</option>
              {nations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
            </select>
            <select value={draft.resource_type} onChange={(event) => setDraft({ ...draft, resource_type: event.target.value })} className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
              {traceTileTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select>
            <select value={draft.icons[0] ?? ""} onChange={(event) => setDraft({ ...draft, icons: event.target.value ? [event.target.value] : [] })} className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
              {traceStructureOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <textarea value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} className="h-32 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100" placeholder="Tile notes - multi-line notes supported" />
            <div className="grid grid-cols-2 gap-2">
            <button onClick={() => void saveNewPolygonTile()} disabled={actionBusy === "saveNewPolygon"} className="rounded border border-emerald-500/70 bg-emerald-500 px-3 py-2 text-xs font-black text-black disabled:opacity-50">{actionBusy === "saveNewPolygon" ? "Saving..." : "Save region"}</button>
              <button onClick={cancelTrace} className="rounded border border-red-500/60 bg-red-950 px-3 py-2 text-xs font-bold text-red-100">Cancel trace</button>
            </div>
          </div>
        ) : null}

        {selectedTile ? (
          <div className="mt-4 rounded border border-zinc-700 bg-zinc-950 p-3">
            <p className="text-xs uppercase tracking-[0.2em] text-zinc-400">Selected tile</p>
            <h2 className="mt-1 font-black text-zinc-100">{selectedTile.label}</h2>
            <p className="text-sm text-zinc-400">{selectedTile.resource_type} / {nationFor(selectedTile.owner_nation_id)?.name ?? "Blank Tile Faction"}</p>
            {selectedTile.owner_nation_id && selectedTile.owner_nation_id !== profile?.nation_id ? (() => {
              const owner = nationFor(selectedTile.owner_nation_id) as PublicNation | null;
              if (!owner) return null;
              return (
                <details className="mt-3 rounded border border-sky-500/30 bg-sky-950/10 p-3">
                  <summary className="cursor-pointer text-xs font-black uppercase tracking-[0.18em] text-sky-200">Nation Info</summary>
                  <div className="mt-3 flex items-start gap-3">
                    {publicFlagFor(owner)}
                    <div className="min-w-0 flex-1 text-xs leading-5 text-zinc-300">
                      <p className="font-black text-zinc-100">{owner.name}</p>
                      <p>Leader: <b className="text-zinc-100">{owner.canonical_leader || "Unlisted"}</b></p>
                      <p>Player: <b className="text-zinc-100">{owner.player_name || "Unassigned"}</b></p>
                      <p>Ideology: <b className="text-zinc-100">{owner.ideology || "Unknown"}</b></p>
                      <p>Relation: <b className="text-zinc-100">{publicRelationFor(owner)}</b></p>
                      {owner.lore ? <p className="mt-2 whitespace-pre-wrap text-zinc-400">{owner.lore}</p> : null}
                    </div>
                  </div>
                </details>
              );
            })() : null}
            <p className="mt-1 text-xs text-zinc-400">Capital: <b className="text-zinc-200">{selectedTile.capital_name ?? "unnamed"}</b> / Level {structureLevelsFor(selectedTile).capital ?? 0} | Fortification Level {structureLevelsFor(selectedTile).fortification ?? 0}</p>
            {selectedResourceYield ? (
              <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-950/20 p-3 text-xs text-emerald-50">
                <p className="font-black uppercase tracking-[0.18em] text-emerald-300">Resource Tile Upgrade</p>
                <p className="mt-2">Resource Tile Level: <b>{selectedResourceYield.level}</b></p>
                <p className="mt-1">Current Yield: <b>{selectedResourceYield.totalYield}</b> {selectedResourceYield.resource.toUpperCase()}</p>
                {selectedResourceUpgrade ? (
                  <>
                    <p className="mt-1">Next Level: <b>{selectedResourceUpgrade.nextLevel}</b></p>
                    <p className="mt-1">Upgrade Cost: <b>{selectedResourceUpgrade.cost.toLocaleString()} Currency</b>{isAdmin ? " / Admin free" : ""}</p>
                    <button
                      type="button"
                      onClick={() => void upgradeSelectedResourceTile()}
                      disabled={!canUpgradeSelectedResourceTile || actionBusy === "upgradeResourceTile"}
                      className="mt-3 w-full rounded border border-emerald-400/70 bg-emerald-500 px-3 py-2 text-xs font-black uppercase text-black disabled:opacity-40"
                    >
                      {actionBusy === "upgradeResourceTile" ? "Upgrading..." : "Upgrade Tile"}
                    </button>
                    {!canUpgradeSelectedResourceTile ? <p className="mt-2 text-xs font-bold text-red-200">Only the owner of this resource tile can upgrade it.</p> : null}
                  </>
                ) : (
                  <p className="mt-2 font-bold text-emerald-200">Maximum resource tile level reached.</p>
                )}
              </div>
            ) : null}
            {selectedTile.notes ? <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-zinc-300">{selectedTile.notes}</p> : null}
          </div>
        ) : null}

        {selectedTile ? (
          <div className="mt-4 rounded border border-emerald-500/30 bg-emerald-950/10 p-3">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-300">Tile Placement</p>
            {isAdmin ? (
              <div className="mt-3 grid gap-2">
                <label className="text-xs font-semibold text-zinc-300">
                  Resource type
                  <select value={draft.resource_type} onChange={(event) => setDraft({ ...draft, resource_type: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
                    {resourceTypes.map((resource) => <option key={resource}>{resource}</option>)}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {["city", "capital", "warehouse", "fortification", "artillery", "superheavy artillery"].map((icon) => (
                    <label key={icon} className="flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-xs text-zinc-300">
                      <input type="checkbox" checked={draft.icons.includes(icon)} onChange={(event) => setDraft({ ...draft, icons: event.target.checked ? [...draft.icons, icon] : draft.icons.filter((item) => item !== icon) })} />
                      {icon}
                    </label>
                  ))}
                </div>
                <button onClick={saveTile} className="rounded border border-emerald-500/70 bg-emerald-500 px-3 py-2 text-xs font-black text-black">Save tile housing</button>
                {selectedTile.owner_nation_id === BLANK_TILE_FACTION_ID ? (
                  <button onClick={() => void createBlankTileDefender()} className="rounded border border-zinc-500 bg-zinc-800 px-3 py-2 text-xs font-black text-zinc-100">
                    Create Blank Defender Here
                  </button>
                ) : null}
              </div>
            ) : null}
            <label className="mt-3 block text-xs font-semibold text-zinc-300">
              Existing division
              <select value={selectedUnplacedId ?? ""} onChange={(event) => setSelectedUnplacedId(event.target.value || null)} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
                <option value="">Select unplaced division</option>
                {selectedTilePlaceableDivisions.map((unit) => (
                  <option key={unit.id} value={unit.id}>{nationFor(unit.nation_id)?.name ?? "Nation"} - {unit.kind}</option>
                ))}
              </select>
            </label>
            <button
              title="Place the selected existing division on this owned tile."
              onClick={() => void placeUnplacedDivision(selectedTile)}
              disabled={!selectedUnplacedId || (!isAdmin && selectedTile.owner_nation_id !== profile?.nation_id) || actionBusy === "placeDivision"}
              className="mt-2 w-full rounded border border-amber-500/70 bg-amber-500 px-3 py-2 text-xs font-black text-black disabled:opacity-40"
            >
              {actionBusy === "placeDivision" ? "Placing..." : "Place selected division here"}
            </button>
            {!selectedTilePlaceableDivisions.length ? <p className="mt-2 text-xs text-zinc-500">No unplaced existing divisions are available for this tile.</p> : null}
          </div>
        ) : null}

        {isAdmin ? (
          <details className="mt-4 rounded border border-red-500/40 bg-red-950/10 p-3">
            <summary className="cursor-pointer text-xs font-bold uppercase tracking-[0.18em] text-red-300">Artillery controls</summary>
          <div className="mt-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-red-300">Map Artillery Control</p>
                <p className="mt-1 text-xs leading-5 text-zinc-400">Select artillery, click a target tile on the map, then fire. Range uses connected tile distance.</p>
              </div>
              <Crosshair size={20} className="text-red-300" />
            </div>
            <label className="mt-3 block text-xs font-semibold text-zinc-300">
              Firing battery
              <select value={artilleryDraft.attacker_unit_id} onChange={(event) => setArtilleryDraft({ ...artilleryDraft, attacker_unit_id: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
                <option value="">Select artillery unit</option>
                {artilleryUnits.map((unit) => {
                  const tile = tileById.get(unit.tile_id);
                  return <option key={unit.id} value={unit.id}>{unit.kind} - {tile?.label ?? "unknown tile"}</option>;
                })}
              </select>
            </label>
            <label className="mt-3 block text-xs font-semibold text-zinc-300">
              Artillery class
              <select value={artilleryDraft.howitzer_class} onChange={(event) => setArtilleryDraft({ ...artilleryDraft, howitzer_class: event.target.value })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-zinc-100">
                <option value="normal">Normal SPG - range 2</option>
                <option value="superheavy-mobile">Mobile superheavy - range 3</option>
                <option value="superheavy-fixed">Fixed superheavy - range 4</option>
              </select>
            </label>
            <div className="mt-3 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300">
              Target: <b className="text-zinc-100">{selectedTile?.label ?? "Select a tile"}</b>
              <br />
              Distance: <b className={artilleryTargetDistance !== null && artilleryTargetDistance <= artilleryRange ? "text-emerald-300" : "text-red-300"}>
                {artilleryTargetDistance === null ? "none" : Number.isFinite(artilleryTargetDistance) ? artilleryTargetDistance : "not connected"}
              </b> / Range: <b className="text-amber-200">{artilleryRange}</b>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button title="Resolve a Pavel-controlled artillery strike against the selected tile." onClick={fireArtilleryFromMap} disabled={!selectedTile || !artilleryDraft.attacker_unit_id || (artilleryTargetDistance !== null && artilleryTargetDistance > artilleryRange) || actionBusy === "artillery"} className="rounded border border-red-400/70 bg-red-500 px-3 py-2 text-xs font-black text-white disabled:opacity-40">
                {actionBusy === "artillery" ? "Firing..." : "Fire at selected tile"}
              </button>
              <button onClick={seedArtilleryTestUnit} disabled={!selectedTile} className="rounded border border-amber-400/70 bg-amber-500 px-3 py-2 text-xs font-black text-black disabled:opacity-40">
                Sandbox test SPG
              </button>
            </div>
            {!artilleryUnits.length ? <p className="mt-2 text-xs text-amber-200">No artillery units found. Use Sandbox test SPG for temporary testing access.</p> : null}
          </div>
          </details>
        ) : null}

        {isAdmin && selectedTile ? (
          <div className="mt-5 space-y-3">
            <input value={draft.label} onChange={(event) => setDraft({ ...draft, label: event.target.value })} className="w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" />
            <div className="grid grid-cols-2 gap-3">
              <select value={draft.terrain_type} onChange={(event) => setDraft({ ...draft, terrain_type: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2">{terrainTypes.map((terrain) => <option key={terrain}>{terrain}</option>)}</select>
              <select value={draft.resource_type} onChange={(event) => setDraft({ ...draft, resource_type: event.target.value })} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2">{resourceTypes.map((resource) => <option key={resource}>{resource}</option>)}</select>
            </div>
            <select value={draft.owner_nation_id} onChange={(event) => { setDraft({ ...draft, owner_nation_id: event.target.value }); setBrushOwnerId(event.target.value); }} className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-2">
              <option value={BLANK_TILE_FACTION_ID}>Blank Tile Faction</option>
              {nations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
            </select>
            <textarea value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} className="h-36 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100" placeholder="Tile notes - multi-line notes supported" />
            <div className="grid grid-cols-2 gap-2">
              {tileIcons.map((icon) => (
                <label key={icon} className="flex items-center gap-2 rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-xs text-zinc-300">
                  <input type="checkbox" checked={draft.icons.includes(icon)} onChange={(event) => setDraft({ ...draft, icons: event.target.checked ? [...draft.icons, icon] : draft.icons.filter((item) => item !== icon) })} />
                  {icon}
                </label>
              ))}
            </div>
            <div className="rounded border border-zinc-700 bg-black/30 p-3">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-amber-300">Polygon editor</p>
              <p className="mt-1 text-xs text-zinc-400">Drag yellow points on the map to align the selected province. Add midpoint creates a new handle between two existing points.</p>
              <div className="mt-2 flex gap-2">
                <button onClick={() => setPolygonPoints([])} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs">Clear points</button>
              <button onClick={() => setPolygonPoints(selectedTile.polygon ?? [])} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs">Reset points</button>
                <button onClick={editSelectedVertices} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs">Edit vertices</button>
                <button onClick={() => void saveNewPolygonTile()} disabled={polygonPoints.length < 3} className="rounded border border-emerald-500/60 bg-emerald-950 px-2 py-1 text-xs text-emerald-100 disabled:opacity-40">Save as new</button>
              </div>
              <div className="mt-2 max-h-32 overflow-auto text-xs text-zinc-300">
                {polygonPoints.map((point, index) => (
                  <div key={`${point.x}-${point.y}-${index}`} className="mt-1 flex items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950 px-2 py-1">
                    <span>{index + 1}. {point.x.toFixed(2)}, {point.y.toFixed(2)}</span>
                    <span className="flex gap-1">
                      <button onClick={() => addPointAfter(index)} className="rounded border border-zinc-700 px-1 text-[10px] text-emerald-200">+ mid</button>
                      <button onClick={() => deletePoint(index)} className="rounded border border-red-500/60 px-1 text-[10px] text-red-200">del</button>
                    </span>
                  </div>
                ))}
                {!polygonPoints.length ? <p>No polygon points selected.</p> : null}
              </div>
            </div>
            <div className="rounded border border-emerald-500/30 bg-emerald-950/10 p-3">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-300">Region auto tile generator</p>
              <p className="mt-1 text-xs text-zinc-400">Create square-ish editable tiles inside this selected region to speed up map creation.</p>
              <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
                <select value={autoTileCount} onChange={(event) => setAutoTileCount(Number(event.target.value))} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100">
                  {subdivisionTileCounts.map((count) => <option key={count} value={count}>{count} tiles</option>)}
                </select>
                <button onClick={() => void createTilesInsideSelectedRegion()} disabled={actionBusy === "generateTiles"} className="rounded border border-emerald-500/70 bg-emerald-500 px-3 py-2 text-xs font-black text-black disabled:opacity-50">
                  {actionBusy === "generateTiles" ? "Creating..." : "Create Tiles"}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={saveTile} disabled={actionBusy === "saveTile"} className="flex items-center justify-center gap-2 rounded bg-emerald-500 px-3 py-2 font-semibold text-black disabled:opacity-50">{actionBusy === "saveTile" ? <LoadingSpinner className="h-4 w-4" /> : <Save size={17} />} Save</button>
              <button onClick={() => void connectTile(selectedTile.id)} className="flex items-center justify-center gap-2 rounded border border-zinc-600 bg-zinc-900 px-3 py-2 font-semibold"><Route size={17} /> Edge</button>
              <button onClick={deleteTile} disabled={actionBusy === "deleteTile"} className="flex items-center justify-center gap-2 rounded border border-red-500 bg-red-950 px-3 py-2 font-semibold text-red-200 disabled:opacity-50">{actionBusy === "deleteTile" ? <LoadingSpinner className="h-4 w-4" /> : <Trash2 size={17} />} Delete polygon</button>
            </div>
          </div>
        ) : null}

        {isAdmin && editMode ? (
          <details className="mt-5 rounded border border-zinc-700 bg-zinc-950 p-3">
            <summary className="cursor-pointer font-bold text-amber-300">Polygon import / seed</summary>
          <div className="mt-3">
            <h2 className="font-bold text-amber-300">Polygon Import / Seed</h2>
            <p className="mt-1 text-xs leading-5 text-zinc-400">
              Paste JSON or SVG region data. Coordinates use 0-100 percentage positions over the blank MapChart reference image.
            </p>
            <textarea
              value={polygonImportText}
              onChange={(event) => setPolygonImportText(event.target.value)}
              className="mt-3 h-48 w-full rounded border border-zinc-700 bg-black px-3 py-2 font-mono text-xs text-zinc-100"
              placeholder='{"tiles":[{"label":"Province","x":50,"y":50,"polygon":[{"x":49,"y":49},{"x":51,"y":49},{"x":51,"y":51},{"x":49,"y":51}],"terrain_type":"blank","resource_type":"blank","icons":[]}]}'
            />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button onClick={importPolygons} className="rounded border border-emerald-500/60 bg-emerald-950 px-3 py-2 text-xs font-bold text-emerald-100">Import JSON/SVG</button>
              <button onClick={exportPolygons} className="rounded border border-zinc-600 bg-zinc-900 px-3 py-2 text-xs font-bold text-zinc-100">Export JSON</button>
              <button onClick={exportSvgPolygons} className="rounded border border-sky-500/60 bg-sky-950 px-3 py-2 text-xs font-bold text-sky-100">Export SVG</button>
              <button onClick={createBackupSnapshot} className="rounded border border-amber-500/60 bg-amber-950 px-3 py-2 text-xs font-bold text-amber-100">Backup snapshot</button>
              <button onClick={loadAutosaveIntoImportBox} className="rounded border border-zinc-600 bg-zinc-900 px-3 py-2 text-xs font-bold text-zinc-100">Load autosave</button>
              <button onClick={clearDemoMap} className="rounded border border-red-500/60 bg-red-950 px-3 py-2 text-xs font-bold text-red-100">Clear demo map</button>
            </div>
          </div>
          </details>
        ) : null}

        {!isAdmin && selectedTile ? (
          <div className="mt-5 rounded border border-zinc-700 bg-zinc-950 p-3">
            <h2 className="font-bold text-emerald-300">Construction Palette</h2>
            <select value={construction} onChange={(event) => setConstruction(event.target.value)} className="mt-3 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100">
              {Object.keys(constructionCosts).map((item) => <option key={item}>{item}</option>)}
            </select>
            {construction.startsWith("capital") ? (
              <input value={capitalName} onChange={(event) => setCapitalName(event.target.value)} className="mt-3 w-full rounded border border-zinc-700 bg-black px-3 py-2 text-zinc-100" placeholder="Capital name" maxLength={120} />
            ) : null}
            <p className="mt-2 text-xs text-zinc-400">
              Cost preview: BP {selectedConstructionCost.bp}, RP {selectedConstructionCost.rp}, G {selectedConstructionCost.gold}
              {selectedConstructionCost.fuel ? `, F ${selectedConstructionCost.fuel}` : ""}
              {selectedConstructionCost.tungsten ? `, W ${selectedConstructionCost.tungsten}` : ""}
            </p>
            {constructionBlockedReason() ? <p className="mt-2 rounded border border-red-500/50 bg-red-950/40 px-2 py-1 text-xs text-red-100">{constructionBlockedReason()}</p> : null}
            <button title="Auto-check resources and build this structure on the owned selected tile." onClick={submitConstruction} disabled={actionBusy === "construction" || !!constructionBlockedReason()} className="mt-3 w-full rounded border border-amber-400/60 bg-amber-500 px-3 py-2 font-black text-black hover:bg-amber-300 disabled:opacity-50">{actionBusy === "construction" ? "Applying..." : "Construct on selected tile"}</button>
          </div>
        ) : null}

        <div className="mt-5">
          <h2 className="font-bold text-emerald-300">{isAdmin ? "Visible divisions" : "Your divisions"}</h2>
          <div className="mt-3 space-y-2">
            {controllableMapUnits.map((unit) => {
              const tile = tileById.get(unit.tile_id);
              return (
                <button key={`visible-unit-${unit.id}`} onClick={() => { setSelectedUnitId(unit.id); setSelectedUnitIds([unit.id]); setSelectedTileId(null); setPolygonPoints([]); setSelectedUnplacedId(null); setMoveRoute([]); setDivisionMoveMode(false); setSplitOpen(false); }} className={`w-full rounded border px-3 py-2 text-left text-sm ${selectedUnitId === unit.id || selectedUnitIds.includes(unit.id) ? "border-amber-400 bg-amber-950/50" : "border-zinc-700 bg-zinc-950"}`}>
                  <span className="font-semibold">{unit.kind}</span> at {tile?.label ?? "unknown"} - capture fuel {estimateMovementFuelCost(unit.vehicle_composition)}F{unit.immobile ? " - locked" : ""}
                </button>
              );
            })}
          </div>
        </div>

        {!isAdmin ? (
          <div className="mt-5 rounded border border-zinc-700 bg-zinc-950 p-3">
            <h2 className="font-bold text-amber-300">Unplaced Divisions</h2>
            <p className="mt-1 text-xs text-zinc-400">Select a division, then click one of your owned land regions on the map to place it.</p>
            <div className="mt-3 space-y-2">
              {unplacedUnits.map((unit) => (
                <button
                  key={`unplaced-unit-${unit.id}`}
                  onClick={() => {
                    setSelectedUnplacedId(unit.id);
                    setSelectedUnitId(null);
                    setSelectedUnitIds([]);
                    setMoveRoute([]);
                    setDivisionMoveMode(false);
                    setMessage(`${unit.kind} selected for placement. Click an owned tile.`);
                  }}
                  className={`w-full rounded border px-3 py-2 text-left text-sm ${selectedUnplacedId === unit.id ? "border-amber-400 bg-amber-950/50" : "border-zinc-700 bg-zinc-950"}`}
                >
                  <span className="font-semibold">{unit.kind}</span> - {unit.strength} vehicles
                </button>
              ))}
              {!unplacedUnits.length ? <p className="text-sm text-zinc-500">No unplaced divisions.</p> : null}
            </div>
          </div>
        ) : null}

        <div className="mt-5 rounded border border-zinc-700 bg-zinc-950/70 p-3 text-sm text-zinc-400">
          Movement uses connected land regions only. Select a division, click highlighted neighbors to build a route, then confirm.
        </div>
      </aside>
    </div>
  );
}
