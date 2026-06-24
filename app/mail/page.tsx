"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Crosshair, Mail, Send, ShieldCheck, Trash2, Truck, XCircle } from "lucide-react";
import { CommandPanel, CommandShell, SectionHeader, StatusBadge, TacticalButton } from "@/components/command";
import { useAuth } from "@/components/AuthProvider";
import { useFeedback } from "@/components/FeedbackProvider";
import type { Nation, Tile, Unit } from "@/lib/types";
import { convoyResourceTypes, trucksNeededForCargo } from "@/lib/convoys";

type MailItem = {
  id: string;
  from_nation_id: string;
  to_nation_id: string;
  subject: string;
  body: string;
  request_type: "military_access" | "alliance_offer" | "non_aggression_pact" | "trade_agreement" | "war_declaration" | "peace_offer" | "general";
  status: "pending" | "accepted" | "denied";
  read?: boolean;
  created_at: string;
  responded_at?: string | null;
  from_nation?: Nation | null;
  to_nation?: Nation | null;
};

const diplomaticRequestTypes = [
  { value: "general", label: "General diplomacy" },
  { value: "military_access", label: "Military access" },
  { value: "alliance_offer", label: "Alliance offer" },
  { value: "non_aggression_pact", label: "Non-aggression pact" },
  { value: "trade_agreement", label: "Trade/resource agreement" },
  { value: "war_declaration", label: "War declaration" },
  { value: "peace_offer", label: "Peace offer" }
] as const;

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
  if (!response.ok) throw new Error(data.error ?? "Request failed.");
  return data;
}

