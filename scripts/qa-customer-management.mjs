/**
 * QA for the VIP Motors Customer Management Center.
 * Covers tabs, deal numbers, vehicles, title transfers, documents, expenses,
 * notes, activity, search/filtering, permissions and cleanup.
 */
import pg from "pg";
import { randomUUID } from "node:crypto";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const MANAGER_EMAIL = process.env.QA_MANAGER_EMAIL || "manager@vipmotors.test";
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL || "staff@vipmotors.test";
const suffix = Date.now().toString(36);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const cleanup = { customerId: null, contactId: null, extraCustomers: [], vehicleId: null, attachmentIds: [], expenseId: null, transferId: null };
const checks = [];
function check(name, pass, detail = "") {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${pass ? "" : ` — ${detail}`}`);
}
async function one(sql, params = []) { return (await pool.query(sql, params)).rows[0]; }
async function login(email, password = ADMIN_PASSWORD) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
  if (!res.ok) throw new Error(`Login failed for ${email} (${res.status})`);
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  return cookies.map((x) => x.split(";")[0]).filter(Boolean).join("; ");
}
async function req(cookie, path, method = "GET", body, isForm = false) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    if (isForm) payload = body;
    else { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  }
  const res = await fetch(`${BASE_URL}${path}`, { method, headers, body: payload, redirect: "manual", cache: "no-store" });
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("application/json") ? await res.json().catch(() => null) : await res.text();
  return { status: res.status, ok: res.ok, data };
}
function makeVin(prefix) {
  const raw = `${prefix}${suffix}${randomUUID().replace(/-/g, "")}`.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, "");
  return raw.padEnd(17, "7").slice(0, 17);
}
async function cleanupFixtures() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    if (cleanup.attachmentIds.length) {
      const paths = (await client.query("SELECT storage_path FROM attachments WHERE id = ANY($1::uuid[])", [cleanup.attachmentIds])).rows.map((r) => r.storage_path);
      await client.query("DELETE FROM audit_log WHERE details->>'attachmentId' = ANY($1::text[])", [cleanup.attachmentIds.map(String)]);
      await client.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [cleanup.attachmentIds]);
    }
    for (const extra of cleanup.extraCustomers) {
      if (extra.customerId) {
        await client.query("DELETE FROM customer_activities WHERE customer_id = $1", [extra.customerId]);
        await client.query("DELETE FROM customers WHERE id = $1", [extra.customerId]);
      }
      if (extra.contactId) {
        await client.query("DELETE FROM contact_roles WHERE contact_id = $1", [extra.contactId]);
        await client.query("DELETE FROM contacts WHERE id = $1", [extra.contactId]);
      }
    }
    if (cleanup.customerId) {
      await client.query("DELETE FROM attachments WHERE entity_type = 'customer' AND entity_id = $1", [cleanup.customerId]);
      await client.query("DELETE FROM attachments WHERE entity_type = 'expense' AND entity_id = $1", [cleanup.expenseId]);
      if (cleanup.expenseId) {
        await client.query("DELETE FROM expense_workflow_audits WHERE expense_id = $1", [cleanup.expenseId]);
        await client.query("DELETE FROM expenses WHERE id = $1", [cleanup.expenseId]);
      }
      if (cleanup.transferId) {
        for (const table of ["title_deadline_activity_history", "title_completion_records", "title_deadline_payment_records", "title_deadline_overrides", "title_deadline_calculations", "temporary_tag_records"]) {
          await client.query(`DELETE FROM ${table} WHERE transfer_id = $1`, [cleanup.transferId]).catch(() => {});
        }
        await client.query("DELETE FROM title_transactions WHERE customer_transfer_id = $1", [cleanup.transferId]);
        await client.query("DELETE FROM customer_transfers WHERE id = $1", [cleanup.transferId]);
      }
      await client.query("DELETE FROM deals WHERE customer_id = $1", [cleanup.customerId]);
      await client.query("DELETE FROM customer_deal_numbers WHERE customer_id = $1", [cleanup.customerId]);
      await client.query("DELETE FROM customer_notes WHERE customer_id = $1", [cleanup.customerId]);
      await client.query("DELETE FROM customer_activities WHERE customer_id = $1", [cleanup.customerId]);
      await client.query("DELETE FROM customer_vehicles WHERE customer_id = $1", [cleanup.customerId]);
      if (cleanup.vehicleId) {
        for (const table of ["title_movements", "title_exceptions", "title_transaction_events", "title_completions", "title_bmv_submissions", "employee_title_earnings", "customer_transfers", "expenses", "customer_vehicles", "title_transactions", "title_records", "deals"]) {
          await client.query(`DELETE FROM ${table} WHERE vehicle_id = $1`, [cleanup.vehicleId]).catch(() => {});
        }
        await client.query("DELETE FROM vehicles WHERE id = $1", [cleanup.vehicleId]);
      }
      await client.query("DELETE FROM customers WHERE id = $1", [cleanup.customerId]);
      await client.query("DELETE FROM audit_log WHERE details->>'customerId' = $1", [cleanup.customerId]).catch(() => {});
      if (cleanup.contactId) {
        await client.query("DELETE FROM contact_activities WHERE contact_id = $1", [cleanup.contactId]);
        await client.query("DELETE FROM contact_roles WHERE contact_id = $1", [cleanup.contactId]);
        await client.query("DELETE FROM contacts WHERE id = $1", [cleanup.contactId]);
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Cleanup failed:", error.message);
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const admin = await login(ADMIN_EMAIL);
  const manager = await login(MANAGER_EMAIL);
  const staff = await login(STAFF_EMAIL);
  const loc = await one("SELECT id, name FROM locations WHERE lower(name) = 'vip motors in'");
  check("QA admin, manager and staff accounts sign in", Boolean(admin && manager && staff && loc?.id));

  // Create customer with legacy profile note.
  const created = await req(admin, "/api/customers", "POST", {
    first_name: "QACenter", last_name: `Cust${suffix}`, phone: `513-555-${String(Date.now()).slice(-4)}`,
    email: `qa-center-${suffix}@example.test`, address_line1: "100 QA Way", city: "Cincinnati", state: "OH", zip: "45202",
    dealership_location: loc.name, notes: "Legacy profile note for QA",
  });
  const customer = created.data?.customer;
  cleanup.customerId = customer?.id ?? null;
  cleanup.contactId = customer?.contact_id ?? null;
  check("1. Customer profile fixture created", created.status === 201 && Boolean(customer?.id), `${created.status} ${JSON.stringify(created.data)}`);

  // Create unassociated vehicle, then associate it through the new endpoint.
  const vin = makeVin("QAC");
  const vehicleCreate = await req(admin, "/api/vehicles", "POST", {
    vin, year: "2021", make: "QA", model: `Center${suffix}`, dealership_location: loc.name, vehicle_location: loc.name,
    status: "in_inventory", deal_number: `DEAL-${suffix}`, notes: "QA customer center vehicle",
  });
  cleanup.vehicleId = vehicleCreate.data?.vehicle?.id ?? null;
  const vehicle = vehicleCreate.data?.vehicle;
  check("Vehicle fixture created", vehicleCreate.status === 201 && Boolean(vehicle?.id), `${vehicleCreate.status} ${JSON.stringify(vehicleCreate.data)}`);
  let tx = await one("SELECT id, transaction_type FROM title_transactions WHERE vehicle_id = $1 ORDER BY created_at LIMIT 1", [cleanup.vehicleId]);
  if (!tx && cleanup.vehicleId) {
    const txCreate = await req(admin, `/api/vehicles/${cleanup.vehicleId}/transactions`, "POST", {
      transaction_type: "title_received", transaction_date: today, customer_id: customer.id, notes: "QA customer center title transaction",
    });
    tx = txCreate.data?.transaction ?? null;
  }
  const iface = await req(admin, `/api/vehicles/${cleanup.vehicleId}`, "PATCH", {
    vin, year: "2021", make: "QA", model: `Center${suffix}`, dealership_location: loc.name, vehicle_location: loc.name,
    status: "in_inventory", deal_number: `DEAL-${suffix}`, notes: "QA customer center vehicle", customer_id: customer.id,
  });
  check("Vehicle can be linked to customer master record", iface.status === 200, `${iface.status}`);
  // Remove direct customer link so the association endpoint is exercised.
  await pool.query("UPDATE vehicles SET customer_id = NULL WHERE id = $1", [cleanup.vehicleId]);
  const associate = await req(manager, `/api/customers/${customer.id}/vehicles`, "POST", { vehicle_id: cleanup.vehicleId });
  const associateAgain = await req(manager, `/api/customers/${customer.id}/vehicles`, "POST", { vehicle_id: cleanup.vehicleId });
  check("Existing vehicle can be associated without creating a duplicate vehicle or association", associate.status === 200 && associateAgain.status === 200 && associateAgain.data?.alreadyLinked === true && (await one("SELECT count(*)::int n FROM vehicles WHERE vin = $1", [vin])).n === 1 && (await one("SELECT count(*)::int n FROM customer_vehicles WHERE customer_id = $1 AND vehicle_id = $2", [customer.id, cleanup.vehicleId])).n === 1, `${associate.status}/${associateAgain.status}`);

  // Deal numbers workspace.
  const deal1 = await req(manager, `/api/customers/${customer.id}/deal-numbers`, "POST", { deal_number: `DC-100-${suffix}`, dealership_location_id: loc.id, deal_date: "2026-12-01" });
  const deal2 = await req(manager, `/api/customers/${customer.id}/deal-numbers`, "POST", { deal_number: `DC-200-${suffix}`, dealership_location_id: loc.id, deal_date: "2026-12-02", vehicle_id: cleanup.vehicleId, title_transaction_id: tx?.id ?? null, notes: "Linked deal note" });
  const dealDuplicate = await req(manager, `/api/customers/${customer.id}/deal-numbers`, "POST", { deal_number: `dc-100-${suffix}`, dealership_location_id: loc.id });
  check("2. Multiple deal numbers are supported independently and duplicates are blocked", deal1.status === 201 && deal2.status === 201 && dealDuplicate.status === 409, `${deal1.status}/${deal2.status}/${dealDuplicate.status}`);
  const deal2Value = deal2.data?.dealNumber;
  check("Deal number associaties vehicle, VIN, title transaction and notes", Boolean(deal2Value?.vehicle_id === cleanup.vehicleId && deal2Value?.vin === vin && deal2Value?.title_transaction_id === tx?.id && deal2Value?.notes === "Linked deal note"), JSON.stringify(deal2Value));
  const dealEdit = await req(manager, `/api/customers/${customer.id}/deal-numbers/${deal1.data?.dealNumber?.id}`, "PATCH", { deal_number: `DC-101-${suffix}`, dealership_location_id: loc.id, deal_date: "2026-12-03", notes: "Edited deal note" });
  check("Deal number can be edited with location, date and notes", dealEdit.status === 200 && dealEdit.data?.dealNumber?.deal_number === `DC-101-${suffix}` && dealEdit.data?.dealNumber?.notes === "Edited deal note", `${dealEdit.status} ${JSON.stringify(dealEdit.data)}`);
  const dealSearch = await req(admin, `/api/customers?search=${encodeURIComponent(`DC-200-${suffix}`)}`);
  check("Customer search by deal number finds the customer", dealSearch.status === 200 && (dealSearch.data?.customers ?? []).some((row) => row.id === customer.id), `${dealSearch.status}`);
  const dealHttp = await req(manager, `/customers/${customer.id}?tab=deals`);
  check("Deal Numbers tab renders dedicated workspace, search, filters and linked fields", dealHttp.status === 200 && dealHttp.data.includes('data-customer-deal-numbers="1"') && dealHttp.data.includes("Search deal numbers") && dealHttp.data.includes(`DC-200-${suffix}`) && dealHttp.data.includes("Linked deal note"), `status=${dealHttp.status}`);

  // Title transfer.
  const transfer = await req(admin, "/api/transfers", "POST", {
    vehicle_id: cleanup.vehicleId, customer_id: customer.id, date_requested: today, status: "needs_transfer",
    notes: "QA center transfer", dealership_location_id: loc.id, purchase_state: "IN", purchase_date: today, tag_confirmed: true,
  });
  cleanup.transferId = transfer.data?.transfer?.id ?? null;
  check("3. Customer title transfer can be created", transfer.status === 201 && Boolean(cleanup.transferId), `${transfer.status} ${JSON.stringify(transfer.data)}`);
  const transferHttp = await req(admin, `/customers/${customer.id}?tab=transfers`);
  check("Title Transfers tab combines deadlines and transfers with filters and detail link", transferHttp.status === 200 && transferHttp.data.includes('data-customer-transfers-workspace') && transferHttp.data.includes("Customer Title Transfers") && transferHttp.data.includes("Customer Title Deadlines") && transferHttp.data.includes(cleanup.transferId) && transferHttp.data.includes(`/transfers/${cleanup.transferId}#deadline`) && transferHttp.data.includes("Needs Attention"), `status=${transferHttp.status}`);

  // Documents: upload single files, edit description, replace in place.
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
  const formCustomer = new FormData();
  formCustomer.set("entityType", "customer"); formCustomer.set("entityId", customer.id); formCustomer.set("category", "customer_identification");
  formCustomer.set("file", new Blob([pdf], { type: "application/pdf" }), `qa-id-${suffix}.pdf`);
  const uploadCustomer = await req(admin, "/api/attachments", "POST", formCustomer, true);
  if (uploadCustomer.data?.attachment?.id) cleanup.attachmentIds.push(uploadCustomer.data.attachment.id);
  const formVehicle = new FormData();
  formVehicle.set("entityType", "vehicle"); formVehicle.set("entityId", cleanup.vehicleId); formVehicle.set("category", "vehicle_document");
  formVehicle.set("file", new Blob([pdf], { type: "application/pdf" }), `qa-vehicle-${suffix}.pdf`);
  const uploadVehicle = await req(admin, "/api/attachments", "POST", formVehicle, true);
  if (uploadVehicle.data?.attachment?.id) cleanup.attachmentIds.push(uploadVehicle.data.attachment.id);
  check("4. Customer and vehicle documents upload and associate", uploadCustomer.status === 201 && uploadVehicle.status === 201 && (await one("SELECT count(*)::int n FROM attachments WHERE entity_type = 'customer' AND entity_id = $1", [customer.id])).n >= 1, `${uploadCustomer.status}/${uploadVehicle.status}`);
  const customerDocId = uploadCustomer.data?.attachment?.id;
  const editForm = new FormData();
  editForm.set("category", "customer_identification"); editForm.set("document_notes", "QA ID description updated");
  const editDoc = await req(admin, `/api/attachments/${customerDocId}`, "PATCH", editForm, true);
  const replaceForm = new FormData();
  replaceForm.set("category", "customer_identification"); replaceForm.set("document_notes", "QA ID description updated");
  replaceForm.set("file", new Blob([Buffer.concat([pdf, Buffer.from("% replacement")])], { type: "application/pdf" }), `qa-id-replaced-${suffix}.pdf`);
  const replaceDoc = await req(admin, `/api/attachments/${customerDocId}`, "PATCH", replaceForm, true);
  const previewDoc = await fetch(`${BASE_URL}/api/attachments/${customerDocId}/file`, { headers: { Cookie: admin } });
  check("Document description can be added and file replaced in place without creating a duplicate row", editDoc.status === 200 && editDoc.data?.attachment?.document_notes === "QA ID description updated" && replaceDoc.status === 200 && replaceDoc.data?.attachment?.id === customerDocId && Number(replaceDoc.data?.attachment?.version) >= 2 && previewDoc.status === 200, `${editDoc.status}/${replaceDoc.status}/${previewDoc.status}`);
  const docsHttp = await req(admin, `/customers/${customer.id}?tab=documents`);
  check("Documents tab centralizes categories, associations, preview/download/replace controls and BMV workflows", docsHttp.status === 200 && docsHttp.data.includes("Customer Identification") && docsHttp.data.includes("Vehicle Documents") && docsHttp.data.includes(`qa-id-replaced-${suffix}.pdf`) && docsHttp.data.includes(`qa-vehicle-${suffix}.pdf`) && docsHttp.data.includes("BMV Workflows") && docsHttp.data.includes("BMV Document Center"), `status=${docsHttp.status}`);

  // Expense + receipt.
  const expense = await req(manager, "/api/expenses", "POST", {
    expense_date: today, description: `QA center expense ${suffix}`, category: "title_fees", amount: "42.50", payment_method: "cash",
    customer_id: customer.id, vehicle_id: cleanup.vehicleId, dealership_location_id: loc.id, notes: "QA expense note",
  });
  cleanup.expenseId = expense.data?.expense?.id ?? null;
  let receiptUpload = { status: 0, data: {} };
  if (cleanup.expenseId) {
    const formReceipt = new FormData();
    formReceipt.set("entityType", "expense"); formReceipt.set("entityId", cleanup.expenseId); formReceipt.set("category", "receipt");
    formReceipt.set("file", new Blob([pdf], { type: "application/pdf" }), `qa-receipt-${suffix}.pdf`);
    receiptUpload = await req(admin, "/api/attachments", "POST", formReceipt, true);
    if (receiptUpload.data?.attachment?.id) cleanup.attachmentIds.push(receiptUpload.data.attachment.id);
  }
  const profileAfterExpense = await req(admin, `/api/customers/${customer.id}`);
  const expenseRow = (profileAfterExpense.data?.expenses ?? []).find((row) => row.id === cleanup.expenseId);
  check("5. Customer expense is created with receipt, vehicle, deal, dealership and employee", expense.status === 201 && Boolean(cleanup.expenseId) && expenseRow?.vehicle_id === cleanup.vehicleId && expenseRow?.deal_number === `DEAL-${suffix}` && expenseRow?.dealership_location === loc.name && Boolean(expenseRow?.employee_name) && Boolean(expenseRow?.receipt_id), `${expense.status} ${JSON.stringify(expenseRow)}`);
  const expensesHttp = await req(admin, `/customers/${customer.id}?tab=expenses`);
  check("Expenses tab shows filtered expense total, receipt and edit access", expensesHttp.status === 200 && expensesHttp.data.includes(`QA center expense ${suffix}`) && expensesHttp.data.includes("42.50") && expensesHttp.data.includes("View Receipt") && expensesHttp.data.includes("/expenses/"), `status=${expensesHttp.status}`);

  // Notes.
  const note = await req(manager, `/api/customers/${customer.id}/notes`, "POST", { body: `QA customer note ${suffix}` });
  const noteId = note.data?.note?.id;
  const noteEdit = await req(manager, `/api/customers/${customer.id}/notes/${noteId}`, "PATCH", { body: `QA customer note edited ${suffix}` });
  const notesHttp = await req(admin, `/customers/${customer.id}?tab=notes`);
  check("6. Customer note can be added, edited with employee attribution and timestamps", note.status === 201 && Boolean(note.data?.note?.created_by_name) && noteEdit.status === 200 && noteEdit.data?.note?.edited === true && noteEdit.data?.note?.body === `QA customer note edited ${suffix}`, `${note.status}/${noteEdit.status}`);
  check("Notes tab shows searchable notes plus existing legacy profile note", notesHttp.status === 200 && notesHttp.data.includes(`QA customer note edited ${suffix}`) && notesHttp.data.includes("Legacy profile note for QA") && notesHttp.data.includes("Unknown employee") === false, `status=${notesHttp.status}`);
  const deleteNote = await req(manager, `/api/customers/${customer.id}/notes/${noteId}`, "DELETE");
  const notesAfterDelete = await req(admin, `/api/customers/${customer.id}/notes`);
  check("Note can be removed while activity history logs the removal", deleteNote.status === 200 && Array.isArray(notesAfterDelete.data?.notes) && !notesAfterDelete.data.notes.some((n) => n.id === noteId), `${deleteNote.status}`);

  // Edit customer + activity.
  const editCustomer = await req(manager, `/api/customers/${customer.id}`, "PATCH", {
    first_name: "QACenter", last_name: `Cust${suffix}`, phone: `513-555-${String(Date.now()).slice(-4)}`,
    email: `qa-center-${suffix}@example.test`, address_line1: "101 QA Way", city: "Cincinnati", state: "OH", zip: "45202",
    dealership_location: loc.name, notes: "Legacy profile note for QA",
  });
  check("7. Customer editing still works from the shared customer API", editCustomer.status === 200 && editCustomer.data?.customer?.address_line1 === "101 QA Way", `${editCustomer.status}`);
  const profile = await req(admin, `/api/customers/${customer.id}`);
  const activityTypes = new Set((profile.data?.activities ?? []).map((a) => a.activity_type));
  const expectedActivity = ["customer.created", "customer.updated", "customer.deal_number_added", "customer.deal_number_updated", "customer.vehicle_associated", "document.uploaded", "customer.note_added", "customer.note_updated", "customer.note_removed"];
  check("8. Activity history tracks customer, deal, vehicle, document, expense, note and transfer events without duplicate rows", expectedActivity.every((type) => activityTypes.has(type)) && (profile.data?.activities ?? []).some((a) => /transfer/i.test(a.activity_type)) && (profile.data?.activities ?? []).some((a) => /expense/i.test(a.activity_type)) && new Set((profile.data?.activities ?? []).map((a) => a.id)).size === (profile.data?.activities ?? []).length, JSON.stringify([...activityTypes]));
  const activityHttp = await req(admin, `/customers/${customer.id}?tab=activity`);
  check("Activity tab renders chronological timeline", activityHttp.status === 200 && activityHttp.data.includes("data-customer-activity-workspace") && activityHttp.data.includes(`Cust${suffix}`), `status=${activityHttp.status}`);

  // Vehicles and tab isolation.
  const vehiclesHttp = await req(admin, `/customers/${customer.id}?tab=vehicles`);
  check("Vehicles tab renders searchable vehicle workspace with dealer/title links and counts", vehiclesHttp.status === 200 && vehiclesHttp.data.includes("data-customer-vehicles-workspace") && vehiclesHttp.data.includes(vin) && vehiclesHttp.data.includes(`Center${suffix}`) && vehiclesHttp.data.includes("Associate Existing Vehicle"), `status=${vehiclesHttp.status}`);
  const overviewHttp = await req(admin, `/customers/${customer.id}`);
  const overviewText = overviewHttp.data.toLowerCase();
  const panels = ["deals", "vehicles", "transfers", "documents", "expenses", "notes", "activity"];
  const isolation = await Promise.all(panels.map(async (tab) => {
    const page = await req(admin, `/customers/${customer.id}?tab=${tab}`);
    return page.status === 200 && page.data.includes(`data-customer-tab-panel="${tab}"`);
  }));
  check("9. Only the selected customer workspace renders; navigation exposes all eight sections", overviewHttp.status === 200 && overviewHttp.data.includes('data-customer-tab-panel="overview"') && overviewHttp.data.includes('data-customer-navigation') === false && overviewHttp.data.includes("data-customer-workspace-nav") && ["overview", "deals", "vehicles", "transfers", "documents", "expenses", "notes", "activity"].every((tab) => overviewHttp.data.includes(`data-customer-tab="${tab}"`)) && overviewHttp.data.includes("data-customer-summary") && overviewHttp.data.includes("Contact Record") && isolation.every(Boolean), `status=${overviewHttp.status} nav=${overviewHttp.data.includes("data-customer-workspace-nav")} panel=${overviewHttp.data.includes('data-customer-tab-panel="overview"')} tabs=${["overview","deals","vehicles","transfers","documents","expenses","notes","activity"].map(t=>overviewHttp.data.includes(`data-customer-tab="${t}"`))} summary=${overviewHttp.data.includes("data-customer-summary")} contact=${overviewHttp.data.includes("Contact Record")} dealer=${overviewHttp.data.includes("Open Dealer Profile")} isolation=${isolation}`);
  check("Overview shows compact database summary counts", ["total deal numbers","total vehicles","active title transfers","outstanding title actions","total customer expenses","$42.50"].every((x) => overviewText.includes(x)), `${["total deal numbers","total vehicles","active title transfers","outstanding title actions","total customer expenses","$42.50"].map(x=>`${x}:${overviewText.includes(x)}`).join(" ")}`);

  // Filters.
  const filtered = await req(admin, `/api/customers?hasActiveTransfers=1&hasOutstanding=1&createdFrom=${today}&createdTo=${today}&search=${encodeURIComponent(`Cust${suffix}`)}`);
  const filterPage = await req(admin, `/customers?hasActiveTransfers=1&createdFrom=${today}&createdTo=${today}&search=${encodeURIComponent(`Cust${suffix}`)}`);
  check("10. Customer list filters by active transfers, outstanding actions, created date and search", filtered.status === 200 && (filtered.data?.customers ?? []).some((row) => row.id === customer.id) && filterPage.status === 200 && filterPage.data.includes(`Cust${suffix}`) && filterPage.data.includes("Active title transfers"), `${filtered.status}/${filterPage.status}`);

  // Permissions and contact roles.
  const staffNote = await req(staff, `/api/customers/${customer.id}/notes`, "POST", { body: "unauthorized" });
  const staffDeal = await req(staff, `/api/customers/${customer.id}/deal-numbers`, "POST", { deal_number: "NO" });
  const staffAssociate = await req(staff, `/api/customers/${customer.id}/vehicles`, "POST", { vehicle_id: cleanup.vehicleId });
  const staffView = await req(staff, `/customers/${customer.id}`);
  check("11. Employee can view customer but cannot add notes, deals or associate vehicles", staffNote.status === 403 && staffDeal.status === 403 && staffAssociate.status === 403 && staffView.status === 200, `${staffNote.status}/${staffDeal.status}/${staffAssociate.status}/${staffView.status}`);
  const roles = await req(admin, `/api/contacts/${customer.contact_id}/roles`, "POST", { role: "dealer" });
  const overviewWithDealer = await req(admin, `/customers/${customer.id}`);
  check("12. Shared contact can hold customer and dealer roles without a duplicate contact", [200, 201].includes(roles.status) && roles.data?.dealerId && roles.data?.contact?.roles?.includes("customer") && roles.data?.contact?.roles?.includes("dealer") && (await one("SELECT count(*)::int n FROM contacts WHERE id = $1", [customer.contact_id])).n === 1 && overviewWithDealer.data.includes("Open Dealer Profile") && overviewWithDealer.data.includes("Dealer"), `${roles.status} dealerId=${Boolean(roles.data?.dealerId)} roles=${JSON.stringify(roles.data?.contact?.roles)} count=${(await one("SELECT count(*)::int n FROM contacts WHERE id = $1", [customer.contact_id])).n} open=${overviewWithDealer.data.includes("Open Dealer Profile")} dealer=${overviewWithDealer.data.includes("Dealer")} ${JSON.stringify(overviewWithDealer.data.match(/data-customer-more-actions.{0,500}/)?.[0])}`);
  if (roles.data?.dealerId) {
    cleanup.dealerId = roles.data.dealerId;
    await pool.query("DELETE FROM dealers WHERE id = $1", [roles.data.dealerId]).catch(() => {});
  }

  // Existing archive guard remains enforced, and archive/restore work on an eligible customer.
  const blockedArchive = await req(admin, `/api/customers/${customer.id}/archive`, "POST", { archived: true });
  const archiveFixture = await req(admin, "/api/customers", "POST", {
    first_name: "QAArchive", last_name: `Cust${suffix}`, phone: `513-556-${String(Date.now()).slice(-4)}`,
    email: `qa-archive-${suffix}@example.test`, dealership_location: loc.name, notes: "Archive fixture",
  });
  const archiveCustomer = archiveFixture.data?.customer;
  cleanup.extraCustomers.push({ customerId: archiveCustomer?.id ?? null, contactId: archiveCustomer?.contact_id ?? null });
  const archiveOn = await req(admin, `/api/customers/${archiveCustomer.id}/archive`, "POST", { archived: true });
  const archivedHttp = await req(admin, `/customers/${archiveCustomer.id}`);
  const restoreOn = await req(admin, `/api/customers/${archiveCustomer.id}/archive`, "POST", { archived: false });
  const restoredHttp = await req(admin, `/customers/${archiveCustomer.id}`);
  check("13. Archive guard is preserved and archive/restore remain available from More Actions", blockedArchive.status === 409 && archiveOn.status === 200 && archivedHttp.status === 200 && archivedHttp.data.includes("This customer is archived") && archivedHttp.data.includes("Restore Customer") && restoreOn.status === 200 && restoredHttp.status === 200 && restoredHttp.data.includes("Archive Customer") && !restoredHttp.data.includes("This customer is archived"), `blocked=${blockedArchive.status} archive=${archiveOn.status} archived=${archivedHttp.status} restore=${restoreOn.status} archivedPage=${archivedHttp.data.includes("This customer is archived")}`);
}

try {
  await main();
} catch (error) {
  console.error("QA fatal error:", error);
  check("QA suite completed without crashing", false, error?.message ?? String(error));
} finally {
  await cleanupFixtures();
}
const failed = checks.filter((c) => !c.pass);
console.log(`\n${checks.filter((c) => c.pass).length}/${checks.length} customer management checks passed`);
if (failed.length) {
  console.log("FAILED:");
  for (const c of failed) console.log(` - ${c.name} — ${c.detail}`);
  process.exitCode = 1;
}
