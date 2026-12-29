"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { api, ApiError } from "@/lib/api";
import { AuthShell } from "@/components/ui/AuthShell";
import { Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { Mark } from "@/components/ui/Mark";

/**
 * Simple registration (owner order, 2026-12-29): full name, email,
 * phone, password. Nothing else. Submit creates the account, saves
 * the application under the full name, accepts the agreement and
 * submits for approval — then /pending until approved.
 */

const AGREEMENT_DOCS = ["merchant_terms", "privacy_notice", "acceptable_use"];
const WAITING = ["submitted", "under_review", "approved"];
const str = (v: unknown) => (typeof v === "string" ? v : "");

export default function RegisterPage() {
  const still = useReducedMotion();
  const [probing, setProbing] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await api<{
          merchant: { status?: string } | null;
          user?: { email: string; fullName?: string | null; phone?: string | null } | null;
          application?: { status: string } | null;
        }>("/me");
        if (cancelled) return;
        if (me.merchant?.status === "active") { window.location.href = "/dashboard"; return; }
        if (me.merchant || (me.application && WAITING.includes(me.application.status))) {
          window.location.href = "/pending";
          return;
        }
        setSignedIn(true);
        setEmail(me.user?.email ?? "");
        setFullName(me.user?.fullName ?? "");
        setPhone(me.user?.phone ?? "");
        try {
          const r = await api<{ application: Record<string, unknown> | null }>("/apply");
          if (!cancelled && r.application) {
            setFullName((v) => str(r.application!.contact_name) || str(r.application!.legal_name) || v);
            setPhone((v) => str(r.application!.contact_phone) || v);
            setEmail((v) => str(r.application!.contact_email) || v);
          }
        } catch { /* prefill only */ }
      } catch { /* signed out: fresh form */ }
      if (!cancelled) setProbing(false);
    })();
    return () => { cancelled = true; };
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = fullName.trim();
    const mail = email.trim();
    const tel = phone.trim();
    if (!name) return setError("Full name is required.");
    if (!mail.includes("@")) return setError("Enter a valid email address.");
    if (!tel) return setError("Phone is required.");
    if (!signedIn && password.length < 12) return setError("Password needs at least 12 characters.");
    if (!agreed) return setError("Please accept the agreement below to submit.");
    setBusy(true);
    setError(null);
    try {
      if (!signedIn) {
        await api("/auth/register", {
          method: "POST",
          body: JSON.stringify({ full_name: name, email: mail, phone: tel, password }),
        });
        setSignedIn(true);
      }
      const draft = await api<{ application: Record<string, unknown> | null; owners?: Array<Record<string, unknown>> }>("/apply");
      if (!draft.application) await api("/apply", { method: "POST" });
      await api("/apply", {
        method: "PATCH",
        body: JSON.stringify({
          legal_name: name,
          contact_name: name,
          contact_phone: tel,
          contact_email: mail,
        }),
      });
      if (!(draft.owners ?? []).length) {
        await api("/apply/owners", {
          method: "POST",
          body: JSON.stringify({ full_name: name, role: "director", phone: tel, email: mail }),
        });
      }
      await api("/apply/accept-terms", {
        method: "POST",
        body: JSON.stringify({ documents: AGREEMENT_DOCS }),
      });
      await api("/apply/submit", { method: "POST" });
      window.location.href = "/pending";
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && signedIn) {
        window.location.href = "/login";
        return;
      }
      setError(
        err instanceof ApiError
          ? err.status === 409
            ? "An account with this email already exists. Sign in instead."
            : err.message
          : "Could not submit. Try again.",
      );
      setBusy(false);
    }
  }

  return (
    <AuthShell
      image="/images/online-seller.jpg"
      imageAlt="Online seller packing an order paid by mobile money"
      title="Open an account"
      sub="Name, email, phone, password. That is all — we review and approve."
      aside={{
        quote: "We review every application personally. If we need anything else, we ask you directly.",
        name: "How this works",
        role: "Reviewed by a person, not a queue",
      }}
    >
      {probing ? (
        <div className="flex flex-col items-center text-center py-10">
          <motion.span
            animate={still ? undefined : { opacity: [1, 0.45, 1], scale: [1, 0.94, 1] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
            className="inline-flex"
          >
            <Mark size={44} />
          </motion.span>
          <p className="text-[0.9rem] text-[#4b5563] mt-4">Loading</p>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-5" noValidate>
          <Field label="Full name" name="full_name" autoComplete="name" value={fullName}
            onChange={setFullName} required />
          <Field label="Email" name="email" type="email" autoComplete="email" value={email}
            onChange={setEmail} required />
          <Field label="Phone / WhatsApp" name="phone" type="tel" autoComplete="tel"
            placeholder="0244 123 456" value={phone} onChange={setPhone} required />
          {!signedIn && (
            <Field label="Password" name="password" type="password" autoComplete="new-password"
              hint="At least 12 characters." value={password} onChange={setPassword} required />
          )}
          <label className="flex gap-2.5 items-start text-[0.85rem] text-[#4b5563] cursor-pointer leading-relaxed">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)}
              className="accent-[#D92D20] w-4 h-4 mt-0.5 shrink-0" />
            <span>
              I agree to the{" "}
              <Link href="/terms" target="_blank" rel="noreferrer" className="font-semibold text-[#D92D20] hover:underline">terms</Link>,{" "}
              <Link href="/privacy" target="_blank" rel="noreferrer" className="font-semibold text-[#D92D20] hover:underline">privacy notice</Link> and{" "}
              <Link href="/acceptable-use" target="_blank" rel="noreferrer" className="font-semibold text-[#D92D20] hover:underline">acceptable use policy</Link>.
            </span>
          </label>
          {error && (
            <p role="alert" className="text-[0.84rem] text-[#C62F35] bg-[#FDECEC] border border-[#E5484D] rounded-xl px-3.5 py-2.5">
              {error}
            </p>
          )}
          <Button type="submit" variant="green" full disabled={busy}>
            {busy ? "Submitting…" : "Create account"}
          </Button>
          <p className="text-[0.88rem] text-[#4b5563]">
            Already registered?{" "}
            <Link href="/login" className="text-[#d92d20] hover:underline">Sign in</Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}
