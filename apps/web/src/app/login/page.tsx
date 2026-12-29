"use client";

import { useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { AuthShell } from "@/components/ui/AuthShell";
import { Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";

export default function LoginPage() {
  const router = useRouter();
  const still = useReducedMotion();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    try {
      await api("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: f.get("email"), password: f.get("password") }),
      });
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in.");
      setBusy(false);
    }
  }

  return (
    <AuthShell
      image="/images/shop-owner.jpg"
      imageAlt="Shop owner serving a customer in Accra"
      title="Sign in"
      sub="Use the email you registered with."
      aside={{
        quote:
          "Failover is invisible to our customers. One prompt, they approve, done. Neither they nor we know which gateway carried it.",
        name: "Efua Asante",
        role: "CTO, Nkwa Health",
      }}
    >
      <form onSubmit={submit} className="grid gap-5">
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-[0.84rem]">
          <label className="flex items-center gap-2 text-[#4b5563] cursor-pointer">
            <input type="checkbox" name="remember" className="accent-[#D92D20] w-4 h-4" />
            Keep me signed in
          </label>
          <Link href="/reset" className="shrink-0 whitespace-nowrap text-[#d92d20] hover:underline">
            Forgot password
          </Link>
        </div>

        {error && (
          <motion.p
            role="alert"
            initial={still ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            className="text-[0.84rem] text-[#C62F35] bg-[#FDECEC] border border-[#E5484D] rounded-xl px-3.5 py-2.5"
          >
            {error}
          </motion.p>
        )}

        <Button type="submit" variant="green" full disabled={busy}>
          {busy && (
            <svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.3" />
              <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
          )}
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>

      <p className="mt-7 text-[0.88rem] text-[#4b5563]">
        No account yet?{" "}
        <Link href="/register" className="text-[#d92d20] hover:underline">Open one</Link>
      </p>
    </AuthShell>
  );
}
