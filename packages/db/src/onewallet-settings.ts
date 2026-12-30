/**
 * One Wallet gateway settings — the admin-set credentials store
 * (onewallet_settings table).
 *
 * SINGLE ROW, ADMIN-SET. The One Wallet adapter is registered
 * from these stored credentials ONLY — there is no env fallback
 * (see packages/api/src/providers.ts ensureOneWalletProvider).
 *
 * ONE SECRET, NO WEBHOOK SECRET. The Bearer API key
 * (ok_live_… / ok_test_…) is ENCRYPTED at rest with the Vault
 * (AES-256-GCM), because it must be recoverable to authenticate
 * every call. Webhook deliveries are Ed25519-signed against
 * One Wallet's published public keys — there is no webhook
 * secret and no callback token to store, and none must be
 * invented: the ingress route is the tokenless
 * /provider/onewallet/callback, gated by the signature itself.
 *
 * ENABLED. The admin toggle lives on the row. A stored row with
 * enabled = false disables the gateway — selected = active,
 * disabled = honest 503, never a
 * silent substitution to another rail.
 *
 * MASKING + FAIL-SOFT reads: last four
 * only on display, absent table/row reads as "not configured".
 */

import type { NeonQueryFunction } from '@neondatabase/serverless';
import type { Vault } from './vault.js';

type Sql = NeonQueryFunction<false, false>;

/** One Wallet's API base — read-only in the admin panel. */
export const ONEWALLET_API_BASE_URL = 'https://www.onenwallet.com/v1';

/** The tokenless ingress path One Wallet posts webhooks to. */
export const ONEWALLET_WEBHOOK_PATH = '/provider/onewallet/callback';

/** Collapse a callback base (or a full pasted webhook URL) to its host. */
export function normalizeCallbackBaseUrl(raw: string): string {
  const base = raw.replace(/\/+$/, '');
  return base
    .replace(/\/provider\/[^/]+\/callback(\/[^/]+)?$/, '')
    .replace(/\/+$/, '');
}

export interface OneWalletStoredSettings {
  /** Decrypted key, or null when the row exists but no key was saved yet. */
  apiKey: string | null;
  enabled: boolean;
}

export interface OneWalletSettingsMasked {
  /** A key is stored in the panel. */
  configured: boolean;
  enabled: boolean;
  webhookRegisteredAt: string | null;
  webhookRegisterStatus: string | null;
  lastWebhookAt: string | null;
  lastWebhookStatus: string | null;
  /** `••••` + last four, or null when unset. Never the full value. */
  apiKeyMasked: string | null;
  updatedAt: string | null;
}

interface SettingsRow {
  webhook_registered_at?: string | null;
  webhook_register_status?: string | null;
  last_webhook_at?: string | null;
  last_webhook_status?: string | null;
  api_key_encrypted: Buffer | null;
  api_key_last_four: string | null;
  api_key_key_id: string | null;
  enabled: boolean | null;
  updated_at: string | null;
}

async function readRow(sql: Sql): Promise<SettingsRow | null> {
  try {
    const rows = (await sql`
      SELECT api_key_encrypted, api_key_last_four, api_key_key_id,
             enabled, updated_at,
             webhook_registered_at, webhook_register_status,
             last_webhook_at, last_webhook_status
      FROM onewallet_settings WHERE id = TRUE
    `) as unknown as Array<SettingsRow>;
    return rows[0] ?? null;
  } catch {
    // No table yet: not configured.
    return null;
  }
}

function mask(lastFour: string | null): string | null {
  return lastFour ? `••••${lastFour}` : null;
}

/**
 * The stored settings, key decrypted. Null when the row/table is
 * missing. A row with no key yet returns apiKey null (`enabled`
 * still governs). A key that will not decrypt (wrong vault key /
 * tampered) reads as apiKey null — fail closed, never surface a
 * half-decrypted secret. Secrets are never logged here.
 */
