import Link from "next/link";
import { BarChart3, Flag, FlaskConical, Hammer, ListChecks, Swords, ClipboardPaste, ScanSearch, Link2 } from "lucide-react";
import { AdminRtsDataControls } from "@/components/AdminRtsDataControls";
import { CommandPanel, CommandShell, SectionHeader } from "@/components/command";

const cards = [
  { href: "/admin/nations", title: "Nations", body: "Create and edit nations, colors, ownership accounts.", icon: Flag },
  { href: "/admin/stats", title: "Private stats", body: "Edit BP, RP, gold, fuel, morale, rare resources, vehicle inventory, and private JSON.", icon: BarChart3 },
  { href: "/admin/import-stats", title: "Import stats", body: "Paste, upload, preview, confirm, and audit private nation stats.", icon: ClipboardPaste },
  { href: "/admin/reference-extraction", title: "Extraction review", body: "Compare original tech images against extracted editable cards.", icon: ScanSearch },
  { href: "/admin/battles", title: "Battles", body: "Resolve active battles, pick winners, and post global events.", icon: Swords },
  { href: "/admin/puppets", title: "Puppets", body: "Assign puppeteer access and puppet-state notes.", icon: Link2 },
  { href: "/tech", title: "Tech tree", body: "Review, edit, and research database-backed unlock cards.", icon: FlaskConical },
  { href: "/tank-building", title: "Tank production", body: "Produce registered models or request a new model registration.", icon: Hammer },
  { href: "/approval-queue", title: "Pavel queue", body: "Review only the requests that still require admin verification.", icon: ListChecks }
];

export default function AdminPage() {
  return (
    <CommandShell>
    <main className="mx-auto max-w-7xl">
      <SectionHeader eyebrow="pavel console" title="Admin dashboard" />
      <AdminRtsDataControls />
      <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Link key={card.href} href={card.href}>
            <CommandPanel className="h-full p-5 transition hover:border-amber-400/70 hover:shadow-[0_0_25px_rgba(245,158,11,0.18)]">
              <Icon className="text-amber-400" size={26} />
              <h2 className="mt-4 text-lg font-bold">{card.title}</h2>
              <p className="mt-2 text-sm leading-6 text-zinc-400">{card.body}</p>
            </CommandPanel>
            </Link>
          );
        })}
      </div>
    </main>
    </CommandShell>
  );
}
