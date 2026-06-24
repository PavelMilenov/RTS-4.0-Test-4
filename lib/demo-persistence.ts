import { mongoConfig, mongoConfigured, mongoDb } from "@/lib/mongo";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

type DemoSnapshotDocument = {
  _id: string;
  schemaVersion: number;
  updatedAt: Date;
  savedBy: string;
  state: unknown;
};

const globalPersistence = globalThis as typeof globalThis & {
  __rtsDemoPersistenceHydrated?: boolean;
  __rtsDemoPersistenceSaveTimer?: ReturnType<typeof setTimeout>;
  __rtsDemoPersistenceSaving?: Promise<void> | null;
  __rtsDemoPersistencePending?: unknown | null;
  __rtsDemoPersistencePendingReason?: string | null;
  __rtsDemoPersistenceLastError?: unknown;
  __rtsDemoPersistenceShutdownRegistered?: boolean;
  __rtsDemoScheduleSave?: (state: unknown, reason: string) => void;
  __rtsDemoRegisterShutdown?: (getState: () => unknown) => void;
};

function plainStoragePoint(point: unknown) {
  const raw = point as { x?: unknown; y?: unknown };
  return {
    x: Number(raw?.x ?? 0),
    y: Number(raw?.y ?? 0)
  };
}

function plainStorageTile(tile: unknown) {
  const raw = tile as Record<string, unknown>;
  const structureLevels = raw.structure_levels && typeof raw.structure_levels === "object"
    ? Object.fromEntries(Object.entries(raw.structure_levels as Record<string, unknown>).map(([key, value]) => [key, Number(value ?? 0)]))
    : {};
  return {
    id: String(raw.id ?? ""),
    label: String(raw.label ?? "Tile"),
    x: Number(raw.x ?? 0),
    y: Number(raw.y ?? 0),
    polygon: Array.isArray(raw.polygon) ? raw.polygon.map(plainStoragePoint) : undefined,
    owner_nation_id: typeof raw.owner_nation_id === "string" ? raw.owner_nation_id : raw.owner_nation_id ?? null,
    terrain_type: String(raw.terrain_type ?? "blank"),
    resource_type: String(raw.resource_type ?? "blank"),
    icons: Array.isArray(raw.icons) ? raw.icons.map(String) : [],
    notes: typeof raw.notes === "string" ? raw.notes : raw.notes ?? null,
    structure_levels: structureLevels,
    capital_name: typeof raw.capital_name === "string" ? raw.capital_name : raw.capital_name ?? null
  };
}

function flattenKnownGameStateSections<T>(value: T): T {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const output = value as Record<string, unknown>;
  if (Array.isArray(output.tiles)) {
    output.tiles = output.tiles.map(plainStorageTile).filter((tile) => tile.id);
  }
  return output as T;
}

function cloneForStorage<T>(value: T): T {
  const seen = new WeakMap<object, unknown>();
  const clone = (item: unknown, pathLabel = "root", depth = 0): unknown => {
    if (item === null || typeof item !== "object") return item;
    if (item instanceof Date) return item.toISOString();
    if (depth > 64) {
      console.error(`[persistence:demo] skipped overly deep field while serializing path=${pathLabel}`);
      return undefined;
    }
    if (seen.has(item)) {
      console.error(`[persistence:demo] skipped circular field while serializing path=${pathLabel}`);
      return undefined;
    }
    if (Array.isArray(item)) {
      const output: unknown[] = [];
      seen.set(item, output);
      for (let index = 0; index < item.length; index += 1) {
        const child = clone(item[index], `${pathLabel}[${index}]`, depth + 1);
        if (typeof child !== "undefined") output.push(child);
      }
      return output;
    }
    const output: Record<string, unknown> = {};
    seen.set(item, output);
    for (const [key, value] of Object.entries(item as Record<string, unknown>)) {
      if (typeof value === "function" || typeof value === "symbol" || typeof value === "undefined") continue;
      const child = clone(value, `${pathLabel}.${key}`, depth + 1);
      if (typeof child !== "undefined") output[key] = child;
    }
    return output;
  };
  return flattenKnownGameStateSections(clone(value) as T);
}