export default function MailPage() {
  const { profile, token, loading } = useAuth();
  const { notify } = useFeedback();
  const [mail, setMail] = useState<MailItem[]>([]);
  const [nations, setNations] = useState<Nation[]>([]);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [convoys, setConvoys] = useState<Array<Unit & {
    label?: string;
    from_nation?: Nation | null;
    to_nation?: Nation | null;
    tile?: Tile | null;
    destination_tile?: Tile | null;
    route_tile_count?: number;
    detected_by_current_nation?: boolean;
    can_intercept?: boolean;
    military_convoy?: boolean;
  }>>([]);
  const [busy, setBusy] = useState("");
  const [draft, setDraft] = useState({ to_nation_id: "", subject: "", body: "", request_type: "general" as MailItem["request_type"] });
  const [tradeDraft, setTradeDraft] = useState({ to_nation_id: "", origin_tile_id: "", destination_tile_id: "", auto_route: true, escort_unit_id: "", resource_type: "gold", amount: 10, subject: "", body: "" });
  const unreadMailCount = mail.filter((item) => !item.read && (profile?.role === "admin" || item.to_nation_id === profile?.nation_id || item.from_nation_id === profile?.nation_id)).length;

  const availableNations = useMemo(() => nations.filter((nation) => profile?.role === "admin" || nation.id !== profile?.nation_id), [nations, profile]);
  const ownedTiles = useMemo(() => tiles.filter((tile) => profile?.role === "admin" || tile.owner_nation_id === profile?.nation_id), [tiles, profile]);
  const targetTiles = useMemo(() => tiles.filter((tile) => tile.owner_nation_id === tradeDraft.to_nation_id), [tiles, tradeDraft.to_nation_id]);
  const guardOptions = useMemo(() => units.filter((unit) =>
    unit.tile_id === tradeDraft.origin_tile_id &&
    unit.nation_id === profile?.nation_id &&
    unit.unit_role !== "convoy" &&
    !unit.convoy_cargo &&
    !unit.immobile &&
    !unit.battle_lock_id
  ), [units, tradeDraft.origin_tile_id, profile?.nation_id]);

  async function load() {
    if (loading) return;
    try {
      const [mailData, nationData, tileData, convoyData, unitData] = await Promise.all([
        authedFetch(token, "/api/mail"),
        authedFetch(token, "/api/nations"),
        authedFetch(token, "/api/tiles"),
        authedFetch(token, "/api/convoys").catch(() => []),
        authedFetch(token, "/api/units").catch(() => [])
      ]);
      setMail(Array.isArray(mailData) ? mailData : []);
      setNations(Array.isArray(nationData) ? nationData : []);
      setTiles(Array.isArray(tileData) ? tileData : []);
      setConvoys(Array.isArray(convoyData) ? convoyData : []);
      setUnits(Array.isArray(unitData) ? unitData : []);
      if (!draft.to_nation_id && Array.isArray(nationData) && nationData.length) {
        const first = nationData.find((nation: Nation) => nation.id !== profile?.nation_id) ?? nationData[0];
        setDraft((current) => ({ ...current, to_nation_id: first.id }));
        const firstTargetTile = tileData.find((tile: Tile) => tile.owner_nation_id === first.id);
        setTradeDraft((current) => ({ ...current, to_nation_id: first.id, destination_tile_id: firstTargetTile?.id ?? "" }));
      }
      if (!tradeDraft.origin_tile_id && Array.isArray(tileData) && tileData.length) {
        const firstOwned = tileData.find((tile: Tile) => tile.owner_nation_id === profile?.nation_id) ?? tileData[0];
        setTradeDraft((current) => ({ ...current, origin_tile_id: firstOwned.id }));
      }
    } catch (error) {
      notify({ tone: "error", title: "Mail load failed", detail: error instanceof Error ? error.message : "Could not load mail." });
    }
  }

  useEffect(() => {
    void load();
  }, [loading, token]);

  async function sendMail() {
    if (!draft.to_nation_id || !draft.subject.trim() || !draft.body.trim()) return;
    setBusy("send");
    try {
      await authedFetch(token, "/api/mail", { method: "POST", body: JSON.stringify(draft) });
      setDraft((current) => ({ ...current, subject: "", body: "", request_type: "general" }));
      await load();
      notify({ tone: "success", title: "Diplomatic message sent" });
    } catch (error) {
      notify({ tone: "error", title: "Could not send mail", detail: error instanceof Error ? error.message : "Send failed." });
    } finally {
      setBusy("");
    }
  }

  async function createConvoy() {
    if (!tradeDraft.to_nation_id || !tradeDraft.origin_tile_id || tradeDraft.amount <= 0) return;
    setBusy("convoy");
    try {
      await authedFetch(token, "/api/convoys", {
        method: "POST",
        body: JSON.stringify({
          ...tradeDraft,
          amount: Number(tradeDraft.amount)
        })
      });
      setTradeDraft((current) => ({ ...current, amount: 10, subject: "", body: "", escort_unit_id: "" }));
      await load();
      notify({ tone: "success", title: "Physical convoy created", detail: "Cargo is reserved and a movable convoy unit was placed on the map." });
    } catch (error) {
      notify({ tone: "error", title: "Convoy failed", detail: error instanceof Error ? error.message : "Could not create convoy." });
    } finally {
      setBusy("");
    }
  }

  async function interceptConvoy(convoyId: string, action: "destroy" | "hijack") {
    setBusy(`${action}-${convoyId}`);
    try {
      await authedFetch(token, "/api/convoys", {
        method: "PATCH",
        body: JSON.stringify({ action, convoy_id: convoyId })
      });
      await load();
      notify({
        tone: action === "hijack" ? "success" : "info",
        title: action === "hijack" ? "Convoy hijacked" : "Convoy destroyed",
        detail: action === "hijack" ? "Cargo and surviving trucks were captured." : "Cargo and convoy trucks were lost."
      });
    } catch (error) {
      notify({ tone: "error", title: "Interception failed", detail: error instanceof Error ? error.message : "Could not resolve convoy interception." });
    } finally {
      setBusy("");
    }
  }

  async function answer(id: string, status: "accepted" | "denied") {
    setBusy(id);
    try {
      await authedFetch(token, "/api/mail", { method: "PATCH", body: JSON.stringify({ id, status }) });
      await load();
      notify({ tone: status === "accepted" ? "success" : "info", title: status === "accepted" ? "Request accepted" : "Request denied" });
    } catch (error) {
      notify({ tone: "error", title: "Could not answer request", detail: error instanceof Error ? error.message : "Request failed." });
    } finally {
      setBusy("");
    }
  }

  async function overrideWarDelay(id: string) {
    setBusy(`override-war-${id}`);
    try {
      await authedFetch(token, "/api/mail", { method: "PATCH", body: JSON.stringify({ action: "override_war_delay", id }) });
      await load();
      notify({ tone: "success", title: "War delay overridden", detail: "Combat and border crossing are now enabled for this war." });
    } catch (error) {
      notify({ tone: "error", title: "Could not override war delay", detail: error instanceof Error ? error.message : "Override failed." });
    } finally {
      setBusy("");
    }
  }

  async function markRead(id: string) {
    setMail((current) => current.map((item) => item.id === id ? { ...item, read: true } : item));
    try {
      await authedFetch(token, "/api/mail", { method: "PATCH", body: JSON.stringify({ action: "mark_read", id }) });
    } catch (error) {
      notify({ tone: "error", title: "Could not mark read", detail: error instanceof Error ? error.message : "Read state failed." });
      await load();
    }
  }

  async function clearReadMail() {
    const readCount = mail.filter((item) => item.read).length;
    if (!readCount) {
      notify({ tone: "info", title: "No read messages to clear." });
      return;
    }
    if (!window.confirm(`Clear ${readCount} read message${readCount === 1 ? "" : "s"}? Unread and unresolved action messages will remain.`)) return;
    setBusy("clear-read");
    try {
      const payload = await authedFetch(token, "/api/mail", { method: "PATCH", body: JSON.stringify({ action: "clear_read" }) });
      await load();
      notify({ tone: Number(payload.cleared ?? 0) > 0 ? "success" : "info", title: Number(payload.cleared ?? 0) > 0 ? "Read mail cleared" : "No read messages to clear." });
    } catch (error) {
      notify({ tone: "error", title: "Could not clear mail", detail: error instanceof Error ? error.message : "Clear failed." });
    } finally {
      setBusy("");
    }
  }

  return (
    <CommandShell>
      <SectionHeader eyebrow="diplomatic net" title="In-Site Mail">
        <div className="flex flex-wrap gap-2">
          {unreadMailCount ? <StatusBadge tone="warn">{unreadMailCount} unread</StatusBadge> : null}
          <StatusBadge tone="neutral">fictional country messages</StatusBadge>
          <TacticalButton variant="ghost" onClick={clearReadMail} busy={busy === "clear-read"}>
            <Trash2 size={16} /> Clear Mail
          </TacticalButton>
        </div>
      </SectionHeader>

      <div className="mt-6 grid gap-4 xl:grid-cols-[420px_1fr]">
        <div className="space-y-4">
        <CommandPanel className="p-4">
          <div className="flex items-center gap-2 text-amber-300">
            <Send size={18} />
            <h2 className="font-black uppercase tracking-wide">Send Message</h2>
          </div>
          <label className="mt-4 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
            Receiving country
            <select value={draft.to_nation_id} onChange={(event) => setDraft({ ...draft, to_nation_id: event.target.value })} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              {availableNations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
            </select>
          </label>
          <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
            Request type
            <select value={draft.request_type} onChange={(event) => setDraft({ ...draft, request_type: event.target.value as typeof draft.request_type })} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              {diplomaticRequestTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select>
          </label>
          <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
            Subject
            <input value={draft.subject} onChange={(event) => setDraft({ ...draft, subject: event.target.value })} maxLength={180} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" />
          </label>
          <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
            Message
            <textarea value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} maxLength={8000} className="mt-2 h-36 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm leading-6 text-zinc-100" placeholder="Example: Germany requests permission to move divisions through your territory." />
          </label>
          <TacticalButton onClick={sendMail} busy={busy === "send"} className="mt-4 w-full">Send diplomatic mail</TacticalButton>
        </CommandPanel>
        <CommandPanel className="p-4">
          <div className="flex items-center gap-2 text-emerald-300">
            <Truck size={18} />
            <h2 className="font-black uppercase tracking-wide">Physical Trade Convoy</h2>
          </div>
          <p className="mt-2 text-xs leading-5 text-zinc-400">Resources do not transfer instantly. The site reserves cargo and trucks, then creates a convoy unit on the map.</p>
          <label className="mt-4 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
            Target country
            <select value={tradeDraft.to_nation_id} onChange={(event) => {
              const nextNationId = event.target.value;
              const nextDestination = tiles.find((tile) => tile.owner_nation_id === nextNationId)?.id ?? "";
              setTradeDraft({ ...tradeDraft, to_nation_id: nextNationId, destination_tile_id: nextDestination });
            }} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              {availableNations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
            </select>
          </label>
          <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
            Origin owned tile
            <select value={tradeDraft.origin_tile_id} onChange={(event) => setTradeDraft({ ...tradeDraft, origin_tile_id: event.target.value })} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              {ownedTiles.map((tile) => <option key={tile.id} value={tile.id}>{tile.label}</option>)}
            </select>
          </label>
          <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
            Destination target tile
            <select value={tradeDraft.destination_tile_id} onChange={(event) => setTradeDraft({ ...tradeDraft, destination_tile_id: event.target.value })} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="">Manual route later</option>
              {targetTiles.map((tile) => <option key={tile.id} value={tile.id}>{tile.label}</option>)}
            </select>
          </label>
          <label className="mt-3 flex items-center justify-between gap-3 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold uppercase tracking-[0.18em] text-zinc-300">
            Auto-generate connected route
            <input type="checkbox" checked={tradeDraft.auto_route} onChange={(event) => setTradeDraft({ ...tradeDraft, auto_route: event.target.checked })} className="h-4 w-4 accent-emerald-400" />
          </label>
          <label className="mt-3 block text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
            Convoy guard
            <select value={tradeDraft.escort_unit_id} onChange={(event) => setTradeDraft({ ...tradeDraft, escort_unit_id: event.target.value })} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
              <option value="">No guard - convoy speed 35 kph, no fuel</option>
              {guardOptions.map((unit) => <option key={unit.id} value={unit.id}>{unit.kind} ({unit.strength})</option>)}
            </select>
          </label>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
              Resource
              <select value={tradeDraft.resource_type} onChange={(event) => setTradeDraft({ ...tradeDraft, resource_type: event.target.value })} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100">
                {convoyResourceTypes.map((resource) => <option key={resource} value={resource}>{resource.toUpperCase()}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-400">
              Amount
              <input type="number" min={1} value={tradeDraft.amount} onChange={(event) => setTradeDraft({ ...tradeDraft, amount: Number(event.target.value) })} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" />
            </label>
          </div>
          <p className="mt-2 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300">Truck requirement: <b className="text-amber-200">{trucksNeededForCargo(Number(tradeDraft.amount) || 0)}</b> transport vehicle(s).</p>
          <input value={tradeDraft.subject} onChange={(event) => setTradeDraft({ ...tradeDraft, subject: event.target.value })} maxLength={180} className="mt-3 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" placeholder="Optional convoy subject" />
          <textarea value={tradeDraft.body} onChange={(event) => setTradeDraft({ ...tradeDraft, body: event.target.value })} maxLength={8000} className="mt-3 h-24 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm leading-6 text-zinc-100" placeholder="Optional trade message / route notes" />
          <TacticalButton onClick={createConvoy} busy={busy === "convoy"} className="mt-4 w-full">Create physical convoy</TacticalButton>
        </CommandPanel>
        </div>

        <div className="space-y-3">
          <CommandPanel className="p-4">
            <SectionHeader eyebrow="logistics" title="Visible Convoys" />
            <div className="mt-3 space-y-2">
              {convoys.map((convoy) => (
                <div key={convoy.id} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm text-zinc-300">
                  <p className="font-black text-zinc-100">{convoy.label ?? convoy.kind}</p>
                  <p className="mt-1 text-xs text-zinc-400">{convoy.from_nation?.name ?? convoy.convoy_cargo?.from_nation_id} → {convoy.to_nation?.name ?? convoy.convoy_cargo?.to_nation_id} / {convoy.tile?.label ?? "unknown tile"}</p>
                  <p className="mt-1 text-xs text-amber-200">Cargo: {convoy.convoy_cargo?.amount} {convoy.convoy_cargo?.resource_type?.toUpperCase()} / Trucks: {convoy.convoy_cargo?.truck_count}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <StatusBadge tone={convoy.military_convoy ? "warn" : convoy.detected_by_current_nation ? "danger" : "neutral"}>
                      {convoy.military_convoy ? "escorted" : convoy.detected_by_current_nation ? "detected" : convoy.convoy_cargo?.status ?? "in transit"}
                    </StatusBadge>
                    <span className="text-xs text-zinc-400">Destination: {convoy.destination_tile?.label ?? "manual route"}</span>
                    <span className="text-xs text-zinc-400">Route: {convoy.route_tile_count ?? 0} tile(s)</span>
                  </div>
                  {convoy.can_intercept ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <TacticalButton variant="danger" onClick={() => void interceptConvoy(convoy.id, "destroy")} busy={busy === `destroy-${convoy.id}`}>
                        <Crosshair size={16} /> Destroy
                      </TacticalButton>
                      <TacticalButton onClick={() => void interceptConvoy(convoy.id, "hijack")} busy={busy === `hijack-${convoy.id}`}>
                        <Truck size={16} /> Hijack
                      </TacticalButton>
                    </div>
                  ) : null}
                </div>
              ))}
          {!convoys.length ? <p className="text-sm text-zinc-400">No visible convoys yet.</p> : null}
            </div>
          </CommandPanel>
          {mail.map((item) => {
            const incoming = item.to_nation_id === profile?.nation_id || profile?.role === "admin";
            const battleNotice = /battle started|active battle|casualties are being reviewed/i.test(`${item.subject} ${item.body}`);
            const approvalNotice = item.subject.startsWith("Approval needed:");
            const ideologyBonusNotice = item.subject.startsWith("Ideology Bonus needed:");
            const warDelayOverridden = item.request_type === "war_declaration" && item.body.includes("War delay overridden by Admin");
            return (
              <div key={item.id} onClick={() => { if (!item.read) void markRead(item.id); }}>
              <CommandPanel className={`p-4 transition ${item.read ? "" : "border-amber-400/70 bg-amber-950/20 shadow-[0_0_22px_rgba(245,158,11,0.18)]"}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-amber-300"><Mail size={14} /> {item.request_type.replace("_", " ")}</p>
                    <h2 className="mt-1 text-xl font-black text-zinc-100">{item.subject}</h2>
                    <p className="mt-1 text-xs text-zinc-400">
                      {item.from_nation?.name ?? nations.find((nation) => nation.id === item.from_nation_id)?.name ?? "Unknown"} → {item.to_nation?.name ?? nations.find((nation) => nation.id === item.to_nation_id)?.name ?? "Unknown"} / {new Date(item.created_at).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!item.read ? <StatusBadge tone="warn">Unread</StatusBadge> : null}
                    <StatusBadge tone={item.status === "accepted" ? "ok" : item.status === "denied" ? "danger" : "warn"}>{item.status}</StatusBadge>
                    <TacticalButton variant="ghost" onClick={(event) => { event.stopPropagation(); void markRead(item.id); }} disabled={item.read}>
                      <CheckCircle2 size={16} /> Read
                    </TacticalButton>
                  </div>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-zinc-200">{item.body}</p>
                {item.request_type === "alliance_offer" ? (
                  <p className="mt-3 rounded border border-sky-500/50 bg-sky-950/40 px-3 py-2 text-sm font-bold text-sky-100">
                    {item.from_nation?.name ?? nations.find((nation) => nation.id === item.from_nation_id)?.name ?? "A nation"} is requesting an alliance with {item.to_nation?.name ?? nations.find((nation) => nation.id === item.to_nation_id)?.name ?? "your nation"}.
                  </p>
                ) : null}
                {profile?.role === "admin" && approvalNotice ? (
                  <a href="/approval-queue" className="mt-3 inline-flex rounded border border-sky-400/70 bg-sky-500 px-3 py-2 text-sm font-black uppercase tracking-wide text-black hover:bg-sky-300">
                    Open vehicle approval queue
                  </a>
                ) : null}
                {profile?.role === "admin" && ideologyBonusNotice ? (
                  <a href={`/admin/stats?nation=${encodeURIComponent(item.to_nation_id)}`} className="mt-3 inline-flex rounded border border-cyan-400/70 bg-cyan-500 px-3 py-2 text-sm font-black uppercase tracking-wide text-black hover:bg-cyan-300">
                    Open Private Stats
                  </a>
                ) : null}
                {battleNotice ? (
                  <p className="mt-3 rounded border border-red-500/50 bg-red-950/40 px-3 py-2 text-sm font-bold text-red-100">
                    Battle notifications are informational. Battles start automatically and can only be resolved by Admin.
                  </p>
                ) : null}
                {incoming && item.status === "pending" && item.request_type !== "war_declaration" && !battleNotice && !approvalNotice ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <TacticalButton onClick={() => void answer(item.id, "accepted")} busy={busy === item.id}><ShieldCheck size={16} /> Accept</TacticalButton>
                    <TacticalButton variant="danger" onClick={() => void answer(item.id, "denied")} busy={busy === item.id}><XCircle size={16} /> Deny</TacticalButton>
                  </div>
                ) : null}
                {item.request_type === "war_declaration" ? (
                  <div className="mt-3 rounded border border-red-500/50 bg-red-950/40 px-3 py-2 text-sm font-bold text-red-100">
                    <p>War declarations take effect automatically and cannot be declined.</p>
                    {warDelayOverridden ? (
                      <p className="mt-2 text-emerald-200">Admin override applied. The 1-day protection delay has been skipped.</p>
                    ) : null}
                    {profile?.role === "admin" && !warDelayOverridden ? (
                      <TacticalButton
                        variant="danger"
                        onClick={(event) => {
                          event.stopPropagation();
                          void overrideWarDelay(item.id);
                        }}
                        busy={busy === `override-war-${item.id}`}
                        className="mt-3"
                      >
                        <Crosshair size={16} /> Override War Delay
                      </TacticalButton>
                    ) : null}
                  </div>
                ) : null}
              </CommandPanel>
              </div>
            );
          })}
          {!mail.length ? <CommandPanel className="p-5 text-sm text-zinc-400">No diplomatic mail yet.</CommandPanel> : null}
        </div>
      </div>
    </CommandShell>
  );
}
