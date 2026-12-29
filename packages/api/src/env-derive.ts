/**
 * Minimal-env derivations (owner order 2026-12-29): the backend
 * env is only DATABASE_URL, DIRECT_DATABASE_URL (optional),
 * UPSTASH_REDIS_REST_URL/TOKEN, CREDENTIAL_VAULT_KEY,
 * ADMIN_EMAIL, ADMIN_PASSWORD, CORS_ORIGIN and platform PORT.
 * Everything else is derived here or hardcoded:
 *   - frontend/checkout base  <- CORS_ORIGIN (single origin)
 *   - service public base     <- platform-injected
 *     RENDER_EXTERNAL_URL / RAILWAY_PUBLIC_DOMAIN (not user-set)
 */

import { createHmac } from 'node:crypto';

/** Exported for the combined service gateway (CSRF origin guard). */
export function frontendOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const origins = new Set(['http://localhost:3000', 'http://localhost:3002']);
  for (const raw of [env.CORS_ORIGIN]) {
    for (const part of (raw ?? '').split(',')) {
      const origin = part.trim().replace(/\/+$/, '');
      if (origin) origins.add(origin);
    }
  }
  return origins;
}

/**
 * The frontend base checkout links point at — derived from
 * CORS_ORIGIN (the one frontend env var), never a separate
 * CHECKOUT_BASE_URL. Local dev default when unset.
 */
export function checkoutBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  for (const raw of [env.CORS_ORIGIN]) {
    const first = (raw ?? '').split(',')[0].trim().replace(/\/+$/, '');
    if (first) return first;
  }
  return 'http://localhost:3002';
}

/**
 * This service's own public base — where gateway callbacks land.
 * Derived from the platform-injected public origin
 * (RENDER_EXTERNAL_URL / RAILWAY_PUBLIC_DOMAIN, not user-set env),
 * else the local port. No CALLBACK_BASE_URL env var.
 */
export function servicePublicBaseUrl(port: number, env: NodeJS.ProcessEnv = process.env): string {
  if (env.RENDER_EXTERNAL_URL) return env.RENDER_EXTERNAL_URL.replace(/\/+$/, '');
  if (env.RAILWAY_PUBLIC_DOMAIN) return `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
  return `http://localhost:${port}`;
}



/**
 * Internal ops tokens — DERIVED, never env vars (minimal-env
 * backend; no PAYOUT_OPS_TOKEN / STATS_TOKEN to set or leak).
 * HMAC-SHA256 keyed by CREDENTIAL_VAULT_KEY over a fixed label,
 * hex-encoded. The operator tooling that calls /v1/ops/* (and
 * /stats) computes the same value from the vault key it already
 * holds; rotating CREDENTIAL_VAULT_KEY rotates both tokens.
 * Unset vault key = null = the routes stay disabled (503/404),
 * exactly the old unset-token behaviour.
 */
function derivedToken(label: string, env: NodeJS.ProcessEnv): string | null {
  const key = env.CREDENTIAL_VAULT_KEY;
  if (!key) return null;
  return createHmac('sha256', key).update(label).digest('hex');
}

export function derivedOpsToken(env: NodeJS.ProcessEnv = process.env): string | null {
  return derivedToken('kevpay:payout-ops-token:v1', env);
}

export function derivedStatsToken(env: NodeJS.ProcessEnv = process.env): string | null {
  return derivedToken('kevpay:stats-token:v1', env);
}
