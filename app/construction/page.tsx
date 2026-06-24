import Link from "next/link";
import { ArrowRight, Factory } from "lucide-react";
import { CommandPanel, CommandShell, SectionHeader } from "@/components/command";
import { CAPITAL_CONSTRUCTION_COST, CAPITAL_UPGRADE_COSTS } from "@/lib/capital";

export default function ConstructionPage() {
  return (
    <CommandShell>
      <main className="mx-auto max-w-5xl">
        <SectionHeader eyebrow="field engineering" title="Construction" />
        <CommandPanel className="mt-5 p-6">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded border border-amber-400/50 bg-amber-950/40 text-amber-200">
                  <Factory size={22} />
                </span>
                <div>
                  <h2 className="text-xl font-black text-zinc-100">Build from the map</h2>
                  <p className="mt-1 text-sm leading-6 text-zinc-400">
                    Select one of your owned regions on the strategic map, then use the Construction Palette in the tile panel.
                  </p>
                </div>
              </div>
              <p className="mt-4 text-sm leading-6 text-zinc-300">
                This keeps warehouses, cities, fortifications, and artillery placements tied to the exact region that will house them.
              </p>
              <div className="mt-4 rounded border border-amber-500/40 bg-amber-950/20 p-3 text-sm text-amber-100">
                <p className="font-black uppercase tracking-wide">Capital construction</p>
                <p className="mt-1">Cost: {CAPITAL_CONSTRUCTION_COST.bp} BP / {CAPITAL_CONSTRUCTION_COST.rp} RP / {CAPITAL_CONSTRUCTION_COST.gold} G.</p>
                <div className="mt-2 grid gap-1 text-xs text-zinc-300">
                  <p>Level II upgrade: {CAPITAL_UPGRADE_COSTS[2].bp} BP / {CAPITAL_UPGRADE_COSTS[2].rp} RP / {CAPITAL_UPGRADE_COSTS[2].gold} G</p>
                  <p>Level III upgrade: {CAPITAL_UPGRADE_COSTS[3].bp} BP / {CAPITAL_UPGRADE_COSTS[3].rp} RP / {CAPITAL_UPGRADE_COSTS[3].gold} G / {CAPITAL_UPGRADE_COSTS[3].fuel} F / {CAPITAL_UPGRADE_COSTS[3].tungsten} W</p>
                  <p>Level IV upgrade: {CAPITAL_UPGRADE_COSTS[4].bp} BP / {CAPITAL_UPGRADE_COSTS[4].rp} RP / {CAPITAL_UPGRADE_COSTS[4].gold} G / {CAPITAL_UPGRADE_COSTS[4].fuel} F / {CAPITAL_UPGRADE_COSTS[4].tungsten} W</p>
                </div>
                <p className="mt-1 text-xs text-zinc-300">Each player can build only one Capital. Once built, Admin assigns that faction&apos;s Ideology Bonus in Private Stats.</p>
              </div>
            </div>
            <Link
              href="/map"
              className="inline-flex items-center justify-center gap-2 rounded border border-emerald-400/70 bg-emerald-500 px-5 py-3 font-black text-black hover:bg-emerald-300"
            >
              Open map construction <ArrowRight size={18} />
            </Link>
          </div>
        </CommandPanel>
      </main>
    </CommandShell>
  );
}
