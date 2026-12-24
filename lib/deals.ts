import type { PoolClient } from "pg";
import { ApiError } from "./api";
import { query } from "./db";
import { isUuid } from "./validation";

export type Deal = {
  id: string;
  deal_number: string;
  customer_id: string | null;
  customer_name: string | null;
  vehicle_id: string | null;
  vehicle_label: string | null;
  vin: string | null;
  location_id: string | null;
  dealership_location: string | null;
  deal_date: string | null;
  notes: string | null;
  title_transaction_id: string | null;
  created_at: string;
  updated_at: string;
};

const SELECT = `
  SELECT d.id, d.deal_number, d.customer_id,
         NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
         d.vehicle_id,
         CASE WHEN v.id IS NULL THEN NULL ELSE concat_ws(' ', v.year, v.make, v.model) END AS vehicle_label,
         v.vin,
         d.location_id, COALESCE(l.name, d.dealership_location) AS dealership_location,
         d.deal_date::text AS deal_date, d.notes, d.title_transaction_id,
         d.created_at, d.updated_at
    FROM deals d
    LEFT JOIN customers c ON c.id = d.customer_id
    LEFT JOIN vehicles v ON v.id = d.vehicle_id
    LEFT JOIN locations l ON l.id = d.location_id
`;

export async function searchDeals(options: { search?: string; customerId?: string; limit?: number } = {}): Promise<Deal[]> {
  const term = (options.search ?? "").trim().slice(0, 100);
  const customerId = isUuid(options.customerId ?? "") ? options.customerId : "";
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
  return query<Deal>(
    `${SELECT}
      WHERE ($1 = ''
        OR d.deal_number ILIKE $1
        OR COALESCE(c.first_name || ' ' || c.last_name, '') ILIKE $1
        OR COALESCE(v.vin, '') ILIKE $1
        OR COALESCE(concat_ws(' ', v.year, v.make, v.model), '') ILIKE $1
        OR COALESCE(l.name, d.dealership_location, '') ILIKE $1)
        AND ($2 = '' OR d.customer_id = NULLIF($2, '')::uuid)
      ORDER BY d.created_at DESC, d.id DESC
      LIMIT $3`,
    [term ? `%${term}%` : "", customerId, limit],
  );
}