export async function getOneWalletSettings(
  sql: Sql,
  vault?: Vault | null,
): Promise<OneWalletStoredSettings | null> {
  const row = await readRow(sql);
  if (!row) return null;
  let apiKey: string | null = null;
  if (row.api_key_encrypted && vault) {
    try {
      apiKey = vault.open(row.api_key_encrypted, row.api_key_key_id ?? undefined);
    } catch {
      apiKey = null;
    }
  }
  return { apiKey, enabled: row.enabled !== false };
}

/** Display view: masked key, toggle state. No vault on purpose. */
export async function getOneWalletSettingsMasked(
  sql: Sql,
): Promise<OneWalletSettingsMasked> {
  const row = await readRow(sql);
  return {
    configured: Boolean(row?.api_key_encrypted),
    enabled: row ? row.enabled !== false : true,
    webhookRegisteredAt: row?.webhook_registered_at ?? null,
    webhookRegisterStatus: row?.webhook_register_status ?? null,
    lastWebhookAt: row?.last_webhook_at ?? null,
    lastWebhookStatus: row?.last_webhook_status ?? null,
    apiKeyMasked: mask(row?.api_key_last_four ?? null),
    updatedAt: row?.updated_at ?? null,
  };
}

/**
 * The webhook URL the admin registers in One Wallet. Tokenless —
 * the Ed25519 signature is the gate — so it is computable from
 * the callback base alone, before any key is saved.
 */
export function oneWalletWebhookUrl(callbackBaseUrl?: string): string {
  // No CALLBACK_BASE_URL env var (minimal-env backend): the caller
  // passes the service's public base (request host / platform URL);
  // the fallback is the platform-injected public origin, then local.
  const platformBase = process.env.RENDER_EXTERNAL_URL
    ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : undefined);
  const base = normalizeCallbackBaseUrl(
    callbackBaseUrl ?? platformBase ?? 'http://localhost:3000',
  );
  return `${base}${ONEWALLET_WEBHOOK_PATH}`;
}

export interface OneWalletSettingsInput {
  /**
   * Secret: a non-empty value replaces the stored one; empty or
   * omitted means "keep existing". Never send a masked value.
   */
  apiKey?: string;
  /** Admin toggle; omitted keeps the stored value (default true). */
  enabled?: boolean;
}

/**
 * Create or update the single settings row. Requires a vault —
 * without one there is nowhere safe to seal the key, so the
 * write refuses rather than storing plaintext. Returns the
 * masked view.
 */
export async function upsertOneWalletSettings(
  sql: Sql,
  vault: Vault,
  input: OneWalletSettingsInput,
  adminId: string,
): Promise<OneWalletSettingsMasked> {
  const existing = await readRow(sql);
  const apiKey = input.apiKey ? vault.seal(input.apiKey) : null;
  const enabled = input.enabled ?? (existing ? existing.enabled !== false : true);

  await sql`
    INSERT INTO onewallet_settings
      (id, api_key_encrypted, api_key_last_four, api_key_key_id,
       enabled, updated_at, updated_by)
    VALUES
      (TRUE,
       ${apiKey ? apiKey.ciphertext : existing?.api_key_encrypted ?? null},
       ${input.apiKey ? input.apiKey.slice(-4) : existing?.api_key_last_four ?? null},
       ${apiKey ? apiKey.keyId : existing?.api_key_key_id ?? null},
       ${enabled},
       now(), ${adminId}::uuid)
    ON CONFLICT (id) DO UPDATE SET
      api_key_encrypted = EXCLUDED.api_key_encrypted,
      api_key_last_four = EXCLUDED.api_key_last_four,
      api_key_key_id = EXCLUDED.api_key_key_id,
      enabled = EXCLUDED.enabled,
      updated_at = now(),
      updated_by = EXCLUDED.updated_by
  `;

  return getOneWalletSettingsMasked(sql);
}
