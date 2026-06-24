import { MongoClient, type Db } from "mongodb";

const globalMongo = globalThis as typeof globalThis & {
  __rtsMongoClientPromise?: Promise<MongoClient>;
};

function redactMongoUri(uri: string) {
  try {
    const parsed = new URL(uri);
    if (parsed.username) parsed.username = "***";
    if (parsed.password) parsed.password = "***";
    return parsed.toString();
  } catch {
    return uri.replace(/\/\/([^:@/]+):([^@/]+)@/, "//***:***@");
  }
}

export function mongoConfig() {
  const uri = process.env.MONGODB_URI ?? process.env.MONGO_URI ?? "";
  const databaseName = process.env.MONGODB_DB ?? process.env.MONGO_DB ?? "rts_command";
  const gameStateCollection = process.env.MONGODB_GAME_STATE_COLLECTION ?? "game_state";
  const gameStateId = process.env.MONGODB_GAME_STATE_ID ?? "default";
  return { uri, databaseName, gameStateCollection, gameStateId };
}

export function mongoConfigured() {
  return Boolean(mongoConfig().uri);
}

export async function mongoClient() {
  const { uri } = mongoConfig();
  if (!uri) throw new Error("MongoDB URI is not configured. Set MONGODB_URI on Render.");
  if (!globalMongo.__rtsMongoClientPromise) {
    console.info(`[persistence:mongo] connecting uri=${redactMongoUri(uri)}`);
    globalMongo.__rtsMongoClientPromise = new MongoClient(uri, {
      maxPoolSize: 10,
      minPoolSize: 0,
      retryReads: true,
      retryWrites: true,
      serverSelectionTimeoutMS: 10000
    }).connect()
      .then((client) => {
        console.info("[persistence:mongo] connected");
        return client;
      })
      .catch((error) => {
        globalMongo.__rtsMongoClientPromise = undefined;
        console.error("[persistence:mongo] connection failed", error);
        throw error;
      });
  }
  return globalMongo.__rtsMongoClientPromise;
}

export async function mongoDb(): Promise<Db> {
  const { databaseName } = mongoConfig();
  const client = await mongoClient();
  return client.db(databaseName);
}
