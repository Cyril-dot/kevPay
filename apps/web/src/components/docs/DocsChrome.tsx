"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Wordmark } from "@/components/ui/Mark";

/**
 * Documentation shell — white + kevPay red.
 *
 * Logo header, red active nav, dark code blocks with a copy
 * button, tinted tables. Two columns on desktop: navigation,
 * then prose; on mobile the nav collapses behind Contents.
 * All copy lives in the page files; this file only owns the look.
 */
const SECTIONS = [
  {
    title: "Getting started",
    links: [
      ["Introduction", "/docs"],
      ["Authentication", "/docs/authentication"],
    ],
  },
  {
    title: "Core",
    links: [
      ["Payments", "/docs/payments"],
      ["Webhooks", "/docs/webhooks"],
      ["Errors", "/docs/errors"],
    ],
  },
  {
    title: "Going live",
    links: [
      ["Testing scenarios", "/docs/testing"],
    ],
  },
];

export function DocsChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  return (
    <div className="min-h-[100dvh] bg-white">
      <header className="sticky top-0 z-50 bg-white border-b border-[#e5e7eb]">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-[64px] flex items-center gap-4">
          <Link href="/" className="flex items-center gap-2.5 min-w-0" aria-label="kevPay home">
            <Wordmark size={28} />
            <span className="type-mono text-[0.68rem] text-[#D92D20] bg-[#D92D20]/[0.08] border border-[#D92D20]/20 rounded-full px-2 py-0.5">Docs</span>
          </Link>
          <div className="ml-auto flex items-center gap-4">
            <Link href="/login" className="font-medium text-[0.88rem] text-[#374151] hover:text-[#D92D20] hidden sm:block">
              Sign in
            </Link>
            <Link href="/register" className="font-semibold text-[0.88rem] text-white bg-[#D92D20] hover:bg-[#B42318] rounded-full px-4 py-2 transition-colors hidden sm:block">
              Get started
            </Link>
            <button
              onClick={() => setOpen(!open)}
              className="lg:hidden inline-flex items-center gap-2 font-medium text-[0.85rem] text-[#374151] border border-[#e5e7eb] rounded-full px-3.5 py-1.5"
              aria-expanded={open}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M4 6h16M4 12h16M4 18h10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
              Contents
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 grid lg:grid-cols-[230px_minmax(0,1fr)] gap-6 lg:gap-10">
        <nav className={`${open ? "block" : "hidden"} lg:block py-6 lg:py-8 lg:pr-6 lg:border-r lg:border-[#e5e7eb] lg:sticky lg:top-[64px] lg:h-[calc(100dvh-64px)] lg:overflow-y-auto`}>
          {SECTIONS.map((s) => (
            <div key={s.title} className="mb-6">
              <h2 className="type-mono text-[0.66rem] tracking-[0.14em] uppercase text-[#D92D20] mb-2.5">
                {s.title}
              </h2>
              <ul className="grid gap-0.5">
                {s.links.map(([label, href]) => {
                  const active = pathname === href;
                  return (
                    <li key={href}>
                      <Link
                        href={href}
                        onClick={() => setOpen(false)}
                        aria-current={active ? "page" : undefined}
                        className={`block text-[0.89rem] py-2 px-3 -mx-3 rounded-lg border-l-[3px] transition-colors ${
                          active
                            ? "bg-[#D92D20]/[0.07] border-l-[#D92D20] text-[#B42318] font-semibold"
                            : "border-l-transparent text-[#4b5563] hover:text-[#111827] hover:bg-[#f9fafb]"
                        }`}
                      >
                        {label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <main className="py-8 lg:py-10 min-w-0 pb-24">{children}</main>
      </div>
    </div>
  );
}

/* ---------------- prose primitives ---------------- */

export function H1({ children }: { children: React.ReactNode }) {
  return <h1 className="font-bold text-[1.75rem] sm:text-[1.9rem] leading-[1.2] tracking-tight text-[#111827] mb-4">{children}</h1>;
}

export function H2({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <h2 id={id} className="flex items-center gap-2.5 font-semibold text-[1.3rem] leading-[1.3] text-[#111827] mt-12 mb-3 scroll-mt-24">
      <span className="h-5 w-[3px] shrink-0 rounded-full bg-[#D92D20]" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </h2>
  );
}

export function H3({ children }: { children: React.ReactNode }) {
  return <h3 className="font-semibold text-[1.05rem] text-[#111827] mt-8 mb-2">{children}</h3>;
}

export function P({ children }: { children: React.ReactNode }) {
  return <p className="text-[0.96rem] text-[#374151] leading-[1.7] mb-4 max-w-[68ch] break-words">{children}</p>;
}

export function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="type-mono text-[0.86em] bg-[#D92D20]/[0.07] text-[#B42318] px-1.5 py-0.5 rounded-md break-all">
      {children}
    </code>
  );
}

export function Pre({ children, label }: { children: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(children);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable — the code is still selectable */
    }
  }
  return (
    <div className="my-5 rounded-2xl overflow-hidden border border-[#111827] bg-[#111827] shadow-[0_16px_32px_-20px_rgba(17,24,39,0.55)]">
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-white/10">
        <span className="h-2 w-2 rounded-full bg-[#D92D20]" aria-hidden="true" />
        <span className="type-mono text-[0.7rem] text-white/60 truncate">{label ?? "code"}</span>
        <button
          type="button"
          onClick={copy}
          className="ml-auto shrink-0 inline-flex items-center gap-1.5 type-mono text-[0.7rem] text-white/70 hover:text-white border border-white/20 hover:border-white/50 rounded-full px-2.5 py-1 transition-colors cursor-pointer"
          aria-label="Copy code"
        >
          {copied ? (
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4.5 12.5 L10 18 L19.5 6.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="2" />
              <path d="M5 15V6a2 2 0 0 1 2-2h9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="type-mono text-[0.79rem] leading-[1.8] text-[#f3f4f6] p-4 sm:p-5 overflow-x-auto">
        {children}
      </pre>
    </div>
  );
}

/**
 * Callouts carry a tone because the reader needs to know whether this
 * is a tip or the thing that will cost them money. The tones are the
 * plain gray/amber/red every docs site uses — nothing brand-specific.
 */
export function Note({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "warn" | "danger";
  title?: string;
  children: React.ReactNode;
}) {
  const tones = {
    info: "bg-[#D92D20]/[0.04] border-[#D92D20]/20 border-l-[#D92D20] text-[#1f2937]",
    warn: "bg-[#fffbeb] border-[#fde68a] border-l-[#d97706] text-[#78350f]",
    danger: "bg-[#fef2f2] border-[#fecaca] border-l-[#dc2626] text-[#7f1d1d]",
  };
  return (
    <div className={`my-5 rounded-xl border border-l-4 p-4 max-w-[68ch] break-words ${tones[tone]}`}>
      {title && <p className="font-semibold text-[0.94rem] mb-1.5">{title}</p>}
      <div className="text-[0.92rem] leading-[1.65]">{children}</div>
    </div>
  );
}

export function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="my-5 border border-[#e5e7eb] rounded-2xl overflow-x-auto">
      <table className="w-full text-left border-collapse sm:min-w-[520px]">
        <thead>
          <tr className="border-b border-[#e5e7eb] bg-[#D92D20]/[0.05]">
            {head.map((h) => (
              <th key={h} className="type-mono text-[0.66rem] tracking-[0.1em] uppercase text-[#B42318] font-normal px-2.5 sm:px-4 py-2.5">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-[#f3f4f6] last:border-b-0 align-top hover:bg-[#f9fafb]">
              {r.map((cell, j) => (
                <td key={j} className="px-2.5 sm:px-4 py-3 text-[0.84rem] sm:text-[0.88rem] text-[#374151] break-words [overflow-wrap:anywhere]">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Method + path, the way every API reference should open an endpoint. */
export function Endpoint({ method, path }: { method: string; path: string }) {
  const tone: Record<string, string> = {
    GET: "bg-[#f3f4f6] text-[#111827] border-[#d1d5db]",
    POST: "bg-[#D92D20] text-white border-[#D92D20]",
  };
  return (
    <div className="flex items-center gap-3 my-4 flex-wrap">
      <span className={`type-mono text-[0.72rem] px-2.5 py-1 rounded-md border ${tone[method] ?? tone.GET}`}>
        {method}
      </span>
      <code className="type-mono text-[0.9rem] text-[#111827] break-all min-w-0">{path}</code>
    </div>
  );
}
