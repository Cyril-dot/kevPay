"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useMe, useDemo } from "@/components/dashboard/Shell";
import { Rows, GhostButton } from "@/components/dashboard/bits";
import { Button } from "@/components/ui/Button";
import { WebhookEndpoints } from "@/components/dashboard/WebhookEndpoints";
import { demoKeys } from "@/lib/demo";
import { api, ApiError, API_BASE } from "@/lib/api";

interface Key {
  id: string; mode: string; type: string; masked: string;
  label: string | null; createdAt: string; lastUsedAt: string | null; active: boolean;
}

/**
 * 2026 mobile pass.
 *
 * This page had zero responsive utility classes at all before this —
 * every font size, padding value, and the API-keys table were fixed at
 * desktop sizing regardless of viewport. The table specifically forced
 * a 640px horizontal scroll on any phone. Below md, it's replaced with
 * stacked cards (same pattern already used on payments/customers), and
 * every text size and spacing value steps down at the base/sm
 * breakpoint.
 *
 * The curl example is wrapped with whitespace-pre-wrap on mobile,
 * same fix applied to the landing page's CodeTabs component — a line
 * that's too long to fit no longer needs horizontal scrolling to read
 * on a phone, it just wraps.
 *
 * Layout: the keys table takes the full width up top — at lg the
 * old keys-left/rail-right split squeezed it under its 640px
 * minimum and forced a page-level horizontal scroll. The
 * quickstart (first charge + docs download) sits below in a
 * two-column grid from lg. Webhooks close the page full-width.
 */
