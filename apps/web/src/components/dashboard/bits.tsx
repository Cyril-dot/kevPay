"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { formatMoney } from "@/lib/api";

/**
 * `unknown` gets its own amber treatment rather than being lumped
 * in with failures, and is labelled "unresolved" because that is
 * what it means to a merchant: the gateway never told us, and the
 * customer may or may not have been debited.
 *
 * Tone pills: translucent tinted fills with deep text, so a pill
 * reads as a chip on the light cards instead of a pale sticker
 * pasted onto them.
 */
const TONES: Record<string, string> = {
  succeeded: "border-[#15803d]/40 bg-[#15803d]/10 text-[#15803d]",
  // Paid is unmistakable: solid deep green on white, never the gold
  // tint 'succeeded' uses and never the amber of the in-flight
  // states — a payout that landed reads as landed at a glance
  // (owner order, 2026-11-27).
  paid: "border-[#15803d] bg-[#15803d] text-white",
  failed: "border-[#E5484D]/50 bg-[#E5484D]/10 text-[#C62F35]",
  rejected: "border-[#E5484D]/50 bg-[#E5484D]/10 text-[#C62F35]",
  unknown: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
  manual_review: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
  pending_approval: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
  awaiting_code: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
  approved: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
  processing: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
  // A payout waiting on approval shows as 'pending' (owner order,
  // 2026-11-27) — the old stored values map to the same label.
  pending: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
  requested: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
};
const LABELS: Record<string, string> = {
  unknown: "unresolved",
  paid: "Paid",
  manual_review: "under review",
  requires_action: "awaiting customer",
  pending_approval: "pending",
  awaiting_code: "awaiting confirmation",
  approved: "sending",
  processing: "sending",
  // A payout waiting on approval shows as 'pending' (owner order,
  // 2026-11-27) — the old stored value maps to the same label.
  pending: "pending",
  requested: "pending",
};

export function Pill({ status }: { status: string }) {
  return (
    <span className={`type-mono text-[0.68rem] px-2 py-1 rounded-full border whitespace-nowrap ${TONES[status] ?? "border-gray-200 bg-gray-50 text-gray-600"}`}>
      {LABELS[status] ?? status.replace(/_/g, " ")}
    </span>
  );
}

/**
 * Segmented tab control — one dark track, and the active option is a
 * filled pill that SLIDES between options on a shared layoutId spring
 * (a static pill under reduced motion). The track scrolls sideways
 * rather than wrapping when the options outnumber the width.
 */
