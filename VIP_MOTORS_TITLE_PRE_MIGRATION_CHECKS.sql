-- ============================================================================
-- VIP Motors — Title system pre-migration review checks
-- Source: VIP_MOTORS_TITLE_SYSTEM_AUDIT.md (TS-01, TS-06, TS-17 and related)
--
-- READ-ONLY. Every statement is a SELECT. No INSERT, UPDATE, DELETE, DDL,
-- TRUNCATE, or function that writes data is used.
--
-- How to run:
--   * Use a read-only database user, or wrap in a read-only transaction:
--       BEGIN TRANSACTION READ ONLY;
--       ... run the statements ...
--       ROLLBACK;
--   * Rehearse on a copy or the isolated QA database first.
--
-- Each section has a COUNT query (one summary row) and a DETAIL query (rows to
-- review). The audit findings are listed next to each section. These checks
-- only report; they do not change data.
-- ============================================================================


-- ============================================================================
-- 1. DUPLICATE DEAL NUMBERS  (audit TS-06 / relationship audit)
--
-- Where it comes from: public.deals.deal_number has no uniqueness rule.
-- Duplicate numbers at the same location were only flagged during backfill.
-- ============================================================================

-- 1A. Summary: how many deal numbers appear more than once.
WITH normalized AS (
  SELECT
    id,
    lower(btrim(deal_number)) AS deal_key,
    location_id
  FROM public.deals
  WHERE NULLIF(btrim(COALESCE(deal_number, '')), '') IS NOT NULL
),
grouped AS (
  SELECT
    deal_key,
    location_id,
    count(*) AS deal_rows
  FROM normalized
  GROUP BY deal_key, location_id
  HAVING count(*) > 1
)
SELECT
  count(*) AS duplicate_groups_same_location,
  COALESCE(sum(deal_rows), 0) AS deal_rows_in_groups,
  COALESCE(sum(deal_rows - 1), 0) AS extra_rows_beyond_first
FROM grouped;

-- 1B. Summary: duplicate numbers anywhere, even across different locations.
WITH normalized AS (
  SELECT lower(btrim(deal_number)) AS deal_key
  FROM public.deals
  WHERE NULLIF(btrim(COALESCE(deal_number, '')), '') IS NOT NULL
)
SELECT
  count(*) AS deal_numbers_used_more_than_once,
  COALESCE(sum(uses), 0) AS total_rows_using_those_numbers
FROM (
  SELECT deal_key, count(*) AS uses
  FROM normalized
  GROUP BY deal_key
  HAVING count(*) > 1
) d;

-- 1C. Detail: every row in a duplicate group (same number, same location).
WITH normalized AS (
  SELECT
    d.id,
    btrim(d.deal_number) AS deal_number,
    lower(btrim(d.deal_number)) AS deal_key,
    d.location_id,
    d.dealership_location,
    d.customer_id,
    d.vehicle_id,
    d.created_at,
    d.needs_review,
    count(*) OVER (PARTITION BY lower(btrim(d.deal_number)), d.location_id) AS rows_in_group
  FROM public.deals d
  WHERE NULLIF(btrim(COALESCE(d.deal_number, '')), '') IS NOT NULL
)
SELECT
  n.deal_key AS deal_number,
  COALESCE(l.name, n.dealership_location, '(no location)') AS dealership_location,
  n.rows_in_group,
  n.id AS deal_id,
  n.deal_number AS deal_number_as_entered,
  n.vehicle_id,
  v.vin,
  concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
  NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
  n.needs_review,
  n.created_at
FROM normalized n
LEFT JOIN public.locations l ON l.id = n.location_id
LEFT JOIN public.vehicles v ON v.id = n.vehicle_id
LEFT JOIN public.customers c ON c.id = n.customer_id
WHERE n.rows_in_group > 1
ORDER BY n.deal_key, n.dealership_location, n.created_at, n.id;