export async function getDeal(id: string): Promise<Deal | null> {
  if (!isUuid(id)) return null;
  const rows = await query<Deal>(`${SELECT} WHERE d.id = $1 LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export type DealSyncInput = {
  vehicleId: string;
  customerId: string | null;
  dealId: string | null;
  dealNumber: string | null;
  locationId: string | null;
  locationName: string | null;
  userId?: string | null;
  vehicleStatus?: string | null;
};

export type DealSyncResult = {
  dealId: string | null;
  dealNumber: string | null;
};

export function normalizeDealNumber(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

/**
 * Keeps one deal record in sync with a vehicle's deal association.
 *
 * Integrity rules:
 * - One normalized deal number identifies one deal row. Duplicate rows are never created.
 * - A selected deal record is authoritative: its number is copied to the vehicle, not the reverse.
 * - A deal linked to another vehicle or another customer is rejected, not reassigned.
 * - Switching a vehicle to a different deal detaches the old deal link without deleting history.
 * - Wholesale vehicles do not get new retail deal rows.
 */
export async function syncDealForVehicle(client: PoolClient, input: DealSyncInput): Promise<DealSyncResult> {
  const requestedNumber = normalizeDealNumber(input.dealNumber);
  const current = await client.query<{ deal_id: string | null; customer_id: string | null; status: string }>(
    "SELECT deal_id, customer_id, status FROM vehicles WHERE id = $1 FOR UPDATE",
    [input.vehicleId],
  );
  const currentDealId = current.rows[0]?.deal_id ?? null;

  const detachPrevious = async (keepDealId: string | null) => {
    if (currentDealId && currentDealId !== keepDealId) {
      await client.query(
        "UPDATE deals SET vehicle_id = NULL WHERE id = $1 AND vehicle_id = $2",
        [currentDealId, input.vehicleId],
      );
    }
  };

  const detachAll = async (): Promise<DealSyncResult> => {
    if (currentDealId) {
      await client.query(
        "UPDATE deals SET vehicle_id = NULL WHERE id = $1 AND vehicle_id = $2",
        [currentDealId, input.vehicleId],
      );
    }
    return { dealId: null, dealNumber: null };
  };

  if (!input.dealId && !requestedNumber) {
    return detachAll();
  }

  const assertNumberAvailable = async (normalized: string, keepDealId: string | null) => {
    const duplicate = await client.query<{ id: string; vehicle_id: string | null }>(
      "SELECT id, vehicle_id FROM deals WHERE lower(btrim(deal_number)) = lower($1) AND ($2::uuid IS NULL OR id <> $2) LIMIT 1",
      [normalized, keepDealId],
    );
    if (duplicate.rows[0]) {
      throw new ApiError(
        409,
        "That deal number is already used by another deal record. Open the existing deal instead of creating a duplicate.",
        { deal_number: "This deal number already exists." },
      );
    }
  };

  const assertDealCompatible = (deal: { id: string; vehicle_id: string | null; customer_id: string | null }) => {
    if (deal.vehicle_id && deal.vehicle_id !== input.vehicleId) {
      throw new ApiError(
        409,
        "The selected deal is already linked to another vehicle. Correct the other vehicle first.",
        { deal_id: "This deal belongs to another vehicle." },
      );
    }
    if (deal.customer_id && deal.customer_id !== input.customerId) {
      throw new ApiError(
        409,
        "The selected deal belongs to a different customer. Select a compatible deal or clear the old deal association.",
        { deal_id: "This deal belongs to another customer." },
      );
    }
  };

  // The selected deal record is authoritative. Never overwrite its customer or number with stale form text.
  if (input.dealId && isUuid(input.dealId)) {
    const selected = await client.query<{
      id: string;
      deal_number: string;
      vehicle_id: string | null;
      customer_id: string | null;
    }>(
      "SELECT id, deal_number, vehicle_id, customer_id FROM deals WHERE id = $1 FOR UPDATE",
      [input.dealId],
    );
    const deal = selected.rows[0];
    if (!deal) {
      throw new ApiError(400, "The selected deal was not found.", { deal_id: "Deal not found." });
    }
    assertDealCompatible(deal);
    await detachPrevious(deal.id);
    await client.query(
      `UPDATE deals
          SET customer_id = COALESCE(customer_id, $2), vehicle_id = $3,
              location_id = COALESCE(location_id, $4),
              dealership_location = COALESCE(dealership_location, $5),
              updated_at = now()
        WHERE id = $1`,
      [deal.id, input.customerId, input.vehicleId, input.locationId, input.locationName],
    );
    return { dealId: deal.id, dealNumber: normalizeDealNumber(deal.deal_number) };
  }

  if (!requestedNumber) {
    return detachAll();
  }

  // No deal ID supplied (legacy API callers): use the deal already linked by the vehicle,
  // then any deal row for this vehicle, then an unlinked deal with the same number.
  let own = currentDealId
    ? (
        await client.query<{ id: string; vehicle_id: string | null; customer_id: string | null }>(
          "SELECT id, vehicle_id, customer_id FROM deals WHERE id = $1 FOR UPDATE",
          [currentDealId],
        )
      ).rows[0] ?? null
    : null;
  if (!own) {
    own =
      (
        await client.query<{ id: string; vehicle_id: string | null; customer_id: string | null }>(
          "SELECT id, vehicle_id, customer_id FROM deals WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
          [input.vehicleId],
        )
      ).rows[0] ?? null;
  }
  if (own) {
    assertDealCompatible(own);
    await assertNumberAvailable(requestedNumber, own.id);
    await client.query(
      `UPDATE deals
          SET deal_number = $2, customer_id = COALESCE($3, customer_id), vehicle_id = $4,
              location_id = COALESCE($5, location_id),
              dealership_location = COALESCE($6, dealership_location),
              updated_at = now()
        WHERE id = $1`,
      [own.id, requestedNumber, input.customerId, input.vehicleId, input.locationId, input.locationName],
    );
    return { dealId: own.id, dealNumber: requestedNumber };
  }

  const existing = await client.query<{ id: string; deal_number: string; vehicle_id: string | null; customer_id: string | null }>(
    "SELECT id, deal_number, vehicle_id, customer_id FROM deals WHERE lower(btrim(deal_number)) = lower($1) LIMIT 1 FOR UPDATE",
    [requestedNumber],
  );
  if (existing.rows[0]) {
    const deal = existing.rows[0];
    assertDealCompatible(deal);
    await detachPrevious(deal.id);
    await client.query(
      `UPDATE deals
          SET customer_id = COALESCE($2, customer_id), vehicle_id = $3,
              location_id = COALESCE($4, location_id),
              dealership_location = COALESCE($5, dealership_location),
              updated_at = now()
        WHERE id = $1`,
      [deal.id, input.customerId, input.vehicleId, input.locationId, input.locationName],
    );
    return { dealId: deal.id, dealNumber: normalizeDealNumber(deal.deal_number) };
  }

  // Wholesale dealer transfers are not retail deals. Keep the reference number
  // on the vehicle only and do not create a retail deal record.
  if ((input.vehicleStatus ?? current.rows[0]?.status ?? "") === "wholesale") {
    return { dealId: null, dealNumber: requestedNumber };
  }

  try {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO deals (deal_number, customer_id, vehicle_id, location_id, dealership_location, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [requestedNumber, input.customerId, input.vehicleId, input.locationId, input.locationName, input.userId ?? null],
    );
    return { dealId: inserted.rows[0].id, dealNumber: requestedNumber };
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "That deal number is already used by another deal record.", {
        deal_number: "This deal number already exists.",
      });
    }
    throw error;
  }
}
