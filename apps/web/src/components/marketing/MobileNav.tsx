"use client";

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Button } from "@/components/ui/Button";

/**
 * Mobile nav menu.
 *
 * The landing page's nav previously hid its links entirely below `lg`
 * with nothing replacing them (`hidden lg:flex`, no fallback) — a phone
 * visitor had no way to reach #product, #reliability, #pricing or #faq
 * except by scrolling past everything in order. That's the actual gap
 * this fixes, not a cosmetic one.
 *
 * A full-screen overlay rather than a dropdown: on a small viewport a
 * dropdown either covers too little to read comfortably or has to be
 * so tall it behaves like a full screen anyway, so it may as well be
 * one on purpose.
 *
 * WHY THIS RENDERS VIA A PORTAL (bug found 2026-08-27)
 *
 * The parent <nav> on the landing page is `position: sticky`, which
 * creates its own CSS stacking context. z-index only resolves WITHIN a
 * stacking context — it never compares across one. With the overlay
 * rendered as a normal child of that sticky nav, its `z-[60]` was only
 * being compared against other elements inside the nav, never against
 * the <header> hero section that follows the nav in the DOM. The result
 * was exactly what was reported: opening the menu showed it rendering
 * UNDER the hero section, because the hero — outside the nav's trapped
 * stacking context — painted on top of it regardless of the z-index
 * number.
 *
 * `createPortal` mounts the overlay directly onto `document.body`,
 * completely outside any ancestor's stacking context, so its z-index is
 * finally compared against the whole page as intended.
 */

// Absolute /# anchors: this nav also renders on legal pages,
// where bare #products etc. would point at nothing.
const LINKS: [string, string][] = [
  ["Products", "/#products"],
  ["How it works", "/#how"],
  ["Pricing", "/#pricing"],
  ["Questions", "/#faq"],
  ["Docs", "/docs"],
];

export function MobileNav({ tone = "dark" }: { tone?: "dark" | "light" }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  // Portal target (document.body) only exists client-side. Guards
  // against a server/client mismatch on first render.
  useEffect(() => { setMounted(true); }, []);

  // Lock body scroll while the overlay is open — otherwise the page
  // behind it scrolls too, which on iOS Safari also drags the address
  // bar in a way that makes the overlay jump.
  useEffect(() => {
    if (open) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => { document.body.style.overflow = prev; };
    }
  }, [open]);

  const overlay = open && (
    <div className="fixed inset-0 z-[999] bg-white flex flex-col">
      <div className="flex items-center justify-between h-[72px] px-6 border-b border-[#e5e7eb] shrink-0">
        <span className="type-display text-[0.98rem] tracking-[0.18em] text-[#111827]">KEVPAY</span>
        <button
          onClick={() => setOpen(false)}
          aria-label="Close menu"
          className="p-2 -mr-2 text-[#111827]"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-6 py-8">
        <ul className="grid gap-1">
          {LINKS.map(([label, href]) => (
            <li key={href}>
              <a
                href={href}
                onClick={() => setOpen(false)}
                className="block type-heading text-[1.5rem] text-[#111827] py-3.5 border-b border-[#f3f4f6] active:text-[#111827] transition-colors"
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="p-6 border-t border-[#e5e7eb] grid gap-3 shrink-0">
        <Link
          href="/login"
          onClick={() => setOpen(false)}
          className="type-label text-[1rem] text-[#111827] text-center py-3"
        >
          Sign in
        </Link>
        <Button href="/register" size="lg" full onClick={() => setOpen(false)}>
          Open an account
        </Button>
      </div>
    </div>
  );

  return (
    <div className="lg:hidden">
      <button
        onClick={() => setOpen(true)}
        aria-label="Open menu"
        aria-expanded={open}
        className={`p-2 -mr-2 ${tone === "light" ? "text-[#f9fafb]" : "text-[#111827]"}`}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>

      {mounted && overlay && createPortal(overlay, document.body)}
    </div>
  );
}
