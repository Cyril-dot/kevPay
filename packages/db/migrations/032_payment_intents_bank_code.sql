-- 032: payment_intents.bank_code (missing column, found 2026-11-23).
--
-- createIntentWithCharge (packages/db/src/payments-repo.ts) has
-- inserted bank_code into payment_intents since the NGN ussd work —
-- it is the customer's own bank's numeric code, needed to route a
-- bank-transfer/ussd collection — but no migration ever added the
-- column. Migration 009's bank_code belongs to settlement_accounts,
-- a different table. The result: EVERY intent creation against a
-- database built from the earlier migrations failed with
-- `column "bank_code" of relation "payment_intents" does not exist`
-- (500 internal_error). The unit suite never caught it because every
-- test stubs the repo and no test executes real SQL.
--
-- Found by a deferral state trace running the real repo against a
-- real Postgres.
--
-- Nullable, no backfill: only NGN ussd intents carry a bank code, and
-- no intent created before this migration could have stored one.

ALTER TABLE payment_intents
  ADD COLUMN IF NOT EXISTS bank_code TEXT;

COMMENT ON COLUMN payment_intents.bank_code IS
  'NGN ussd/bank-transfer only: the customer''s own bank''s numeric code, as passed at creation. NULL for MoMo/card intents.';
