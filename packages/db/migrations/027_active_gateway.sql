-- 027: active-gateway column + provider fee capture.
--
-- One Wallet is the only gateway. Which gateway carries NEW traffic
-- is recorded on the platform_settings singleton beside the
-- payments/withdrawals switches:
--
--   active_gateway  'onewallet' — the only valid value. Any saved
--                   legacy value heals to 'onewallet' (migrations
--                   034/043 re-assert this when they replace the
--                   CHECK constraint).
--
-- The two fee columns make provider send/settle costs visible per
-- row instead of being absorbed invisibly:
--
--   charges.provider_fee_minor   what the provider deducted from the
--     charge amount before settling to us. NULL when the provider
--     states no settlement fee at initiation.
--
--   payouts.provider_fee_minor   the provider send fee on a payout.
--     NULL = none charged (the send fee is 0; a provider-reported
--     fee is stamped only once paid).

BEGIN;

-- Idempotent table creation mirrors migration 017: on any database
-- where platform_settings somehow does not exist yet, create it with
-- today's full column set so this migration is self-sufficient.
CREATE TABLE IF NOT EXISTS platform_settings (
  id                 BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  payments_enabled   BOOLEAN NOT NULL DEFAULT TRUE,
  withdrawals_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  gateway_message    TEXT,
  active_gateway     TEXT NOT NULL DEFAULT 'onewallet'
                     CHECK (active_gateway IN ('onewallet')),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by         UUID
);

INSERT INTO platform_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS active_gateway TEXT NOT NULL DEFAULT 'onewallet'
  CHECK (active_gateway IN ('onewallet'));

-- Heal any saved legacy value to the only gateway.
UPDATE platform_settings SET active_gateway = 'onewallet'
 WHERE active_gateway <> 'onewallet';

ALTER TABLE charges
  ADD COLUMN IF NOT EXISTS provider_fee_minor BIGINT;

ALTER TABLE payouts
  ADD COLUMN IF NOT EXISTS provider_fee_minor BIGINT;

COMMIT;
