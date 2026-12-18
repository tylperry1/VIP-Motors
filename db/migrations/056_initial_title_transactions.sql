-- Ensure every title record has at least one real title transaction identifier.
-- Additive only: backfills existing title records with no non-deleted transaction.
-- New title records create their initial transaction in application code.
INSERT INTO title_transactions
  (vehicle_id, transaction_type, transaction_date, notes, created_by, dealership_location_id, title_transaction_type)
SELECT tr.vehicle_id,
       'other',
       COALESCE(tr.date_received, tr.created_at::date, CURRENT_DATE),
       'Initial title record transaction (backfilled)',
       tr.assigned_employee_id,
       v.dealership_location_id,
       CASE
         WHEN tr.title_transaction_type IN (
           'customer_title_transaction', 'auction_dealer_acquisition', 'dealer_to_dealer_transfer',
           'insurance_total_loss', 'duplicate_title_application', 'other_title_transaction'
         ) THEN tr.title_transaction_type
         ELSE NULL
       END
  FROM title_records tr
  JOIN vehicles v ON v.id = tr.vehicle_id AND v.deleted_at IS NULL
 WHERE tr.deleted_at IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM title_transactions t
      WHERE t.vehicle_id = tr.vehicle_id AND t.deleted_at IS NULL
   );
