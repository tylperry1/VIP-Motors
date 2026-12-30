import type { Metadata } from "next";
import Link from "next/link";
import { ExpenseForm } from "@/components/ExpenseForm";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { getCustomer } from "@/lib/customers";
import { canSuperviseExpenses, listExpenseAssociationOptions, type ExpenseAccessActor } from "@/lib/expenses";
import { accessLocationScope } from "@/lib/location-filter";
import { getVehicle } from "@/lib/vehicles";
import { PageHeader } from "@/components/PageHeader";
import { FormCard } from "@/components/FormSection";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Add Expense" };

type SearchParams = Promise<{ vehicleId?: string; returnTo?: string; customerId?: string }>;

export default async function NewExpensePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const actor: ExpenseAccessActor = {
    id: user.id,
    role: user.role,
    permissions: access.permissions,
    master: access.master,
    allLocations: access.allLocations,
    locationIds: access.locationIds,
  };
  const employeeMode = !canSuperviseExpenses(actor);
  const canAssociateRecords = accessHas(access, "vehicles:view") || accessHas(access, "customers:view");
  const params = await searchParams;
  const [vehicle, customer, locationRows, associationOptions] = await Promise.all([
    params.vehicleId ? getVehicle(params.vehicleId) : Promise.resolve(null),
    params.customerId ? getCustomer(params.customerId) : Promise.resolve(null),
    query<{ id: string; name: string }>(
      `SELECT id, name FROM locations
        WHERE active = true AND is_dealership = true
        ORDER BY name ASC`,
    ),
    canAssociateRecords
      ? listExpenseAssociationOptions(accessLocationScope(access))
      : Promise.resolve({ titleTransactions: [], deals: [] }),
  ]);
  const allowedLocations = access.allLocations
    ? locationRows
    : locationRows.filter((location) => access.locationIds.includes(location.id));
  const locations = (employeeMode && allowedLocations.length === 0 ? locationRows : allowedLocations).map((location) => ({
    id: location.id,
    name: location.name,
  }));
  const presetVehicle = vehicle
    ? {
        id: vehicle.id,
        vin: vehicle.vin,
        year: vehicle.year,
        make: vehicle.make,
        model: vehicle.model,
        label: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
        deal_number: vehicle.deal_number,
        title_state: vehicle.title_state,
        customer_id: vehicle.customer_id,
        customer_name: vehicle.customer_name,
      }
    : null;
  const redirectTo =
    vehicle && params.returnTo === "vehicle"
      ? `/vehicles/${vehicle.id}#expenses`
      : customer
        ? `/customers/${customer.id}#expenses`
        : undefined;

  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/expenses" className="inline-flex min-h-[44px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">
        ← Back to Expenses
      </Link>
      <PageHeader
        className="mt-3"
        title={employeeMode ? "Submit an Expense" : "Add Expense"}
        description={
          employeeMode
            ? "Submit a work-related expense for approval and reimbursement. Attach a receipt now or after saving a draft."
            : vehicle
              ? `Linked to ${vehicle.year} ${vehicle.make} ${vehicle.model} · VIN ${vehicle.vin}.`
              : customer
                ? `Linked to customer ${customer.name}.`
                : "Customer, vehicle and dealer links are optional. Attach receipts now or add more after saving."
        }
      />
      <FormCard>
        <ExpenseForm
          mode="create"
          employeeMode={employeeMode}
          canAssociateRecords={canAssociateRecords}
          titleTransactions={associationOptions.titleTransactions}
          deals={associationOptions.deals}
          locations={locations}
          defaultLocationId={employeeMode ? locations[0]?.id ?? "" : ""}
          presetCustomer={customer ? { id: customer.id, name: customer.name } : null}
          presetVehicle={presetVehicle}
          redirectTo={redirectTo}
        />
      </FormCard>
    </div>
  );
}
