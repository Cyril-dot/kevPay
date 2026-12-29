"use client";

import { useEffect, useState, useCallback } from "react";
import { api, ApiError, SESSION_BASE } from "@/lib/api";
import { Dialog, DialogActions, DialogButton } from "@/components/admin/Dialog";
import { EmptyState, FilterChips, LoadingState, Notice, PageHeader, Pill } from "@/components/admin/ui";

interface App {
  id: string; public_id: string; status: string; legal_name: string | null;
  trading_name: string | null; business_type: string | null; sector: string | null;
  tin: string | null; registration_number: string | null; website: string | null;
  city: string | null; region: string | null; volume: string | null;
  submitted_at: string | null; review_due_at: string | null; created_at: string;
  email: string; full_name: string | null;
  owners: number; peps: number; id_passed: number; id_attempts: number; accounts: number;
  requested_commission_bps: number | null; contact_name: string | null;
  contact_phone: string | null; contact_email: string | null;
}

interface Detail {
  application: Record<string, unknown>;
  owners: Array<Record<string, unknown>>;
  verifications: Array<Record<string, unknown>>;
  documents: Array<Record<string, unknown>>;
  accounts: Array<Record<string, unknown>>;
  terms: Array<Record<string, unknown>>;
}

const TONE: Record<string, string> = {
  submitted: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
  under_review: "border-[#E8A13A]/50 bg-[#E8A13A]/10 text-[#7A5510]",
  more_info_needed: "border-[#e5e7eb] bg-white text-[#4b5563]",
  approved: "border-[#15803d]/40 bg-[#15803d]/10 text-[#166534]",
  rejected: "border-[#E5484D]/50 bg-[#E5484D]/10 text-[#C62F35]",
  draft: "border-[#e5e7eb] bg-white text-[#4b5563]",
};

type PendingAction = { app: App; action: "approve" | "reject" | "request-info" };

