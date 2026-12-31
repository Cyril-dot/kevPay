-- 047_manual_payout_confirm.sql
--
-- Admin payout confirmation was BROKEN live (2026-12-31): a manual
-- pending withdrawal (status 'requested', provider_key 'manual')
-- Confirm paid -> 500 "Something went wrong on our side", every
-- time. Root cause: assert_legal_payout_transition (040) never
-- allowed requested / pending_approval / approved -> 'paid' — the
-- manual park flow (admin pays outside kevPay, then confirms) was
-- built on top of a trigger that only knew gateway dispatch
-- (approved -> processing -> paid). Reject worked only because
-- 'rejected' was already a legal target.
--
-- Fix: 'paid' is a legal target from every non-terminal status
-- (admin Confirm paid, incl. stuck processing/unknown/failed rows
-- the admin has verified landed), and 'rejected' from
-- processing/unknown/awaiting_code (admin Reject of a stuck manual
-- row; the API still refuses reject on a gateway row carrying a
-- provider_ref, so a sent disbursement can never be refunded
-- while it may still land). Existing live pending rows confirm
-- after redeploy — auto-migrate applies this, no manual SQL.

CREATE OR REPLACE FUNCTION assert_legal_payout_transition() RETURNS TRIGGER AS $$
DECLARE allowed TEXT[];
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;

  allowed := CASE OLD.status
    WHEN 'requested'        THEN ARRAY['pending_approval','approved','rejected','failed','unknown','processing','paid']
    WHEN 'pending_approval' THEN ARRAY['approved','rejected','failed','unknown','processing','paid']
    WHEN 'awaiting_code'    THEN ARRAY['processing','rejected','paid']
    WHEN 'approved'         THEN ARRAY['processing','rejected','failed','unknown','paid']
    WHEN 'processing'       THEN ARRAY['paid','failed','unknown','approved','rejected']
    WHEN 'unknown'          THEN ARRAY['paid','failed','rejected']
    WHEN 'failed'           THEN ARRAY['paid']
    ELSE ARRAY[]::TEXT[]
  END;

  IF NOT (NEW.status::TEXT = ANY(allowed)) THEN
    RAISE EXCEPTION 'Illegal payout transition % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
