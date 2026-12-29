-- 043: One Wallet gateway settings + active-gateway widening.
--
-- One Wallet joins as a selectable active gateway, wired exactly
-- like FastPay/InstantPay runs it: ONE admin-set secret (the
-- Bearer API key, ok_live_… / ok_test_…), set from the admin
-- console, NOT from environment variables (ONEWALLET_API_KEY is
-- only a fallback). There is NO webhook secret and NO callback
-- token: deliveries are Ed25519-signed against public keys at
-- https://www.onenwallet.com/.well-known/onewallet-webhook-keys.json
-- and land on the tokenless ingress route
-- /provider/onewallet/callback — so this table has no webhook
-- secret / callback token columns, deliberately.
--
--   api_key          ENCRYPTED at rest (Vault, AES-256-GCM) — we
--                    present it on every One Wallet call, so
--                    hashing is not an option. Last four kept
--                    for display.
--   enabled          the admin on/off toggle. Disabled = honest
--                    503s, never a silent fallover to another
--                    gateway while One Wallet is selected.
--
-- Same single-row shape as yebeck_settings (migration 033). The
-- row is created lazily by the first admin save (no seed row):
-- an absent row means "One Wallet not configured in the panel"
-- and every reader fails soft to that (env fallback may apply).
--
-- active_gateway widens to include 'onewallet'. Existing values
-- (blupay/mojopay/yebeck) stay valid — no row is renamed, the
-- owner flips the toggle from the console when ready. The
-- constraint name is not assumed (migration 034 pattern): drop
-- every constraint whose name mentions active_gateway, then add
-- the single canonical constraint back. Auto-runs on migrate at
-- boot — no manual SQL.

BEGIN;

CREATE TABLE IF NOT EXISTS onewallet_settings (
  id                  BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  api_key_encrypted   BYTEA,
  api_key_last_four   TEXT,
  api_key_key_id      TEXT,
  enabled             BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by          UUID
);

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'platform_settings'::regclass
      AND conname LIKE '%active_gateway%'
  LOOP
    EXECUTE 'ALTER TABLE platform_settings DROP CONSTRAINT ' || quote_ident(c.conname);
  END LOOP;
END $$;

ALTER TABLE platform_settings
  ADD CONSTRAINT platform_settings_active_gateway_check
  CHECK (active_gateway IN ('blupay', 'mojopay', 'yebeck', 'onewallet'));

COMMIT;
