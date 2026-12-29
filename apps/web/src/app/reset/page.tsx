import Link from "next/link";
import { AuthShell } from "@/components/ui/AuthShell";

/**
 * Password reset.
 *
 * There is deliberately no self-serve reset form here: kevPay
 * has no email delivery wired up yet, so a "we emailed you a link"
 * flow would be a promise the platform cannot keep. Resets are
 * completed by the team instead — the merchant writes from their
 * registered address, support verifies it is really them, and a
 * new password is set on the account. This page exists so the
 * sign-in page's "Forgot password" link lands somewhere true.
 */
export default function ResetPage() {
  return (
    <AuthShell
      image="/images/developer.jpg"
      imageAlt="Developer building with the kevPay API"
      title="Reset your password"
      sub="Resets are completed by our team, so an account is never handed over on an unverified request."
      aside={{
        quote:
          "Failover is invisible to our customers. One prompt, they approve, done. Neither they nor we know which gateway carried it.",
        name: "Efua Asante",
        role: "CTO, Nkwa Health",
      }}
    >
      <div className="grid gap-5">
        <ol className="grid gap-3 text-[0.92rem] text-[#4b5563] leading-relaxed list-none">
          <li className="flex gap-3">
            <span className="type-mono text-[0.72rem] shrink-0 w-6 h-6 rounded-full bg-[#D92D20]/10 text-[#D92D20] font-semibold grid place-items-center">1</span>
            <span>
              Email <strong className="text-[#111827] break-all">support@kevpay.com</strong> from the
              address you registered with, and say you need a password reset.
            </span>
          </li>
          <li className="flex gap-3">
            <span className="type-mono text-[0.72rem] shrink-0 w-6 h-6 rounded-full bg-[#D92D20]/10 text-[#D92D20] font-semibold grid place-items-center">2</span>
            <span>We verify the request is really from you — a payment account is worth the two minutes this takes.</span>
          </li>
          <li className="flex gap-3">
            <span className="type-mono text-[0.72rem] shrink-0 w-6 h-6 rounded-full bg-[#D92D20]/10 text-[#D92D20] font-semibold grid place-items-center">3</span>
            <span>We set a new password on your account and confirm by reply. Sign in, and you are back.</span>
          </li>
        </ol>

        <a
          href="mailto:support@kevpay.com?subject=Password%20reset%20request"
          className="type-label text-center text-[0.9rem] px-5 py-3 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] transition-colors"
        >
          Email support@kevpay.com
        </a>

        <p className="text-[0.84rem] text-[#4b5563] text-center">
          Remembered it after all?{" "}
          <Link href="/login" className="text-[#111827] hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}
