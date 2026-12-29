-- Admin-variable commission (owner order 2026-12-29): paying side
-- (customer fee + settlement deduction) and payout side (withdrawal
-- commission default + payout platform fee) live on platform_settings,
-- set in Admin Settings, read fresh on every transaction. Defaults
-- preserve the previous hardcoded rates exactly.
CREATE TABLE IF NOT EXISTS platform_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE,
  payments_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  gateway_message TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID
);
INSERT INTO platform_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;
ALTER TABLE platform_settings
  ADD COLUMN IF NOT EXISTS customer_fee_bps INTEGER NOT NULL DEFAULT 300,
  ADD COLUMN IF NOT EXISTS settlement_fee_bps INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS withdrawal_commission_bps INTEGER NOT NULL DEFAULT 500,
  ADD COLUMN IF NOT EXISTS payout_platform_fee_bps INTEGER NOT NULL DEFAULT 200;
ALTER TABLE charges ADD COLUMN IF NOT EXISTS settlement_fee_bps_pinned INTEGER;
