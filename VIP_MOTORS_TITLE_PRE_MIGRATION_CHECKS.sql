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

-- 2C. Detail: title records with no usable physical location OR a populated
--     location that is not yet verified (physical_location_verified = false).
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
  tr.updated_at,
  CASE
    WHEN NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NULL THEN 'missing physical location'
    WHEN btrim(COALESCE(tr.physical_location, '')) = 'Unknown / Needs Verification' THEN 'placeholder unknown location'
    ELSE 'location set but not verified'
  END AS reason
FROM public.title_records tr
JOIN public.vehicles v ON v.id = tr.vehicle_id AND v.deleted_at IS NULL
LEFT JOIN public.locations l ON l.id = v.dealership_location_id
WHERE tr.deleted_at IS NULL
  AND (
    NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NULL
    OR btrim(COALESCE(tr.physical_location, '')) = 'Unknown / Needs Verification'
    OR tr.physical_location_verified IS NOT TRUE
  )
ORDER BY dealership, reason, tr.updated_at DESC, v.vin
LIMIT 500;

-- 2D. Summary: populated physical locations that are not verified (subset of 2A).
SELECT
  count(*) FILTER (
    WHERE NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NOT NULL
      AND btrim(COALESCE(tr.physical_location, '')) <> 'Unknown / Needs Verification'
      AND tr.physical_location_verified IS NOT TRUE
  ) AS populated_but_not_verified,
  count(*) FILTER (
    WHERE NULLIF(btrim(COALESCE(tr.physical_location, '')), '') IS NOT NULL
      AND btrim(COALESCE(tr.physical_location, '')) <> 'Unknown / Needs Verification'
      AND tr.physical_location_verified IS TRUE
  ) AS populated_and_verified
FROM public.title_records tr
JOIN public.vehicles v ON v.id = tr.vehicle_id AND v.deleted_at IS NULL
WHERE tr.deleted_at IS NULL;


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


-- ============================================================================
-- 5. INCONSISTENT DEAL RELATIONSHIPS  (audit TS-06 / relationship audit)
--
-- A deal and a vehicle are linked two ways: deals.vehicle_id and
-- vehicles.deal_id. Nothing keeps the two pointers equal. These checks find
-- pairs that disagree, deals that point at a missing or soft-deleted vehicle,
-- and duplicate links. All checks are read-only.
-- ============================================================================

-- 5A. Summary: deals whose vehicle pointer does not match the vehicle's back pointer.
WITH deal_rows AS (
  SELECT
    d.id AS deal_id,
    d.vehicle_id AS deal_vehicle_id,
    v.id AS vehicle_found,
    v.deal_id AS vehicle_deal_id,
    v.deleted_at AS vehicle_deleted_at
  FROM public.deals d
  LEFT JOIN public.vehicles v ON v.id = d.vehicle_id
)
SELECT
  count(*) AS total_deals,
  count(*) FILTER (WHERE deal_vehicle_id IS NULL) AS deals_without_vehicle_id,
  count(*) FILTER (WHERE deal_vehicle_id IS NOT NULL AND vehicle_found IS NULL) AS deals_pointing_to_missing_vehicle,
  count(*) FILTER (WHERE vehicle_found IS NOT NULL AND vehicle_deleted_at IS NOT NULL) AS deals_pointing_to_soft_deleted_vehicle,
  count(*) FILTER (
    WHERE vehicle_found IS NOT NULL AND vehicle_deleted_at IS NULL
      AND vehicle_deal_id IS DISTINCT FROM deal_id
  ) AS deals_whose_vehicle_points_elsewhere_or_nowhere,
  count(*) FILTER (
    WHERE vehicle_found IS NOT NULL AND vehicle_deleted_at IS NULL
      AND vehicle_deal_id IS NULL
  ) AS deals_whose_vehicle_has_no_deal_link
FROM deal_rows;

-- 5B. Detail: deals.vehicle_id points to a vehicle whose deal_id points to a
--     different deal, or is empty.
SELECT
  d.id AS deal_id,
  d.deal_number AS deal_number,
  d.vehicle_id AS deal_points_to_vehicle,
  v.vin,
  concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
  v.deal_id AS vehicle_points_to_deal,
  other.deal_number AS vehicle_linked_deal_number,
  CASE WHEN v.deal_id IS NULL THEN 'vehicle.deal_id is empty' ELSE 'vehicle.deal_id points to another deal' END AS mismatch
FROM public.deals d
JOIN public.vehicles v ON v.id = d.vehicle_id AND v.deleted_at IS NULL
LEFT JOIN public.deals other ON other.id = v.deal_id
WHERE v.deal_id IS DISTINCT FROM d.id
ORDER BY d.deal_number, d.id
LIMIT 500;

-- 5C. Summary: vehicles.deal_id points to a deal whose vehicle_id points elsewhere.
SELECT
  count(*) AS active_vehicles_with_deal_id,
  count(*) FILTER (WHERE d.id IS NULL) AS vehicle_points_to_missing_deal,
  count(*) FILTER (WHERE d.id IS NOT NULL AND d.vehicle_id IS NULL) AS deal_has_no_vehicle_id,
  count(*) FILTER (WHERE d.id IS NOT NULL AND d.vehicle_id IS DISTINCT FROM v.id) AS deal_points_to_another_vehicle
FROM public.vehicles v
LEFT JOIN public.deals d ON d.id = v.deal_id
WHERE v.deleted_at IS NULL
  AND v.deal_id IS NOT NULL;

