import { NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { supabaseAdmin } from "@/lib/supabase-server";
import { allianceBody, demoNationName, postDemoPoliticsEvent, postStoredPoliticsEvent, storedNationNames, warDelayOverrideBody } from "@/lib/politics-events";

const mailSchema = z.object({
  to_nation_id: z.string().min(1),
  subject: z.string().min(1).max(180),
  body: z.string().min(1).max(8000),
  request_type: z.enum(["military_access", "alliance_offer", "non_aggression_pact", "trade_agreement", "war_declaration", "peace_offer", "general"]).default("general")
});

const responseSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["accepted", "denied"])
});
const mailPatchSchema = z.union([
  responseSchema,
  z.object({ action: z.literal("mark_read"), id: z.string().min(1) }),
  z.object({ action: z.literal("clear_read") }),
  z.object({ action: z.literal("override_war_delay"), id: z.string().min(1) })
]);
const WAR_DELAY_OVERRIDE_MARKER = "War delay overridden by Admin";
const WAR_DELAY_OVERRIDE_MS = 24 * 60 * 60 * 1000 + 1000;

function isBattleNotice(subject?: string | null, body?: string | null) {
  return /battle started|active battle|casualties are being reviewed/i.test(`${subject ?? ""} ${body ?? ""}`);
}

function isAdminApprovalNotice(mail: { subject?: string | null; admin_only?: unknown }) {
  return mail.admin_only === true || String(mail.subject ?? "").startsWith("Approval needed:");
}

function readKey(profile: { id: string; nation_id?: string | null }) {
  return profile.nation_id ? `nation:${profile.nation_id}` : `profile:${profile.id}`;
}

function readIdsFromRaw(raw: Record<string, unknown>, key: string) {
  const perViewer = (raw.mail_read_ids_by_viewer && typeof raw.mail_read_ids_by_viewer === "object" ? raw.mail_read_ids_by_viewer : {}) as Record<string, unknown>;
  const values = Array.isArray(perViewer[key])
    ? perViewer[key] as string[]
    : Array.isArray(raw.mail_read_ids)
      ? raw.mail_read_ids as string[]
      : [];
  return new Set(values.filter((value) => typeof value === "string"));
}

function writeReadIdsToRaw(raw: Record<string, unknown>, key: string, ids: Set<string>) {
  const perViewer = { ...((raw.mail_read_ids_by_viewer && typeof raw.mail_read_ids_by_viewer === "object" ? raw.mail_read_ids_by_viewer : {}) as Record<string, unknown>) };
  perViewer[key] = Array.from(ids);
  raw.mail_read_ids_by_viewer = perViewer;
  raw.mail_read_ids = Array.from(ids);
}

function hiddenIdsFromRaw(raw: Record<string, unknown>, key: string) {
  const perViewer = (raw.mail_hidden_ids_by_viewer && typeof raw.mail_hidden_ids_by_viewer === "object" ? raw.mail_hidden_ids_by_viewer : {}) as Record<string, unknown>;
  const values = Array.isArray(perViewer[key]) ? perViewer[key] as string[] : [];
  return new Set(values.filter((value) => typeof value === "string"));
}

function writeHiddenIdsToRaw(raw: Record<string, unknown>, key: string, ids: Set<string>) {
  const perViewer = { ...((raw.mail_hidden_ids_by_viewer && typeof raw.mail_hidden_ids_by_viewer === "object" ? raw.mail_hidden_ids_by_viewer : {}) as Record<string, unknown>) };
  perViewer[key] = Array.from(ids);
  raw.mail_hidden_ids_by_viewer = perViewer;
}

function canClearMail(mail: { status?: string | null; subject?: string | null; body?: string | null; request_type?: string | null }) {
  return mail.status !== "pending" || mail.request_type === "war_declaration" || isBattleNotice(mail.subject, mail.body);
}

function cleanSelfRelations(raw: Record<string, unknown>, nationId: string) {
  const cleanList = (value: unknown) => Array.isArray(value)
    ? Array.from(new Set((value as string[]).filter((id) => typeof id === "string" && id && id !== nationId)))
    : [];
  raw.enemies = cleanList(raw.enemies);
  raw.alliances = cleanList(raw.alliances);
  raw.alliance = cleanList(raw.alliance);
  raw.war_declarations = (Array.isArray(raw.war_declarations) ? raw.war_declarations as Array<Record<string, unknown>> : [])
    .filter((war) => war.attacker_nation_id !== war.defender_nation_id);
}

