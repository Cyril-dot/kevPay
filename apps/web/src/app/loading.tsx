import { Mark } from "@/components/ui/Mark";

/**
 * App Router loading UI: shown while a route segment loads.
 *
 * A static kevPay lockup — mark + wordmark + gray bar on
 * dark gray. No video: the old loader film still carried the
 * previous brand in its frames. It is a pure fallback surface:
 * no timers, no minimum display time, nothing that delays the
 * real page — Next swaps it out the moment the segment is ready.
 */
export default function Loading() {
  return (
    <main
      role="status"
      aria-label="Loading kevPay"
      className="fixed inset-0 z-[100] overflow-hidden bg-[#D92D20]"
    >
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-5">
        <Mark size={56} blade="#f9fafb" />
        <span className="type-display text-[1.15rem] tracking-[0.18em] text-[#f9fafb]">
          kevPay
        </span>
        <div className="h-[3px] w-40 rounded-full bg-gradient-to-r from-[#374151] to-[#9ca3af] opacity-70" />
      </div>
    </main>
  );
}
