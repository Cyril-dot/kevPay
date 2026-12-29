-- 045: simple registration (owner order, 2026-12-29).
-- Registration is full name, email, phone, password only.
-- The card and business-paperwork columns are dropped, not nulled.
ALTER TABLE merchant_applications
  DROP COLUMN IF EXISTS ghana_card_number,
  DROP COLUMN IF EXISTS business_type,
  DROP COLUMN IF EXISTS registration_number,
  DROP COLUMN IF EXISTS tin,
  DROP COLUMN IF EXISTS sector,
  DROP COLUMN IF EXISTS website,
  DROP COLUMN IF EXISTS description,
  DROP COLUMN IF EXISTS address_line,
  DROP COLUMN IF EXISTS city,
  DROP COLUMN IF EXISTS region,
  DROP COLUMN IF EXISTS digital_address,
  DROP COLUMN IF EXISTS expected_monthly_volume_minor,
  DROP COLUMN IF EXISTS expected_avg_transaction_minor;

ALTER TABLE business_owners
  DROP COLUMN IF EXISTS ghana_card_number;

ALTER TABLE merchants
  DROP COLUMN IF EXISTS business_reg_number,
  DROP COLUMN IF EXISTS tin;
