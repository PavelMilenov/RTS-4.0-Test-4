"use client";

import { useEffect, useState } from "react";
import { Fuel, Factory, Users, WalletCards } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import type { Nation, Profile, Unit } from "@/lib/types";
import { CommandPanel, CommandShell, SectionHeader, StatCard, StatusBadge } from "@/components/command";
import { formatNumber } from "@/lib/format";

type DashboardData = {
  profile: Profile;
  nation: Nation | null;
  stats: {
    fuel: number;
    manpower: number;
    industry: number;
    money: number;
    imported?: boolean;
    bp?: number;
    rp?: number;
    gold?: number;
    morale?: number;
    updated_at?: string;
    raw_private_json?: Record<string, unknown>;
    [key: string]: unknown;
  } | null;
  projected_income?: {
    bp: number;
    rp: number;
    gold: number;
    fuel: number;
    currency: number;
    tungsten: number;
    uranium: number;
  };
  capital?: {
    name: string;
    level: number;
    nation: string;
    tile: string;
    tile_id: string;
  } | null;
  units: (Unit & { tiles?: { label: string } | null })[];
  puppetStats?: Array<{ nation: Nation | null; stats: Record<string, unknown> | null }>;
};

export default function DashboardPage() {
  const { token, loading } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (loading) return;
    async function load() {
      setIsLoading(true);
      setError("");
      try {
        const response = await fetch("/api/me", {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "Could not load dashboard.");
        setData({ ...payload, units: Array.isArray(payload.units) ? payload.units : [] });
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Could not load dashboard.");
      } finally {
        setIsLoading(false);
      }
    }
    void load();
  }, [loading, token]);

  const stats = data?.stats;
  const report = { ...(stats?.raw_private_json ?? {}), ...(stats ?? {}) } as Record<string, unknown>;
  const playerIdeology = String(report.ideology ?? "Unassigned");
  const statCards = [
    { label: "Fuel", value: formatNumber(stats?.fuel ?? 0), icon: Fuel },
    { label: "Morale", value: formatNumber(report.morale ?? stats?.morale ?? 0), icon: Users },
    { label: "Industry", value: formatNumber(stats?.industry ?? 0), icon: Factory },
    { label: "Currency", value: formatNumber(report.currency ?? stats?.money ?? 0), icon: WalletCards }
  ];

  function showValue(key: string, fallback = "None") {
    const value = report[key];
    if (Array.isArray(value)) return value.length ? value.join(", ") : fallback;
    if (value && typeof value === "object") return JSON.stringify(value);
    if (typeof value === "number") return formatNumber(value);
    return value === undefined || value === "" ? fallback : String(value);
  }

  function inventoryEntries(source: Record<string, unknown>) {
    const inventory = (source.tank_models ?? source.vehicle_inventory ?? source.military_lineup ?? {}) as Record<string, unknown>;
    return Object.entries(inventory).map(([name, value]) => {
      if (typeof value === "number") return { name, count: value, details: "", description: "" };
      if (value && typeof value === "object") {
        const row = value as Record<string, unknown>;
        return {
          name,
          count: Number(row.count ?? row.amount ?? row.quantity ?? 0),
          description: String(row.vehicle_class_description ?? row.class_description ?? ""),
          details: [`class ${row.class ?? row.vehicle_class ?? row.fuel_class ?? "unknown"}`, `speed ${row.speed_kph ?? row.speed ?? "?"}`, `fuel ${row.fuel_per_second ?? row.fuel_burn ?? "?"}/s`].join(" / ")
        };
      }
      return { name, count: String(value), details: "", description: "" };
    });
  }

  const vehicleRows = inventoryEntries(report);

  return (
    <CommandShell>
    <main className="mx-auto max-w-7xl">
      <SectionHeader eyebrow="nation command" title={data?.nation?.name ?? "Nation dashboard"}>
        {stats?.imported ? <StatusBadge tone="ok">stats imported</StatusBadge> : <StatusBadge tone="warn">no stats import</StatusBadge>}
      </SectionHeader>
      {data?.nation ? <p className="mt-3 rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-bold text-zinc-200">Ideology: <span className="text-amber-200">{playerIdeology}</span></p> : null}

      {isLoading ? <p className="mt-6 rounded border border-zinc-700 bg-zinc-950 p-4 text-sm text-zinc-200">Loading nation data...</p> : null}
      {error ? <p className="mt-6 rounded border border-red-500/70 bg-red-950 p-4 text-sm text-red-100">{error}</p> : null}
      {!isLoading && !error && !data?.nation ? (
        <p className="mt-6 rounded border border-amber-500/70 bg-amber-950 p-4 text-sm text-amber-100">
          No nation is assigned to this account yet.
        </p>
      ) : null}

      {data?.nation ? (
        <>
          {!stats?.imported ? (
            <CommandPanel className="mt-6 border-amber-500/50 p-4 text-sm text-amber-200">
              No stats imported yet. Pavel must import this nation&apos;s private stats before full economy data is available.
            </CommandPanel>
          ) : null}
          <section className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {statCards.map((card) => {
              return <StatCard key={card.label} label={card.label} value={card.value} icon={card.icon} />;
            })}
          </section>

          <CommandPanel className="mt-6 p-5">
            <SectionHeader eyebrow="command report" title="Nation Stat Report" />
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
              <section className="rounded border border-zinc-700 bg-zinc-950 p-4">
                <h3 className="font-black uppercase tracking-wide text-amber-300">Resources</h3>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-sm text-zinc-300">
                  {["rp", "bp", "gold", "fuel", "tungsten", "uranium", "morale", "tile_count"].map((key) => (
                    <div key={key} className="rounded border border-zinc-800 bg-black/30 p-2">
                      <dt className="text-xs uppercase text-zinc-400">{key.replaceAll("_", " ")}</dt>
                      <dd className="font-bold text-zinc-100">{showValue(key, "0")}</dd>
                    </div>
                  ))}
                </dl>
              </section>
              <section className="rounded border border-zinc-700 bg-zinc-950 p-4">
                <h3 className="font-black uppercase tracking-wide text-emerald-300">Production</h3>
                <div className="mt-3 space-y-2 text-sm text-zinc-300">
                  <p><b>Capital:</b> {data.capital?.name ?? showValue("capital")}</p>
                  <p><b>Capital level:</b> {data.capital?.level ?? showValue("capital_level", "0")}</p>
                  <p><b>Capital nation:</b> {data.capital?.nation ?? data.nation.name}</p>
                  <p><b>Capital tile:</b> {data.capital?.tile ?? showValue("capital_tile")}</p>
                  <p><b>Cities:</b> {showValue("cities", "0")}</p>
                  <p><b>Warehouses:</b> {showValue("warehouses", "0")}</p>
                  <p><b>Fortifications:</b> {showValue("fortifications", "0")}</p>
                  <p><b>Structures:</b> {showValue("production_structures")}</p>
                </div>
              </section>
              <section className="rounded border border-zinc-700 bg-zinc-950 p-4">
                <h3 className="font-black uppercase tracking-wide text-red-300">Diplomacy</h3>
                <div className="mt-3 space-y-2 text-sm text-zinc-300">
                  <p><b>Ideology:</b> {showValue("ideology")}</p>
                  <p><b>Ideology bonus:</b> {showValue("ideology_bonus")}</p>
                  <p><b>Allies:</b> {showValue("allies")}</p>
                  <p><b>Enemies:</b> {showValue("enemies")}</p>
                  <p><b>Licences:</b> {showValue("licences")}</p>
                </div>
              </section>
            </div>
          </CommandPanel>

          <CommandPanel className="mt-6 p-5">
            <SectionHeader eyebrow="session economy" title="Projected Income Next Session" />
            <div className="mt-4 grid gap-2 sm:grid-cols-4">
              {Object.entries(data.projected_income ?? {}).map(([key, value]) => (
                <div key={key} className="rounded border border-zinc-800 bg-zinc-950 px-3 py-2">
                  <p className="text-[11px] uppercase tracking-[0.18em] text-zinc-500">{key}</p>
                  <p className="text-lg font-black text-emerald-200">+{formatNumber(value)}</p>
                </div>
              ))}
            </div>
          </CommandPanel>

          <CommandPanel className="mt-6 p-5">
            <h2 className="text-lg font-bold">Your units</h2>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {data.units.map((unit) => (
                <div key={unit.id} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm">
                  <p className="font-semibold">{unit.kind}</p>
                  <p className="text-zinc-400">Tile: {unit.tiles?.label ?? "Unknown"}</p>
                  <p className="text-zinc-400">Strength {unit.strength}</p>
                  {unit.immobile ? <p className="font-semibold text-red-300">Immobile in battle</p> : null}
                </div>
              ))}
              {!data.units.length ? <p className="text-sm text-zinc-400">No units assigned yet.</p> : null}
            </div>
          </CommandPanel>
          <CommandPanel className="mt-6 p-5">
            <SectionHeader eyebrow="vehicle statistics" title="Vehicle Inventory" />
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {vehicleRows.map((vehicle) => (
                <div key={vehicle.name} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm">
                  <p className="font-black text-zinc-100">{vehicle.name}</p>
                  {vehicle.description ? <p className="mt-1 whitespace-pre-line text-xs leading-5 text-zinc-500">{vehicle.description}</p> : null}
                  <p className="mt-1 text-amber-200">Available: {String(vehicle.count)}</p>
                  {vehicle.details ? <p className="mt-1 text-xs text-zinc-400">{vehicle.details}</p> : null}
                </div>
              ))}
              {!vehicleRows.length ? <p className="text-sm text-zinc-400">No vehicle inventory imported yet.</p> : null}
            </div>
          </CommandPanel>
          {data.puppetStats?.length ? (
            <CommandPanel className="mt-6 p-5">
              <SectionHeader eyebrow="puppet access" title="Puppet Nation Stats" />
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {data.puppetStats.map((row) => (
                  <div key={row.nation?.id ?? "puppet"} className="rounded border border-zinc-700 bg-zinc-950 p-3 text-sm text-zinc-300">
                    <p className="font-black text-amber-300">{row.nation?.name ?? "Puppet nation"}</p>
                    <p className="mt-2">BP {formatNumber(row.stats?.bp ?? 0)} / RP {formatNumber(row.stats?.rp ?? 0)} / Gold {formatNumber(row.stats?.gold ?? 0)} / Fuel {formatNumber(row.stats?.fuel ?? 0)} / Morale {formatNumber(row.stats?.morale ?? 0)}</p>
                    <div className="mt-3 rounded border border-zinc-800 bg-black/30 p-2">
                      <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-500">Puppet vehicles</p>
                      <div className="mt-2 space-y-1">
                        {inventoryEntries({ ...((row.stats?.raw_private_json as Record<string, unknown> | undefined) ?? {}), ...(row.stats ?? {}) }).map((vehicle) => (
                          <div key={vehicle.name} className="text-xs text-zinc-300">
                            <p><b>{vehicle.name}</b>: {String(vehicle.count)} {vehicle.details ? `(${vehicle.details})` : ""}</p>
                            {vehicle.description ? <p className="whitespace-pre-line text-[11px] leading-4 text-zinc-500">{vehicle.description}</p> : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CommandPanel>
          ) : null}
        </>
      ) : null}
    </main>
    </CommandShell>
  );
}
