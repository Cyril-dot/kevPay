"use client";

import { useCallback, useEffect, useId, useState } from "react";

/**
 * KevAvatar — a generative initial disc, drawn entirely in
 * SVG from a numeric seed. No image files, no two merchants
 * alike by accident:
 *
 *   seed 0..99 ─┬─ palette = seed % 10   (10 red/white/neutral colourways)
 *               └─ combo   = floor(seed / 10) (10 link-ring placements)
 *
 * 10 × 10 = 100 visually distinct discs. A merchant's disc
 * is derived from their merchant id (kevSeedFor) — random
 * across merchants, stable for the same merchant — unless
 * they shuffle, which stores an override in localStorage
 * (kevpay-avatar-seed) that every surface honours.
 */

export const KEVPAY_VARIANTS = 100;
export const AVATAR_SEED_KEY = "kevpay-avatar-seed";
const AVATAR_SEED_EVENT = "kevpay-avatar-seed-changed";

interface Palette {
  bg: [string, string];
  glyph: string;
  ring: string;
}

const PALETTES: Palette[] = [
  { bg: ["#D92D20", "#B42318"], glyph: "#FFFFFF", ring: "#FFFFFF" },
  { bg: ["#111827", "#374151"], glyph: "#FFFFFF", ring: "#F0858A" },
  { bg: ["#FDECEC", "#F5C6C4"], glyph: "#B42318", ring: "#D92D20" },
  { bg: ["#B42318", "#7A271A"], glyph: "#FFFFFF", ring: "#F0858A" },
  { bg: ["#FFFFFF", "#F3F4F6"], glyph: "#D92D20", ring: "#111827" },
  { bg: ["#E5484D", "#D92D20"], glyph: "#FFFFFF", ring: "#111827" },
  { bg: ["#374151", "#111827"], glyph: "#FDECEC", ring: "#D92D20" },
  { bg: ["#F0858A", "#E5484D"], glyph: "#FFFFFF", ring: "#FFFFFF" },
  { bg: ["#7A271A", "#B42318"], glyph: "#FDECEC", ring: "#FFFFFF" },
  { bg: ["#F3F4F6", "#E5E7EB"], glyph: "#111827", ring: "#D92D20" },
];

/** Stable hash of a merchant id → a disc seed in 0..99 (FNV-1a). */
export function kevSeedFor(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return Math.abs(h) % KEVPAY_VARIANTS;
}

function readAvatarOverride(): number | null {
  try {
    const raw = localStorage.getItem(AVATAR_SEED_KEY);
    if (raw === null) return null;
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    return ((Math.trunc(n) % KEVPAY_VARIANTS) + KEVPAY_VARIANTS) % KEVPAY_VARIANTS;
  } catch {
    return null;
  }
}

/**
 * The merchant's effective disc: the shuffled override when
 * one is stored, otherwise the id-derived disc. `shuffle`
 * re-rolls and persists; `reset` clears back to the
 * id-derived disc. A window event keeps the Shell and the
 * account page in step.
 */
export function useKevAvatar(merchantId: string | null | undefined) {
  const base = merchantId ? kevSeedFor(merchantId) : 0;
  const [override, setOverride] = useState<number | null>(null);

  useEffect(() => {
    const sync = () => setOverride(readAvatarOverride());
    sync();
    window.addEventListener(AVATAR_SEED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(AVATAR_SEED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const shuffle = useCallback(() => {
    const n = Math.floor(Math.random() * KEVPAY_VARIANTS);
    try {
      localStorage.setItem(AVATAR_SEED_KEY, String(n));
    } catch {
      /* storage unavailable — the state below still applies for the session */
    }
    setOverride(n);
    window.dispatchEvent(new Event(AVATAR_SEED_EVENT));
  }, []);

  const reset = useCallback(() => {
    try {
      localStorage.removeItem(AVATAR_SEED_KEY);
    } catch {
      /* ignore */
    }
    setOverride(null);
    window.dispatchEvent(new Event(AVATAR_SEED_EVENT));
  }, []);

  return { seed: override ?? base, isOverride: override !== null, shuffle, reset };
}

/* Ring placements: the small link-ring sits at one corner of
   the disc, alternating with the seed so discs differ. */
const RING_SPOTS: Array<[number, number]> = [
  [76, 24],
  [76, 76],
  [24, 76],
  [24, 24],
];

export function KevAvatar({
  seed,
  size = 40,
  className = "",
  name,
}: {
  seed: number;
  size?: number;
  className?: string;
  /** Merchant name — its first letter is the avatar glyph (K fallback). */
  name?: string | null;
}) {
  const initial = (name?.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "K").toUpperCase();
  const s = ((Math.trunc(seed) % KEVPAY_VARIANTS) + KEVPAY_VARIANTS) % KEVPAY_VARIANTS;
  const palette = PALETTES[s % PALETTES.length];
  const combo = Math.floor(s / PALETTES.length); // 0..9
  const [rx, ry] = RING_SPOTS[combo % RING_SPOTS.length];
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const bgId = `ka-bg-${uid}`;
  const clipId = `ka-clip-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={className}
      role="img"
      aria-label="Merchant avatar"
      style={{ display: "block" }}
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.bg[0]} />
          <stop offset="100%" stopColor={palette.bg[1]} />
        </linearGradient>
        <clipPath id={clipId}>
          <circle cx="50" cy="50" r="50" />
        </clipPath>
      </defs>

      <circle cx="50" cy="50" r="50" fill={`url(#${bgId})`} />

      <g clipPath={`url(#${clipId})`}>
        {/* merchant initial — never a brand glyph */}
        <text
          x="50"
          y="52"
          textAnchor="middle"
          dominantBaseline="central"
          fontSize="46"
          fontWeight="800"
          fontFamily="inherit"
          fill={palette.glyph}
        >
          {initial}
        </text>

        {/* the link-ring: one small ring, interlocked at a corner */}
        <circle cx={rx} cy={ry} r="9" fill="none" stroke={palette.ring} strokeWidth="4" />
        <circle cx={rx} cy={ry} r="9" fill="none" stroke="#FFFFFF" strokeOpacity="0.25" strokeWidth="1.5" />

        {/* depth: a soft sheen from top-left */}
        <ellipse cx="33" cy="20" rx="27" ry="14" fill="#FFFFFF" opacity="0.07" transform="rotate(-18 33 20)" />
      </g>

      {/* rim so the disc reads on any surface */}
      <circle cx="50" cy="50" r="49" fill="none" stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="2" />
    </svg>
  );
}
