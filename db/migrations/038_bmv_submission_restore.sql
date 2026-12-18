-- VIP Motors — allow a reversed BMV submission to be restored after authorized review.
-- Additive only. Existing earnings, audits and submitted reports are kept.
-- A restore sets the submission back to 'qualifying' and its earnings back to
-- 'active'. No rows are deleted, and the audit trail keeps both actions.

ALTER TABLE public.title_earnings_audits DROP CONSTRAINT IF EXISTS title_earnings_audits_action_check;
ALTER TABLE public.title_earnings_audits
  ADD CONSTRAINT title_earnings_audits_action_check
  CHECK (action IN (
    'earned', 'corrected', 'reversed', 'reattributed', 'reconciled', 'reconciliation_reversed', 'restored'
  ));
