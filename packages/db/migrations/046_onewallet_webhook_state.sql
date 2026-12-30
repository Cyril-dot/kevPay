-- Webhook visibility: last One Wallet callback arrival + auto-register state.
ALTER TABLE onewallet_settings ADD COLUMN IF NOT EXISTS webhook_registered_at timestamptz;
ALTER TABLE onewallet_settings ADD COLUMN IF NOT EXISTS webhook_register_status text;
ALTER TABLE onewallet_settings ADD COLUMN IF NOT EXISTS last_webhook_at timestamptz;
ALTER TABLE onewallet_settings ADD COLUMN IF NOT EXISTS last_webhook_status text;
