"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Rows, GhostButton } from "@/components/dashboard/bits";
import { Button } from "@/components/ui/Button";
import { useMe, useDemo } from "@/components/dashboard/Shell";
import { demoWebhooks } from "@/lib/demo";
import { api, ApiError } from "@/lib/api";

/**
 * Webhook endpoint management for the Developers page.
 *
 * RESPONSIVE STRATEGY
 *
 * No table. The API keys table above uses `min-w-[640px]` inside a horizontal
 * scroller, which works there because every cell is short. A webhook row holds
 * a full URL, and a URL inside a horizontally scrolling table on a phone is
 * unreadable — you scroll sideways to find the state column, lose the URL, and
 * scroll back.
 *
 * So this renders as plain rows with hairline dividers at every width,
 * and simply widens its internal grid at sm/lg. Rows degrade to phones
 * for free and lose nothing on desktop, because there are rarely more
 * than a handful of endpoints.
 *
 * Touch targets are >= 44px (`py-2.5` on a 0.86rem button clears it). The
 * secret panel wraps with `break-all` — a whsec_ is 38 characters and will
 * otherwise blow out the viewport on a 360px screen.
 */

interface Endpoint {
  id: string;
  mode: string;
  url: string;
  masked: string;
  events: string[];
  active: boolean;
  createdAt: string;
  lastDeliveredAt: string | null;
  deadCount: number;
}

