"use client";

import { FormEvent, useEffect, useState } from "react";
import { Send, Trash2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { CommandPanel, CommandShell, SectionHeader } from "@/components/command";

type Message = {
  id: string;
  body: string;
  created_at: string;
  profiles?: { display_name: string } | null;
  nations?: { name: string; color: string } | null;
};

type OngoingWar = {
  id: string;
  attacker_name: string;
  defender_name: string;
  attacker_flag_url?: string;
  defender_flag_url?: string;
  attacker_player_name?: string;
  defender_player_name?: string;
  declared_at: string | null;
  delay_active: boolean;
  combat_allowed: boolean;
  delay_overridden: boolean;
};

export function ChannelPage({ channel, title }: { channel: "politics" | "global_events"; title: string }) {
  const { token, profile, loading } = useAuth();
  const [messages, setMessages] = useState<Message[]>([]);
  const [ongoingWars, setOngoingWars] = useState<OngoingWar[]>([]);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");

  async function load() {
    if (loading) return;
    setError("");
    try {
      const response = await fetch(`/api/messages?channel=${channel}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not load messages.");
      setMessages(Array.isArray(data) ? data : []);
      if (channel === "politics") {
        const warResponse = await fetch("/api/politics/wars", {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined
        });
        const wars = await warResponse.json();
        if (!warResponse.ok) throw new Error(wars.error ?? "Could not load ongoing wars.");
        setOngoingWars(Array.isArray(wars) ? wars : []);
      } else {
        setOngoingWars([]);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load messages.");
      setMessages([]);
      setOngoingWars([]);
    }
  }

  useEffect(() => {
    void load();
    const id = setInterval(load, 6000);
    return () => clearInterval(id);
  }, [channel, loading, token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ channel, body })
    });
    if (response.ok) {
      setBody("");
      await load();
    }
  }

  async function deleteMessage(id: string) {
    const response = await fetch(`/api/messages?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined
    });
    if (response.ok) await load();
  }

  async function clearChannel() {
    if (!window.confirm(`Clear all ${channel === "politics" ? "Politics" : "Global Events"} posts?`)) return;
    const response = await fetch(`/api/messages?channel=${encodeURIComponent(channel)}`, {
      method: "DELETE",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined
    });
    if (response.ok) await load();
  }

  const canPost = channel === "politics" || profile?.role === "admin";
  const isAdmin = profile?.role === "admin";
  const flagNode = (src: string | undefined, name: string) => src ? (
    <img src={src} alt={`${name} flag`} className="h-9 w-12 rounded border border-zinc-700 object-cover" />
  ) : (
    <span className="flex h-9 w-12 items-center justify-center rounded border border-zinc-700 bg-zinc-900 text-[10px] font-black text-zinc-500">FLAG</span>
  );

  return (
    <CommandShell>
      <main className="mx-auto max-w-4xl">
        <SectionHeader eyebrow="communications" title={title} />
        {error ? <p className="mt-3 rounded border border-red-500/60 bg-red-950 px-3 py-2 text-sm text-red-100">{error}</p> : null}
        {canPost ? (
          <form onSubmit={submit} className="mt-5 flex items-end gap-2">
            <textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
              maxLength={4000}
              rows={3}
              className="min-w-0 flex-1 resize-y rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 outline-none placeholder:text-zinc-500 focus:border-emerald-400"
              placeholder={channel === "politics" ? "Write a politics message..." : "Write an admin global event..."}
              required
            />
            <button className="flex items-center gap-2 rounded border border-emerald-400/60 bg-emerald-500 px-4 py-2 font-semibold text-black hover:bg-emerald-300">
              <Send size={17} /> Post
            </button>
          </form>
        ) : null}
        {channel === "politics" ? (
          <CommandPanel className="mt-5 p-4">
            <div className="flex items-start justify-between gap-3">
              <details className="min-w-0 flex-1">
                <summary className="cursor-pointer text-sm font-black uppercase tracking-[0.2em] text-zinc-300">Current Wars</summary>
                <div className="mt-3 space-y-2">
                  {ongoingWars.map((war) => (
                    <div key={war.id} className="rounded border border-zinc-800 bg-zinc-950 px-3 py-3">
                      <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr] md:items-center">
                        <div className="flex items-center gap-3">
                          {flagNode(war.attacker_flag_url, war.attacker_name)}
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-zinc-100">{war.attacker_name}</p>
                            {war.attacker_player_name ? <p className="truncate text-xs text-zinc-500">{war.attacker_player_name}</p> : null}
                          </div>
                        </div>
                        <p className="text-xs font-black uppercase tracking-[0.2em] text-red-300">vs</p>
                        <div className="flex items-center gap-3 md:justify-end">
                          <div className="min-w-0 md:text-right">
                            <p className="truncate text-sm font-semibold text-zinc-100">{war.defender_name}</p>
                            {war.defender_player_name ? <p className="truncate text-xs text-zinc-500">{war.defender_player_name}</p> : null}
                          </div>
                          {flagNode(war.defender_flag_url, war.defender_name)}
                        </div>
                      </div>
                      <p className="mt-2 text-xs text-zinc-400">
                        {war.delay_active ? "War delay active" : "Active combat allowed"}
                        {war.delay_overridden ? " / Admin override applied" : ""}
                        {war.declared_at ? ` / Declared ${new Date(war.declared_at).toLocaleString()}` : ""}
                      </p>
                    </div>
                  ))}
                  {!ongoingWars.length ? <p className="text-sm text-zinc-500">No active wars recorded.</p> : null}
                </div>
              </details>
              {isAdmin ? (
                <button onClick={clearChannel} className="rounded border border-red-500/50 px-3 py-1 text-xs font-semibold text-red-200 hover:bg-red-950/60">
                  Clear Politics
                </button>
              ) : null}
            </div>
          </CommandPanel>
        ) : null}
        <CommandPanel className="mt-5 max-h-[70vh] overflow-y-auto p-4">
          <div className="space-y-3">
            {messages.map((message) => (
              <article key={message.id} className="rounded border border-zinc-700 bg-zinc-950 p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    {message.nations ? <span className="h-3 w-3 rounded-full" style={{ backgroundColor: message.nations.color }} /> : null}
                    {message.profiles?.display_name ?? message.nations?.name ?? "System"} - {new Date(message.created_at).toLocaleString()}
                  </div>
                  {isAdmin ? (
                    <button onClick={() => void deleteMessage(message.id)} className="rounded border border-zinc-700 p-1 text-zinc-400 hover:border-red-500 hover:text-red-200" title="Delete post">
                      <Trash2 size={14} />
                    </button>
                  ) : null}
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words leading-7 text-zinc-100">{message.body}</p>
              </article>
            ))}
            {!messages.length ? <p className="text-sm text-zinc-400">No messages yet.</p> : null}
          </div>
        </CommandPanel>
      </main>
    </CommandShell>
  );
}
