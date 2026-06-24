import Link from "next/link";
import { CommandPanel, CommandShell, SectionHeader, StatusBadge } from "@/components/command";

export function ComingSoon({ title, detail }: { title: string; detail: string }) {
  return (
    <CommandShell>
      <div className="mx-auto max-w-3xl">
        <CommandPanel className="p-6">
          <SectionHeader eyebrow="stabilized route" title={title}>
            <StatusBadge tone="warn">Under repair</StatusBadge>
          </SectionHeader>
          <p className="mt-5 leading-7 text-zinc-300">{detail}</p>
          <p className="mt-3 text-sm text-zinc-400">
            This system is intentionally hidden while the core command loop is stabilized.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link className="rounded border border-emerald-500/50 bg-emerald-950 px-4 py-2 font-bold text-emerald-200" href="/map">
              Open Map
            </Link>
            <Link className="rounded border border-zinc-700 bg-zinc-900 px-4 py-2 font-bold text-zinc-200" href="/dashboard">
              Dashboard
            </Link>
          </div>
        </CommandPanel>
      </div>
    </CommandShell>
  );
}
