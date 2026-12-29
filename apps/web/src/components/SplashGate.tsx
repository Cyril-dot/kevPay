"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Mark } from "@/components/ui/Mark";

/**
 * The splash gate: a short static kevPay lockup, shown once
 * per browser session. No video — the old loader film still
 * carried the previous brand in its frames.
 *
 *   - First load of the session: mark + wordmark + gray bar on
 *     dark gray, gone after 1s (fade 250ms, total ~1.2s max).
 *   - Repeat loads in the same session: the flag in
 *     sessionStorage dismisses the gate in a layout effect,
 *     before paint — it never flashes.
 *   - prefers-reduced-motion: dismissed before paint.
 *   - Payment surfaces NEVER show it (owner's direction,
 *     2026-10-08): /pay/* and /checkout/* go straight to
 *     paying. The gate dismisses before paint on those routes
 *     and does not set the session flag.
 */

const FLAG = "sp-splash-v1";
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function SplashGate() {
  const [phase, setPhase] = useState<"show" | "fading" | "gone">("show");
  const dismissed = useRef(false);
  const timers = useRef<number[]>([]);

  const dismiss = () => {
    if (dismissed.current) return;
    dismissed.current = true;
    try {
      sessionStorage.setItem(FLAG, "1");
    } catch {
      // Storage unavailable (private mode, policy) — the gate
      // still dismisses; it may simply return next full load.
    }
    setPhase("fading");
    window.setTimeout(() => setPhase("gone"), 250);
  };

  useIsoLayoutEffect(() => {
    const p = window.location.pathname;
    if (p.startsWith("/pay/") || p === "/checkout" || p.startsWith("/checkout/")) {
      dismissed.current = true;
      setPhase("gone");
      return;
    }

    let seen = false;
    try {
      seen = sessionStorage.getItem(FLAG) === "1";
    } catch {
      seen = false;
    }
    if (seen) {
      dismissed.current = true;
      setPhase("gone");
      return;
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      dismissed.current = true;
      setPhase("gone");
      return;
    }

    // Static lockup: visible for 1s, then a 250ms fade.
    timers.current.push(window.setTimeout(dismiss, 1000));
    const stash = timers.current;
    return () => {
      stash.forEach((t) => window.clearTimeout(t));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (phase === "gone") return null;

  return (
    <div
      role="status"
      aria-label="Loading kevPay"
      className={`fixed inset-0 z-[200] overflow-hidden bg-[#D92D20] transition-opacity duration-250 ${
        phase === "fading" ? "opacity-0 pointer-events-none" : "opacity-100"
      }`}
    >
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-5">
        <Mark size={56} blade="#f9fafb" />
        <span className="type-display text-[1.15rem] tracking-[0.18em] text-[#f9fafb]">
          kevPay
        </span>
        <div className="h-[3px] w-40 rounded-full bg-gradient-to-r from-[#374151] to-[#9ca3af] opacity-70" />
      </div>
    </div>
  );
}
