-- Prevent more than one active customer title transfer for the same vehicle.
-- Completed transfers stay in history, so a later transfer can be created after
-- the earlier one is completed. Soft-deleted rows are ignored.
--
-- Pre-apply QA backup: backups/pre-064-customer-transfers.json
-- and backups/pre-064-counts.json (created before this migration ran on QA).
--
-- Reversible: DROP INDEX IF EXISTS customer_transfers_one_active_per_vehicle_unique;
-- If legacy data has duplicates, index creation fails and the transaction rolls
-- back. Resolve the duplicate transfer records manually, then rerun.

CREATE UNIQUE INDEX IF NOT EXISTS customer_transfers_one_active_per_vehicle_unique
  ON public.customer_transfers (vehicle_id)
  WHERE deleted_at IS NULL AND status NOT IN ('completed', 'cancelled');
