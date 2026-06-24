"use client";

import { useRef, useState } from "react";
import { Download, Save, Upload } from "lucide-react";
import { CommandPanel, TacticalButton } from "@/components/command";

type Feedback = {
  tone: "ok" | "error" | "info";
  text: string;
};

async function responseMessage(response: Response, fallback: string) {
  const text = await response.text();
  if (!text) return fallback;
  try {
    const parsed = JSON.parse(text) as { error?: string; message?: string };
    return parsed.error ?? parsed.message ?? fallback;
  } catch {
    return text;
  }
}

export function AdminRtsDataControls() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busyAction, setBusyAction] = useState<"save" | "download" | "upload" | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const showFeedback = (tone: Feedback["tone"], text: string) => setFeedback({ tone, text });

  async function saveData() {
    setBusyAction("save");
    setFeedback(null);
    try {
      const response = await fetch("/api/admin/rts-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save" })
      });
      if (!response.ok) throw new Error(await responseMessage(response, "RTS data save failed."));
      showFeedback("ok", "RTS data saved.");
    } catch (error) {
      showFeedback("error", error instanceof Error ? error.message : "RTS data save failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function downloadData() {
    setBusyAction("download");
    setFeedback(null);
    try {
      const response = await fetch("/api/admin/rts-data", { method: "GET", cache: "no-store" });
      if (!response.ok) throw new Error(await responseMessage(response, "RTS data download failed."));
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `rts-command-save-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showFeedback("ok", "RTS data downloaded.");
    } catch (error) {
      showFeedback("error", error instanceof Error ? error.message : "RTS data download failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function uploadData(file: File | null) {
    if (!file) return;
    if (!window.confirm("This will overwrite the current RTS data. Continue?")) {
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setBusyAction("upload");
    setFeedback(null);
    try {
      const backup = JSON.parse(await file.text()) as unknown;
      const response = await fetch("/api/admin/rts-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "import", backup })
      });
      if (!response.ok) throw new Error(await responseMessage(response, "RTS data restore failed."));
      showFeedback("ok", "RTS data restored.");
      window.dispatchEvent(new CustomEvent("rts-data-restored"));
      window.setTimeout(() => window.location.reload(), 500);
    } catch (error) {
      showFeedback("error", error instanceof Error ? error.message : "RTS data restore failed.");
    } finally {
      setBusyAction(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <CommandPanel className="mt-6 p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.22em] text-amber-400">RTS data backup</p>
          <h2 className="mt-1 text-xl font-black text-zinc-100">Command Center Save System</h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">
            Save the full game state to persistent storage, download a complete JSON backup, or restore from a previous backup.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <TacticalButton onClick={saveData} busy={busyAction === "save"} disabled={!!busyAction}>
            <Save size={16} />
            Save RTS Data
          </TacticalButton>
          <TacticalButton variant="amber" onClick={downloadData} busy={busyAction === "download"} disabled={!!busyAction}>
            <Download size={16} />
            Download RTS Data
          </TacticalButton>
          <TacticalButton variant="ghost" onClick={() => inputRef.current?.click()} busy={busyAction === "upload"} disabled={!!busyAction}>
            <Upload size={16} />
            Upload RTS Data
          </TacticalButton>
          <input
            ref={inputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => void uploadData(event.target.files?.[0] ?? null)}
          />
        </div>
      </div>
      {feedback ? (
        <p className={`mt-4 rounded border px-3 py-2 text-sm font-bold ${
          feedback.tone === "ok"
            ? "border-emerald-500/50 bg-emerald-950/50 text-emerald-200"
            : feedback.tone === "error"
              ? "border-red-500/60 bg-red-950/50 text-red-200"
              : "border-zinc-600 bg-zinc-900 text-zinc-200"
        }`}>
          {feedback.text}
        </p>
      ) : null}
    </CommandPanel>
  );
}
