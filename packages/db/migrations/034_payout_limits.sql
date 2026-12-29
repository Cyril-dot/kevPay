-- 034: payout limits + active-gateway heal.
--
--   active_gateway  One Wallet is the only gateway, so the CHECK
--     allows only 'onewallet'. The constraint name is not assumed:
--     older shapes may carry PG-generated names from migration 027.
--     The DO block drops every constraint whose name mentions
--     active_gateway, any saved legacy value heals to 'onewallet'
--     in the SAME transaction, then a single canonical constraint
--     is added back.
--
--   max_disbursement_minor  the largest single disbursement the
--     platform will send: 1,000,000 minor (GH₵10,000) by default.
--   max_withdrawal_minor    the largest single withdrawal a merchant
--     may request: 1,000,000 minor (GH₵10,000) by default. Neither
--     column existed before this migration (platform_settings
--     previously carried only the toggles, gateway_message and
--     active_gateway; the per-merchant caps live on merchants).

BEGIN;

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

-- Heal the saved row BEFORE the new CHECK lands, or the CHECK
-- breaks an existing legacy row.
UPDATE platform_settings SET active_gateway = 'onewallet'
 WHERE active_gateway <> 'onewallet';

ALTER TABLE platform_settings
  ADD CONSTRAINT platform_settings_active_gateway_check
  CHECK (active_gateway IN ('onewallet'));

ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS max_disbursement_minor BIGINT NOT NULL DEFAULT 1000000
  CHECK (max_disbursement_minor >= 0);

ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS max_withdrawal_minor BIGINT NOT NULL DEFAULT 1000000
  CHECK (max_withdrawal_minor >= 0);

COMMIT;