export default function Applications() {
  const [rows, setRows] = useState<App[] | null>(null);
  const [status, setStatus] = useState("submitted");
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [pendingText, setPendingText] = useState("");

  const load = useCallback(() => {
    const q = status ? `?status=${status}` : "";
    api<{ data: App[] }>(`/admin/applications${q}`).then((r) => setRows(r.data)).catch((e) => { setRows([]); setNote({ tone: "warn", text: `Could not load applications: ${(e as Error).message}` }); });
  }, [status]);

  useEffect(() => { load(); }, [load]);

  async function openDetail(publicId: string) {
    if (open === publicId) { setOpen(null); setDetail(null); return; }
    setOpen(publicId);
    setDetail(null);
    try { setDetail(await api<Detail>(`/admin/applications/${publicId}`)); }
    catch (e) { setNote({ tone: "warn", text: (e as Error).message }); }
  }

  /**
   * Every decision runs through here. claim fires immediately;
   * approve / reject / request-info first open a dialog (the
   * confirm and the reason capture that used to be window.confirm
   * and window.prompt), then run with the SAME payload the old
   * prompts produced: { reason, request }.
   */
  async function act(publicId: string, action: "claim" | "approve" | "reject" | "request-info", text: string | null = "") {
    setBusy(true);
    try {
      const r = await api<{ status: string; merchant_id?: string }>(
        `/admin/applications/${publicId}/${action}`,
        { method: "POST", body: JSON.stringify({ reason: text, request: text }) },
      );
      setNote({
        tone: "ok",
        text: r.merchant_id ? `Approved. Merchant ${r.merchant_id} is live.` : `${publicId}: ${r.status.replace(/_/g, " ")}.`,
      });
      setPending(null);
      setPendingText("");
      load();
      if (open === publicId) openDetail(publicId);
    } catch (e) {
      setNote({ tone: "warn", text: e instanceof ApiError ? e.message : "Failed." });
    } finally { setBusy(false); }
  }

  function requestAct(app: App, action: "approve" | "reject" | "request-info") {
    setPendingText("");
    setPending({ app, action });
  }

  return (
    <div className="grid gap-6">
      <PageHeader title="Applications">
        Oldest first. Approving lets an account take real money.
      </PageHeader>

      <FilterChips
        ariaLabel="Status filter"
        options={["submitted", "under_review", "more_info_needed", "approved", "rejected", ""]
          .map((s) => ({ value: s, label: (s || "all").replace(/_/g, " ") }))}
        value={status}
        onChange={setStatus}
      />

      {note && <Notice tone={note.tone}>{note.text}</Notice>}

      {rows === null && <LoadingState label="Loading applications" />}
      {rows?.length === 0 && (
<EmptyState title="Nothing here">No applications with this status.</EmptyState>
      )}

      <div className="grid gap-3">
        {rows?.map((a) => {
          const overdue = a.review_due_at && new Date(a.review_due_at) < new Date();
          return (
            <div key={a.id} className={`bg-white border rounded-2xl overflow-hidden shadow-[0_10px_30px_-20px_rgba(17,24,39,0.35)] ${overdue ? "border-[#E5484D]/60" : "border-[#e5e7eb]"}`}>
              <button
                onClick={() => openDetail(a.public_id)}
                aria-expanded={open === a.public_id}
                className="w-full text-left p-4 sm:p-5 cursor-pointer hover:bg-[#f9fafb] transition-colors"
              >
                <div className="flex gap-2 items-center flex-wrap mb-2">
                  <span className="type-label text-[1.05rem] text-[#111827]">
                    {a.legal_name ?? a.full_name ?? "Unnamed"}
                  </span>
                  <span className={`type-mono text-[0.68rem] px-2 py-1 rounded-full border ${TONE[a.status] ?? TONE.draft}`}>
                    {a.status.replace(/_/g, " ")}
                  </span>
                  {overdue && <Pill tone="red">past due</Pill>}
                  <span className="type-mono text-[0.74rem] text-[#4b5563] ml-auto">
                    {a.review_due_at ? `due ${new Date(a.review_due_at).toLocaleDateString("en-GB")}` : "not submitted"}
                  </span>
                </div>
                <div className="flex gap-x-5 gap-y-1 flex-wrap type-mono text-[0.76rem] text-[#4b5563]">
                  <span>{a.email}</span>
                  {a.contact_name && <span>{a.contact_name}{a.contact_phone ? ` · ${a.contact_phone}` : ""}</span>}
                  {a.contact_email && a.contact_email !== a.email && <span>{a.contact_email}</span>}
                  {a.requested_commission_bps != null && <span>requests {a.requested_commission_bps / 100}% commission</span>}
                </div>
              </button>

              {open === a.public_id && (
                <div className="border-t border-[#e5e7eb] p-4 sm:p-5 bg-[#f9fafb]">
                  {!detail && <p className="text-[0.87rem] text-[#4b5563]">Loading details</p>}
                  {detail && (
                    <div className="grid gap-5">
                      <Section title="Business">
                        <Facts pairs={([
                          ["Registered name", a.legal_name],
                          ["Trading name", a.trading_name],
                          ["Applicant", a.email],
                          ["Contact", a.contact_name],
                          ["Contact phone", a.contact_phone],
                          ["Contact email", a.contact_email],
                          ["Requested commission", a.requested_commission_bps != null ? `${a.requested_commission_bps / 100}% on withdrawals` : null],
                        ] as Array<[string, unknown]>).filter(([, v]) => v != null && v !== "")} />
                      </Section>

                      <Section title="Documents">
                        <Documents detail={detail} />
                      </Section>

                      <Section title="Terms">
                        {detail.terms.length < 3 && <Warn>Terms not fully accepted (all 3 documents required). Cannot approve.</Warn>}
                        {detail.terms.map((t, i) => (
                          <p key={i} className="text-[0.85rem] text-[#4b5563] type-mono">
                            {String(t.document)} v{String(t.version)} &middot;{" "}
                            {new Date(String(t.accepted_at)).toLocaleString("en-GB")} &middot; {String(t.ip ?? "no ip")}
                          </p>
                        ))}
                      </Section>

                      <div className="flex gap-2 flex-wrap pt-2">
                        {a.status === "submitted" && (
                          <Act onClick={() => act(a.public_id, "claim")} busy={busy} tone="neutral">Claim for review</Act>
                        )}
                        {["submitted", "under_review", "more_info_needed"].includes(a.status) && (
                          <>
                            <Act onClick={() => requestAct(a, "approve")} busy={busy} tone="go">Approve and go live</Act>
                            <Act onClick={() => requestAct(a, "request-info")} busy={busy} tone="neutral">Ask for more</Act>
                            <Act onClick={() => requestAct(a, "reject")} busy={busy} tone="stop">Reject</Act>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Dialog
        open={pending !== null}
        onClose={() => setPending(null)}
        title={pending ? `${pending.action === "approve" ? "Approve" : pending.action === "reject" ? "Reject" : "Ask for more"} — ${pending.app.legal_name ?? pending.app.full_name ?? pending.app.public_id}` : ""}
      >
        {pending?.action === "approve" && (
          <p className="text-[0.9rem] text-[#4b5563]">
            Approving creates the merchant and issues live keys. They can take real money immediately. Continue?
          </p>
        )}
        {pending && pending.action !== "approve" && (
          <>
            <p className="text-[0.9rem] text-[#4b5563]">
              {pending.action === "reject"
                ? "Why is this being rejected? The applicant will be shown this."
                : "What else do you need? The applicant will be shown this and can resubmit."}
            </p>
            <textarea
              value={pendingText}
              onChange={(e) => setPendingText(e.target.value)}
              rows={3}
              autoFocus
              className="w-full mt-3 px-3.5 py-2.5 rounded-xl bg-white border-2 border-[#e5e7eb] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/10 outline-none text-[0.92rem] resize-none"
            />
          </>
        )}
        <DialogActions>
          <DialogButton onClick={() => setPending(null)}>Cancel</DialogButton>
          <DialogButton
            tone={pending?.action === "approve" ? "go" : pending?.action === "reject" ? "stop" : "dark"}
            busy={busy}
            onClick={() => {
              if (!pending) return;
              if (pending.action !== "approve" && !pendingText.trim()) return;
              act(pending.app.public_id, pending.action, pendingText.trim());
            }}
          >
            {busy ? "Saving…" : pending?.action === "approve" ? "Approve and go live" : pending?.action === "reject" ? "Reject" : "Send request"}
          </DialogButton>
        </DialogActions>
      </Dialog>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="type-mono text-[0.66rem] tracking-[0.14em] uppercase text-[#4b5563] mb-2">{title}</h3>
      <div className="grid gap-2">{children}</div>
    </section>
  );
}

function Facts({ pairs }: { pairs: Array<[string, unknown]> }) {
  return (
    <dl className="bg-white border border-[#e5e7eb] rounded-xl px-4 py-3 grid sm:grid-cols-2 gap-x-6 gap-y-2">
      {pairs.map(([k, v]) => (
        <div key={k} className="flex flex-col sm:flex-row gap-0.5 sm:gap-2 text-[0.86rem]">
          <dt className="text-[#4b5563] sm:min-w-[120px]">{k}</dt>
          <dd className={`break-words ${v ? "text-[#111827]" : "text-[#C62F35]"}`}>{v ? String(v) : "missing"}</dd>
        </div>
      ))}
    </dl>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[0.86rem] bg-[#E5484D]/10 border border-[#E5484D]/50 text-[#C62F35] rounded-xl px-4 py-2.5">
      {children}
    </p>
  );
}
function Act({ children, onClick, busy, tone }: {
  children: React.ReactNode; onClick: () => void; busy: boolean; tone: "go" | "stop" | "neutral";
}) {
  const tones = {
    go: "bg-[#D92D20] border-[#D92D20] text-white hover:bg-[#B42318]",
    stop: "border-[#E5484D]/50 text-[#C62F35] hover:bg-[#E5484D]/10",
    neutral: "border-[#e5e7eb] text-[#4b5563] hover:bg-white",
  };
  return (
    <button onClick={onClick} disabled={busy}
      className={`type-label text-[0.86rem] px-4 py-2 rounded-full border cursor-pointer transition-colors disabled:opacity-40 ${tones[tone]}`}>
      {children}
    </button>
  );
}

const DOC_LABELS: Record<string, string> = {
  ghana_card_front: "Ghana Card — front",
  ghana_card_back: "Ghana Card — back",
  selfie: "Selfie",
  business_registration: "Business registration",
  proof_of_address: "Proof of address",
};

/**
 * The identity documents on this application, Ghana Card first.
 * Images load through the authenticated, access-logged view
 * endpoint (fetch with the session cookie → blob → object URL).
 * No public URLs ever touch an ID photo.
 */
function Documents({ detail }: { detail: Detail }) {
  const docs = [...detail.documents].sort((a, b) => {
    const rank = (d: Record<string, unknown>) =>
      d.doc_type === "ghana_card_front" ? 0 : d.doc_type === "ghana_card_back" ? 1 : 2;
    return rank(a) - rank(b);
  });
  const owner = detail.owners.find((o) => o.ghana_card_number);
  const cardNumber =
    (detail.application.ghana_card_number as string | null) ??
    (owner?.ghana_card_number as string | null) ??
    null;
  const hasFront = docs.some((d) => d.doc_type === "ghana_card_front");
  const hasBack = docs.some((d) => d.doc_type === "ghana_card_back");

  return (
    <div className="grid gap-3">
      {cardNumber ? (
        <Facts
          pairs={[
            ["Ghana Card number", cardNumber],
            ...(owner?.full_name ? [["Card holder", String(owner.full_name)] as [string, unknown]] : []),
          ]}
        />
      ) : (
        <Warn>No Ghana Card number on file.</Warn>
      )}
      {(!hasFront || !hasBack) && (
        <Warn>
          Ghana Card incomplete: {!hasFront && !hasBack ? "front and back missing" : !hasFront ? "front missing" : "back missing"}.
        </Warn>
      )}
      {docs.length === 0 && (
        <p className="text-[0.86rem] text-[#4b5563]">No documents uploaded.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {docs.map((d) => (
          <DocImage key={String(d.id)} doc={d} />
        ))}
      </div>
    </div>
  );
}

function DocImage({ doc }: { doc: Record<string, unknown> }) {
  const [url, setUrl] = useState<string | null>(null);
  const [isPdf, setIsPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const label = DOC_LABELS[String(doc.doc_type)] ?? String(doc.doc_type).replace(/_/g, " ");

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`${SESSION_BASE}/admin/documents/${String(doc.id)}/view`, {
          credentials: "include",
          cache: "no-store",
        });
        if (!res.ok) {
          let message = `Could not load this document (${res.status}).`;
          try {
            const body = (await res.json()) as { error?: { message?: string } };
            if (body.error?.message) message = body.error.message;
          } catch {
            // Non-JSON error body: keep the plain message.
          }
          throw new Error(message);
        }
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setIsPdf(blob.type === "application/pdf");
        setUrl(objectUrl);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load this document.");
        }
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [doc.id, attempt]);

  return (
    <figure className="bg-white border border-[#e5e7eb] rounded-xl p-3 grid gap-2 min-w-0">
      <figcaption className="min-w-0">
        <span className="type-label block text-[0.86rem] text-[#111827]">{label}</span>
        <span className="block text-[0.76rem] text-[#4b5563] truncate">
          {doc.original_filename ? `${String(doc.original_filename)} · ` : ""}
          {doc.uploaded_at
            ? `uploaded ${new Date(String(doc.uploaded_at)).toLocaleString("en-GB")}`
            : "upload time unknown"}
          {doc.approved === true ? " · approved" : ""}
          {doc.reject_reason ? ` · rejected: ${String(doc.reject_reason)}` : ""}
        </span>
      </figcaption>
      {error ? (
        <div className="grid gap-2">
          <p className="text-[0.84rem] text-[#C62F35] bg-[#FDECEC] border border-[#E5484D]/50 rounded-xl px-3 py-2.5 break-words">
            {error}
          </p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="type-label text-[0.82rem] px-4 py-2 rounded-full border border-[#e5e7eb] text-[#4b5563] hover:bg-[#f9fafb] cursor-pointer justify-self-start min-h-[40px]"
          >
            Try again
          </button>
        </div>
      ) : !url ? (
        <div className="h-[180px] rounded-lg bg-[#f3f4f6] grid place-items-center">
          <p className="text-[0.84rem] text-[#4b5563]">Loading image</p>
        </div>
      ) : isPdf ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="type-label text-[0.85rem] text-[#d92d20] hover:underline py-2"
        >
          Open PDF document
        </a>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated blob, no public URL
        <img
          src={url}
          alt={label}
          className="w-full max-h-[320px] object-contain rounded-lg bg-[#f9fafb] border border-[#e5e7eb]"
        />
      )}
    </figure>
  );
}
