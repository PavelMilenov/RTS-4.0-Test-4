import type { LucideIcon } from "lucide-react";

export function CommandShell({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <main className={`min-h-[calc(100vh-65px)] bg-[#070a08] bg-[radial-gradient(circle_at_top_right,rgba(245,158,11,0.16),transparent_32rem),radial-gradient(circle_at_bottom_left,rgba(16,185,129,0.08),transparent_28rem),linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[length:auto,auto,34px_34px,34px_34px] px-4 py-6 text-zinc-100 ${className}`}>
      <div className="mx-auto w-full max-w-[1680px]">
        {children}
      </div>
    </main>
  );
}

export function CommandPanel({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-md border border-[#46524b] bg-[#121715]/95 text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_0_30px_rgba(0,0,0,0.42)] backdrop-blur ${className}`}>
      {children}
    </section>
  );
}

export function TacticalButton({
  children,
  variant = "primary",
  className = "",
  busy = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "danger" | "ghost" | "amber"; busy?: boolean }) {
  const styles = {
    primary: "border-emerald-400/70 bg-emerald-500 text-black shadow-[0_0_18px_rgba(16,185,129,0.28)] hover:bg-emerald-300",
    danger: "border-red-400/80 bg-red-700 text-white shadow-[0_0_18px_rgba(220,38,38,0.28)] hover:bg-red-600",
    ghost: "border-[#46524b] bg-[#0a0f0c] text-zinc-200 hover:border-emerald-400/70 hover:bg-[#101814] hover:text-emerald-200",
    amber: "border-amber-400/80 bg-amber-500 text-black shadow-[0_0_18px_rgba(245,158,11,0.28)] hover:bg-amber-300"
  };
  return (
    <button
      {...props}
      disabled={props.disabled || busy}
      className={`inline-flex items-center justify-center gap-2 rounded border px-4 py-2 text-sm font-black uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
    >
      {busy ? <LoadingSpinner className="h-4 w-4" /> : null}
      {children}
    </button>
  );
}

export function LoadingSpinner({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <span
      aria-label="Loading"
      className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`}
    />
  );
}

export function Tooltip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="group relative inline-flex" title={label}>
      {children}
      <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 hidden w-max max-w-xs -translate-x-1/2 rounded border border-zinc-700 bg-black px-2 py-1 text-xs font-semibold normal-case tracking-normal text-zinc-100 shadow-xl group-hover:block">
        {label}
      </span>
    </span>
  );
}

export function StatCard({ label, value, icon: Icon }: { label: string; value: React.ReactNode; icon: LucideIcon }) {
  return (
    <CommandPanel className="p-4">
      <Icon className="text-amber-400" size={22} />
      <p className="mt-3 text-xs uppercase tracking-[0.2em] text-zinc-400">{label}</p>
      <p className="mt-1 text-2xl font-black text-zinc-100">{value}</p>
    </CommandPanel>
  );
}

export function StatusBadge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "ok" | "warn" | "danger" }) {
  const styles = {
    neutral: "border-zinc-600 bg-zinc-900 text-zinc-200",
    ok: "border-emerald-500/60 bg-emerald-950 text-emerald-300",
    warn: "border-amber-500/60 bg-amber-950 text-amber-300",
    danger: "border-red-500/60 bg-red-950 text-red-300"
  };
  return <span className={`rounded border px-2 py-1 text-xs font-black uppercase tracking-wide ${styles[tone]}`}>{children}</span>;
}

export function IconBadge({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 rounded border border-[#46524b] bg-[#0a0f0c] px-2 py-1 text-xs text-zinc-200">
      <Icon size={14} className="text-emerald-400" />
      {label}
    </span>
  );
}

export function SectionHeader({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#46524b]/80 pb-4">
      <div>
        {eyebrow ? <p className="text-xs font-black uppercase tracking-[0.25em] text-amber-400">{eyebrow}</p> : null}
        <h1 className="mt-1 text-3xl font-black tracking-wide text-zinc-100 drop-shadow-[0_0_14px_rgba(245,158,11,0.12)]">{title}</h1>
      </div>
      {children}
    </div>
  );
}

export function UnderRepairPanel({ title = "Under repair", children }: { title?: string; children?: React.ReactNode }) {
  return (
    <CommandPanel className="border-amber-500/50 p-5">
      <p className="text-xs font-black uppercase tracking-[0.25em] text-amber-300">systems hold</p>
      <h2 className="mt-1 text-xl font-black text-zinc-100">{title}</h2>
      <p className="mt-2 text-sm leading-6 text-amber-100">
        {children ?? "This panel is temporarily disabled so the command UI stays stable while repairs continue."}
      </p>
    </CommandPanel>
  );
}
