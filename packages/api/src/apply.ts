import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { readCookie, hashToken, MERCHANT_COOKIE } from "@kevpay/identity";
import type { SessionRepo, DocumentStore, DocumentType } from "@kevpay/db";
import { parseDataUrl, DOCUMENT_TYPES } from "@kevpay/db";

/**
 * Becoming a merchant.
 *
 * A user account and a merchant account are different things. You
 * sign up, look around, read the docs, then apply. The application
 * is a deliberate act with a decision attached, not a checkbox on
 * a signup form.
 *
 * THE REVIEW WINDOW
 * Seven days, stored on the row at submission rather than computed
 * on read. If the policy changes later, nobody who already applied
 * silently gets a different promise than the one they were given.
 */

const REVIEW_DAYS = 7;

/**
 * The current revision of the merchant agreement.
 *
 * Bump this when the documents change. Existing merchants keep their
 * recorded acceptance of the old version, and the dashboard can then
 * ask them to accept the new one, which is what "we updated our terms"
 * actually requires.
 */
const TERMS_VERSION = "2026-08-01";


export interface ApplyDeps {
  readonly sessions: SessionRepo;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly sql: any;
  readonly log: (level: "info" | "warn" | "error", msg: string, fields?: Record<string, unknown>) => void;
  /** Verification vendor. Absent means identity goes to manual review. */
  readonly identityVendor?: IdentityVendor;
  /** Encrypted document storage. Absent means uploads are refused. */
  readonly documents?: DocumentStore;
}

/**
 * The verification provider.
 *
 * Deliberately an interface with one implementation swapped in at
 * boot, because this is the piece most likely to change: pricing,
 * coverage and accuracy on African faces all vary, and being able
 * to move vendors without touching the application flow is worth
 * the indirection.
 *
 * Note what does NOT cross this boundary in either direction: no
 * image is returned, and nothing image-shaped is stored.
 */
export interface IdentityVendor {
  readonly name: string;
  submitBiometricKyc(input: {
    jobId: string;
    idType: string;
    idNumber: string;
    firstName: string;
    lastName: string;
    /** base64 selfie frames. Forwarded, never persisted. */
    images: string[];
  }): Promise<{
    providerJobId: string;
    status: "pending" | "passed" | "failed" | "manual_review";
    livenessPassed?: boolean;
    faceMatchPassed?: boolean;
    idAuthorityChecked?: boolean;
    resultCode?: string;
    resultText?: string;
  }>;
}

