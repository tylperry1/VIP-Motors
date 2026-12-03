-- Flag remaining uncertain relationships for manual review. This migration
-- never guesses a customer, deal or vehicle link and never deletes a record.

UPDATE vehicles
   SET needs_review = true,
       review_note = CASE
         WHEN coalesce(review_note, '') ILIKE '%Sold vehicle has a customer name but no linked customer record%'
           THEN review_note
         ELSE concat_ws(' ', nullif(review_note, ''),
           'Sold vehicle has a customer name but no linked customer record; review the customer link.')
       END
 WHERE sale_status = 'sold'
   AND customer_id IS NULL
   AND trim(coalesce(customer_name, '')) <> '';

UPDATE vehicles
   SET needs_review = true,
       review_note = CASE
         WHEN coalesce(review_note, '') ILIKE '%Sold vehicle has no customer name%'
           THEN review_note
         ELSE concat_ws(' ', nullif(review_note, ''),
           'Sold vehicle has no customer name; add the customer and link the record.')
       END
 WHERE sale_status = 'sold'
   AND customer_id IS NULL
   AND trim(coalesce(customer_name, '')) = '';

UPDATE vehicles
   SET needs_review = true,
       review_note = CASE
         WHEN coalesce(review_note, '') ILIKE '%Deal number is present but the deal record is not linked%'
           THEN review_note
         ELSE concat_ws(' ', nullif(review_note, ''),
           'Deal number is present but the deal record is not linked; review the deal.')
       END
 WHERE trim(coalesce(deal_number, '')) <> ''
   AND deal_id IS NULL;

-- Expenses with a text-only customer name are already flagged by migration 009
-- (and ambiguous vehicle links by 011), so this migration does not add a
-- second, near-duplicate note.
