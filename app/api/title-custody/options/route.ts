import { apiHandler } from "@/lib/api";
import { accessHas, requireAccess } from "@/lib/access";
import { STATE_CODES } from "@/lib/constants";
import { query } from "@/lib/db";
import { canManageLocations } from "@/lib/locations";
import { requireVehicleInScope } from "@/lib/record-scope";
import { isUuid } from "@/lib/validation";
import { custodyLocationLabel, type CustodyDocumentOption, type CustodyPerson, type TitleCustodyOptions } from "@/lib/title-custody";

export const dynamic = "force-dynamic";

/** Options for the conditional Dealership / BMV / Person custody transfer form. */
export async function GET(request: Request) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:view", "You do not have permission to view title locations.");
    const vehicleId = new URL(request.url).searchParams.get("vehicle_id");
    let documents: CustodyDocumentOption[] = [];
    if (vehicleId && isUuid(vehicleId)) {
      await requireVehicleInScope(vehicleId, user.id);
      documents = await query<CustodyDocumentOption>(
        `SELECT id, original_filename, category, created_at
           FROM attachments
          WHERE deleted_at IS NULL AND superseded_at IS NULL
            AND (vehicle_id = $1
              OR (entity_type = 'vehicle' AND entity_id = $1)
              OR (entity_type = 'title_record' AND entity_id IN (SELECT id FROM title_records WHERE vehicle_id = $1))
              OR (entity_type = 'title_transaction' AND entity_id IN (SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL)))
          ORDER BY created_at DESC
          LIMIT 60`,
        [vehicleId],
      );
    }
    const [dealershipRows, bmvRows, custodyLocationRows, employeeRows, contactRows, dealerRows] = await Promise.all([
      query<{ id: string; name: string; active: boolean }>(
        "SELECT id, name, active FROM locations WHERE active = true ORDER BY CASE WHEN lower(name) = 'vip motors in' THEN 0 WHEN lower(name) IN ('vip motors oh', 'vip motors ohio') THEN 1 WHEN lower(name) IN ('vip cincy', 'vip motors cincy') THEN 2 ELSE 3 END, lower(name)",
      ),
      query<{ id: string; name: string; state: string | null; street_address: string | null; city: string | null; zip: string | null; phone: string | null }>(
        "SELECT id, name, state, street_address, city, zip, phone FROM bmv_locations WHERE active = true ORDER BY lower(name)",
      ),
      query<{ id: string; name: string; active: boolean }>(
        "SELECT id, name, active FROM title_custody_locations WHERE active = true AND name !~* '(unknown|needs verification)' ORDER BY sort_order ASC, lower(name) ASC",
      ),
      query<{ id: string; name: string }>("SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name) LIMIT 500"),
      query<{ id: string; first_name: string | null; last_name: string | null; business_name: string | null; phone: string | null }>(
        `SELECT id, first_name, last_name, business_name, phone
           FROM contacts
          WHERE is_active = true AND merged_into_contact_id IS NULL
          ORDER BY lower(COALESCE(NULLIF(btrim(business_name), ''), NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), ''))
          LIMIT 500`,
      ),
      query<{ id: string; name: string; contact_name: string | null; phone: string | null }>(
        "SELECT id, name, contact_name, phone FROM dealers ORDER BY lower(name) LIMIT 500",
      ),
    ]);

    const people: CustodyPerson[] = [
      ...employeeRows.map((row) => ({
        id: `employee:${row.id}`,
        rawId: row.id,
        type: "employee" as const,
        name: row.name,
        phone: null,
        company: "VIP Motors",
      })),
      ...dealerRows.map((row) => ({
        id: `dealer:${row.id}`,
        rawId: row.id,
        type: "dealer" as const,
        name: row.contact_name?.trim() || row.name,
        phone: row.phone,
        company: row.name,
      })),
      ...contactRows
        .map((row) => {
          const fullName = [row.first_name, row.last_name].filter((part) => (part ?? "").trim()).join(" ").trim();
          const name = row.business_name?.trim() || fullName;
          return {
            id: `contact:${row.id}`,
            rawId: row.id,
            type: "contact" as const,
            name,
            phone: row.phone,
            company: row.business_name?.trim() || null,
          };
        })
        .filter((row) => Boolean(row.name)),
    ];

    const options: TitleCustodyOptions = {
      dealerships: dealershipRows.map((row) => ({
        id: row.id,
        name: row.name,
        label: custodyLocationLabel(row.name),
        active: row.active,
      })),
      custodyLocations: custodyLocationRows.map((row) => ({ id: row.id, name: row.name, active: row.active })),
      bmvOffices: bmvRows.map((row) => ({
        id: row.id,
        name: row.name,
        state: row.state,
        address: row.street_address || row.city || row.zip
          ? [row.street_address, row.city ? `${row.city}${row.state ? `, ${row.state}` : ""}` : row.state, row.zip]
              .filter(Boolean)
              .join(" ")
          : null,
        phone: row.phone,
      })),
      people,
      documents,
      states: [...STATE_CODES],
      canAddDealership: canManageLocations(user.role),
      canEdit: accessHas(access, "titles:edit"),
    };
    return Response.json(options);
  }, { module: "title-custody" });
}
