"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { api, ApiError } from "@/lib/api";
import { Mark, Wordmark } from "@/components/ui/Mark";
import { Button } from "@/components/ui/Button";

/**
 * The pre-dashboard: where a merchant lands after registration
 * and stays until the owner approves their Ghana Card
 * (owner order, 2026-12-13 — strict registration, no live
 * account before approval).
 *
 * Signed out goes to /login. Approved and active goes to
 * /dashboard. Everyone else sees exactly where they stand:
 * status, a short timeline, what happens next, and the way
 * to supply anything we asked for.
 */

interface Me {
  merchant: { name: string; status: string; suspendedReason?: string | null } | null;
  user?: { email: string } | null;
  application?: {
    status: string;
    review_due_at: string | null;
    more_info_request?: string | null;
    decision_note?: string | null;
  } | null;
}

interface ApplyState {
  status: string | null;
  due: string | null;
  moreInfo: string | null;
  decisionNote: string | null;
  cardUploaded: boolean;
  reviewDays: number;
}

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

export default function PendingPage() {
  const still = useReducedMotion();
  const [me, setMe] = useState<Me | null>(null);
  const [app, setApp] = useState<ApplyState | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const m = await api<Me>("/me");
        if (cancelled) return;
        if (m.merchant?.status === "active") {
          window.location.href = "/dashboard";
          return;
        }
        setMe(m);
        // /apply carries the fuller picture: documents on file,
        // the review window. If it fails, /me alone still tells
        // the story — the page must never be a dead end.
        try {
          const r = await api<{
            application: Record<string, unknown> | null;
            documents?: Array<Record<string, unknown>>;
            reviewDays?: number;
          }>("/apply");
          if (cancelled) return;
          const a = r.application;
          const docs = r.documents ?? [];
          setApp({
            status: a ? str(a.status) : (m.application?.status ?? null),
            due: (a && str(a.review_due_at)) || m.application?.review_due_at || null,
            moreInfo: (a && str(a.more_info_request)) || m.application?.more_info_request || null,
            decisionNote: (a && str(a.decision_note)) || m.application?.decision_note || null,
            cardUploaded:
              docs.some((d) => d.doc_type === "ghana_card_front") &&
              docs.some((d) => d.doc_type === "ghana_card_back"),
            reviewDays: r.reviewDays ?? 7,
          });
        } catch {
          if (!cancelled) {
            setApp({
              status: m.application?.status ?? null,
              due: m.application?.review_due_at ?? null,
              moreInfo: m.application?.more_info_request ?? null,
              decisionNote: m.application?.decision_note ?? null,
              cardUploaded: false,
              reviewDays: 7,
            });
          }
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          window.location.href = "/login";
          return;
        }
        setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const status = app?.status ?? me?.application?.status ?? null;
  const submitted = status === "submitted" || status === "under_review";
  const moreInfo = status === "more_info_needed";
  const rejected = status === "rejected";
  // Approved with a merchant row that is not active (suspended,
  // closed) is not "go to dashboard" — the gate would bounce back.
  const approved = status === "approved" && !me?.merchant;
  const draft = status === "draft";
  const none = !status && !me?.merchant;
  const merchantWaiting = Boolean(me?.merchant) && !status;

  const title = approved
    ? "You are approved"
    : rejected
      ? "Application not accepted"
      : moreInfo
        ? "We need a little more"
        : submitted
          ? "Under review"
          : draft || none
            ? "Finish your application"
            : "Not live yet";

  const sub = approved
    ? "Your Ghana Card is approved. Your dashboard is ready."
    : rejected
      ? "This application was not accepted. You can apply again."
      : moreInfo
        ? "One more thing from you, then we decide."
        : submitted
          ? "We are checking your Ghana Card. No live payments until it is approved."
          : draft || none
            ? "Your account exists. Your application is not submitted yet."
            : "Your account is not live yet. We will email you when it is.";

  const due = app?.due ? new Date(app.due) : null;

  const timeline: Array<{ label: string; note: string; state: "done" | "now" | "todo" | "bad" }> = [
    { label: "Account created", note: me?.user?.email ?? "You are signed in.", state: "done" },
    {
      label: "Application submitted",
      note: submitted || moreInfo || rejected || approved ? "With our reviewer." : "Business details + agreement.",
      state: submitted || moreInfo || rejected || approved ? "done" : draft || none ? "now" : "todo",
    },
    {
      label: "Ghana Card uploaded",
      note: app?.cardUploaded ? "Front and back on file." : "Number, front and back photos.",
      state: app?.cardUploaded ? "done" : draft || none || moreInfo ? "now" : "todo",
    },
    {
      label: "Under review",
      note: moreInfo
        ? "Waiting on you — see above."
        : due && submitted
          ? `We aim to decide by ${due.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}.`
          : `A person checks your card, within ${app?.reviewDays ?? 7} days.`,
      state: approved ? "done" : rejected ? "bad" : submitted || moreInfo ? "now" : "todo",
    },
    {
      label: "Approved — live",
      note: "Live keys issued. Real payments on.",
      state: approved ? "done" : "todo",
    },
  ];

  return (
    <div className="min-h-[100dvh] bg-[#f9fafb] px-4 py-6 sm:px-10 lg:py-12">
      <div className="mx-auto w-full max-w-[620px]">
        <div className="flex items-center justify-between gap-3 mb-6">
          <Link href="/" aria-label="kevPay home" className="inline-flex min-w-0">
            <Wordmark size={30} />
          </Link>
          <span className="eyebrow text-[#6b7280] shrink-0">Payment infrastructure</span>
        </div>

        <motion.div
          initial={still ? false : { opacity: 0.85, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.22, 0.8, 0.24, 1] }}
          className="bg-white border border-[#e5e7eb] border-t-4 border-t-[#D92D20] rounded-[24px] sm:rounded-[28px] shadow-[0_1px_2px_rgba(17,24,39,0.05),0_24px_48px_-24px_rgba(17,24,39,0.18)] px-5 py-7 sm:px-9 sm:py-10"
        >
          {!me && !failed && (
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
          )}

          {failed && (
            <div className="grid gap-4">
              <h1 className="type-heading text-[1.6rem] text-[#111827]">We could not load your status</h1>
              <p className="text-[0.93rem] text-[#4b5563] leading-relaxed">
                The backend did not answer. Your application is safe — try again in a moment.
              </p>
              <Button type="button" variant="green" full onClick={() => window.location.reload()}>
                Try again
              </Button>
            </div>
          )}

          {me && (
            <div className="grid gap-6">
              <div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
                  <p className="eyebrow text-[#4b5563] min-w-0 break-words">
                    {me.merchant?.name ?? "Your application"}
                  </p>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 type-mono text-[0.68rem] ${
                      approved
                        ? "bg-[#D92D20] text-white"
                        : rejected
                          ? "bg-[#FDECEC] text-[#C62F35] border border-[#E5484D]/40"
                          : "bg-[#FBEED3] text-[#7A5510] border border-[#E8A13A]/50"
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                    {approved ? "Live" : rejected ? "Not accepted" : moreInfo ? "Action needed" : submitted ? "Under review" : "Not submitted"}
                  </span>
                </div>
                <h1 className="type-heading text-[1.65rem] sm:text-[1.85rem] text-[#111827] mb-2">{title}</h1>
                <p className="text-[0.93rem] text-[#4b5563] leading-relaxed">{sub}</p>
              </div>

              {moreInfo && (
                <div className="bg-[#FBEED3] border border-[#E8A13A] rounded-2xl p-5 grid gap-3">
                  <p className="type-label text-[0.85rem] text-[#7A5510]">What we need</p>
                  <p className="text-[0.92rem] text-[#7A5510] leading-relaxed break-words">
                    {app?.moreInfo ?? "A reviewer has asked for more information."}
                  </p>
                  <Button href="/register" variant="green" full>
                    Update application
                  </Button>
                </div>
              )}

              {rejected && (
                <div className="bg-[#FDECEC] border border-[#E5484D] rounded-2xl p-5 grid gap-3">
                  <p className="type-label text-[0.85rem] text-[#C62F35]">Why</p>
                  <p className="text-[0.92rem] text-[#C62F35] leading-relaxed break-words">
                    {app?.decisionNote ?? "No reason was recorded."}
                  </p>
                  <Button href="/register" variant="green" full>
                    Apply again
                  </Button>
                </div>
              )}

              {(draft || none) && (
                <Button href="/register" variant="green" full>
                  {draft ? "Continue application" : "Start application"}
                </Button>
              )}

              {approved && (
                <Button href="/dashboard" variant="green" full>
                  Go to dashboard
                </Button>
              )}

              {merchantWaiting && me.merchant?.suspendedReason && (
                <div className="bg-[#FDECEC] border border-[#E5484D] rounded-2xl p-5">
                  <p className="text-[0.92rem] text-[#C62F35] leading-relaxed break-words">
                    {me.merchant.suspendedReason}
                  </p>
                </div>
              )}

              <ol aria-label="Application progress" className="grid">
                {timeline.map((item, i) => (
                  <li key={item.label} className="flex gap-3.5">
                    <span className="flex flex-col items-center shrink-0">
                      <span
                        aria-hidden="true"
                        className={`w-8 h-8 rounded-full grid place-items-center border-2 ${
                          item.state === "done"
                            ? "bg-[#D92D20] border-[#D92D20] text-white"
                            : item.state === "now"
                              ? "border-[#D92D20] bg-[#FBEED3] text-[#7A5510]"
                              : item.state === "bad"
                                ? "border-[#E5484D] bg-[#FDECEC] text-[#C62F35]"
                                : "border-[#e5e7eb] bg-white text-[#6b7280]"
                        }`}
                      >
                        {item.state === "done" ? (
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
                            <path d="M4.5 12.5 L10 18 L19.5 6.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        ) : item.state === "bad" ? (
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none">
                            <path d="M6 6 L18 18 M18 6 L6 18" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                          </svg>
                        ) : (
                          <span className="w-2 h-2 rounded-full bg-current" />
                        )}
                      </span>
                      {i < timeline.length - 1 && (
                        <span
                          aria-hidden="true"
                          className={`w-[2px] flex-1 min-h-[22px] ${item.state === "done" ? "bg-[#D92D20]" : "bg-[#e5e7eb]"}`}
                        />
                      )}
                    </span>
                    <span className="pb-5 min-w-0">
                      <span className={`type-label block text-[0.92rem] ${item.state === "todo" ? "text-[#6b7280]" : "text-[#111827]"}`}>
                        {item.label}
                        {item.state === "now" && <span className="sr-only"> (current step)</span>}
                      </span>
                      <span className="block text-[0.84rem] text-[#4b5563] mt-0.5 leading-snug break-words">
                        {item.note}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>

              <div className="border-t border-[#e5e7eb] pt-5 grid gap-2.5">
                <p className="type-label text-[0.85rem] text-[#111827]">What happens next</p>
                <p className="text-[0.88rem] text-[#4b5563] leading-relaxed">
                  {submitted
                    ? "We email you the decision. If anything is unclear, we ask — we do not just reject."
                    : moreInfo
                      ? "Send what we asked for above. Then the review continues."
                      : rejected
                        ? "Fix what went wrong and apply again. Your account stays."
                        : approved
                          ? "Sign in any time — your dashboard is live."
                          : "Submit your application with your Ghana Card. Then we review it."}
                </p>
                <p className="text-[0.88rem] text-[#4b5563]">
                  Test keys work meanwhile —{" "}
                  <Link href="/docs" className="text-[#d92d20] hover:underline">
                    read the docs
                  </Link>
                  .
                </p>
                <p className="text-[0.88rem] text-[#4b5563]">
                  Stuck? Email{" "}
                  <a href="mailto:support@kevpay.com" className="text-[#d92d20] hover:underline break-all">
                    support@kevpay.com
                  </a>
                  .
                </p>
              </div>

              <form action="/api/v1/auth/logout" method="post">
                <button className="type-label text-[0.85rem] text-[#C62F35] border border-[#E5484D]/40 hover:bg-[#FDECEC] rounded-full px-4 py-2 cursor-pointer transition-colors">
                  Sign out
                </button>
              </form>
            </div>
          )}
        </motion.div>

        <p className="mt-8 type-mono text-[0.7rem] text-[#4b5563] text-center">kevPay Ltd, Accra</p>
      </div>
    </div>
  );
}
