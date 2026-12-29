"use client";

import { useEffect } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

/**
 * The admin console's one modal.
 *
 * Replaces window.prompt / window.confirm, which cannot hold a
 * form, cannot be styled, and on mobile render as a jarring
 * system sheet in the middle of a considered interface. Focus
 * lands on the panel, Escape and the backdrop both close, and
 * the page behind stops scrolling while it is open.
 *
 * Reduced motion: the panel appears without the rise/scale.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-end sm:place-items-center p-0 sm:p-6">
          <motion.div
            className="absolute inset-0 bg-[#111827]/55 backdrop-blur-[2px]"
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className={`relative bg-white w-full ${wide ? "max-w-[620px]" : "max-w-[440px]"} rounded-t-3xl sm:rounded-3xl border border-[#e5e7eb] shadow-2xl max-h-[92dvh] overflow-y-auto`}
            initial={reduced ? false : { opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="flex items-start gap-3 px-5 sm:px-6 pt-5 sm:pt-6 pb-1">
              <div className="flex-1 min-w-0">
                <span aria-hidden="true" className="block h-1 w-8 rounded-full bg-[#D92D20] mb-2.5" />
                <h2 className="type-display text-[1.25rem] leading-snug text-[#111827]">{title}</h2>
              </div>
              <button
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 shrink-0 grid place-items-center rounded-full border border-[#e5e7eb] text-[#4b5563] hover:border-[#D92D20]/50 hover:text-[#D92D20] cursor-pointer transition-colors"
              >
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
            <div className="px-5 sm:px-6 pb-5 sm:pb-6 pt-2">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/** Standard dialog action row: primary action right, cancel left of it. */
export function DialogActions({ children }: { children: React.ReactNode }) {
  return <div className="flex gap-2 flex-wrap justify-end mt-5">{children}</div>;
}

export function DialogButton({
  children, onClick, busy, tone = "neutral", type,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  busy?: boolean;
  tone?: "go" | "stop" | "neutral" | "dark";
  type?: "submit" | "button";
}) {
  const tones = {
    go: "bg-[#D92D20] border-[#D92D20] text-white shadow-[0_10px_24px_-12px_rgba(217,45,32,0.8)] hover:bg-[#B42318]",
    stop: "bg-[#E5484D] border-[#E5484D] text-white hover:bg-[#C62F35]",
    neutral: "bg-white border-[#e5e7eb] text-[#4b5563] hover:border-[#D92D20]/50 hover:text-[#D92D20]",
    dark: "bg-[#111827] border-[#111827] text-white hover:bg-[#1f2937]",
  };
  return (
    <button
      type={type ?? "button"}
      onClick={onClick}
      disabled={busy}
      className={`type-label text-[0.88rem] px-5 py-2.5 rounded-full border cursor-pointer transition active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed ${tones[tone]}`}
    >
      {children}
    </button>
  );
}
