import Link from "next/link";
import { CommandPanel, CommandShell, SectionHeader, StatusBadge } from "@/components/command";

export function PlaceholderPage({ title, body }: { title: string; body: string }) {
  return (
    <CommandShell>
      <CommandPanel className="mx-auto max-w-3xl p-6">
        <SectionHeader eyebrow="stabilized route" title={title}>
          <StatusBadge tone="warn">Under repair</StatusBadge>
        </SectionHeader>
        <p className="mt-5 leading-7 text-zinc-300">{body}</p>
        <Link href="/admin" className="mt-6 inline-block rounded border border-emerald-400/60 bg-emerald-500 px-4 py-2 font-semibold text-black">
          Back to dashboard
        </Link>
      </CommandPanel>
    </CommandShell>
  );
}
