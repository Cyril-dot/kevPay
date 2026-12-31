-- Commission breakdown (2026-12-31 audit): payout_moves stored only
-- the TOTAL fee, so the admin overview could not split withdrawal
-- commission vs platform fee, and historical rows (e.g. GH₵180 kept
-- on GH₵1,200 moved = 15% effective at the rates then in force)
-- could not be explained. New moves record both parts; historical
-- rows keep NULL parts and the overview shows them as a combined
-- historical figure — never re-priced, never invented.
ALTER TABLE payout_moves
  ADD COLUMN IF NOT EXISTS withdrawal_commission_minor BIGINT,
  ADD COLUMN IF NOT EXISTS platform_fee_minor BIGINT;
