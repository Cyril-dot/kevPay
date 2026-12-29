"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mark } from "@/components/ui/Mark";
import { Button } from "@/components/ui/Button";
import { EyeToggle } from "@/components/ui/EyeToggle";
import { api, ApiError } from "@/lib/api";

/**
 * Admin sign-in.
 *
 * Its own page and its own cookie, separate from the merchant
 * login. Nothing here hints at whether an email exists: the API
 * returns one message for both wrong-password and no-such-user,
 * and this page shows exactly that message.
 *
 * The presentation is a split screen: a dark brand
 * panel on the left (a stacked brand block on mobile), and the
 * form on a light card to the right. The red Admin chip stays —
 * in this product red is the console's signal colour.
 */

function TrustIcon({ children }: { children: React.ReactNode }) {
  return (
    <span className="w-8 h-8 rounded-full bg-white/10 ring-1 ring-white/25 flex items-center justify-center shrink-0 text-[#d1d5db]">
      <svg width="15" height="15" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        {children}
      </svg>
    </span>
  );
}

const TRUST_ROWS = [
  {
    title: "Role-based access",
    body: "Each role sees only its own rooms.",
    icon: (
      <>
        <path d="M10 2l7 3v5c0 4.5-3 7.5-7 8.5-4-1-7-4-7-8.5V5l7-3z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M7 10l2 2 4-4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  {
    title: "Audited actions",
    body: "Recorded against the name that took it.",
    icon: (
      <>
        <path d="M5 3.5h10M5 8h10M5 12.5h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M12.8 15.8l1.7 1.7 3.2-3.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
];

function BrandLockup({ markSize = 34, wordmarkCls = "text-[1.2rem]" }: { markSize?: number; wordmarkCls?: string }) {
  return (
    <span className="flex items-center gap-3">
      <Mark size={markSize} blade="#f9fafb" core="#D92D20" />
      <span className={`type-display ${wordmarkCls} tracking-[0.18em] text-white`}>KEVPAY</span>
      <span className="type-mono text-[0.62rem] px-2 py-1 border border-[#E5484D] text-[#F0858A] uppercase tracking-[0.12em] rounded-full">
        Admin
      </span>
    </span>
  );
}

export default function AdminLogin() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(e.currentTarget);

    try {
      await api("/admin/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      });
      router.push("/admin");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in.");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-[100dvh] bg-[#f9fafb] text-[#111827] lg:grid lg:grid-cols-[1.05fr_1fr]">
      {/* ── Brand block (mobile): the film's final frame, dimmed,
          behind the lockup; it melts into the ink below it. ── */}
      <div className="relative overflow-hidden bg-[#111827] text-white lg:hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/developer.jpg" alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[#111827]/70 via-[#111827]/55 to-[#111827]"
        />
        <div className="relative px-5 pt-10 pb-9">
          <BrandLockup />
          <p className="type-display text-[1.4rem] leading-snug mt-6 max-w-[22ch]">
            Every entry balanced, every action recorded.
          </p>
        </div>
      </div>

      {/* ── Brand panel (desktop) ─────────────────────────────────── */}
      <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-[#111827] p-12 xl:p-16 text-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/developer.jpg" alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(to top right, rgba(17,24,39,0.96) 28%, rgba(17,24,39,0.62) 60%, rgba(185,28,28,0.35)), radial-gradient(560px 340px at 85% 8%, rgba(217,45,32,0.35), transparent 65%)",
          }}
        />
        <div className="relative">
          <BrandLockup markSize={44} wordmarkCls="text-[1.45rem]" />
          <p className="type-mono text-[0.66rem] tracking-[0.16em] uppercase text-[#9ca3af] mt-3 ml-[2px]">
            Operations console
          </p>
        </div>

        <div className="relative">
          <p className="type-display text-[2.3rem] xl:text-[2.65rem] leading-[1.12] max-w-[17ch]">
            Every entry balanced, every action recorded.
          </p>
          <ul className="mt-10 grid gap-5 max-w-[430px]">
            {TRUST_ROWS.map((row) => (
              <li key={row.title} className="flex items-start gap-3.5">
                <TrustIcon>{row.icon}</TrustIcon>
                <span>
                  <span className="block type-label text-[0.92rem] text-white">{row.title}</span>
                  <span className="block text-[0.83rem] text-[#d1d5db] leading-relaxed mt-0.5">
                    {row.body}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      {/* ── Form side ─────────────────────────────────────────────── */}
      <div className="relative flex items-start lg:items-center justify-center px-4 sm:px-6 pt-1 pb-12 lg:py-10">
        {/* Ink-and-mist wash behind the form, echoing the old page. */}
        <div
          aria-hidden
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              "radial-gradient(520px 320px at 85% 88%, rgba(156,163,175,0.13), transparent 65%), radial-gradient(480px 300px at 10% 0%, rgba(17,24,39,0.22), transparent 65%)",
          }}
        />
        <div className="relative w-full max-w-[400px]">
          <div className="bg-white border border-[#e5e7eb] rounded-3xl p-6 sm:p-8 shadow-[0_20px_50px_-24px_rgba(17,24,39,0.25)]">
            <h1 className="type-display text-[1.7rem] text-[#111827] mb-2">Console sign in</h1>
            <p className="text-[0.9rem] text-[#4b5563] mb-7">
              Admin accounts only.
            </p>

            <form onSubmit={submit} className="grid gap-4">
              <div className="grid gap-1.5">
                <label htmlFor="email" className="type-label text-[0.82rem] text-[#4b5563]">Email</label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="username"
                  className="px-3.5 py-3 rounded-xl bg-[#f9fafb] border-2 border-[#e5e7eb] text-[#111827] placeholder:text-[#6b7280] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none transition"
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="password" className="type-label text-[0.82rem] text-[#4b5563]">Password</label>
                <div className="relative">
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    className="w-full px-3.5 py-3 pr-11 rounded-xl bg-[#f9fafb] border-2 border-[#e5e7eb] text-[#111827] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none transition"
                  />
                  <EyeToggle
                    visible={showPassword}
                    onToggle={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6b7280] hover:text-[#111827]"
                  />
                </div>
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-[0.85rem] text-[#C62F35] bg-[#FDF0F0] border border-[#E5484D] rounded-xl px-3.5 py-2.5"
                >
                  {error}
                </p>
              )}

              <Button type="submit" variant="green" full disabled={busy}>
                {busy ? "Signing in…" : "Sign in"}
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
