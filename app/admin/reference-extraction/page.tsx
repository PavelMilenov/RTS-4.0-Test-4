import Link from "next/link";
import { CommandPanel, CommandShell, SectionHeader, TacticalButton } from "@/components/command";
import { demoTechTrees, referenceImages } from "@/lib/demo";

export default function ReferenceExtractionPage() {
  return (
    <CommandShell>
      <div className="mx-auto max-w-7xl">
        <SectionHeader eyebrow="pavel review" title="Reference Extraction Review" />
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {demoTechTrees.map((tree) => (
            <CommandPanel key={tree.id} className="overflow-hidden">
              <div className="h-64 overflow-hidden border-b border-zinc-700 bg-black">
                <img src={referenceImages[tree.id]} alt={`${tree.name} reference`} className="h-full w-full object-cover object-top" />
              </div>
              <div className="p-4">
                <h2 className="text-xl font-black" style={{ color: tree.color }}>{tree.name}</h2>
                <p className="mt-2 text-sm text-zinc-400">Open the editable node tree, compare this reference image, rename unclear cards, move cards, edit prerequisites, and mark extraction reviewed.</p>
                <Link href={`/tech`}>
                  <TacticalButton className="mt-4">Review editable cards</TacticalButton>
                </Link>
              </div>
            </CommandPanel>
          ))}
        </div>
      </div>
    </CommandShell>
  );
}