export function WebhookEndpoints({ merchantActive }: { merchantActive: boolean }) {
  const me = useMe();
  const demo = useDemo();
  const loadGen = useRef(0);
  const [items, setItems] = useState<Endpoint[] | null>(null);
  const [fresh, setFresh] = useState<{ secret: string; note: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<"test" | "live">("test");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(() => {
    if (demo) {
      setItems(demoWebhooks());
      setError(null);
      return;
    }
    const gen = ++loadGen.current;
    api<{ data: Endpoint[] }>("/me/webhooks")
      .then((r) => { if (gen === loadGen.current) setItems(r.data); })
      .catch((e) => {
        if (gen !== loadGen.current) return;
        setItems([]);
        // 501 means the deployment has no vault key. That is an operator
        // problem, not a merchant one, so say so plainly instead of showing
        // an empty list that looks like their data vanished.
        setError(e instanceof ApiError ? e.message : "Could not load your endpoints.");
      });
  }, [demo]);

  /* Don't fire until /me has answered — a call fired while the
     Shell is still deciding demo vs live can resolve after the
     demo data lands and wipe it out. */
  useEffect(() => { if (me) load(); }, [load, me]);

  async function create() {
    setError(null);
    setFresh(null);
    setBusy(true);
    if (demo) {
      const secret = `whsec_demo_${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 8)}`;
      setFresh({ secret, note: "Demo endpoint — this secret is a sample. Register it for real once the backend is live." });
      setItems((prev) => [
        {
          id: `wh_demo_${Date.now()}`, mode, url: url.trim(),
          masked: `${secret.slice(0, 6)}••••••••${secret.slice(-4)}`,
          events: ["payment.succeeded"], active: true,
          createdAt: new Date().toISOString(), lastDeliveredAt: null, deadCount: 0,
        },
        ...(prev ?? []),
      ]);
      setUrl("");
      setBusy(false);
      return;
    }
    try {
      const r = await api<{ secret: string; message: string }>("/me/webhooks", {
        method: "POST",
        body: JSON.stringify({ url: url.trim(), mode }),
      });
      setFresh({ secret: r.secret, note: r.message });
      setUrl("");
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not register that endpoint.");
    } finally {
      setBusy(false);
    }
  }

  async function rotate(id: string) {
    setError(null);
    setFresh(null);
    if (demo) {
      const secret = `whsec_demo_${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 8)}`;
      setFresh({ secret, note: "Demo rotation — this secret is a sample. Rotate it for real once the backend is live." });
      setItems((prev) => prev?.map((e) => (e.id === id ? { ...e, masked: `${secret.slice(0, 6)}••••••••${secret.slice(-4)}` } : e)) ?? prev);
      return;
    }
    try {
      const r = await api<{ secret: string; message: string }>(`/me/webhooks/${id}/rotate`, { method: "POST" });
      setFresh({ secret: r.secret, note: r.message });
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not rotate that secret.");
    }
  }

  async function disable(id: string) {
    setError(null);
    if (demo) {
      setItems((prev) => prev?.map((e) => (e.id === id ? { ...e, active: false } : e)) ?? prev);
      return;
    }
    try {
      await api(`/me/webhooks/${id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not disable that endpoint.");
    }
  }

  function copy(secret: string) {
    navigator.clipboard?.writeText(secret).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <section className="grid gap-4">
      <div>
        <h2 className="font-semibold text-[1.05rem] text-[#111827]">Webhook endpoints</h2>
        <p className="text-[0.87rem] text-[#4b5563] mt-1 max-w-[62ch]">
          Where we POST when a payment resolves. A customer returning to your site is not
          proof of payment — ship goods on the webhook.
        </p>
      </div>

      {/* Shown once, loudly. Same treatment as a freshly minted API key,
          because the recovery story is identical: there isn't one. */}
      {fresh && (
        <div className="bg-[#E5484D]/10 border-2 border-[#E5484D]/60 rounded-lg p-4 sm:p-5">
          <p className="font-semibold text-[0.9rem] sm:text-[0.95rem] text-[#C62F35] mb-2">
            Copy this now. It will not be shown again.
          </p>
          <code className="type-mono text-[0.72rem] sm:text-[0.8rem] block bg-[#f9fafb] border border-[#e5e7eb] text-[#111827] rounded-xl px-3 py-3 break-all">
            {fresh.secret}
          </code>
          <div className="flex flex-wrap items-center gap-3 mt-3">
            <GhostButton size="sm" onClick={() => copy(fresh.secret)}>
              {copied ? "Copied" : "Copy"}
            </GhostButton>
            <p className="text-[0.8rem] text-[#7A5510] flex-1 min-w-[16ch]">{fresh.note}</p>
          </div>
        </div>
      )}

      {error && (
        <p className="text-[0.87rem] bg-[#E8A13A]/10 border border-[#E8A13A]/50 text-[#7A5510] rounded-xl px-4 py-3">
          {error}
        </p>
      )}

      {/* Add form. Stacks on phones, one row from sm up. Note there is no
          <form> element — submission is an onClick handler. */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-[0_1px_16px_rgba(17,24,39,0.05)] p-4 sm:p-5 grid gap-3 min-w-0">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <label className="grid gap-1.5">
            <span className="type-mono text-[0.65rem] tracking-[0.12em] uppercase text-[#6b7280]">
              Endpoint URL
            </span>
            <input
              type="url"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://yourshop.com/hooks/kevpay"
              className="w-full type-mono text-[0.82rem] bg-white border border-[#e5e7eb] text-[#111827] placeholder:text-[#6b7280] rounded-xl px-3.5 py-2.5 focus:outline-none focus:border-[#D92D20] focus:ring-2 focus:ring-[#D92D20]/15"
            />
          </label>

          <label className="grid gap-1.5">
            <span className="type-mono text-[0.65rem] tracking-[0.12em] uppercase text-[#6b7280]">Mode</span>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as "test" | "live")}
              className="w-full sm:w-auto type-mono text-[0.82rem] bg-white border border-[#e5e7eb] text-[#111827] rounded-xl px-3.5 py-2.5 focus:outline-none focus:border-[#D92D20]"
            >
              <option value="test">test</option>
              <option value="live" disabled={!merchantActive}>
                live{merchantActive ? "" : " — after verification"}
              </option>
            </select>
          </label>

          <Button variant="dark" size="sm" onClick={create} disabled={busy || !url.trim()}>
            {busy ? "Adding…" : "Add endpoint"}
          </Button>
        </div>
        <p className="text-[0.79rem] text-[#4b5563]">
          HTTPS only. In test mode <code className="type-mono">http://localhost</code> is accepted,
          but our servers cannot reach your laptop — use ngrok to receive real deliveries.
        </p>
      </div>

      {items === null && <Rows n={2} />}

      {items?.length === 0 && (
        <p className="text-[0.87rem] text-[#4b5563] border-t border-[#e5e7eb] pt-4">
          No endpoints yet. Until you add one, payments will succeed and your server will never
          be told.
        </p>
      )}

      <div className="divide-y divide-[#e5e7eb] border-t border-[#e5e7eb]">
      {items?.map((e) => (
        <div
          key={e.id}
          className={`py-4 sm:py-5 grid gap-3 ${e.active ? "" : "opacity-60"}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
            {/* min-w-0 lets the URL truncate instead of forcing the flex row wide */}
            <div className="min-w-0 flex-1">
              <p className="type-mono text-[0.78rem] sm:text-[0.82rem] break-all">{e.url}</p>
              <p className="type-mono text-[0.7rem] text-[#6b7280] mt-1">{e.masked}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="type-mono text-[0.68rem] px-2 py-1 rounded-full border border-[#e5e7eb] bg-[#f9fafb] text-[#4b5563]">
                {e.mode}
              </span>
              <span
                className={`type-mono text-[0.68rem] px-2 py-1 rounded-full border ${
                  e.active
                    ? "border-[#d1d5db] bg-[#f3f4f6] text-[#111827]"
                    : "border-[#e5e7eb] bg-[#f9fafb] text-[#4b5563]"
                }`}
              >
                {e.active ? "active" : "disabled"}
              </span>
            </div>
          </div>

          {/* Every dead letter is a payment this merchant was never told about.
              It belongs on the screen, not only in our logs. */}
          {e.deadCount > 0 && (
            <p className="text-[0.8rem] bg-[#E5484D]/10 border border-[#E5484D]/50 text-[#C62F35] rounded-xl px-3 py-2">
              {e.deadCount} event{e.deadCount === 1 ? "" : "s"} gave up after all retries. Those
              payments were never delivered to you — reconcile them from the Payments page.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="type-mono text-[0.72rem] text-[#6b7280]">
              {e.lastDeliveredAt
                ? `last delivery ${new Date(e.lastDeliveredAt).toLocaleString("en-GB")}`
                : "no deliveries yet"}
            </p>
            {e.active && (
              <div className="flex gap-2">
                <GhostButton size="sm" onClick={() => rotate(e.id)}>
                  Rotate secret
                </GhostButton>
                <GhostButton size="sm" onClick={() => disable(e.id)}>
                  Disable
                </GhostButton>
              </div>
            )}
          </div>
        </div>
      ))}
      </div>
    </section>
  );
}