-- 5D. Detail: vehicles.deal_id points to a deal whose vehicle_id points
--     elsewhere or is empty.
SELECT
  v.vin,
  concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
  v.deal_id AS vehicle_points_to_deal,
  d.deal_number AS deal_number,
  d.vehicle_id AS deal_points_to_vehicle,
  other.vin AS deal_linked_vehicle_vin,
  CASE WHEN d.id IS NULL THEN 'deal row is missing' WHEN d.vehicle_id IS NULL THEN 'deal.vehicle_id is empty' ELSE 'deal.vehicle_id points to another vehicle' END AS mismatch
FROM public.vehicles v
LEFT JOIN public.deals d ON d.id = v.deal_id
LEFT JOIN public.vehicles other ON other.id = d.vehicle_id
WHERE v.deleted_at IS NULL
  AND v.deal_id IS NOT NULL
  AND (d.id IS NULL OR d.vehicle_id IS DISTINCT FROM v.id)
ORDER BY v.vin
LIMIT 500;

-- 5E. Summary: deals that reference a missing or soft-deleted vehicle.
SELECT
  count(*) FILTER (WHERE d.vehicle_id IS NOT NULL AND v.id IS NULL) AS deals_with_missing_vehicle,
  count(*) FILTER (WHERE v.id IS NOT NULL AND v.deleted_at IS NOT NULL) AS deals_with_soft_deleted_vehicle
FROM public.deals d
LEFT JOIN public.vehicles v ON v.id = d.vehicle_id;

-- 5F. Detail: deals that reference a missing or soft-deleted vehicle.
SELECT
  d.id AS deal_id,
  d.deal_number,
  d.vehicle_id AS deal_points_to_vehicle,
  CASE WHEN v.id IS NULL THEN 'vehicle row missing' ELSE 'vehicle is soft deleted' END AS problem,
  v.vin,
  concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
  v.deal_id AS vehicle_points_to_deal,
  v.deleted_at AS vehicle_deleted_at,
  d.created_at
FROM public.deals d
LEFT JOIN public.vehicles v ON v.id = d.vehicle_id
WHERE d.vehicle_id IS NOT NULL
  AND (v.id IS NULL OR v.deleted_at IS NOT NULL)
ORDER BY problem, d.deal_number, d.id
LIMIT 500;

-- 5G. Summary: duplicate deal relationships (one vehicle linked to several
--     deals, or one deal linked to several active vehicles).
WITH deals_per_vehicle AS (
  SELECT vehicle_id, count(*) AS deal_count
  FROM public.deals
  WHERE vehicle_id IS NOT NULL
  GROUP BY vehicle_id
  HAVING count(*) > 1
),
vehicles_per_deal AS (
  SELECT v.deal_id, count(*) AS vehicle_count
  FROM public.vehicles v
  WHERE v.deal_id IS NOT NULL
    AND v.deleted_at IS NULL
  GROUP BY v.deal_id
  HAVING count(*) > 1
)
SELECT
  (SELECT count(*) FROM deals_per_vehicle) AS vehicles_with_multiple_deals,
  (SELECT COALESCE(sum(deal_count), 0) FROM deals_per_vehicle) AS deal_rows_on_those_vehicles,
  (SELECT count(*) FROM vehicles_per_deal) AS deals_linked_to_multiple_vehicles,
  (SELECT COALESCE(sum(vehicle_count), 0) FROM vehicles_per_deal) AS vehicle_rows_on_those_deals;

-- 5H. Detail: vehicles linked to more than one deal row.
WITH deals_per_vehicle AS (
  SELECT vehicle_id, count(*) AS deal_count, array_agg(id ORDER BY created_at) AS deal_ids
  FROM public.deals
  WHERE vehicle_id IS NOT NULL
  GROUP BY vehicle_id
  HAVING count(*) > 1
)
SELECT
  v.vin,
  concat_ws(' ', v.year, v.make, v.model) AS vehicle_label,
  dpv.deal_count,
  string_agg(COALESCE(NULLIF(btrim(d.deal_number), ''), d.id::text), ', ' ORDER BY d.created_at) AS deal_numbers,
  v.deal_id AS vehicle_current_deal_id,
  CASE WHEN v.deal_id IS NULL THEN 'vehicle has no deal_id' WHEN v.deal_id = ANY (dpv.deal_ids) THEN 'vehicle.deal_id is one of the deals' ELSE 'vehicle.deal_id points elsewhere' END AS vehicle_pointer
FROM deals_per_vehicle dpv
JOIN public.vehicles v ON v.id = dpv.vehicle_id AND v.deleted_at IS NULL
JOIN public.deals d ON d.vehicle_id = dpv.vehicle_id
GROUP BY v.vin, v.year, v.make, v.model, dpv.deal_count, dpv.deal_ids, v.deal_id
ORDER BY dpv.deal_count DESC, v.vin
LIMIT 500;

-- 5I. Detail: deals linked to more than one active vehicle.
WITH vehicles_per_deal AS (
  SELECT v.deal_id, count(*) AS vehicle_count
  FROM public.vehicles v
  WHERE v.deal_id IS NOT NULL
    AND v.deleted_at IS NULL
  GROUP BY v.deal_id
  HAVING count(*) > 1
)
SELECT
  d.id AS deal_id,
  d.deal_number,
  d.vehicle_id AS deal_vehicle_id,
  vpd.vehicle_count,
  string_agg(v.vin, ', ' ORDER BY v.created_at) AS vehicle_vins,
  string_agg(concat_ws(' ', v.year, v.make, v.model), '; ' ORDER BY v.created_at) AS vehicle_labels
FROM vehicles_per_deal vpd
JOIN public.deals d ON d.id = vpd.deal_id
JOIN public.vehicles v ON v.deal_id = vpd.deal_id AND v.deleted_at IS NULL
GROUP BY d.id, d.deal_number, d.vehicle_id, vpd.vehicle_count
ORDER BY vpd.vehicle_count DESC, d.deal_number
LIMIT 500;
