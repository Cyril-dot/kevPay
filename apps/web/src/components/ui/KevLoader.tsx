"use client";

import { motion, useReducedMotion } from "motion/react";
import { Mark } from "@/components/ui/Mark";

/**
 * The kevPay loading scene. No character, no star: the
 * K mark itself, in kevPay red. On a ~2s loop
 * (transform/opacity only):
 *   1. The dark C draws itself, the gray link ring pops
 *      in, the weave closes over it.
 *   2. The mark settles above the wordmark and the gray bar
 *      sweeps underneath.
 * Under prefers-reduced-motion: static mark, wordmark, and a
 * gently pulsing bar — a loader never makes a waiting person
 * seasick.
 */

const CYCLE = 2.0;
const REPEAT = { repeat: Infinity, repeatDelay: 0.3 } as const;

export function KevLoader({
  size = 64,
  withWordmark = true,
}: {
  size?: number;
  withWordmark?: boolean;
}) {
  const still = useReducedMotion();

  if (still) {
    return (
      <div className="flex flex-col items-center" role="status" aria-label="Loading kevPay">
        <Mark size={56} />
        {withWordmark && (
          <span className="type-display mt-3 text-[1.15rem] tracking-[0.14em] text-[#111827]">
            kevPay
          </span>
        )}
        <motion.div
          className="mt-5 h-[3px] w-40 rounded-full bg-gradient-to-r from-[#D92D20] to-[#F0858A]"
          animate={{ opacity: [0.3, 1, 0.3] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center" role="status" aria-label="Loading kevPay">
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        role="img"
        aria-label="kevPay mark loading"
        className="max-w-full"
      >
        <motion.path
          d="M 34.6 13.4 A 15 15 0 1 0 34.6 34.6"
          fill="none"
          stroke="#D92D20"
          strokeWidth="6.5"
          strokeLinecap="round"
          initial={false}
          animate={{ pathLength: [0, 1, 1] }}
          transition={{ duration: CYCLE, times: [0, 0.45, 1], ease: "easeOut", ...REPEAT }}
        />
        <motion.circle
          cx="34"
          cy="24"
          r="7.5"
          fill="none"
          stroke="#111827"
          strokeWidth="5.5"
          initial={false}
          animate={{ scale: [0.6, 1, 1], opacity: [0, 1, 1] }}
          style={{ transformOrigin: "34px 24px" }}
          transition={{ duration: CYCLE, times: [0.35, 0.55, 1], ease: "easeOut", ...REPEAT }}
        />
        <motion.path
          d="M 38.8 26.6 A 15 15 0 0 1 35.1 34.0"
          fill="none"
          stroke="#D92D20"
          strokeWidth="6.5"
          strokeLinecap="round"
          initial={false}
          animate={{ pathLength: [0, 1, 1] }}
          transition={{ duration: CYCLE, times: [0.5, 0.65, 1], ease: "easeOut", ...REPEAT }}
        />
      </svg>

      {withWordmark && (
        <motion.span
          className="type-display mt-3 text-[1.15rem] tracking-[0.14em] text-[#111827]"
          initial={false}
          animate={{ opacity: [0, 0, 1, 1], y: [6, 6, 0, 0] }}
          transition={{ duration: CYCLE, times: [0, 0.5, 0.65, 1], ...REPEAT }}
        >
          kevPay
        </motion.span>
      )}

      <div className="mt-4 h-[3px] w-40 overflow-hidden rounded-full bg-[#e5e7eb]">
        <motion.div
          className="h-full w-full origin-left rounded-full bg-gradient-to-r from-[#D92D20] to-[#F0858A]"
          initial={false}
          animate={{ scaleX: [0, 0, 0.4, 0.75, 1] }}
          transition={{ duration: CYCLE, times: [0, 0.5, 0.65, 0.85, 1], ease: "easeInOut", ...REPEAT }}
        />
      </div>
    </div>
  );
}
