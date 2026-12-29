/**
 * Shared admin building blocks — white + red (#D92D20), matching
 * the homepage. One short line per block; no explanation walls.
 */

export const adminCardCls =
  "bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 shadow-[0_10px_30px_-18px_rgba(17,24,39,0.25)]";
export const adminInputCls =
  "w-full px-3.5 py-2.5 rounded-xl bg-white border-2 border-[#e5e7eb] text-[#111827] placeholder:text-[#9ca3af] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none text-[0.92rem] transition";
export const adminPrimaryBtnCls =
  "type-label text-[0.86rem] px-5 py-2.5 rounded-full bg-[#D92D20] text-white shadow-[0_10px_24px_-12px_rgba(217,45,32,0.8)] hover:bg-[#B42318] active:scale-[0.98] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition";
export const adminGhostBtnCls =
  "type-label text-[0.86rem] px-5 py-2.5 rounded-full border border-[#e5e7eb] bg-white text-[#111827] hover:border-[#D92D20]/50 hover:text-[#D92D20] active:scale-[0.98] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition";

export function Notice({ tone, children }: { tone: "ok" | "warn" | "error"; children: React.ReactNode }) {
  const tones = {
    ok: "bg-[#15803d]/10 border-[#15803d]/40 text-[#166534]",
    warn: "bg-[#E8A13A]/10 border-[#E8A13A]/50 text-[#7A5510]",
    error: "bg-[#FDECEC] border-[#E5484D]/50 text-[#C62F35]",
  };
  const dots = { ok: "bg-[#15803d]", warn: "bg-[#E8A13A]", error: "bg-[#D92D20]" };
  return (
    <p role={tone === "error" ? "alert" : undefined} className={`flex items-start gap-2.5 text-[0.87rem] rounded-xl px-4 py-3 border ${tones[tone]}`}>
      <span aria-hidden="true" className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${dots[tone]}`} />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

export function StatCard({
  label, children, sub, accent = "#D92D20",
}: {
  label: string; children: React.ReactNode; sub?: string; accent?: string;
}) {
  return (
    <div className="bg-white border border-[#e5e7eb] rounded-2xl p-4 sm:p-5 relative overflow-hidden shadow-[0_10px_30px_-18px_rgba(17,24,39,0.25)]">
      <span className="absolute left-0 top-0 bottom-0 w-1" style={{ background: accent }} />
      <p className="type-mono text-[0.66rem] text-[#6b7280] uppercase tracking-[0.1em] mb-1.5">{label}</p>
      <div className="type-display text-[1.3rem] sm:text-[1.45rem] leading-none text-[#111827]">{children}</div>
      {sub && <p className="text-[0.78rem] text-[#4b5563] mt-2">{sub}</p>}
    </div>
  );
}

export function FilterChips<T extends string>({
  options, value, onChange, ariaLabel,
}: {
  options: Array<{ value: T; label: string }>; value: T; onChange: (v: T) => void; ariaLabel?: string;
}) {
  return (
    <div
      className="flex gap-2 flex-nowrap overflow-x-auto pb-1 w-full max-w-full min-w-0 sm:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      role="group" aria-label={ariaLabel}
    >
      {options.map((o) => (
        <button
          key={o.value || "all"}
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`type-mono shrink-0 text-[0.74rem] px-3.5 py-2 rounded-full border cursor-pointer transition active:scale-[0.97] ${
            value === o.value
              ? "bg-[#D92D20] text-white border-[#D92D20] shadow-[0_8px_20px_-10px_rgba(217,45,32,0.9)]"
              : "bg-white border-[#e5e7eb] text-[#4b5563] hover:border-[#D92D20]/50 hover:text-[#D92D20]"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const PILL_TONES: Record<string, string> = {
  mint: "bg-[#15803d]/10 text-[#166534] border-[#15803d]/40",
  // Solid green — reserved for Paid (owner order, 2026-11-27).
  green: "bg-[#15803d] text-white border-[#15803d]",
  warn: "bg-[#E8A13A]/10 text-[#7A5510] border-[#E8A13A]/50",
  red: "bg-[#FDECEC] text-[#C62F35] border-[#E5484D]/50",
  neutral: "bg-[#f9fafb] text-[#4b5563] border-[#e5e7eb]",
  indigo: "bg-[#FDECEC] text-[#D92D20] border-[#D92D20]/30",
};

export function Pill({ tone = "neutral", children }: { tone?: keyof typeof PILL_TONES; children: React.ReactNode }) {
  return (
    <span className={`type-mono inline-flex items-center gap-1.5 text-[0.66rem] px-2 py-1 rounded-full border whitespace-nowrap ${PILL_TONES[tone]}`}>
      {children}
    </span>
  );
}

export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div>
      <span aria-hidden="true" className="block h-1 w-10 rounded-full bg-[#D92D20] mb-3" />
      <h1 className="type-display text-[1.65rem] sm:text-[1.85rem] leading-tight text-[#111827]">{title}</h1>
      {children && <p className="text-[0.9rem] text-[#4b5563] mt-1 max-w-[68ch]">{children}</p>}
    </div>
  );
}

export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="grid gap-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="animate-pulse rounded-2xl border border-[#e5e7eb] bg-white p-4 sm:p-5">
          <div className="h-3.5 w-1/3 rounded bg-[#f3f4f6]" />
          <div className="mt-3 h-3 w-2/3 rounded bg-[#f3f4f6]" />
        </div>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-[#d1d5db] bg-white px-5 py-9 text-center">
      <span aria-hidden="true" className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-full bg-[#FDECEC] text-[#D92D20]">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 5h16M4 12h16M4 19h10" />
        </svg>
      </span>
      <p className="type-label text-[0.98rem] text-[#111827]">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-[44ch] text-[0.86rem] text-[#4b5563]">{children}</p>}
    </div>
  );
}

export function Toggle({
  on, onClick, disabled, label,
}: {
  on: boolean; onClick: () => void; disabled?: boolean; label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`relative h-7 w-14 shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        on ? "bg-[#D92D20]" : "bg-[#d1d5db]"
      }`}
    >
      <span className={`absolute left-1 top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-7" : "translate-x-0"}`} />
    </button>
  );
}