function assertNotSelfDiplomacy(fromNationId: string, toNationId: string, requestType?: string) {
  if (fromNationId !== toNationId) return;
  if (requestType === "war_declaration") throw new Error("Cannot declare war on yourself.");
  throw new Error("Cannot create diplomacy with yourself.");
}

function addEnemy(stats: Record<string, unknown>, enemyId: string, ownerNationId?: string) {
  if (!enemyId || enemyId === ownerNationId) return;
  if (ownerNationId) cleanSelfRelations(stats, ownerNationId);
  const enemies = Array.isArray(stats.enemies) ? stats.enemies as string[] : [];
  if (!enemies.includes(enemyId)) stats.enemies = [...enemies, enemyId];
}

function pairMatches(row: { attacker_nation_id: string; defender_nation_id: string }, a: string, b: string) {
  return (row.attacker_nation_id === a && row.defender_nation_id === b) || (row.attacker_nation_id === b && row.defender_nation_id === a);
}

function overriddenDeclaredAt() {
  return new Date(Date.now() - WAR_DELAY_OVERRIDE_MS).toISOString();
}

function applyWarDelayOverride(raw: Record<string, unknown>, fromNationId: string, toNationId: string, declaredAt: string) {
  const declarations = Array.isArray(raw.war_declarations) ? raw.war_declarations as Array<Record<string, unknown>> : [];
  let updated = false;
  raw.war_declarations = declarations.map((war) => {
    if (
      (war.attacker_nation_id === fromNationId && war.defender_nation_id === toNationId) ||
      (war.attacker_nation_id === toNationId && war.defender_nation_id === fromNationId)
    ) {
      updated = true;
      return { ...war, declared_at: declaredAt, delay_overridden: true, delay_overridden_at: new Date().toISOString() };
    }
    return war;
  });
  if (!updated) {
    raw.war_declarations = [
      { attacker_nation_id: fromNationId, defender_nation_id: toNationId, declared_at: declaredAt, delay_overridden: true, delay_overridden_at: new Date().toISOString() },
      ...declarations
    ];
  }
}

function bodyWithWarDelayOverride(body: string | null | undefined) {
  const current = String(body ?? "");
  if (current.includes(WAR_DELAY_OVERRIDE_MARKER)) return current;
  return `${current}${current ? "\n\n" : ""}${WAR_DELAY_OVERRIDE_MARKER}. Combat may begin immediately.`;
}

function declareDemoWar(fromNationId: string, toNationId: string) {
  assertNotSelfDiplomacy(fromNationId, toNationId, "war_declaration");
  const store = demoStore();
  const actorNation = store.nations.find((nation) => nation.id === fromNationId);
  const targetNation = store.nations.find((nation) => nation.id === toNationId);
  if (actorNation?.player_profile_id && actorNation.player_profile_id === targetNation?.player_profile_id) {
    throw new Error("Cannot declare war on yourself.");
  }
  const actorStats = store.stats[fromNationId] as Record<string, unknown> | undefined;
  const targetStats = store.stats[toNationId] as Record<string, unknown> | undefined;
  if (!actorStats || !targetStats) throw new Error("Nation stats not found.");
  addEnemy(actorStats, toNationId, fromNationId);
  addEnemy(targetStats, fromNationId, toNationId);
  if (fromNationId !== BLANK_TILE_FACTION_ID && toNationId !== BLANK_TILE_FACTION_ID && !store.warDeclarations.some((war) => pairMatches(war, fromNationId, toNationId))) {
    store.warDeclarations.unshift({ attacker_nation_id: fromNationId, defender_nation_id: toNationId, declared_at: new Date().toISOString() });
  }
}

function addAlliance(stats: Record<string, unknown> | undefined, allyId: string) {
  if (!stats) return;
  const ownerNationId = typeof stats.nation_id === "string" ? stats.nation_id : undefined;
  if (allyId === ownerNationId) return;
  if (ownerNationId) cleanSelfRelations(stats, ownerNationId);
  const alliances = Array.isArray(stats.alliances)
    ? stats.alliances as string[]
    : Array.isArray(stats.alliance)
      ? stats.alliance as string[]
      : [];
  stats.alliances = Array.from(new Set([...alliances, allyId]));
  stats.alliance = stats.alliances;
}