export function SegTabs({
  options,
  value,
  onChange,
  ariaLabel,
  className = "",
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const reduced = useReducedMotion();
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex max-w-full overflow-x-auto rounded-full border border-gray-200 bg-gray-50 p-1 gap-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={`relative shrink-0 rounded-full px-3 py-1.5 type-mono text-[0.7rem] whitespace-nowrap transition-colors cursor-pointer ${
              active ? "text-white" : "text-gray-600 hover:text-gray-900"
            }`}
          >
            {active &&
              (reduced ? (
                <span aria-hidden="true" className="absolute inset-0 rounded-full bg-[#D92D20]" />
              ) : (
                <motion.span
                  aria-hidden="true"
                  layoutId={`segtab-${uid}`}
                  className="absolute inset-0 rounded-full bg-[#D92D20]"
                  transition={{ type: "spring", stiffness: 480, damping: 38 }}
                />
              ))}
            <span className="relative z-10">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * LiveMark — the product's signature live indicator. A mint core
 * dot breathing out TWO radar rings on a staggered 2.4s loop, so
 * "live" reads as a pulse you can recognise anywhere in the
 * product, not a generic green dot. The `test` variant is a
 * static hollow amber dot: test mode should feel deliberately
 * quiet next to it. Under reduced motion both are stills.
 *
 * `label={false}` renders the mark alone (for spots like the
 * "Live activity" title, where the word is already in the text).
 */
export function LiveMark({
  variant = "live",
  size = "md",
  label = true,
  className = "",
}: {
  variant?: "live" | "test";
  size?: "sm" | "md";
  label?: boolean;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const isLive = variant === "live";
  const dotCls = size === "sm" ? "w-1.5 h-1.5" : "w-2 h-2";
  const textCls = size === "sm" ? "text-[0.6rem]" : "text-[0.68rem]";
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <span className={`relative ${dotCls} shrink-0`} aria-hidden="true">
        {isLive &&
          !reduced &&
          [0, 1.2].map((delay) => (
            <motion.span
              key={delay}
              className="absolute inset-0 rounded-full border border-[#16A34A]"
              initial={{ scale: 1, opacity: 0.55 }}
              animate={{ scale: 2.8, opacity: 0 }}
              transition={{ duration: 2.4, repeat: Infinity, delay, ease: "easeOut" }}
            />
          ))}
        <span
          className={`absolute inset-0 rounded-full ${
            isLive
              ? "bg-[#16A34A] shadow-[0_0_8px_rgba(22,163,74,0.6)]"
              : "border-[1.5px] border-[#E8A13A] bg-transparent"
          }`}
        />
      </span>
      {label && (
        <span
          className={`type-mono ${textCls} tracking-[0.16em] uppercase ${
            isLive ? "text-[#15803d]" : "text-[#7A5510]"
          }`}
        >
          {isLive ? "Live" : "Test"}
        </span>
      )}
    </span>
  );
}

/**
 * Notification timestamps, the way a person says them: relative
 * while the broadcast is from today ("just now", "5m ago",
 * "2h ago"), then a short weekday + clock time once it belongs
 * to an earlier day ("Tue 14:03"). Shared by the bell centre and
 * the overview notifications panel so the two never disagree.
 */
export function notificationTime(iso: string): string {
  const then = new Date(iso);
  const now = new Date();
  if (then.toDateString() === now.toDateString()) {
    const mins = Math.max(0, Math.floor((now.getTime() - then.getTime()) / 60_000));
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    return `${Math.floor(mins / 60)}h ago`;
  }
  const day = then.toLocaleDateString("en-GB", { weekday: "short" });
  const time = then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${day} ${time}`;
}

/** Relative timestamp for ledger-style lists (payments, payouts):
    same voice as notificationTime — relative today, weekday +
    clock once the moment belongs to an earlier day. */
export function timeAgo(iso: string): string {
  return notificationTime(iso);
}

/* ── Dismissed broadcasts ───────────────────────────────────────────────
   Broadcasts have no per-merchant dismiss endpoint, so a dismissal
   is a local preference: the ids live in localStorage and every
   surface that renders broadcasts (the Shell bell centre, the
   overview panel) filters by the same set. A tiny event keeps
   mounted surfaces in step without a store. */
export const DISMISSED_NOTIFS_KEY = "sp-dismissed-notifs";
const DISMISSED_NOTIFS_EVENT = "sp-dismissed-notifs-changed";

export function readDismissedNotifs(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_NOTIFS_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function useDismissedNotifs() {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set<string>());

  useEffect(() => {
    const sync = () => setDismissed(readDismissedNotifs());
    sync();
    window.addEventListener(DISMISSED_NOTIFS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(DISMISSED_NOTIFS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const write = useCallback((next: Set<string>) => {
    try {
      localStorage.setItem(DISMISSED_NOTIFS_KEY, JSON.stringify([...next]));
    } catch {
      /* storage unavailable (private mode) — the in-memory set still applies */
    }
    setDismissed(next);
    window.dispatchEvent(new Event(DISMISSED_NOTIFS_EVENT));
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      const next = readDismissedNotifs();
      next.add(id);
      write(next);
    },
    [write]
  );

  const dismissAll = useCallback(
    (ids: string[]) => {
      const next = readDismissedNotifs();
      ids.forEach((id) => next.add(id));
      write(next);
    },
    [write]
  );

  return { dismissed, dismiss, dismissAll };
}

export function Money({
  minor,
  currency = "GHS",
  className = "",
}: {
  minor: string | number | bigint;
  /** 2026 Nigeria expansion: optional so every existing call site (all GHS) keeps working unchanged. */
  currency?: string;
  className?: string;
}) {
  return <span className={`type-mono break-words ${className}`}>{formatMoney(minor, currency)}</span>;
}

/** Skeletons match the shape of what is coming, not a spinner. */
export function Rows({ n = 4 }: { n?: number }) {
  return (
    <div className="grid gap-2 animate-pulse">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="h-12 bg-[#FEF3F2] border border-[#FECDCA]/60 rounded-xl" />
      ))}
    </div>
  );
}

export function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="bg-white border border-dashed border-[#FECDCA] rounded-2xl px-5 py-8 sm:p-10 text-center min-w-0">
      <span aria-hidden="true" className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#FEF3F2] text-[#D92D20]">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      </span>
      <p className="font-semibold text-[1rem] text-gray-900 mb-1.5 break-words">{title}</p>
      <p className="text-[0.87rem] leading-relaxed text-gray-600 max-w-[46ch] mx-auto break-words">{body}</p>
    </div>
  );
}

/**
 * The dashboard's ghost button — the shared Button's `outline`
 * variant is drawn for paper (dark text on transparency) and
 * disappears on the dark accent panels, so dashboard surfaces use
 * this twin:
 * same shape and sizing, light hairline and text. Behaviour is
 * the caller's, exactly as with Button.
 */
export function GhostButton({
  children,
  className = "",
  size = "sm",
  onClick,
  disabled,
  type,
}: {
  children: React.ReactNode;
  className?: string;
  size?: "sm" | "md";
  onClick?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  const sizes = {
    sm: "px-4 py-2 text-[0.86rem]",
    md: "px-5 py-3 text-[0.92rem]",
  };
  return (
    <button
      type={type ?? "button"}
      onClick={onClick}
      disabled={disabled}
      className={`font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap border-2 rounded-full cursor-pointer transition-all duration-150 hover:-translate-y-px active:translate-y-0 bg-white text-gray-900 border-gray-200 hover:border-[#D92D20] hover:text-[#B42318] disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:translate-y-0 ${sizes[size]} ${className}`}
    >
      {children}
    </button>
  );
}