function collectionLabel() {
  const config = mongoConfig();
  return `${config.databaseName}.${config.gameStateCollection}/${config.gameStateId}`;
}

function localStatePath() {
  return process.env.RTS_LOCAL_STATE_PATH ?? path.join(process.cwd(), ".rts-data", "demo-game-state.json");
}

async function loadLocalStateSnapshot() {
  const filePath = localStatePath();
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as { state?: unknown; updatedAt?: string };
    if (!parsed?.state) return null;
    console.info(`[persistence:demo] loaded local fallback game state from ${filePath} updatedAt=${parsed.updatedAt ?? "unknown"}`);
    return cloneForStorage(parsed.state);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      console.info(`[persistence:demo] no local fallback game state found at ${filePath}; first-run seed may be used`);
      return null;
    }
    console.error(`[persistence:demo] local fallback load failed from ${filePath}`, error);
    throw error;
  }
}

async function saveLocalStateSnapshot(state: unknown, reason: string) {
  const filePath = localStatePath();
  const started = Date.now();
  try {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(
      filePath,
      JSON.stringify(
        {
          schemaVersion: 1,
          updatedAt: new Date().toISOString(),
          savedBy: reason,
          state: cloneForStorage(state)
        },
        null,
        2
      ),
      "utf8"
    );
    globalPersistence.__rtsDemoPersistenceLastError = undefined;
    console.info(`[persistence:demo] saved local fallback game state to ${filePath} reason=${reason} durationMs=${Date.now() - started}`);
  } catch (error) {
    globalPersistence.__rtsDemoPersistenceLastError = error;
    console.error(`[persistence:demo] local fallback save failed to ${filePath} reason=${reason}`, error);
    throw error;
  }
}

async function gameStateCollection() {
  const config = mongoConfig();
  const db = await mongoDb();
  return db.collection<DemoSnapshotDocument>(config.gameStateCollection);
}

export async function loadPersistedDemoStore() {
  if (globalPersistence.__rtsDemoPersistenceHydrated) return null;
  globalPersistence.__rtsDemoPersistenceHydrated = true;
  if (!mongoConfigured()) {
    console.warn("[persistence:demo] MongoDB is not configured; using local file fallback persistence. Configure MONGODB_URI on Render for durable spin-down-safe campaign storage.");
    return loadLocalStateSnapshot();
  }
  const config = mongoConfig();
  try {
    const collection = await gameStateCollection();
    const document = await collection.findOne({ _id: config.gameStateId });
    if (!document?.state) {
      console.info(`[persistence:demo] no saved game state found at ${collectionLabel()}; using seeded state until first save`);
      return null;
    }
    console.info(`[persistence:demo] loaded game state from ${collectionLabel()} updatedAt=${document.updatedAt?.toISOString?.() ?? "unknown"}`);
    return cloneForStorage(document.state);
  } catch (error) {
    console.error(`[persistence:demo] load failed from ${collectionLabel()}`, error);
    throw error;
  }
}

export async function saveDemoStoreSnapshot(state: unknown, reason = "manual") {
  if (!mongoConfigured()) {
    console.warn(`[persistence:demo] MongoDB is not configured; saving to local file fallback reason=${reason}`);
    await saveLocalStateSnapshot(state, reason);
    return;
  }
  const config = mongoConfig();
  const snapshot = cloneForStorage(state);
  const saveStarted = Date.now();
  try {
    const collection = await gameStateCollection();
    await collection.updateOne(
      { _id: config.gameStateId },
      {
        $set: {
          schemaVersion: 1,
          updatedAt: new Date(),
          savedBy: reason,
          state: snapshot
        }
      },
      { upsert: true }
    );
    globalPersistence.__rtsDemoPersistenceLastError = undefined;
    console.info(`[persistence:demo] saved game state to ${collectionLabel()} reason=${reason} durationMs=${Date.now() - saveStarted}`);
  } catch (error) {
    globalPersistence.__rtsDemoPersistenceLastError = error;
    console.error(`[persistence:demo] save failed to ${collectionLabel()} reason=${reason}`, error);
    throw error;
  }
}