-- ============================================================================
-- 2. UNASSIGNED TITLE LOCATIONS  (audit TS-04, TS-14, section G1)
--
-- The title's physical location lives on title_records.physical_location
-- (custody list name). The legacy field title_records.title_location is a
-- second location field. "Unassigned" here means the physical title location
-- is empty or still the placeholder "Unknown / Needs Verification", or the
-- record is marked not verified. Active records only (not soft deleted).
-- ============================================================================

-- 2A. Summary by dealership.
SELECT
  count(*) AS active_title_records,
  count(*) FILTER (
    WHERE NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NULL
  ) AS missing_physical_location,
  count(*) FILTER (
    WHERE btrim(COALESCE(tr.physical_location, '')) = 'Unknown / Needs Verification'
  ) AS placeholder_unknown_location,
  count(*) FILTER (
    WHERE tr.physical_location_verified IS NOT TRUE
  ) AS not_verified,
  count(*) FILTER (
    WHERE tr.title_location_id IS NULL
  ) AS missing_title_location_id,
  count(*) FILTER (
    WHERE NULLIF(btrim(COALESCE(tr.title_location, '')), '') IS NULL
    AND NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NULL
  ) AS both_location_fields_empty
FROM public.title_records tr
JOIN public.vehicles v ON v.id = tr.vehicle_id AND v.deleted_at IS NULL
WHERE tr.deleted_at IS NULL;

-- 2B. Summary: unassigned physical location per dealership location.
SELECT
  COALESCE(l.name, NULLIF(btrim(v.dealership_location), ''), '(unassigned dealership)') AS dealership,
  count(*) AS active_title_records,
  count(*) FILTER (
    WHERE NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NULL
       OR btrim(COALESCE(tr.physical_location, '')) = 'Unknown / Needs Verification'
  ) AS unassigned_or_unknown,
  count(*) FILTER (WHERE tr.physical_location_verified IS NOT TRUE) AS not_verified
FROM public.title_records tr
JOIN public.vehicles v ON v.id = tr.vehicle_id AND v.deleted_at IS NULL
LEFT JOIN public.locations l ON l.id = v.dealership_location_id
WHERE tr.deleted_at IS NULL
GROUP BY 1
ORDER BY unassigned_or_unknown DESC, dealership;

-- 2C. Detail: title records with no usable physical location.
SELECT
  v.vin,
  concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
  COALESCE(l.name, NULLIF(btrim(v.dealership_location), ''), '(unassigned dealership)') AS dealership,
  tr.title_status,
  tr.processing_status,
  tr.title_location AS legacy_title_location,
  tr.physical_location,
  tr.physical_custodian,
  tr.physical_location_verified,
  tr.title_location_id,
  tr.updated_at
FROM public.title_records tr
JOIN public.vehicles v ON v.id = tr.vehicle_id AND v.deleted_at IS NULL
LEFT JOIN public.locations l ON l.id = v.dealership_location_id
WHERE tr.deleted_at IS NULL
  AND (
    NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NULL
    OR btrim(COALESCE(tr.physical_location, '')) = 'Unknown / Needs Verification'
  )
ORDER BY dealership, tr.updated_at DESC, v.vin
LIMIT 500;


-- ============================================================================
-- 3. LEGACY ROLE ACCOUNTS  (audit TS-01 in the QA baseline: legacy role lockout)
--
-- Legacy staff accounts store role = 'user'. There is no roles row with key
-- 'user', so migration 037 could not set role_key for them. The audit found
-- these accounts can sign in but get 403 on vehicles and customers. This
-- check lists them and other accounts with a NULL role_key.
-- ============================================================================

-- 3A. Summary.
SELECT
  count(*) AS total_users,
  count(*) FILTER (WHERE u.role = 'user') AS role_is_user,
  count(*) FILTER (WHERE u.role_key IS NULL) AS role_key_is_null,
  count(*) FILTER (WHERE u.role = 'user' AND u.role_key IS NULL) AS legacy_accounts,
  count(*) FILTER (WHERE u.role = 'user' AND u.role_key IS NULL AND u.is_active) AS active_legacy_accounts,
  count(*) FILTER (WHERE u.role = 'user' AND u.role_key IS NULL AND u.is_active
                     AND EXISTS (SELECT 1 FROM public.user_locations ul WHERE ul.user_id = u.id)) AS active_legacy_with_locations
