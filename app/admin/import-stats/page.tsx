"use client";

import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import { Upload, ClipboardPaste, CheckCircle2 } from "lucide-react";
import type { Nation } from "@/lib/types";
import { useAuth } from "@/components/AuthProvider";
import { CommandPanel, CommandShell, SectionHeader, TacticalButton, StatusBadge } from "@/components/command";
import { parseRtsStats } from "@/lib/stats-format";

const fields = [
  "bp",
  "rp",
  "gold",
  "fuel",
  "tungsten",
  "uranium",
  "currency",
  "morale",
  "tile_count",
  "cities",
  "capitals",
  "warehouses",
  "fortifications",
  "researched_tech",
  "vehicle_inventory",
  "unit_inventory",
  "hidden_artillery",
  "hidden_superweapons",
  "admin_private_notes"
];

function parseRaw(raw: string) {
  const parsed = parseRtsStats(raw);
  return {
    values: parsed.values,
    warnings: parsed.warnings.filter((warning) => !fields.some((field) => warning.toLowerCase().includes(field)))
  };
}

export default function ImportStatsPage() {
  const { token, loading } = useAuth();
  const [nations, setNations] = useState<Nation[]>([]);
  const [nationId, setNationId] = useState("");
  const [raw, setRaw] = useState("fuel: 25\nbp: 10\nrp: 8\ngold: 5\ntungsten: 0\nuranium: 0\nmorale: 0\nvehicle_inventory: light tanks 12");
  const [manual, setManual] = useState({ fuel: 0, bp: 0, rp: 0, gold: 0, tungsten: 0, uranium: 0, currency: 0, morale: 0 });
  const [audit, setAudit] = useState<Array<Record<string, unknown>>>([]);
  const [message, setMessage] = useState("");
  const [exportText, setExportText] = useState("");

  async function load() {
    if (loading) return;
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    const [nationPayload, auditPayload] = await Promise.all([
      fetch("/api/nations", { headers }).then((res) => res.json()),
      fetch("/api/stats/import", { headers }).then((res) => res.json())
    ]);
    setNations(Array.isArray(nationPayload) ? nationPayload : []);
    setAudit(Array.isArray(auditPayload) ? auditPayload : []);
  }

  useEffect(() => {
    void load();
  }, [loading, token]);

  const preview = useMemo(() => {
    const parsed = parseRaw(raw);
    return {
      values: { ...parsed.values, ...manual },
      warnings: parsed.warnings
    };
  }, [raw, manual]);

  async function uploadFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setRaw(await file.text());
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/stats/import", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ nation_id: nationId, values: preview.values, warnings: preview.warnings })
    });
    const payload = await response.json();
    setMessage(response.ok ? "Stats imported and audit log written." : payload.error ?? "Import failed.");
    await load();
  }

  async function exportNation() {
    if (!nationId) {
      setMessage("Select a nation to export.");
      return;
    }
    const response = await fetch(`/api/stats/import?nation_id=${encodeURIComponent(nationId)}&format=rts`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined
    });
    setExportText(await response.text());
  }

  return (
    <CommandShell>
      <div className="mx-auto max-w-7xl">
        <SectionHeader eyebrow="pavel only" title="Import Private Nation Stats" />
        <div className="mt-6 grid gap-5 xl:grid-cols-[420px_1fr]">
          <CommandPanel className="p-5">
            <form onSubmit={confirm}>
              <label className="text-xs font-black uppercase tracking-[0.2em] text-zinc-400">Nation</label>
              <select value={nationId} onChange={(e) => setNationId(e.target.value)} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" required>
                <option value="">Select nation</option>
                {nations.map((nation) => <option key={nation.id} value={nation.id}>{nation.name}</option>)}
              </select>
              <label className="mt-4 block text-xs font-black uppercase tracking-[0.2em] text-zinc-400">Paste raw text / JSON / CSV</label>
              <textarea value={raw} onChange={(e) => setRaw(e.target.value)} className="mt-2 h-44 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100" />
              <label className="mt-4 flex cursor-pointer items-center gap-2 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-300">
                <Upload size={16} className="text-amber-400" />
                Upload CSV/JSON/TXT
                <input type="file" accept=".csv,.json,.txt" onChange={uploadFile} className="hidden" />
              </label>
              <div className="mt-4 grid grid-cols-2 gap-3">
                {Object.entries(manual).map(([key, value]) => (
                  <label key={key} className="text-xs font-black uppercase tracking-wide text-zinc-400">
                    {key}
                    <input type="number" value={value} onChange={(e) => setManual({ ...manual, [key]: Number(e.target.value) })} className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100" />
                  </label>
                ))}
              </div>
              <TacticalButton className="mt-5 w-full">
                <CheckCircle2 size={17} />
                Apply Import
              </TacticalButton>
              <button type="button" onClick={exportNation} className="mt-3 w-full rounded border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm font-bold text-zinc-100 hover:border-amber-400 hover:text-amber-300">
                Export RTS Text
              </button>
            </form>
          </CommandPanel>

          <div className="space-y-5">
            <CommandPanel className="p-5">
              <SectionHeader eyebrow="preview" title="Parsed Values">
                <StatusBadge tone={preview.warnings.length ? "warn" : "ok"}>{preview.warnings.length ? "warnings" : "clean"}</StatusBadge>
              </SectionHeader>
              {message ? <p className="mt-4 rounded border border-emerald-500/40 bg-emerald-950 p-3 text-sm text-emerald-200">{message}</p> : null}
              <pre className="mt-4 max-h-80 overflow-auto rounded border border-zinc-700 bg-black p-4 text-xs text-emerald-300">{JSON.stringify(preview.values, null, 2)}</pre>
              {preview.warnings.length ? (
                <div className="mt-3 space-y-1 text-sm text-amber-300">
                  {preview.warnings.map((warning) => <p key={warning}>{warning}</p>)}
                </div>
              ) : null}
              {exportText ? (
                <textarea readOnly value={exportText} className="mt-4 h-64 w-full rounded border border-zinc-700 bg-zinc-950 p-4 font-mono text-xs text-zinc-100" />
              ) : null}
            </CommandPanel>

            <CommandPanel className="p-5">
              <SectionHeader eyebrow="audit" title="Import Log" />
              <div className="mt-4 space-y-3">
                {audit.map((entry) => (
                  <article key={String(entry.id)} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm">
                    <p className="font-bold text-zinc-100">Nation {String(entry.nation_id)}</p>
                    <p className="text-zinc-400">{String(entry.created_at)}</p>
                  </article>
                ))}
                {!audit.length ? <p className="text-sm text-zinc-400">No imports logged yet.</p> : null}
              </div>
            </CommandPanel>
          </div>
        </div>
      </div>
    </CommandShell>
  );
}