export default function Developers() {
  const me = useMe();
  const demo = useDemo();
  const loadGen = useRef(0);
  const prefersReduced = useReducedMotion();
  const sectionAnim = (delay: number) => ({
    initial: prefersReduced ? undefined : { opacity: 0, y: 14 },
    animate: { opacity: 1, y: 0 },
    transition: { delay, duration: 0.4 },
  });
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  // Displayed/copied base URL: the configured API host, or this
  // site's own same-origin /api/v1 rewrite when none is set.
  const baseUrl =
    API_BASE === "/api"
      ? `${typeof window !== "undefined" ? window.location.origin : ""}/api/v1`
      : `${API_BASE}/v1`;

  async function copyBaseUrl() {
    try {
      await navigator.clipboard.writeText(baseUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (permissions, insecure context) — the
      // URL is on screen to copy by hand; no error worth showing.
    }
  }

  async function copyFreshKey() {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {
      // Same fallback as the base URL: the key is on screen to copy
      // by hand; no error worth showing.
    }
  }

  const load = useCallback(() => {
    if (demo) {
      setKeys(demoKeys());
      setError(null);
      return;
    }
    const gen = ++loadGen.current;
    api<{ data: Key[] }>("/me/keys")
      .then((r) => { if (gen === loadGen.current) setKeys(r.data); })
      .catch((e) => {
        if (gen !== loadGen.current) return;
        setKeys([]);
        setError(e instanceof ApiError ? e.message : "Could not load your keys.");
      });
  }, [demo]);

  /* Don't fire until /me has answered — a call fired while the
     Shell is still deciding demo vs live can resolve after the
     demo data lands and wipe it out. */
  useEffect(() => { if (me) load(); }, [load, me]);

  async function create(mode: "test" | "live") {
    setError(null);
    setFresh(null);
    setCopiedKey(false);
    if (demo) {
      const full = `ck_${mode}_demo_${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 6)}`;
      setFresh(full);
      setKeys((prev) => [
        {
          id: `key_demo_${Date.now()}`, mode, type: "secret",
          masked: `${full.slice(0, 8)}••••••••${full.slice(-4)}`,
          label: "Created from dashboard", createdAt: new Date().toISOString(),
          lastUsedAt: null, active: true,
        },
        ...(prev ?? []),
      ]);
      return;
    }
    try {
      const r = await api<{ key: string }>("/me/keys", {
        method: "POST",
        body: JSON.stringify({ mode, type: "secret", label: "Created from dashboard" }),
      });
      setFresh(r.key);
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not create a key.");
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 sm:gap-7">
      <div>
        <p className="type-mono text-[0.62rem] tracking-[0.14em] uppercase text-[#6b7280] mb-1.5">API</p>
        <h1 className="font-bold text-[1.5rem] sm:text-[1.8rem] text-[#111827]">Developers</h1>
        <span aria-hidden="true" className="block h-[3px] w-10 rounded-full bg-[#D92D20] mt-3" />
        <p className="text-[0.86rem] sm:text-[0.89rem] text-[#4b5563] mt-3">
          Secret keys belong on your server. Never in a browser, a mobile app, or a repository.
        </p>
      </div>

      {/* A newly minted key is shown once, loudly, because there is
          no way to recover it: only the hash was stored. */}
      {fresh && (
        <div className="bg-[#E5484D]/10 border-2 border-[#E5484D]/60 rounded-lg p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
            <p className="font-semibold text-[0.9rem] sm:text-[0.95rem] text-[#C62F35]">Copy this now. It will not be shown again.</p>
            <button
              type="button"
              onClick={copyFreshKey}
              className="font-semibold text-[0.78rem] px-3.5 py-2 rounded-full border border-[#E5484D]/60 text-[#111827] hover:border-[#FF8589] active:scale-[0.97] transition cursor-pointer shrink-0"
            >
              {copiedKey ? "Copied" : "Copy"}
            </button>
          </div>
          <code className="type-mono text-[0.74rem] sm:text-[0.8rem] block bg-[#f9fafb] border border-[#e5e7eb] text-[#111827] rounded-xl px-3 sm:px-3.5 py-2.5 sm:py-3 break-all">
            {fresh}
          </code>
        </div>
      )}
      {error && (
        <p className="text-[0.84rem] sm:text-[0.87rem] bg-[#E8A13A]/10 border border-[#E8A13A]/50 text-[#7A5510] rounded-xl px-4 py-3">{error}</p>
      )}

      {/* ── Keys first, full width — the table needs the room ──────── */}
          {/* Plain on white with a hairline top rule: no boxed card. */}
          <motion.section {...sectionAnim(0)} className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] p-4 sm:p-6 min-w-0">
            <div className="flex items-baseline justify-between gap-4 mb-4 flex-wrap">
              <h2 className="font-semibold text-[0.98rem] sm:text-[1.05rem] text-[#111827]">API keys</h2>
              <div className="flex gap-2">
                <GhostButton size="sm" onClick={() => create("test")}>New test key</GhostButton>
                <Button variant="dark" size="sm" onClick={() => create("live")}>New live key</Button>
              </div>
            </div>

            {keys === null && <Rows n={3} />}

            {keys && keys.length > 0 && (
              <>
                {/* Mobile: plain rows with hairline dividers — same
                    reasoning as payments/customers: a table forced into
                    a 640px scroll is a worse experience than rows
                    showing everything at once. */}
                <div className="md:hidden divide-y divide-[#e5e7eb] border-t border-[#e5e7eb]">
                  {keys.map((k, i) => (
                    <motion.div
                      key={k.id}
                      initial={prefersReduced ? undefined : { opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: Math.min(i, 8) * 0.04, duration: 0.3 }}
                      className="py-4 first:pt-3"
                    >
                      <div className="flex items-center justify-between gap-3 mb-2.5">
                        <span className="type-mono text-[0.82rem]">{k.masked}</span>
                        <span className={`type-mono text-[0.64rem] px-2 py-1 rounded-full border shrink-0 ${
                          k.active ? "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318]" : "border-[#e5e7eb] bg-[#f9fafb] text-[#4b5563]"
                        }`}>
                          {k.active ? "active" : "revoked"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[0.8rem]">
                        <span className="text-[#6b7280]">Mode</span>
                        <span className="type-mono text-[0.76rem] text-[#4b5563] text-right">{k.mode}</span>
                        <span className="text-[#6b7280]">Label</span>
                        <span className="text-[#4b5563] text-right truncate">{k.label ?? "-"}</span>
                        <span className="text-[#6b7280]">Last used</span>
                        <span className="type-mono text-[0.72rem] text-[#4b5563] text-right">
                          {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleDateString("en-GB") : "never"}
                        </span>
                      </div>
                    </motion.div>
                  ))}
                </div>

                {/* md and above: table, on white — the wrapper is
                    borderless; the rows carry their own hairlines. */}
                <div className="hidden md:block overflow-x-auto -mx-1 px-1">
                  <table className="w-full text-left border-collapse min-w-[640px]">
                    <caption className="sr-only">API keys</caption>
                    <thead>
                      <tr className="border-b border-[#e5e7eb]">
                        {["Key", "Mode", "Label", "Last used", "State"].map((h) => (
                          <th key={h} scope="col" className="type-mono text-[0.65rem] tracking-[0.12em] uppercase text-[#6b7280] font-normal px-4 py-3">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {keys.map((k) => (
                        <tr key={k.id} className="border-b border-[#e5e7eb] last:border-b-0 hover:bg-[#f9fafb] transition-colors">
                          <td className="px-4 py-3 type-mono text-[0.78rem]">{k.masked}</td>
                          <td className="px-4 py-3 type-mono text-[0.75rem] text-[#4b5563]">{k.mode}</td>
                          <td className="px-4 py-3 text-[0.85rem] text-[#4b5563]">{k.label ?? "-"}</td>
                          <td className="px-4 py-3 type-mono text-[0.74rem] text-[#4b5563]">
                            {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleDateString("en-GB") : "never"}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`type-mono text-[0.68rem] px-2 py-1 rounded-full border ${
                              k.active ? "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318]" : "border-[#e5e7eb] bg-[#f9fafb] text-[#4b5563]"
                            }`}>
                              {k.active ? "active" : "revoked"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </motion.section>

        {/* ── Quickstart: first charge beside the docs download ─────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-7 items-start">
          {/* The first-charge example sits beside the keys: mint a key,
              run the curl, watch it land — the order a new merchant
              actually works in. Webhooks follow below, for the step
              after the first charge succeeds. */}
          <motion.section {...sectionAnim(0.04)} className="overflow-x-hidden bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] p-4 sm:p-6 min-w-0">
            <div className="flex items-baseline justify-between gap-4 mb-3 flex-wrap">
              <h2 className="font-semibold text-[0.98rem] sm:text-[1.05rem] text-[#111827]">Your first charge</h2>
              <a href="/docs" className="font-semibold text-[0.82rem] sm:text-[0.86rem] text-[#d92d20] hover:underline">
                Full documentation
              </a>
            </div>
            {/* The curl wraps at every width: a long -H or -d line
                that stays on one line could force this block (and
                the whole page) wider than the viewport — that was
                the horizontal-overflow culprit here. */}
            <div className="min-w-0">
              <pre className="type-mono text-[0.7rem] sm:text-[0.76rem] leading-[1.6] sm:leading-[1.85] bg-[#f6f8fa] text-[#111827] border border-[#e5e7eb] rounded-lg p-4 sm:p-5 whitespace-pre-wrap break-words">
{`curl \\
  $KEVPAY_API_URL/v1/payment_intents \\
  -H "Authorization: Bearer sk_test_..." \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{
    "amount": 25000,
    "currency": "GHS",
    "method": "mobile_money",
    "network": "MTN",
    "customer": {
      "phone": "0244123456"
    },
    "reference": "order-001"
  }'`}
              </pre>
            </div>
            <p className="text-[0.8rem] sm:text-[0.84rem] text-[#4b5563] mt-3 leading-relaxed">
              Amounts are integers in pesewas. GH&#8373; 250.00 is 25000, never 250.00.
              {me?.merchant?.status !== "active" && " Live keys are issued once verification is approved."}
            </p>
          </motion.section>

          {/* Take the docs with you: the full reference as a file, for
              the IDE, the team wiki, or the 2am debugging session —
              plus the base URL every call starts from. The files are
              static, generated from the same source as the docs site. */}
          <motion.section {...sectionAnim(0.08)} className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] p-4 sm:p-6 min-w-0">
            <h2 className="font-semibold text-[0.98rem] sm:text-[1.05rem] mb-2 text-[#111827]">Take the docs with you</h2>
            <p className="text-[0.84rem] sm:text-[0.87rem] text-[#4b5563] leading-relaxed mb-4">
              The complete API reference as a download — every endpoint, field, error code and the
              webhook signature scheme in one file — and a Postman collection that mirrors it, ready
              to import and run.
            </p>
            <div className="flex items-center gap-2 flex-wrap mb-4">
              <code className="type-mono text-[0.74rem] sm:text-[0.8rem] bg-white border border-[#e5e7eb] text-[#111827] rounded-full px-3.5 py-2 break-all">
                {baseUrl}
              </code>
              <button
                type="button"
                onClick={copyBaseUrl}
                className="font-semibold text-[0.78rem] px-3.5 py-2 rounded-full border border-[#e5e7eb] text-[#111827] hover:border-[#9ca3af] active:scale-[0.97] transition cursor-pointer"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <div className="flex gap-2 flex-wrap">
              <a
                href="/docs/kevpay-api-reference.md"
                download
                className="font-semibold inline-flex items-center justify-center px-5 py-2.5 rounded-full bg-[#D92D20] text-white hover:bg-[#B42318] active:scale-[0.98] transition text-[0.85rem] sm:text-[0.88rem]"
              >
                API reference (.md)
              </a>
              <a
                href="/docs/kevpay-postman-collection.json"
                download
                className="font-semibold inline-flex items-center justify-center px-5 py-2.5 rounded-full border border-[#e5e7eb] text-[#111827] hover:border-[#9ca3af] active:scale-[0.98] transition text-[0.85rem] sm:text-[0.88rem]"
              >
                Postman collection (.json)
              </a>
            </div>
          </motion.section>
        </div>

      {/* Webhooks close the page: once the first charge works, the
          endpoint is what makes it real — without one, payments
          succeed while the merchant's server is never told. The
          component owns its own loading and error state. */}
      <motion.div {...sectionAnim(0.16)}>
        <WebhookEndpoints merchantActive={me?.merchant?.status === "active"} />
      </motion.div>
    </div>
  );
}