FROM public.users u;

-- 3B. Role distribution for review.
SELECT
  u.role,
  COALESCE(u.role_key, '(NULL)') AS role_key,
  u.is_active,
  count(*) AS accounts,
  min(u.created_at) AS first_created,
  max(u.created_at) AS last_created
FROM public.users u
GROUP BY 1, 2, 3
ORDER BY u.is_active DESC, u.role, role_key;

-- 3C. Detail: legacy accounts and accounts with no role key.
SELECT
  u.name,
  u.email,
  u.role,
  u.role_key,
  u.is_active,
  u.all_locations,
  u.last_login_at,
  u.created_at,
  (SELECT count(*) FROM public.user_locations ul WHERE ul.user_id = u.id) AS assigned_locations
FROM public.users u
WHERE u.role = 'user' OR u.role_key IS NULL
ORDER BY u.is_active DESC, u.role, u.created_at;


-- ============================================================================
-- 4. VEHICLES WITHOUT A LINKED DEAL  (audit TS-06 / relationship audit)
--
-- vehicles.deal_id is the only link from a vehicle to a deal record. A vehicle
-- can still hold a free-text vehicles.deal_number, or a deal can exist with its
-- vehicle_id pointing elsewhere. Active vehicles only (not soft deleted), with
-- soft-deleted vehicles counted separately for reference.
-- ============================================================================

-- 4A. Summary.
WITH active_vehicles AS (
  SELECT v.*
  FROM public.vehicles v
  WHERE v.deleted_at IS NULL
)
SELECT
  count(*) AS active_vehicles,
  count(*) FILTER (WHERE deal_id IS NULL) AS no_deal_id,
  count(*) FILTER (WHERE deal_id IS NULL AND NULLIF(btrim(COALESCE(deal_number, '')), '') IS NOT NULL) AS no_deal_id_but_has_deal_number_text,
  count(*) FILTER (WHERE deal_id IS NULL AND NULLIF(btrim(COALESCE(deal_number, '')), '') IS NULL) AS no_deal_id_and_no_deal_number,
  count(*) FILTER (WHERE deal_id IS NOT NULL) AS linked_to_deal,
  (SELECT count(*) FROM public.vehicles v2 WHERE v2.deleted_at IS NOT NULL) AS soft_deleted_vehicles
FROM active_vehicles;

-- 4B. Summary: vehicles without a linked deal per dealership location.
SELECT
  COALESCE(l.name, NULLIF(btrim(v.dealership_location), ''), '(unassigned dealership)') AS dealership,
  count(*) FILTER (WHERE v.deal_id IS NULL) AS vehicles_without_deal,
  count(*) FILTER (WHERE v.deal_id IS NULL AND NULLIF(btrim(COALESCE(v.deal_number, '')), '') IS NOT NULL) AS with_deal_number_text_only,
  count(*) AS active_vehicles
FROM public.vehicles v
LEFT JOIN public.locations l ON l.id = v.dealership_location_id
WHERE v.deleted_at IS NULL
GROUP BY 1
ORDER BY vehicles_without_deal DESC, dealership;

-- 4C. Detail: active vehicles with no deal link.
SELECT
  v.vin,
  concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
  v.deal_number AS deal_number_text,
  v.status AS vehicle_status,
  COALESCE(l.name, NULLIF(btrim(v.dealership_location), ''), '(unassigned dealership)') AS dealership,
  NULLIF(btrim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
  tr.title_status,
  tr.processing_status,
  v.created_at
FROM public.vehicles v
LEFT JOIN public.locations l ON l.id = v.dealership_location_id
LEFT JOIN public.customers c ON c.id = v.customer_id
LEFT JOIN public.title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
WHERE v.deleted_at IS NULL
  AND v.deal_id IS NULL
ORDER BY v.created_at DESC, v.vin
LIMIT 500;
