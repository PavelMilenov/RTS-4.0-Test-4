import { MapBoard } from "@/components/MapBoard";
import { CommandShell, SectionHeader } from "@/components/command";

export default function MapPage() {
  return (
    <CommandShell>
      <main className="mx-auto max-w-[1920px] px-2">
        <SectionHeader eyebrow="live theater" title="Strategic Map" />
        <div className="mt-4">
          <MapBoard />
        </div>
      </main>
    </CommandShell>
  );
}
