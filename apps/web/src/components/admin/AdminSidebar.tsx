"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Mark } from "@/components/ui/Mark";
import { PageTransition } from "@/components/PageTransition";

/**
 * Admin sidebar (owner order 2026-10-31: the grouped top
 * tabs were bad — sidebar instead).
 *
 * The grouped top nav is gone entirely. Navigation now lives
 * in a left sidebar on desktop, and on a phone it is a drawer
 * opened by the menu button in the header — no long tab row
 * anywhere. Pages are grouped under small section labels
 * (Overview / Money / People) so 5 pages stay
 * scannable in one vertical list; routes are unchanged and
 * the active page is highlighted. The drawer closes itself
 * whenever the page changes.
 */
const ICONS: Record<string, string> = {
  "/admin": "M4 5h7v6H4zM13 5h7v4h-7zM13 11h7v8h-7zM4 13h7v6H4z",
  "/admin/stuck": "M12 8v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z",
  "/admin/payouts": "M12 3v13m0 0 4-4m-4 4-4-4M4 19h16",
  "/admin/withdraw": "M5 12h13m0 0-4-4m4 4-4 4M4 5v14",
  "/admin/refunds": "M9 14 4 9l5-5M4 9h9a7 7 0 0 1 0 14h-3",
  "/admin/sweep-log": "M5 6h14M5 12h14M5 18h9",
  "/admin/applications": "M7 3h7l4 4v14H7zM14 3v4h4M10 13h5M10 17h5",
  "/admin/merchants": "M4 8l1.5-4h13L20 8M4 8h16v12H4zM9 20v-6h6v6",
  "/admin/settings": "M4 8h10M18 8h2M4 16h4M12 16h8M14 5v6M8 13v6",
};
const GROUPS: Array<{ label: string; tabs: Array<[string, string]> }> = [
  { label: "Overview", tabs: [["Overview", "/admin"], ["Stuck payments", "/admin/stuck"]] },
  {
    label: "Money",
    tabs: [
      ["Payouts", "/admin/payouts"],
      ["Withdraw", "/admin/withdraw"],
      ["Refunds", "/admin/refunds"],
      ["Sweep log", "/admin/sweep-log"],
    ],
  },
  {
    label: "People",
    tabs: [
      ["Applications", "/admin/applications"],
      ["Merchants", "/admin/merchants"],
    ],
  },
  {
    label: "Admin",
    tabs: [["Settings", "/admin/settings"]],
  },
];

function isActiveTab(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavList({ pathname }: { pathname: string }) {
  return (
    <div className="grid gap-6">
      {GROUPS.map((g) => (
        <div key={g.label}>
          <p className="type-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#6b7280] px-3 mb-2">
            {g.label}
          </p>
          <div className="grid gap-0.5">
            {g.tabs.map(([label, href]) => {
              const active = isActiveTab(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[0.92rem] transition-colors ${
                    active
                      ? "bg-[#FDECEC] text-[#D92D20] font-semibold"
                      : "text-[#4b5563] hover:text-[#111827] hover:bg-[#f9fafb]"
                  }`}
                >
                  {active && <span aria-hidden="true" className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-[#D92D20]" />}
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                    <path d={ICONS[href]} />
                  </svg>
                  {label}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The shell owns the drawer state, because the menu button
 * lives in the header while the drawer and sidebar live
 * below it — all three must share the same open/closed state.
 */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Tapping a link changes the page — the drawer should be
  // gone when the new page lands, not left open over it.
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="min-h-[100dvh] bg-[#f9fafb] text-[#111827]">
      {/* Fixed header + fixed sidebar (owner order 2026-10-31:
          the sidebar must NOT move when the main site scrolls).
          The old sticky inner div scrolled with the page in
          practice, so both are position:fixed now and the main
          content is offset by their exact sizes instead. */}
      <header className="fixed inset-x-0 top-0 z-40 border-b border-[#e5e7eb] bg-white/95 backdrop-blur">
        <div className="max-w-[1340px] mx-auto px-4 sm:px-6 h-[62px] flex items-center gap-3 sm:gap-8">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open admin menu"
            aria-expanded={open}
            className="md:hidden grid h-10 w-10 place-items-center rounded-xl border border-[#e5e7eb] text-[#111827] cursor-pointer"
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
          </button>
          <Link href="/admin" className="flex items-center gap-2.5">
            <Mark size={30} blade="#D92D20" core="#111827" />
            <span className="type-display text-[1.12rem] tracking-[0.18em] text-[#111827]">KEVPAY</span>
          </Link>
          <span className="type-mono text-[0.64rem] px-2 py-1 rounded-full bg-[#FDECEC] border border-[#D92D20]/30 text-[#D92D20] uppercase tracking-[0.12em]">
            Admin
          </span>
          <form action="/api/v1/admin/auth/logout" method="post" className="ml-auto">
            <button className="type-label text-[0.84rem] rounded-full border border-[#e5e7eb] px-4 py-2 text-[#4b5563] hover:border-[#D92D20]/50 hover:text-[#D92D20] cursor-pointer transition">
              Sign out
            </button>
          </form>
        </div>
      </header>

      <div className="pt-[62px] md:pl-[248px]">
        {/* Desktop: fixed sidebar — top 62px (below the fixed
            header), bottom 0, its own scroll if the list ever
            outgrows the viewport. It never moves with the page. */}
        <aside className="hidden md:block fixed left-0 top-[62px] bottom-0 w-[248px] border-r border-[#e5e7eb] bg-white overflow-y-auto px-3 py-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <NavList pathname={pathname} />
        </aside>

        <main className="flex-1 min-w-0 px-4 sm:px-6 py-6 sm:py-8">
          <div className="max-w-[1090px]">
            <PageTransition>{children}</PageTransition>
          </div>
        </main>
      </div>

      {/* Phone: drawer over the content, with a scrim. */}
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            aria-label="Close admin menu"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-black/60 cursor-pointer"
          />
          <div className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] bg-white border-r border-[#e5e7eb] overflow-y-auto px-3 py-5">
            <div className="flex items-center justify-between mb-5 px-1">
              <span className="flex items-center gap-2.5">
                <Mark size={26} blade="#D92D20" core="#111827" />
                <span className="type-display text-[1.0rem] tracking-[0.14em] text-[#111827]">KEVPAY</span>
                <span className="type-mono text-[0.6rem] px-2 py-0.5 rounded-full bg-[#FDECEC] border border-[#D92D20]/30 text-[#D92D20] uppercase tracking-[0.12em]">Admin</span>
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close admin menu"
                className="grid h-9 w-9 place-items-center rounded-xl border border-[#e5e7eb] text-[#4b5563] cursor-pointer"
              >
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
            <NavList pathname={pathname} />
          </div>
        </div>
      )}
    </div>
  );
}
