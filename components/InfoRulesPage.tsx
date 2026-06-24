"use client";

import { useEffect, useMemo, useState } from "react";
import { BookOpen, Eye, Plus, Save, Trash2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { CommandPanel, CommandShell, SectionHeader, StatusBadge, TacticalButton } from "@/components/command";

type DocSection = {
  id: string;
  title: string;
  body: string;
  updated_at: string;
};

const defaults: Record<"info" | "rules", DocSection[]> = {
  info: [
    {
      id: "welcome",
      title: "Command Bulletin",
      body: "Use this page for RTS announcements, joining information, map notes, and faction briefings.",
      updated_at: new Date().toISOString()
    }
  ],
  rules: [
    {
      id: "core-rules",
      title: "Core Rules",
      body: "Add RTS rules here. Use headings, bullet points, and short command notes for easy reading.",
      updated_at: new Date().toISOString()
    }
  ]
};

function renderMarkdown(text: string) {
  const blocks = text.split(/\n{2,}/);
  return blocks.map((block, index) => {
    const trimmed = block.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("### ")) return <h4 key={index} className="mt-4 text-lg font-black text-amber-200">{trimmed.slice(4)}</h4>;
    if (trimmed.startsWith("## ")) return <h3 key={index} className="mt-4 text-xl font-black text-emerald-200">{trimmed.slice(3)}</h3>;
    if (trimmed.startsWith("# ")) return <h2 key={index} className="mt-4 text-2xl font-black text-zinc-100">{trimmed.slice(2)}</h2>;
    if (trimmed.split("\n").every((line) => line.trim().startsWith("- "))) {
      return (
        <ul key={index} className="mt-3 list-disc space-y-1 pl-5 text-zinc-300">
          {trimmed.split("\n").map((line) => <li key={line}>{line.trim().slice(2)}</li>)}
        </ul>
      );
    }
    return <p key={index} className="mt-3 whitespace-pre-wrap leading-7 text-zinc-300">{trimmed}</p>;
  });
}

export function InfoRulesPage({ kind }: { kind: "info" | "rules" }) {
  const { profile } = useAuth();
  const [sections, setSections] = useState<DocSection[]>(defaults[kind]);
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const isAdmin = profile?.role === "admin";
  const storageKey = `rts_${kind}_sections`;
  const title = kind === "info" ? "Info" : "Rules";

  useEffect(() => {
    const stored = window.localStorage.getItem(storageKey);
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) setSections(parsed);
      } catch {
        setSections(defaults[kind]);
      }
    }
  }, [kind, storageKey]);

  const lastEdited = useMemo(() => {
    return sections
      .map((section) => section.updated_at)
      .sort()
      .at(-1);
  }, [sections]);

  function save(nextSections = sections) {
    const stamped = nextSections.map((section) => ({ ...section, updated_at: new Date().toISOString() }));
    setSections(stamped);
    window.localStorage.setItem(storageKey, JSON.stringify(stamped));
    setEditing(false);
  }

  function addSection() {
    setSections((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        title: kind === "info" ? "New Bulletin" : "New Rule Section",
        body: "Write markdown here.",
        updated_at: new Date().toISOString()
      }
    ]);
    setEditing(true);
  }

  function moveSection(index: number, direction: -1 | 1) {
    setSections((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const copy = [...current];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  }

  return (
    <CommandShell>
      <main className="mx-auto grid max-w-7xl gap-5 lg:grid-cols-[280px_1fr]">
        <CommandPanel className="p-5">
          <SectionHeader eyebrow="public channel" title={title}>
            <StatusBadge tone={isAdmin ? "ok" : "neutral"}>{isAdmin ? "admin edit" : "read only"}</StatusBadge>
          </SectionHeader>
          <p className="mt-4 text-sm leading-6 text-zinc-400">
            {kind === "info"
              ? "General announcements, joining notes, map information, and faction briefings."
              : "RTS rules, procedures, economy rules, combat references, and session guidance."}
          </p>
          {lastEdited ? <p className="mt-3 text-xs text-zinc-500">Last edited: {new Date(lastEdited).toLocaleString()}</p> : null}
          {kind === "rules" ? (
            <div className="mt-5 rounded border border-zinc-700 bg-zinc-950 p-3">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-300">Contents</p>
              <ol className="mt-2 space-y-1 text-sm text-zinc-300">
                {sections.map((section, index) => <li key={section.id}>{index + 1}. {section.title}</li>)}
              </ol>
            </div>
          ) : null}
          {isAdmin ? (
            <div className="mt-5 grid gap-2">
              <TacticalButton type="button" onClick={() => setEditing(!editing)} variant="amber">
                <BookOpen size={16} /> {editing ? "Close Editor" : "Edit"}
              </TacticalButton>
              <TacticalButton type="button" onClick={addSection} variant="ghost">
                <Plus size={16} /> Add Section
              </TacticalButton>
              <TacticalButton type="button" onClick={() => setPreview(!preview)} variant="ghost">
                <Eye size={16} /> {preview ? "Hide Preview" : "Preview"}
              </TacticalButton>
            </div>
          ) : null}
        </CommandPanel>

        <div className="space-y-4">
          {sections.map((section, index) => (
            <CommandPanel key={section.id} className="p-5">
              {editing && isAdmin ? (
                <div className="space-y-3">
                  <input
                    value={section.title}
                    onChange={(event) => setSections((current) => current.map((item) => item.id === section.id ? { ...item, title: event.target.value } : item))}
                    className="w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-lg font-black text-zinc-100"
                  />
                  <textarea
                    value={section.body}
                    onChange={(event) => setSections((current) => current.map((item) => item.id === section.id ? { ...item, body: event.target.value } : item))}
                    className="h-52 w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100"
                  />
                  <div className="flex flex-wrap gap-2">
                    <TacticalButton type="button" onClick={() => save()}><Save size={16} /> Save</TacticalButton>
                    <TacticalButton type="button" variant="ghost" onClick={() => moveSection(index, -1)}>Move Up</TacticalButton>
                    <TacticalButton type="button" variant="ghost" onClick={() => moveSection(index, 1)}>Move Down</TacticalButton>
                    <TacticalButton type="button" variant="danger" onClick={() => setSections((current) => current.filter((item) => item.id !== section.id))}><Trash2 size={16} /> Delete</TacticalButton>
                  </div>
                </div>
              ) : (
                <article>
                  <h2 className="text-2xl font-black text-zinc-100">{section.title}</h2>
                  <div className="mt-4 border-t border-zinc-800 pt-2">{renderMarkdown(section.body)}</div>
                </article>
              )}
              {preview && editing ? (
                <div className="mt-5 rounded border border-emerald-500/30 bg-black/30 p-4">
                  <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-300">Preview</p>
                  <h2 className="mt-3 text-2xl font-black text-zinc-100">{section.title}</h2>
                  {renderMarkdown(section.body)}
                </div>
              ) : null}
            </CommandPanel>
          ))}
        </div>
      </main>
    </CommandShell>
  );
}
