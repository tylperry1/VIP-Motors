import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import pg from "pg";
import { loadLibModules, localConnectionString } from "./test-harness.mjs";

const { Client } = pg;

function loadModules() {
  const { dir, load } = loadLibModules("vip-repossession-resale-");
  return {
    dir,
    admin: load("deal-admin"),
    customers: load("customers"),
    notes: load("record-notes"),
    sales: load("vehicle-sales"),
    vehicles: load("vehicles"),
  };
}

async function main() {
  const modules = loadModules();
  let client = null;
  let transactionOpen = false;

  try {
    client = new Client({ connectionString: localConnectionString() });
    await client.connect();
    global.__testClient = client;
    await client.query("BEGIN");
    transactionOpen = true;

    const suffix = crypto.randomUUID();
    const vin = `REPO${suffix.replaceAll("-", "").slice(0, 13).toUpperCase()}`;

    const user = await client.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ('Repossession Test', $1, 'not-a-real-hash', 'admin')
       RETURNING id`,
      [`repossession-test-${suffix}@example.test`],
    );
    const userId = user.rows[0].id;

    const location = await client.query(
      "INSERT INTO locations (location_name) VALUES ($1) RETURNING id",
      [`Repossession test lot ${suffix}`],
    );
    const locationId = location.rows[0].id;

    const customers = await client.query(
      `INSERT INTO customers (first_name, last_name)
       VALUES ('Repossession', 'Seller A'), ('Repossession', 'Buyer B')
       RETURNING id`,
    );
    const customerAId = customers.rows[0].id;
    const customerBId = customers.rows[1].id;

    const vehicle = await client.query(
      `INSERT INTO vehicles (vin, year, make, model, state, location_id, sale_status)
       VALUES ($1, 2021, 'Test', 'Repossessed', 'IN', $2, 'in_inventory')
       RETURNING id`,
      [vin, locationId],
    );
    const vehicleId = vehicle.rows[0].id;

    // The vehicle was first sold to customer A, then repossessed by the
    // lienholder, which is why it can be sold on to customer B.
    await modules.sales.recordVehicleSale(vehicleId, {
      customer_id: customerAId,
      sale_date: "2024-01-15",
    });

    await modules.customers.unlinkVehicleCustomer(client, vehicleId);
    await client.query(
      `UPDATE vehicles
          SET title_source = 'repossession',
              repossession_date = '2024-06-01',
              repossessed_from = 'First Capital Lienholder'
        WHERE id = $1`,
      [vehicleId],
    );

    let owners = await modules.vehicles.getVehicleOwnershipHistory(vehicleId);
    assert.equal(owners.length, 1, "the repossession keeps the prior owner row");
    assert.equal(owners[0].customer_id, customerAId);
    assert.equal(owners[0].is_current, false, "the repossessed owner is no longer current");
    assert.ok(owners[0].end_date, "the prior owner gets an end date");
    const priorOwnerEndDate = owners[0].end_date;
    const repossessedVehicle = await client.query(
      "SELECT customer_id FROM vehicles WHERE id = $1",
      [vehicleId],
    );
    assert.equal(
      repossessedVehicle.rows[0].customer_id,
      null,
      "a repossessed vehicle has no current owner",
    );

    // Selling the repossessed vehicle to a second customer is an explicit sale.
    await modules.sales.recordVehicleSale(vehicleId, {
      customer_id: customerBId,
      sale_date: "2026-05-01",
    });

    owners = await modules.vehicles.getVehicleOwnershipHistory(vehicleId);
    assert.equal(owners.length, 2, "both owners are in the history");
    assert.equal(owners[0].customer_id, customerBId, "the buyer is now the current owner");
    assert.equal(owners[0].is_current, true);
    assert.equal(owners[1].customer_id, customerAId, "the first owner stays in the history");
    assert.equal(
      owners[1].end_date,
      priorOwnerEndDate,
      "the resale does not rewrite the prior owner's end date",
    );

    const resold = await client.query(
      `SELECT customer_id, customer_name, sale_status, sale_date
         FROM vehicles WHERE id = $1`,
      [vehicleId],
    );
    assert.equal(resold.rows[0].customer_id, customerBId);
    assert.equal(resold.rows[0].customer_name, "Repossession Buyer B");
    assert.equal(resold.rows[0].sale_status, "sold");
    assert.equal(resold.rows[0].sale_date, "2026-05-01");

    // Creating a title record for a customer goes through the same ownership
    // writer as a sale, so the buyer is the recorded owner from the start.
    const createdVehicle = await client.query(
      `INSERT INTO vehicles (vin, year, make, model, state, location_id)
       VALUES ($1, 2019, 'Test', 'First Sale', 'IN', $2)
       RETURNING id`,
      [`${vin}F`, locationId],
    );
    const createdVehicleId = createdVehicle.rows[0].id;
    await modules.sales.recordVehicleOwner(client, createdVehicleId, customerBId, "2026-03-02");
    const createdOwners = await modules.vehicles.getVehicleOwnershipHistory(createdVehicleId);
    assert.equal(createdOwners.length, 1, "creating a title for a customer records one owner");
    assert.equal(createdOwners[0].customer_id, customerBId);
    assert.equal(createdOwners[0].is_current, true);
    const createdRecord = await client.query(
      "SELECT customer_id, customer_name, sale_status, sale_date FROM vehicles WHERE id = $1",
      [createdVehicleId],
    );
    assert.equal(createdRecord.rows[0].customer_id, customerBId);
    assert.equal(createdRecord.rows[0].customer_name, "Repossession Buyer B");
    assert.equal(createdRecord.rows[0].sale_status, "sold");
    assert.equal(createdRecord.rows[0].sale_date, "2026-03-02");

    // Saving the title record itself must not be able to change the owner.
    const vehicleRoute = readFileSync(
      new URL("../app/api/vehicles/[id]/route.ts", import.meta.url),
      "utf8",
    );
    const updateStatement = vehicleRoute.match(/`UPDATE vehicles SET[\s\S]*?RETURNING \*`/)[0];
    for (const column of [
      "sale_status",
      "sale_date",
      "customer_id",
      "customer_name",
      "customer_phone",
      "customer_email",
    ]) {
      assert.ok(
        !new RegExp(`\\b${column}\\s*=`).test(updateStatement),
        `a vehicle save must not write ${column}`,
      );
    }

    // Record notes on both the vehicle and its resale deal, then delete them.
    const deal = await client.query(
      `INSERT INTO deals (deal_number, customer_id, location_id, vehicle_id, sale_date)
       VALUES ($1, $2, $3, $4, '2026-05-01')
       RETURNING id`,
      [`REPO-RESALE-${suffix}`, customerBId, locationId, vehicleId],
    );
    const dealId = deal.rows[0].id;

    const vehicleNote = await modules.notes.addRecordNote(
      {
        record_type: "vehicle",
        record_id: vehicleId,
        note_type: "note",
        subject: null,
        contacted_on: null,
        body: "Repossession packet received from the lienholder.",
      },
      userId,
    );
    assert.equal(vehicleNote.created_by_name, "Repossession Test");

    const dealNote = await modules.notes.addRecordNote(
      {
        record_type: "deal",
        record_id: dealId,
        note_type: "note",
        subject: null,
        contacted_on: null,
        body: "Resale buyer signed the bill of sale.",
      },
      userId,
    );

    // Customer notes are the same notes system, with a contact type and date.
    const customerNote = await modules.notes.addRecordNote(
      {
        record_type: "customer",
        record_id: customerBId,
        note_type: "phone",
        subject: "Resale follow-up",
        contacted_on: "2026-05-03",
        body: "Called the buyer about the title paperwork.",
      },
      userId,
    );
    assert.equal(customerNote.note_type, "phone");
    assert.equal(customerNote.contacted_on, "2026-05-03");
    const customerNotes = await modules.notes.listRecordNotes("customer", customerBId);
    assert.deepEqual(
      customerNotes.map((note) => note.subject),
      ["Resale follow-up"],
      "customer notes keep their type, subject and contact date",
    );

    assert.deepEqual(
      (await modules.notes.listRecordNotes("vehicle", vehicleId)).map((note) => note.id),
      [vehicleNote.id],
      "the vehicle lists only its own note",
    );
    assert.deepEqual(
      (await modules.notes.listRecordNotes("deal", dealId)).map((note) => note.id),
      [dealNote.id],
      "the deal lists only its own note",
    );

    assert.equal(await modules.notes.deleteRecordNote(vehicleNote.id), true);
    assert.equal(
      (await modules.notes.listRecordNotes("vehicle", vehicleId)).length,
      0,
      "the deleted vehicle note is gone",
    );
    assert.deepEqual(
      (await modules.notes.listRecordNotes("deal", dealId)).map((note) => note.id),
      [dealNote.id],
      "deleting a vehicle note leaves the deal note alone",
    );

    assert.equal(await modules.notes.deleteRecordNote(dealNote.id), true);
    assert.equal(
      (await modules.notes.listRecordNotes("deal", dealId)).length,
      0,
      "the deleted deal note is gone",
    );
    assert.equal(
      await modules.notes.deleteRecordNote(dealNote.id),
      false,
      "deleting an already-deleted note reports nothing deleted",
    );

    await assert.rejects(
      () =>
        modules.notes.addRecordNote(
          {
            record_type: "deal",
            record_id: "00000000-0000-4000-8000-000000000000",
            note_type: "note",
            subject: null,
            contacted_on: null,
            body: "Orphaned note",
          },
          userId,
        ),
      /could not be found/,
      "a note cannot be added to a record that does not exist",
    );

    // Entering the first owner's old deal after the resale must not demote the
    // buyer; a deal only links paperwork and never changes ownership.
    await modules.admin.createCustomerDeal(
      customerAId,
      {
        deal_number: `REPO-OLD-${suffix}`,
        location_id: locationId,
        purchase_date: "2024-01-15",
        sale_date: null,
        vehicle_id: vehicleId,
      },
      userId,
    );
    owners = await modules.vehicles.getVehicleOwnershipHistory(vehicleId);
    assert.equal(owners[0].customer_id, customerBId, "the old deal does not demote the buyer");
    assert.equal(owners[0].is_current, true);
    assert.equal(owners[1].customer_id, customerAId, "the prior owner stays in the history");

    console.log("PASS a repossessed vehicle keeps its prior owner in the history");
    console.log("PASS a repossessed vehicle has no current owner");
    console.log("PASS a repossession can be sold to a second customer");
    console.log("PASS the resale keeps both owners and the prior owner's end date");
    console.log("PASS creating a title for a customer records the sale");
    console.log("PASS a vehicle save cannot change the owner");
    console.log("PASS record notes can be added, listed and deleted");
    console.log("PASS customer notes keep their type, subject and contact date");
    console.log("PASS deleting one note leaves other notes untouched");
    console.log("PASS notes cannot be added to a missing record");
    console.log("PASS entering an old deal after the resale does not demote the buyer");
  } finally {
    if (client && transactionOpen) await client.query("ROLLBACK").catch(() => undefined);
    if (client) await client.end().catch(() => undefined);
    rmSync(modules.dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error("FAIL:", error.message);
  process.exit(1);
});
