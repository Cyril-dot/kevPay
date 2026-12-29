/**
 * THE MARK — kevPay
 *
 * Geometric K-slash: split diagonal arms on a red rounded square — speed/payment slash feel. `blade` is kept for
 * call-site compatibility: a light blade means the mark sits
 * on a dark/red surface, so the square flips to white with a
 * red K to stay readable.
 */

const DEFAULT_BLADE = "#D92D20";

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function Mark({
  size = 30,
  blade = DEFAULT_BLADE,
  core = "#D92D20",
}: {
  size?: number;
  blade?: string;
  core?: string;
}) {
  void core;
  const onDark = luminance(blade) > 0.75;
  const square = onDark ? "#FFFFFF" : "#D92D20";
  const letter = onDark ? "#D92D20" : "#FFFFFF";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="48" height="48" rx="12" fill={square} />
      <path
        d="M16.5 10.5v27M34 10.5 23 20.5M26.5 24 35 37.5"
        fill="none"
        stroke={letter}
        strokeWidth="6.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Single-colour version, for bullets and small inline use. */
export function MarkGlyph({ size = 12, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className={`shrink-0 ${className}`}>
      <path
        d="M16.5 10.5v27M34 10.5 23 20.5M26.5 24 35 37.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Wordmark({ size = 30, tone = "dark" }: { size?: number; tone?: "light" | "dark" }) {
  const onDark = tone === "light";
  return (
    <span className="flex items-center gap-2.5">
      <Mark size={size} blade={onDark ? "#f9fafb" : "#111827"} />
      <span className="type-display text-[1.15rem] tracking-tight">
        <span style={{ color: onDark ? "#ffffff" : "#111827" }}>kev</span>
        <span style={{ color: onDark ? "#ffffff" : "#D92D20" }}>Pay</span>
      </span>
    </span>
  );
}