function startPendingSave() {
  if (globalPersistence.__rtsDemoPersistenceSaving) return;
  const pending = globalPersistence.__rtsDemoPersistencePending;
  const reason = globalPersistence.__rtsDemoPersistencePendingReason ?? "mutation";
  globalPersistence.__rtsDemoPersistencePending = null;
  globalPersistence.__rtsDemoPersistencePendingReason = null;
  if (!pending) return;
  globalPersistence.__rtsDemoPersistenceSaving = saveDemoStoreSnapshot(pending, reason)
    .catch((error) => {
      globalPersistence.__rtsDemoPersistenceLastError = error;
    })
    .finally(() => {
      globalPersistence.__rtsDemoPersistenceSaving = null;
      if (globalPersistence.__rtsDemoPersistencePending) startPendingSave();
    });
}

export function scheduleDemoStoreSave(state: unknown, reason = "mutation") {
  globalPersistence.__rtsDemoPersistencePending = state;
  globalPersistence.__rtsDemoPersistencePendingReason = reason;
  if (!mongoConfigured()) {
    console.warn(`[persistence:demo] queued local fallback save reason=${reason}; MongoDB is not configured`);
  }
  if (globalPersistence.__rtsDemoPersistenceSaveTimer) clearTimeout(globalPersistence.__rtsDemoPersistenceSaveTimer);
  globalPersistence.__rtsDemoPersistenceSaveTimer = setTimeout(() => {
    globalPersistence.__rtsDemoPersistenceSaveTimer = undefined;
    startPendingSave();
  }, 0);
}

export async function flushDemoStorePersistence(reason = "flush") {
  if (globalPersistence.__rtsDemoPersistenceSaveTimer) {
    clearTimeout(globalPersistence.__rtsDemoPersistenceSaveTimer);
    globalPersistence.__rtsDemoPersistenceSaveTimer = undefined;
  }
  if (globalPersistence.__rtsDemoPersistencePending) {
    const pending = globalPersistence.__rtsDemoPersistencePending;
    globalPersistence.__rtsDemoPersistencePending = null;
    globalPersistence.__rtsDemoPersistencePendingReason = null;
    await saveDemoStoreSnapshot(pending, reason);
  }
  if (globalPersistence.__rtsDemoPersistenceSaving) await globalPersistence.__rtsDemoPersistenceSaving;
  if (globalPersistence.__rtsDemoPersistenceLastError) {
    throw globalPersistence.__rtsDemoPersistenceLastError;
  }
}

export function registerDemoPersistenceShutdown(getState: () => unknown) {
  if (globalPersistence.__rtsDemoPersistenceShutdownRegistered || typeof process === "undefined") return;
  globalPersistence.__rtsDemoPersistenceShutdownRegistered = true;
  const flush = (signal: string) => {
    console.info(`[persistence:demo] received ${signal}; flushing pending game state`);
    void saveDemoStoreSnapshot(getState(), `shutdown:${signal}`).finally(() => {
      if (signal !== "beforeExit") process.exit(0);
    });
  };
  process.once("SIGTERM", () => flush("SIGTERM"));
  process.once("SIGINT", () => flush("SIGINT"));
  process.once("beforeExit", () => flush("beforeExit"));
}

globalPersistence.__rtsDemoScheduleSave = scheduleDemoStoreSave;
globalPersistence.__rtsDemoRegisterShutdown = registerDemoPersistenceShutdown;