export async function handleApplyRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  deps: ApplyDeps,
): Promise<boolean> {
  if (!path.startsWith("/v1/apply")) return false;

  const token = readCookie(req.headers.cookie, MERCHANT_COOKIE);
  const subject = token ? await deps.sessions.resolve(hashToken(token)) : null;
  if (!subject || subject.kind !== "merchant") {
    return send(res, 401, { error: { code: "not_authenticated", message: "Sign in to continue." } });
  }
  const userId = subject.userId;

  /* ---------------- read the current application ---------------- */
  if (req.method === "GET" && path === "/v1/apply") {
    const [app] = (await deps.sql`
      SELECT * FROM merchant_applications
      WHERE user_id = ${userId}::uuid
      ORDER BY created_at DESC LIMIT 1
    `) as Array<Record<string, unknown>>;

    if (!app) return send(res, 200, { application: null });

    /**
     * The supplementary lists are fetched tolerantly.
     *
     * The application row is what decides which screen the user
     * sees. Owners, documents and verifications only populate parts
     * of it. Letting one failing sub-query take down the whole
     * response meant a user landed back on "Start application" with
     * no explanation, which is indistinguishable from the button
     * being broken.
     *
     * Failures are logged and reported in `partial` so the problem
     * is visible rather than silent.
     */
    const partial: string[] = [];
    const tolerant = async <T>(name: string, run: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await run();
      } catch (err) {
        deps.log("error", `could not load ${name} for application`, { applicationId: app.id, error: String(err) });
        partial.push(name);
        return fallback;
      }
    };

    const appId = app.id as string;

    const owners = await tolerant("owners", async () => (await deps.sql`
      SELECT id, full_name, role, ownership_percent, is_pep, pep_detail, verified_at
      FROM business_owners WHERE application_id = ${appId}::uuid ORDER BY created_at
    `) as Array<Record<string, unknown>>, []);

    const verifications = await tolerant("verifications", async () => (await deps.sql`
      SELECT id, status, liveness_passed, face_match_passed, id_authority_checked,
             result_text, attempted_at, id_type, id_number_last4
      FROM identity_verifications WHERE application_id = ${appId}::uuid
      ORDER BY attempted_at DESC
    `) as Array<Record<string, unknown>>, []);

    // doc_type::text so this still reads on a pre-042 database,
    // where the column is the old enum. deleted_at rides along so
    // the UI never shows a purged document as still uploaded.
    const docs = await tolerant("documents", async () => (await deps.sql`
      SELECT id, doc_type::text AS doc_type, original_filename, uploaded_at,
             approved, reject_reason, deleted_at
      FROM kyb_documents WHERE application_id = ${appId}::uuid ORDER BY uploaded_at
    `) as Array<Record<string, unknown>>, []);

    const accounts = await tolerant("settlement account", async () => (await deps.sql`
      SELECT kind, account_number, account_name, network, enquiry_name, verified
      FROM settlement_accounts WHERE application_id = ${appId}::uuid LIMIT 1
    `) as Array<Record<string, unknown>>, []);

    return send(res, 200, jsonSafe({
      application: app,
      owners,
      verifications,
      documents: docs,
      settlementAccount: accounts[0] ?? null,
      reviewDays: REVIEW_DAYS,
      partial: partial.length ? partial : undefined,
    }));
  }

  /* ---------------- start an application ---------------- */
  if (req.method === "POST" && path === "/v1/apply") {
    const [open] = (await deps.sql`
      SELECT id, public_id, status FROM merchant_applications
      WHERE user_id = ${userId}::uuid AND status NOT IN ('approved','rejected')
    `) as Array<Record<string, string>>;

    // Idempotent: clicking "become a merchant" twice returns the
    // application you already have rather than starting a second one.
    if (open) return send(res, 200, { id: open.public_id, status: open.status, existing: true });

    const id = randomUUID();
    const publicId = `app_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    await deps.sql`
      INSERT INTO merchant_applications (id, public_id, user_id, status)
      VALUES (${id}::uuid, ${publicId}, ${userId}::uuid, 'draft'::application_status)
    `;
    deps.log("info", "merchant application started", { userId, publicId });
    return send(res, 201, { id: publicId, status: "draft" });
  }

  // Migration 019 adds requested_commission_bps + the contact columns to
  // merchant_applications. Until it has been run against a given database
  // those columns do not exist and any statement naming them fails with
  // SQLSTATE 42703 — the same trap that froze the admin settings toggles.
  // Probe once per request and degrade: pre-019 the business fields still
  // save, and the commission request (advisory — the admin-set rate is
  // final) simply is not stored yet.
  const hasApplicationFeeColumns = async (): Promise<boolean> => {
    try {
      const rows = await deps.sql`
        SELECT 1 AS ok FROM information_schema.columns
        WHERE table_schema = 'kevpay' AND table_name = 'merchant_applications' AND column_name = 'requested_commission_bps'
        LIMIT 1
      ` as Array<{ ok: number }>;
      return rows.length > 0;
    } catch { return false; }
  };


  /* ---------------- save a step ---------------- */
  if (req.method === "PATCH" && path === "/v1/apply") {
    const body = await readJson(req);
    const app = await openApplication(deps, userId);
    if (!app) return send(res, 404, { error: { code: "no_application", message: "Start an application first." } });
    if (app.status !== "draft" && app.status !== "more_info_needed") {
      return send(res, 409, {
        error: { code: "locked", message: "This application is under review and cannot be edited." },
      });
    }

    // The withdrawal commission the applicant is ASKING for (migration
    // 019). Validated strictly — a garbage rate must be a 400 here, not
    // a NaN quietly persisted — but a request is all it is: an admin
    // override is final, and the platform default applies underneath.
    const commission = parseRequestedCommissionBps(body);
    if (!commission.ok) {
      return send(res, 400, {
        error: {
          code: "invalid_commission",
          message: "requested_commission_bps must be a whole number of basis points between 0 and 10000 (0%–100%).",
        },
      });
    }

    // Whitelisted columns only. Never build SQL from client keys.
    if (await hasApplicationFeeColumns()) {
      await deps.sql`
        UPDATE merchant_applications SET
          legal_name = COALESCE(${str(body.legal_name)}, legal_name),
          trading_name = COALESCE(${str(body.trading_name)}, trading_name),
          contact_name = COALESCE(${str(body.contact_name)}, contact_name),
          contact_phone = COALESCE(${str(body.contact_phone)}, contact_phone),
          contact_email = COALESCE(${str(body.contact_email)}, contact_email),
          requested_commission_bps = COALESCE(${commission.value}::int, requested_commission_bps)
        WHERE id = ${app.id}::uuid
      `;
    } else {
      // Pre-migration-019: save everything that has a column today.
      await deps.sql`
        UPDATE merchant_applications SET
          legal_name = COALESCE(${str(body.legal_name)}, legal_name),
          trading_name = COALESCE(${str(body.trading_name)}, trading_name)
        WHERE id = ${app.id}::uuid
      `;
    }

    return send(res, 200, { ok: true });
  }

  /* ---------------- beneficial owners ---------------- */
  if (req.method === "POST" && path === "/v1/apply/owners") {
    const body = await readJson(req);
    const app = await openApplication(deps, userId);
    if (!app) return send(res, 404, { error: { code: "no_application", message: "Start an application first." } });

    const name = str(body.full_name);
    if (!name) return send(res, 400, { error: { code: "name_required", message: "Full name is required." } });

    // A PEP is not barred, but must be declared with detail so the
    // reviewer can apply enhanced due diligence. The database has the
    // same constraint, so an omission cannot slip through.
    if (body.is_pep && !str(body.pep_detail)) {
      return send(res, 400, {
        error: {
          code: "pep_detail_required",
          message: "Describe the position held. Politically exposed persons are allowed, but need extra checks.",
        },
      });
    }


    const id = randomUUID();
    await deps.sql`
      INSERT INTO business_owners (id, application_id, full_name, role, ownership_percent,
                                   date_of_birth, nationality, phone, email,
                                   is_pep, pep_detail)
      VALUES (${id}::uuid, ${app.id}::uuid, ${name}, ${str(body.role) ?? "director"},
              ${num(body.ownership_percent)}, ${str(body.date_of_birth)}::date,
              ${str(body.nationality) ?? "Ghanaian"},
              ${str(body.phone)}, ${str(body.email)},
              ${Boolean(body.is_pep)}, ${str(body.pep_detail)})
    `;
    return send(res, 201, { id });
  }

  /* ---------------- document upload ---------------- */
  if (req.method === "POST" && path === "/v1/apply/documents") {
    const app = await openApplication(deps, userId);
    if (!app) return send(res, 404, { error: { code: "no_application", message: "Start an application first." } });
    if (!deps.documents) {
      return send(res, 503, {
        error: {
          code: "storage_unavailable",
          // Refusing is correct. Storing ID photographs unencrypted is not
          // a degraded mode worth offering.
          message: "Document storage is not configured. Set CREDENTIAL_VAULT_KEY.",
        },
      });
    }

    const body = await readJson(req);
    const docType = String(body.doc_type ?? "") as DocumentType;
    if (!(docType in DOCUMENT_TYPES)) {
      return send(res, 400, {
        error: { code: "unknown_document", message: `Not a document we accept: ${docType}` },
      });
    }

    let bytes: Buffer;
    let contentType: string;
    try {
      ({ bytes, contentType } = parseDataUrl(String(body.data ?? "")));
    } catch (err) {
      return send(res, 400, { error: { code: "invalid_file", message: String((err as Error).message) } });
    }

    let stored;
    try {
      stored = await deps.documents.put(bytes, contentType);
    } catch (err) {
      return send(res, 400, { error: { code: "rejected_file", message: String((err as Error).message) } });
    }

    // Replace rather than accumulate: re-uploading a document
    // should not leave the old one lying around for a reviewer to
    // compare against by accident. The new row lands first, then
    // the replaced rows AND their bytes go — deleting only the row
    // would leave orphaned ciphertext behind forever.
    const replaced = (await deps.sql`
      SELECT id, storage_key, storage_backend FROM kyb_documents
      WHERE application_id = ${app.id}::uuid AND doc_type::text = ${docType}
        AND reviewed_at IS NULL
    `) as Array<{ id: string; storage_key: string; storage_backend: string | null }>;

    const id = randomUUID();
    try {
      await deps.sql`
        INSERT INTO kyb_documents
          (id, application_id, doc_type, storage_key, storage_backend, encryption_key_id,
           sha256, size_bytes, content_type, original_filename, captured_live)
        VALUES (${id}::uuid, ${app.id}::uuid, ${docType}, ${stored.storageKey}, ${stored.backend},
                ${stored.keyId}, ${stored.sha256}, ${stored.sizeBytes}::bigint, ${contentType},
                ${str(body.filename)}, ${Boolean(body.captured_live)})
      `;
    } catch (err) {
      await deps.documents.remove(stored.storageKey, stored.backend).catch(() => {});
      throw err;
    }

    for (const old of replaced) {
      await deps.sql`DELETE FROM kyb_documents WHERE id = ${old.id}::uuid`;
      await deps.documents.remove(old.storage_key, old.storage_backend).catch((err) => {
        deps.log("error", "could not remove replaced document bytes", {
          applicationId: app.id, docType, error: String(err),
        });
      });
    }

    deps.log("info", "document uploaded", { applicationId: app.id, docType, bytes: stored.sizeBytes });
    return send(res, 201, { id, doc_type: docType, size: stored.sizeBytes });
  }

  /* ---------------- what is still missing ---------------- */
  if (req.method === "GET" && path === "/v1/apply/missing") {
    const app = await openApplication(deps, userId);
    if (!app) return send(res, 404, { error: { code: "no_application", message: "Start an application first." } });
    return send(res, 200, { missing: await missingRequirements(deps, app.id) });
  }

  /* ---------------- terms ---------------- */
  if (req.method === "POST" && path === "/v1/apply/accept-terms") {
    const body = await readJson(req);
    const app = await openApplication(deps, userId);
    if (!app) return send(res, 404, { error: { code: "no_application", message: "Start an application first." } });

    const documents = Array.isArray(body.documents) ? (body.documents as string[]) : [];
    if (!documents.length) {
      return send(res, 400, { error: { code: "nothing_accepted", message: "Nothing was accepted." } });
    }

    for (const doc of documents) {
      // Version is recorded per document. Re-accepting the same
      // version is a no-op; accepting a NEW version writes a new row,
      // so the history shows exactly what was agreed and when.
      await deps.sql`
        INSERT INTO terms_acceptances (user_id, application_id, document, version, ip, user_agent)
        VALUES (${userId}::uuid, ${app.id}::uuid, ${doc}, ${TERMS_VERSION},
                ${clientIp(req)}::inet, ${req.headers["user-agent"] ?? null})
        ON CONFLICT (user_id, document, version) DO NOTHING
      `;
    }

    deps.log("info", "terms accepted", { userId, documents, version: TERMS_VERSION });
    return send(res, 200, { accepted: documents, version: TERMS_VERSION });
  }

  /* ---------------- submit ---------------- */
  if (req.method === "POST" && path === "/v1/apply/submit") {
    const app = await openApplication(deps, userId);
    if (!app) return send(res, 404, { error: { code: "no_application", message: "Start an application first." } });

    // The commission request may ride along with the submission itself
    // (it is the form's last field). Same validation as the PATCH.
    const body = await readJson(req);
    const commission = parseRequestedCommissionBps(body);
    if (!commission.ok) {
      return send(res, 400, {
        error: {
          code: "invalid_commission",
          message: "requested_commission_bps must be a whole number of basis points between 0 and 10000 (0%–100%).",
        },
      });
    }
    if (commission.value !== null && await hasApplicationFeeColumns()) {
      // Pre-migration-019 the request has nowhere to live yet; submission
      // proceeds regardless — the request is advisory, the admin-set
      // rate is final, and a missing column must not block an applicant.
      await deps.sql`
        UPDATE merchant_applications
        SET requested_commission_bps = ${commission.value}::int
        WHERE id = ${app.id}::uuid
      `;
    }

    // Simple registration: name + agreement gate submission.
    const missing = await submissionBlockers(deps, app.id);
    if (missing.length) {
      return send(res, 400, {
        error: {
          code: "incomplete",
          message:
            missing.length === 1
              ? `One thing is still needed: ${missing[0].label.toLowerCase()}.`
              : `${missing.length} things are still needed.`,
          missing,
        },
      });
    }

    const due = new Date(Date.now() + REVIEW_DAYS * 24 * 60 * 60 * 1000);
    await deps.sql`
      UPDATE merchant_applications
      SET status = 'submitted'::application_status,
          submitted_at = now(),
          review_due_at = ${due.toISOString()}::timestamptz
      WHERE id = ${app.id}::uuid
    `;

    deps.log("info", "merchant application submitted", { userId, applicationId: app.id });
    return send(res, 200, {
      status: "submitted",
      reviewDueAt: due.toISOString(),
      message: `Submitted. We aim to decide within ${REVIEW_DAYS} days. Your test keys keep working meanwhile.`,
    });
  }

  return send(res, 404, { error: { code: "not_found", message: `No such endpoint: ${path}` } });
}

/* ------------------------------------------------------------------ */

/**
 * Simple registration (owner order, 2026-12-29): full name, email,
 * phone, password — then the agreement. No card, no business
 * paperwork. The checklist and the submission gate are the same
 * two things: a name on the application (the applicant's full
 * name) and all three agreement documents accepted.
 */
export interface MissingRequirement {
  step: number;
  field: string;
  label: string;
  blocking: boolean;
}

export async function missingRequirements(
  deps: ApplyDeps,
  applicationId: string,
): Promise<MissingRequirement[]> {
  return submissionBlockers(deps, applicationId);
}

export async function submissionBlockers(
  deps: ApplyDeps,
  applicationId: string,
): Promise<MissingRequirement[]> {
  const [app] = (await deps.sql`
    SELECT legal_name, contact_name FROM merchant_applications WHERE id = ${applicationId}::uuid
  `) as Array<{ legal_name: string | null; contact_name: string | null }>;

  const missing: MissingRequirement[] = [];
  if (!app?.legal_name && !app?.contact_name) {
    missing.push({ step: 0, field: "full_name", label: "Full name", blocking: true });
  }

  const [terms] = (await deps.sql`
    SELECT count(*)::int AS n FROM terms_acceptances
    WHERE application_id = ${applicationId}::uuid AND version = ${TERMS_VERSION}
  `) as Array<{ n: number }>;
  if (terms.n < 3) {
    missing.push({
      step: 0, field: "terms",
      label: "Accept the terms, privacy notice and acceptable use policy",
      blocking: true,
    });
  }
  return missing;
}

/**
 * The applicant's requested withdrawal commission, parsed strictly.
 *
 * Absent (or explicitly null) means "no request" and parses to a null
 * value with ok:true — silence is not an error. Anything present must
 * be a whole number of basis points in [0, 10000]; floats, strings
 * that are not numbers, and out-of-range values are a 400 at the
 * call site, never a coerced guess.
 */
function parseRequestedCommissionBps(
  body: Record<string, unknown>,
): { ok: true; value: number | null } | { ok: false } {
  const raw = body.requested_commission_bps;
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isInteger(value) || value < 0 || value > 10_000) return { ok: false };
  return { ok: true, value };
}

async function openApplication(deps: ApplyDeps, userId: string): Promise<{ id: string; status: string } | null> {
  const [app] = (await deps.sql`
    SELECT id, status FROM merchant_applications
    WHERE user_id = ${userId}::uuid AND status NOT IN ('approved','rejected')
    ORDER BY created_at DESC LIMIT 1
  `) as Array<{ id: string; status: string }>;
  return app ?? null;
}

function clientIp(req: IncomingMessage): string | null {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd) return fwd.split(",")[0].trim();
  return req.socket.remoteAddress ?? null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    // Selfie frames arrive here, so the ceiling is higher than for
    // ordinary JSON but still bounded.
    if (size > 8 * 1024 * 1024) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function send(res: ServerResponse, status: number, body: unknown): true {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
  return true;
}

function jsonSafe(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}
