import { supabaseAdmin } from "@/lib/supabase-server";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import type { ChannelMessage, Nation } from "@/lib/types";

export const WAR_DELAY_MS = 24 * 60 * 60 * 1000;

type DemoPoliticsStore = {
  messages: ChannelMessage[];
  nations: Nation[];
};

export function demoNationName(store: Pick<DemoPoliticsStore, "nations">, nationId: string | null | undefined) {
  return store.nations.find((nation) => nation.id === nationId)?.name ?? "Unknown nation";
}

export function warDelayIsActive(record: Record<string, unknown> | null | undefined) {
  if (!record) return false;
  if (record.delay_overridden) return false;
  const declaredAt = new Date(String(record.declared_at ?? "")).getTime();
  if (!Number.isFinite(declaredAt)) return false;
  return Date.now() - declaredAt < WAR_DELAY_MS;
}

export function warDeclarationBody(actor: string, target: string, delayActive: boolean) {
  return delayActive
    ? `${actor} has declared war on ${target}. Combat begins after the war delay.`
    : `${actor} has declared war on ${target}.`;
}

export function warDelayOverrideBody(actor: string, target: string) {
  return `Admin has overridden the war delay between ${actor} and ${target}. Combat may begin immediately.`;
}

export function allianceBody(a: string, b: string) {
  return `${a} and ${b} have formed an alliance.`;
}

export function battleStartedBody(a: string, b: string, location?: string | null) {
  return `Battle has begun between ${a} and ${b}${location ? ` at ${location}` : ""}.`;
}

export function battleResultBody(winner: string | null, loser: string | null, location?: string | null) {
  if (!winner || !loser) return `Battle${location ? ` at ${location}` : ""} continues.`;
  return `${winner} won a battle against ${loser}${location ? ` at ${location}` : ""}.`;
}

export function tileCapturedBody(captor: string, previousOwner: string, tileLabel?: string | null) {
  return `${captor} captured ${tileLabel ? `${tileLabel} ` : "a tile "}from ${previousOwner}.`;
}

export function capitalEventBody(nation: string, level: number, action: "constructed" | "upgraded" | "captured") {
  const roman = ["I", "II", "III", "IV"][Math.max(0, Math.min(3, level - 1))] ?? String(level);
  if (action === "captured") return `${nation} has captured a Capital.`;
  if (action === "constructed") return `${nation} has constructed Capital Level ${roman}.`;
  return `${nation} has upgraded its Capital to Level ${roman}.`;
}

export function postDemoPoliticsEvent(store: DemoPoliticsStore, body: string, nationId?: string | null, profileId?: string | null) {
  store.messages.unshift({
    id: crypto.randomUUID(),
    channel: "politics",
    body,
    created_at: new Date().toISOString(),
    profile_id: profileId ?? null,
    nation_id: nationId ?? null
  });
}

export async function postStoredPoliticsEvent(body: string, nationId?: string | null, profileId?: string | null) {
  const { error } = await supabaseAdmin.from("channel_messages").insert({
    channel: "politics",
    body,
    profile_id: profileId ?? null,
    nation_id: nationId ?? null
  });
  if (error) {
    console.error("[politics] Failed to post event", { body, nationId, profileId, error });
  }
}

export async function storedNationNames(ids: Array<string | null | undefined>) {
  const wanted = Array.from(new Set(ids.filter((id): id is string => !!id)));
  if (!wanted.length) return new Map<string, string>();
  const { data, error } = await supabaseAdmin.from("nations").select("id, name").in("id", wanted);
  if (error) {
    console.error("[politics] Failed to load nation names", { ids: wanted, error });
    return new Map(wanted.map((id) => [id, id]));
  }
  return new Map((data ?? []).map((nation) => [nation.id, nation.name ?? nation.id]));
}

export function politicsShouldSkipBlankCapture(previousOwnerId: string | null | undefined) {
  return previousOwnerId === BLANK_TILE_FACTION_ID;
}
