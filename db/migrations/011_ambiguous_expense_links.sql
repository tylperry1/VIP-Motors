-- Correct any expense links that an earlier version of migration 009 may have
-- guessed when the expense pointed at vehicles with different customers/deals.
-- No records are deleted; ambiguous links are cleared and flagged for review.

WITH ambiguous AS (
  SELECT
    ev.expense_id,
    count(DISTINCT v.customer_id) FILTER (WHERE v.customer_id IS NOT NULL)::int AS customer_count,
    count(DISTINCT v.deal_id) FILTER (WHERE v.deal_id IS NOT NULL)::int AS deal_count
  FROM expense_vehicles ev
  JOIN vehicles v ON v.id = ev.vehicle_id
  GROUP BY ev.expense_id
  HAVING count(DISTINCT v.customer_id) FILTER (WHERE v.customer_id IS NOT NULL) > 1
      OR count(DISTINCT v.deal_id) FILTER (WHERE v.deal_id IS NOT NULL) > 1
)
UPDATE expenses e
   SET customer_id = CASE WHEN a.customer_count > 1 THEN NULL ELSE e.customer_id END,
       deal_id = CASE WHEN a.deal_count > 1 THEN NULL ELSE e.deal_id END,
       needs_review = true,
       review_note = CASE
         WHEN coalesce(e.review_note, '') ILIKE '%Linked vehicles point to more than one customer or deal%'
           THEN e.review_note
         ELSE concat_ws(' ', nullif(e.review_note, ''),
           'Linked vehicles point to more than one customer or deal; review the expense links.')
       END
  FROM ambiguous a
 WHERE e.id = a.expense_id;

-- One linked vehicle with no customer/deal and another with one is still not a
-- safe single relationship. Leave the expense unlinked and flag it.
WITH partial AS (
  SELECT
    ev.expense_id
  FROM expense_vehicles ev
  JOIN vehicles v ON v.id = ev.vehicle_id
  GROUP BY ev.expense_id
  HAVING (count(v.customer_id) > 0 AND count(v.customer_id) < count(*))
      OR (count(v.deal_id) > 0 AND count(v.deal_id) < count(*))
)
UPDATE expenses e
   SET needs_review = true,
       review_note = CASE
         WHEN coalesce(e.review_note, '') ILIKE '%Linked vehicles have incomplete customer or deal links%'
           THEN e.review_note
         ELSE concat_ws(' ', nullif(e.review_note, ''),
           'Linked vehicles have incomplete customer or deal links; review the expense links.')
       END
  FROM partial p
 WHERE e.id = p.expense_id;
