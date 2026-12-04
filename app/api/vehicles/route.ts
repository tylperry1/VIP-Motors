import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query, withTransaction } from "@/lib/db";
import { lockDealGraph } from "@/lib/deal-locks";
import { canOverrideDuplicate } from "@/lib/roles";
import { ensureCustomerForVehicle, linkVehicleToCustomer } from "@/lib/customers";
import { syncDealForVehicle } from "@/lib/deals";
import { getVehicle, listVehicles, type Vehicle } from "@/lib/vehicles";
import { isUuid, validateVehicle } from "@/lib/validation";

type DuplicateVehicle = {
  id: string;
  vin: string;
  deal_number: string | null;
  status: string;
  customer_name: string | null;
};

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const result = await listVehicles({
      search: url.searchParams.get("search") ?? "",
      status: url.searchParams.get("status") ?? "",
      state: url.searchParams.get("state") ?? "",
      locationId: url.searchParams.get("location") ?? "",
      saleStatus: url.searchParams.get("saleStatus") ?? "",
      bmvState: url.searchParams.get("bmvState") ?? "",
      purchaseFrom: url.searchParams.get("purchaseFrom") ?? "",
      purchaseTo: url.searchParams.get("purchaseTo") ?? "",
      sort: url.searchParams.get("sort") ?? "",
      dir: url.searchParams.get("dir") ?? "",
      page: Number(url.searchParams.get("page") ?? "1") || 1,
      pageSize: Number(url.searchParams.get("pageSize") ?? "") || undefined,
      titleQueue: url.searchParams.get("view") === "title" || url.searchParams.get("titleQueue") === "1",
    });
    return Response.json(result);
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    // The expense form creates a lightweight vehicle record without navigating
    // away. It still validates the identity/location fields, but does not
    // require the full new-title checklist (deal, BMV state, purchase date).
    const quickCreate = body.quickCreate === true;
    const result = validateVehicle(body, { requireNewTitleFields: !quickCreate });
    if (!result.ok) {
      return Response.json({ error: "Please correct the highlighted fields.", fields: result.errors }, { status: 400 });
    }
    const values = result.values;

    const location = await query<{ id: string }>(
      "SELECT id FROM locations WHERE id = $1 AND active = true LIMIT 1",
      [values.location_id],
    );
    if (location.length === 0) {
      return Response.json(
        {
          error: "Please correct the highlighted fields.",
          fields: { location_id: "Select an active dealership location." },
        },
        { status: 400 },
      );
    }

    const canOverride = canOverrideDuplicate(user.role);
    const confirmed = body.confirmDuplicate === true || body.confirmDuplicate === "true";

    // Lock this VIN while checking and inserting so two simultaneous saves
    // cannot both create an active title record for it.
    const outcome = await withTransaction<{ conflict: DuplicateVehicle } | { vehicle: Vehicle }>(async (client) => {
      await lockDealGraph(client);
      await client.query("SELECT pg_advisory_xact_lock(hashtext('vehicle'), hashtext(upper($1)))", [values.vin]);

      const duplicates = await client.query<DuplicateVehicle>(
        `SELECT id, vin, deal_number, status, customer_name
           FROM vehicles
          WHERE upper(regexp_replace(vin, '[[:space:]-]', '', 'g')) = upper($1)
            AND status NOT IN ('completed', 'title_issued')
          LIMIT 1`,
        [values.vin],
      );
      const duplicate = duplicates.rows[0];
      if (duplicate && (!confirmed || !canOverride)) {
        return { conflict: duplicate };
      }

      const inserted = await client.query<Vehicle>(
        `INSERT INTO vehicles (
           vin, year, make, model, location_id, sale_status, customer_name,
           customer_phone, customer_email, state, date_added, purchase_date, sale_date,
           title_number, title_source, status, date_title_received, date_submitted,
           date_issued, notes, created_by, deal_number, bmv_state, paid_via,
           contact_date, complete_by, repossession_date, repossessed_from
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)
         RETURNING *`,
        [
          values.vin,
          Number(values.year),
          values.make,
          values.model,
          values.location_id,
          values.sale_status,
          values.customer_name,
          values.customer_phone,
          values.customer_email,
          values.state,
          values.date_added,
          values.purchase_date,
          values.sale_date,
          values.title_number,
          values.title_source,
          values.status,
          values.date_title_received,
          values.date_submitted,
          values.date_issued,
          values.notes,
          user.id,
          values.deal_number,
          values.bmv_state,
          values.paid_via,
          values.contact_date,
          values.complete_by,
          values.repossession_date,
          values.repossessed_from,
        ],
      );
      const created = inserted.rows[0];
      await client.query(
        `INSERT INTO status_history (vehicle_id, previous_status, new_status, changed_by)
         VALUES ($1, NULL, $2, $3)`,
        [created.id, created.status, user.id],
      );
      if (quickCreate && values.sale_status === "sold") {
        const missingTitleDetails = [
          !values.deal_number ? "deal number" : null,
          !values.bmv_state ? "BMV state" : null,
          !values.purchase_date ? "purchase date" : null,
          !values.customer_phone ? "phone" : null,
        ].filter((value): value is string => Boolean(value));
        if (missingTitleDetails.length > 0) {
          await client.query(
            `UPDATE vehicles
                SET needs_review = true,
                    review_note = concat_ws(' ', nullif(review_note, ''), $2::text)
              WHERE id = $1`,
            [created.id, `Created from an expense; complete the ${missingTitleDetails.join(", ")}.`],
          );
        }
      }
      if (values.sale_status === "sold") {
        const explicitCustomerId = typeof body.customer_id === "string" ? body.customer_id : "";
        if (explicitCustomerId) {
          if (!isUuid(explicitCustomerId)) {
            throw new ApiError(400, "Select a valid customer.", { customer_id: "Select a valid customer." });
          }
          const customer = await client.query<{ id: string }>(
            "SELECT id FROM customers WHERE id = $1 LIMIT 1",
            [explicitCustomerId],
          );
          if (!customer.rows[0]) {
            throw new ApiError(400, "Selected customer not found.", { customer_id: "Selected customer not found." });
          }
          await linkVehicleToCustomer(client, created.id, explicitCustomerId);
        } else {
          await ensureCustomerForVehicle(
            client,
            {
              id: created.id,
              customer_name: values.customer_name,
              customer_phone: values.customer_phone,
              customer_email: values.customer_email,
              state: values.state,
            },
            user.id,
          );
        }
      } else {
        await client.query("UPDATE vehicles SET customer_id = NULL WHERE id = $1", [created.id]);
      }

      await syncDealForVehicle(client, created.id, user.id);
      return { vehicle: created };
    });

    if ("conflict" in outcome) {
      const duplicate = outcome.conflict;
      return Response.json(
        {
          error: `An active title record already exists for this VIN${
            duplicate.deal_number ? ` (deal ${duplicate.deal_number})` : ""
          }.`,
          duplicate: true,
          canOverride,
          existing: duplicate,
          fields: { vin: "This VIN already has an active title record." },
        },
        { status: 409 },
      );
    }

    const vehicle = await getVehicle(outcome.vehicle.id);
    return Response.json({ vehicle }, { status: 201 });
  });
}