function createDemoAlliance(fromNationId: string, toNationId: string) {
  assertNotSelfDiplomacy(fromNationId, toNationId, "alliance_offer");
  const store = demoStore();
  addAlliance(store.stats[fromNationId] as Record<string, unknown> | undefined, toNationId);
  addAlliance(store.stats[toNationId] as Record<string, unknown> | undefined, fromNationId);
  for (const [from, to] of [[fromNationId, toNationId], [toNationId, fromNationId]]) {
    const existing = store.militaryAccess.find((access) => access.from_nation_id === from && access.to_nation_id === to);
    if (existing) existing.active = true;
    else store.militaryAccess.unshift({ id: crypto.randomUUID(), from_nation_id: from, to_nation_id: to, active: true, created_at: new Date().toISOString() });
  }
}

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (demoModeEnabled) {
      const store = demoStore();
      const viewerKey = readKey(profile);
      const visible = profile.role === "admin"
        ? store.diplomaticMail
        : store.diplomaticMail.filter((mail) => !isAdminApprovalNotice(mail as unknown as { subject?: string | null; admin_only?: unknown }) && (mail.from_nation_id === profile.nation_id || mail.to_nation_id === profile.nation_id));
      return Response.json(visible.filter((mail) =>
        !(((mail as unknown as { hidden_by_profile_ids?: string[] }).hidden_by_profile_ids ?? []).includes(viewerKey))
      ).map((mail) => ({
        ...mail,
        read: Array.isArray((mail as unknown as { read_by_profile_ids?: string[] }).read_by_profile_ids)
          ? ((mail as unknown as { read_by_profile_ids?: string[] }).read_by_profile_ids ?? []).includes(viewerKey)
          : false,
        from_nation: store.nations.find((nation) => nation.id === mail.from_nation_id) ?? null,
        to_nation: store.nations.find((nation) => nation.id === mail.to_nation_id) ?? null
      })));
    }
    let readIds = new Set<string>();
    let hiddenIds = new Set<string>();
    if (profile.nation_id) {
      const { data: statsRow } = await supabaseAdmin
        .from("nation_stats")
        .select("raw_private_json")
        .eq("nation_id", profile.nation_id)
        .maybeSingle();
      const raw = (statsRow?.raw_private_json ?? {}) as Record<string, unknown>;
      readIds = readIdsFromRaw(raw, readKey(profile));
      hiddenIds = hiddenIdsFromRaw(raw, readKey(profile));
    }
    const query = supabaseAdmin
      .from("diplomatic_mail")
      .select("*, from_nation:nations!diplomatic_mail_from_nation_id_fkey(name,color), to_nation:nations!diplomatic_mail_to_nation_id_fkey(name,color)")
      .order("created_at", { ascending: false });
    if (profile.role !== "admin") {
      query.or(`from_nation_id.eq.${profile.nation_id},to_nation_id.eq.${profile.nation_id}`);
    }
    const { data, error } = await query;
    if (error) throw error;
    return Response.json(Array.isArray(data) ? data.filter((mail) => !hiddenIds.has(mail.id)).map((mail) => ({ ...mail, read: readIds.has(mail.id) })) : []);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (!profile.nation_id && profile.role !== "admin") throw new Error("Nation account required.");
    const payload = mailSchema.parse(await request.json());
    const fromNationId = profile.nation_id ?? payload.to_nation_id;
    if (["war_declaration", "alliance_offer", "military_access", "peace_offer", "non_aggression_pact"].includes(payload.request_type)) {
      assertNotSelfDiplomacy(fromNationId, payload.to_nation_id, payload.request_type);
    }
    if (demoModeEnabled) {
      const store = demoStore();
      if (payload.request_type === "war_declaration") {
        declareDemoWar(fromNationId, payload.to_nation_id);
      }
      const mail = {
        id: crypto.randomUUID(),
        from_nation_id: fromNationId,
        to_nation_id: payload.to_nation_id,
        subject: payload.subject,
        body: payload.body,
        request_type: payload.request_type,
        status: payload.request_type === "war_declaration" ? "accepted" as const : "pending" as const,
        created_at: new Date().toISOString(),
        responded_at: payload.request_type === "war_declaration" ? new Date().toISOString() : null
      };
      store.diplomaticMail.unshift(mail);
      return Response.json(mail);
    }
    if (payload.request_type === "war_declaration") {
      const { data: nations, error: nationsError } = await supabaseAdmin
        .from("nations")
        .select("id, player_profile_id")
        .in("id", [fromNationId, payload.to_nation_id]);
      if (nationsError) throw nationsError;
      const actorNation = nations?.find((nation) => nation.id === fromNationId);
      const targetNation = nations?.find((nation) => nation.id === payload.to_nation_id);
      if (actorNation?.player_profile_id && actorNation.player_profile_id === targetNation?.player_profile_id) {
        throw new Error("Cannot declare war on yourself.");
      }
    }
    const { data, error } = await supabaseAdmin
      .from("diplomatic_mail")
      .insert({
        ...payload,
        from_nation_id: fromNationId,
        status: payload.request_type === "war_declaration" ? "accepted" : "pending",
        responded_at: payload.request_type === "war_declaration" ? new Date().toISOString() : null
      })
      .select()
      .single();
    if (error) throw error;
    if (payload.request_type === "war_declaration") {
      const { data: rows, error: statsError } = await supabaseAdmin
        .from("nation_stats")
        .select("nation_id, raw_private_json")
        .in("nation_id", [fromNationId, payload.to_nation_id]);
      if (statsError) throw statsError;
      for (const row of rows ?? []) {
        const raw = (row.raw_private_json ?? {}) as Record<string, unknown>;
        const target = row.nation_id === fromNationId ? payload.to_nation_id : fromNationId;
        cleanSelfRelations(raw, row.nation_id);
        addEnemy(raw, target, row.nation_id);
        if (fromNationId !== BLANK_TILE_FACTION_ID && payload.to_nation_id !== BLANK_TILE_FACTION_ID) {
          const declarations = Array.isArray(raw.war_declarations) ? raw.war_declarations as Array<Record<string, unknown>> : [];
          const exists = declarations.some((war) =>
            (war.attacker_nation_id === fromNationId && war.defender_nation_id === payload.to_nation_id) ||
            (war.attacker_nation_id === payload.to_nation_id && war.defender_nation_id === fromNationId)
          );
          if (!exists) raw.war_declarations = [{ attacker_nation_id: fromNationId, defender_nation_id: payload.to_nation_id, declared_at: new Date().toISOString() }, ...declarations];
        }
        await supabaseAdmin.from("nation_stats").update({ raw_private_json: raw }).eq("nation_id", row.nation_id);
      }
    }
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const payload = mailPatchSchema.parse(await request.json());
    if (demoModeEnabled) {
      const store = demoStore();
      if ("action" in payload && payload.action === "mark_read") {
        const mail = store.diplomaticMail.find((item) => item.id === payload.id);
        if (!mail) throw new Error("Message not found.");
        if (profile.role !== "admin" && profile.nation_id !== mail.to_nation_id && profile.nation_id !== mail.from_nation_id) throw new Error("Message not visible.");
        const key = readKey(profile);
        const record = mail as unknown as { read_by_profile_ids?: string[] };
        record.read_by_profile_ids = Array.from(new Set([...(record.read_by_profile_ids ?? []), key]));
        return Response.json({ ...mail, read: true });
      }
      if ("action" in payload && payload.action === "clear_read") {
        const key = readKey(profile);
        const visible = profile.role === "admin"
          ? store.diplomaticMail
          : store.diplomaticMail.filter((mail) => mail.from_nation_id === profile.nation_id || mail.to_nation_id === profile.nation_id);
        const removableIds = new Set(visible
          .filter((mail) => ((mail as unknown as { read_by_profile_ids?: string[] }).read_by_profile_ids ?? []).includes(key))
          .filter(canClearMail)
          .map((mail) => mail.id));
        if (!removableIds.size) return Response.json({ cleared: 0 });
        for (const mail of visible) {
          if (!removableIds.has(mail.id)) continue;
          const record = mail as unknown as { hidden_by_profile_ids?: string[] };
          record.hidden_by_profile_ids = Array.from(new Set([...(record.hidden_by_profile_ids ?? []), key]));
        }
        return Response.json({ cleared: removableIds.size });
      }
      if ("action" in payload && payload.action === "override_war_delay") {
        if (profile.role !== "admin") throw new Error("Only Admin can override war delay.");
        const mail = store.diplomaticMail.find((item) => item.id === payload.id);
        if (!mail) throw new Error("Message not found.");
        if (mail.request_type !== "war_declaration") throw new Error("Only war declaration mail can be overridden.");
        if (mail.from_nation_id === BLANK_TILE_FACTION_ID || mail.to_nation_id === BLANK_TILE_FACTION_ID) throw new Error("Blank Tile Nation wars do not use the delay timer.");
        if (String(mail.body ?? "").includes(WAR_DELAY_OVERRIDE_MARKER)) return Response.json(mail);
        assertNotSelfDiplomacy(mail.from_nation_id, mail.to_nation_id, "war_declaration");
        declareDemoWar(mail.from_nation_id, mail.to_nation_id);
        const declaredAt = overriddenDeclaredAt();
        for (const nationId of [mail.from_nation_id, mail.to_nation_id]) {
          const raw = store.stats[nationId] as Record<string, unknown> | undefined;
          if (!raw) continue;
          applyWarDelayOverride(raw, mail.from_nation_id, mail.to_nation_id, declaredAt);
        }
        for (const war of store.warDeclarations) {
          if (pairMatches(war, mail.from_nation_id, mail.to_nation_id)) {
            war.declared_at = declaredAt;
            (war as unknown as Record<string, unknown>).delay_overridden = true;
            (war as unknown as Record<string, unknown>).delay_overridden_at = new Date().toISOString();
          }
        }
        mail.status = "accepted";
        mail.responded_at = new Date().toISOString();
        mail.body = bodyWithWarDelayOverride(mail.body);
        postDemoPoliticsEvent(
          store,
          warDelayOverrideBody(demoNationName(store, mail.from_nation_id), demoNationName(store, mail.to_nation_id)),
          mail.from_nation_id,
          profile.id
        );
        return Response.json(mail);
      }
      const mail = store.diplomaticMail.find((item) => item.id === payload.id);
      if (!mail) throw new Error("Message not found.");
      if (isBattleNotice(mail.subject, mail.body)) {
        throw new Error("Battle notifications are informational and cannot be accepted or denied.");
      }
      if (mail.request_type === "war_declaration" && payload.status === "denied") {
        throw new Error("War declarations cannot be declined.");
      }
      if (profile.role !== "admin" && profile.nation_id !== mail.to_nation_id) {
        throw new Error("Only the receiving country can answer this request.");
      }
      if (mail.request_type === "war_declaration") {
        assertNotSelfDiplomacy(mail.from_nation_id, mail.to_nation_id, "war_declaration");
        declareDemoWar(mail.from_nation_id, mail.to_nation_id);
        mail.status = "accepted";
        mail.responded_at = new Date().toISOString();
        return Response.json(mail);
      }
      mail.status = payload.status;
      mail.responded_at = new Date().toISOString();
      if (payload.status === "accepted" && mail.request_type === "military_access") {
        assertNotSelfDiplomacy(mail.from_nation_id, mail.to_nation_id, "military_access");
        const existing = store.militaryAccess.find((access) => access.from_nation_id === mail.from_nation_id && access.to_nation_id === mail.to_nation_id);
        if (existing) existing.active = true;
        else store.militaryAccess.unshift({
          id: crypto.randomUUID(),
          from_nation_id: mail.from_nation_id,
          to_nation_id: mail.to_nation_id,
          active: true,
          created_at: new Date().toISOString()
        });
      }
      if (payload.status === "accepted" && mail.request_type === "alliance_offer") {
        assertNotSelfDiplomacy(mail.from_nation_id, mail.to_nation_id, "alliance_offer");
        createDemoAlliance(mail.from_nation_id, mail.to_nation_id);
        store.messages.unshift({
          id: crypto.randomUUID(),
          channel: "global_events",
          body: `${store.nations.find((nation) => nation.id === mail.from_nation_id)?.name ?? "A nation"} and ${store.nations.find((nation) => nation.id === mail.to_nation_id)?.name ?? "another nation"} are now allies.`,
          created_at: new Date().toISOString(),
          profile_id: profile.id,
          nation_id: mail.to_nation_id
        });
        postDemoPoliticsEvent(
          store,
          allianceBody(demoNationName(store, mail.from_nation_id), demoNationName(store, mail.to_nation_id)),
          mail.to_nation_id,
          profile.id
        );
      }
      return Response.json(mail);
    }
    if ("action" in payload && payload.action === "mark_read") {
      const { data: mail, error: loadError } = await supabaseAdmin.from("diplomatic_mail").select("*").eq("id", payload.id).single();
      if (loadError) throw loadError;
      if (profile.role !== "admin" && profile.nation_id !== mail.to_nation_id && profile.nation_id !== mail.from_nation_id) throw new Error("Message not visible.");
      if (!profile.nation_id) return Response.json({ ...mail, read: true });
      const { data: statsRow } = await supabaseAdmin
        .from("nation_stats")
        .select("raw_private_json")
        .eq("nation_id", profile.nation_id)
        .maybeSingle();
      const raw = (statsRow?.raw_private_json ?? {}) as Record<string, unknown>;
      const key = readKey(profile);
      const ids = readIdsFromRaw(raw, key);
      ids.add(payload.id);
      writeReadIdsToRaw(raw, key, ids);
      await supabaseAdmin.from("nation_stats").update({ raw_private_json: raw }).eq("nation_id", profile.nation_id);
      return Response.json({ ...mail, read: true });
    }
    if ("action" in payload && payload.action === "clear_read") {
      if (!profile.nation_id) return Response.json({ cleared: 0 });
      const { data: statsRow } = await supabaseAdmin
        .from("nation_stats")
        .select("raw_private_json")
        .eq("nation_id", profile.nation_id)
        .maybeSingle();
      const raw = (statsRow?.raw_private_json ?? {}) as Record<string, unknown>;
      const key = readKey(profile);
      const readIds = readIdsFromRaw(raw, key);
      if (!readIds.size) return Response.json({ cleared: 0 });
      let query = supabaseAdmin
        .from("diplomatic_mail")
        .select("*")
        .in("id", Array.from(readIds));
      if (profile.role !== "admin") query = query.or(`from_nation_id.eq.${profile.nation_id},to_nation_id.eq.${profile.nation_id}`);
      const { data: rows, error: rowsError } = await query;
      if (rowsError) throw rowsError;
      const removableIds = (rows ?? []).filter(canClearMail).map((mail) => mail.id);
      if (!removableIds.length) return Response.json({ cleared: 0 });
      const hiddenIds = hiddenIdsFromRaw(raw, key);
      for (const id of removableIds) hiddenIds.add(id);
      writeReadIdsToRaw(raw, key, readIds);
      writeHiddenIdsToRaw(raw, key, hiddenIds);
      await supabaseAdmin.from("nation_stats").update({ raw_private_json: raw }).eq("nation_id", profile.nation_id);
      return Response.json({ cleared: removableIds.length });
    }
    if ("action" in payload && payload.action === "override_war_delay") {
      if (profile.role !== "admin") throw new Error("Only Admin can override war delay.");
      const { data: mail, error: loadError } = await supabaseAdmin.from("diplomatic_mail").select("*").eq("id", payload.id).single();
      if (loadError) throw loadError;
      if (mail.request_type !== "war_declaration") throw new Error("Only war declaration mail can be overridden.");
      if (mail.from_nation_id === BLANK_TILE_FACTION_ID || mail.to_nation_id === BLANK_TILE_FACTION_ID) throw new Error("Blank Tile Nation wars do not use the delay timer.");
      if (String(mail.body ?? "").includes(WAR_DELAY_OVERRIDE_MARKER)) return Response.json(mail);
      assertNotSelfDiplomacy(mail.from_nation_id, mail.to_nation_id, "war_declaration");
      const declaredAt = overriddenDeclaredAt();
      const { data: rows, error: statsError } = await supabaseAdmin
        .from("nation_stats")
        .select("nation_id, raw_private_json")
        .in("nation_id", [mail.from_nation_id, mail.to_nation_id]);
      if (statsError) throw statsError;
      for (const row of rows ?? []) {
        const raw = (row.raw_private_json ?? {}) as Record<string, unknown>;
        cleanSelfRelations(raw, row.nation_id);
        addEnemy(raw, row.nation_id === mail.from_nation_id ? mail.to_nation_id : mail.from_nation_id, row.nation_id);
        applyWarDelayOverride(raw, mail.from_nation_id, mail.to_nation_id, declaredAt);
        await supabaseAdmin.from("nation_stats").update({ raw_private_json: raw }).eq("nation_id", row.nation_id);
      }
      const { data, error } = await supabaseAdmin
        .from("diplomatic_mail")
        .update({ status: "accepted", responded_at: new Date().toISOString(), body: bodyWithWarDelayOverride(mail.body) })
        .eq("id", payload.id)
        .select()
        .single();
      if (error) throw error;
      const names = await storedNationNames([mail.from_nation_id, mail.to_nation_id]);
      await postStoredPoliticsEvent(
        warDelayOverrideBody(names.get(mail.from_nation_id) ?? mail.from_nation_id, names.get(mail.to_nation_id) ?? mail.to_nation_id),
        mail.from_nation_id,
        profile.id
      );
      return Response.json(data);
    }
    const { data: mail, error: loadError } = await supabaseAdmin.from("diplomatic_mail").select("*").eq("id", payload.id).single();
    if (loadError) throw loadError;
    if (isBattleNotice(mail.subject, mail.body)) throw new Error("Battle notifications are informational and cannot be accepted or denied.");
    if (mail.request_type === "war_declaration" && payload.status === "denied") throw new Error("War declarations cannot be declined.");
    if (profile.role !== "admin" && profile.nation_id !== mail.to_nation_id) throw new Error("Only the receiving country can answer this request.");
    if (mail.request_type === "war_declaration") {
      assertNotSelfDiplomacy(mail.from_nation_id, mail.to_nation_id, "war_declaration");
      const { data: nations, error: nationsError } = await supabaseAdmin
        .from("nations")
        .select("id, player_profile_id")
        .in("id", [mail.from_nation_id, mail.to_nation_id]);
      if (nationsError) throw nationsError;
      const actorNation = nations?.find((nation) => nation.id === mail.from_nation_id);
      const targetNation = nations?.find((nation) => nation.id === mail.to_nation_id);
      if (actorNation?.player_profile_id && actorNation.player_profile_id === targetNation?.player_profile_id) {
        throw new Error("Cannot declare war on yourself.");
      }
      const { data, error } = await supabaseAdmin
        .from("diplomatic_mail")
        .update({ status: "accepted", responded_at: new Date().toISOString() })
        .eq("id", payload.id)
        .select()
        .single();
      if (error) throw error;
      return Response.json(data);
    }
    const { data, error } = await supabaseAdmin
      .from("diplomatic_mail")
      .update({ status: payload.status, responded_at: new Date().toISOString() })
      .eq("id", payload.id)
      .select()
      .single();
    if (error) throw error;
    if (payload.status === "accepted" && mail.request_type === "military_access") {
      assertNotSelfDiplomacy(mail.from_nation_id, mail.to_nation_id, "military_access");
      await supabaseAdmin.from("military_access").upsert({
        from_nation_id: mail.from_nation_id,
        to_nation_id: mail.to_nation_id,
        active: true
      }, { onConflict: "from_nation_id,to_nation_id" });
    }
    if (payload.status === "accepted" && mail.request_type === "alliance_offer") {
      assertNotSelfDiplomacy(mail.from_nation_id, mail.to_nation_id, "alliance_offer");
      const { data: rows, error: statsError } = await supabaseAdmin
        .from("nation_stats")
        .select("nation_id, raw_private_json")
        .in("nation_id", [mail.from_nation_id, mail.to_nation_id]);
      if (statsError) throw statsError;
      for (const row of rows ?? []) {
        const raw = (row.raw_private_json ?? {}) as Record<string, unknown>;
        cleanSelfRelations(raw, row.nation_id);
        addAlliance(raw, row.nation_id === mail.from_nation_id ? mail.to_nation_id : mail.from_nation_id);
        await supabaseAdmin.from("nation_stats").update({ raw_private_json: raw }).eq("nation_id", row.nation_id);
      }
      await supabaseAdmin.from("military_access").upsert([
        { from_nation_id: mail.from_nation_id, to_nation_id: mail.to_nation_id, active: true },
        { from_nation_id: mail.to_nation_id, to_nation_id: mail.from_nation_id, active: true }
      ], { onConflict: "from_nation_id,to_nation_id" });
      const names = await storedNationNames([mail.from_nation_id, mail.to_nation_id]);
      await postStoredPoliticsEvent(
        allianceBody(names.get(mail.from_nation_id) ?? mail.from_nation_id, names.get(mail.to_nation_id) ?? mail.to_nation_id),
        mail.to_nation_id,
        profile.id
      );
    }
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}
