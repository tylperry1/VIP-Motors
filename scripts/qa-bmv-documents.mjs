/**
 * End-to-end QA for the BMV Document Center.
 * Requires the app on BASE_URL and a migrated QA PostgreSQL DATABASE_URL.
 * QA records use a unique suffix and are removed at the end.
 */
import pg from "pg";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3001";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.QA_ADMIN_PASSWORD;
const STAFF_EMAIL = process.env.QA_STAFF_EMAIL;
const STAFF_PASSWORD = process.env.QA_STAFF_PASSWORD;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
const seeded = {
  templateIds: [],
  workflowIds: [],
  libraryFormIds: [],
  customerIds: [],
  vehicleIds: [],
  dealIds: [],
  bmvLocationIds: [],
  stateCodes: [],
};

function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${condition ? "" : ` — ${detail}`}`);
}

function must(name, condition, detail = "") {
  if (!condition) {
    check(name, false, detail);
    throw new Error(`Setup failed: ${name} ${detail}`);
  }
  check(name, true);
}

async function one(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows[0];
}

async function login(email, password) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Login failed for ${email}: ${JSON.stringify(data)}`);
  const cookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((entry) => entry.split(";")[0]).filter(Boolean).join("; ");
  if (!cookie) throw new Error(`No session cookie for ${email}`);
  return cookie;
}

function withLocation(cookie, value) {
  return `${cookie}; vip_location_filter=${encodeURIComponent(value)}`;
}

async function request(cookie, method, path, body, isForm = false) {
  const headers = cookie ? { Cookie: cookie } : {};
  let payload;
  if (body !== undefined) {
    if (isForm) payload = body;
    else {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: payload,
    redirect: "manual",
    cache: "no-store",
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data, text, headers: response.headers };
}

async function getJson(cookie, path) {
  const response = await request(cookie, "GET", path);
  return { status: response.status, data: response.data };
}

async function getPage(cookie, path) {
  const response = await request(cookie, "GET", path);
  return { status: response.status, html: typeof response.data === "string" ? response.data : response.text };
}

async function uploadFile(cookie, path, file) {
  const form = new FormData();
  form.append("file", new Blob([file.data], { type: file.type }), file.name);
  return request(cookie, "POST", path, form, true);
}

async function uploadLibraryForm(cookie, fields, file) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (key === "template_ids") {
      for (const id of value ?? []) form.append("template_ids", id);
    } else if (value !== undefined && value !== null) {
      form.append(key, String(value));
    }
  }
  form.append("file", new Blob([file.data], { type: file.type }), file.name);
  return request(cookie, "POST", "/api/bmv/library", form, true);
}

function pdfFile(name, label = "pdf") {
  return {
    name,
    type: "application/pdf",
    data: Buffer.from(`%PDF-1.4\n% BMV QA ${label}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`),
  };
}
function jpgFile(name, label = "jpg") {
  return { name, type: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9, ...Buffer.from(label)]) };
}
function pngFile(name, label = "png") {
  return { name, type: "image/png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.from(label)]) };
}
function heicFile(name, label = "heic") {
  return { name, type: "image/heic", data: Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, ...Buffer.from(label)]) };
}

async function cleanup() {
  try {
    if (seeded.workflowIds.length) {
      const reqs = await pool.query(
        "SELECT id FROM bmv_workflow_requirements WHERE workflow_id = ANY($1::uuid[])",
        [seeded.workflowIds],
      );
      const reqIds = reqs.rows.map((row) => row.id);
      if (reqIds.length) {
        await pool.query(
          "DELETE FROM attachments WHERE entity_type = 'bmv_requirement' AND entity_id = ANY($1::uuid[])",
          [reqIds],
        );
      }
      await pool.query("DELETE FROM bmv_workflows WHERE id = ANY($1::uuid[])", [seeded.workflowIds]);
    }
    if (seeded.libraryFormIds.length) {
      await pool.query("DELETE FROM bmv_library_forms WHERE id = ANY($1::uuid[])", [seeded.libraryFormIds]);
      await pool.query(
        "DELETE FROM attachments WHERE entity_type = 'bmv_library_form' AND entity_id = ANY($1::uuid[])",
        [seeded.libraryFormIds],
      );
    }
    if (seeded.templateIds.length) {
      await pool.query("DELETE FROM bmv_workflow_templates WHERE id = ANY($1::uuid[])", [seeded.templateIds]);
    }
    if (seeded.stateCodes.length) {
      await pool.query("DELETE FROM bmv_states WHERE code = ANY($1::text[])", [seeded.stateCodes]);
    }
    if (seeded.dealIds.length) {
      await pool.query("DELETE FROM deals WHERE id = ANY($1::uuid[])", [seeded.dealIds]);
    }
    if (seeded.vehicleIds.length) {
      await pool.query("DELETE FROM title_records WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await pool.query("DELETE FROM customer_vehicles WHERE vehicle_id = ANY($1::uuid[])", [seeded.vehicleIds]);
      await pool.query("DELETE FROM vehicles WHERE id = ANY($1::uuid[])", [seeded.vehicleIds]);
    }
    if (seeded.customerIds.length) {
      await pool.query("DELETE FROM customers WHERE id = ANY($1::uuid[])", [seeded.customerIds]);
    }
    if (seeded.bmvLocationIds.length) {
      await pool.query("DELETE FROM bmv_locations WHERE id = ANY($1::uuid[])", [seeded.bmvLocationIds]);
    }
  } catch (error) {
    console.error("Cleanup warning:", error.message);
  }
}

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !STAFF_EMAIL || !STAFF_PASSWORD) {
    throw new Error("Set QA_ADMIN_EMAIL, QA_ADMIN_PASSWORD, QA_STAFF_EMAIL and QA_STAFF_PASSWORD.");
  }
  const adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  const staffCookie = await login(STAFF_EMAIL, STAFF_PASSWORD);
  const admin = await one("SELECT id, name, email, role FROM users WHERE email = $1", [ADMIN_EMAIL]);
  const staff = await one("SELECT id, name, email, role FROM users WHERE email = $1", [STAFF_EMAIL]);
  must("Admin and staff QA logins/users exist", Boolean(adminCookie && staffCookie && admin && staff));

  const locRows = await pool.query(
    "SELECT id, name FROM locations WHERE active = true AND is_dealership = true AND name IN ('VIP Motors IN', 'VIP Motors OH') ORDER BY name",
  );
  const locByName = Object.fromEntries(locRows.rows.map((row) => [row.name, row.id]));
  const inId = locByName["VIP Motors IN"];
  const ohId = locByName["VIP Motors OH"];
  must("Dealership locations VIP Motors IN and VIP Motors OH exist", Boolean(inId && ohId));

  const bmvRows = await pool.query("SELECT id, name, state FROM bmv_locations WHERE active = true ORDER BY name");
  const inBmv = bmvRows.rows.find((row) => row.state === "IN") ?? bmvRows.rows[0];
  const ohBmv = bmvRows.rows.find((row) => row.state === "OH") ?? bmvRows.rows[0];
  must("Active BMV locations exist for Indiana and Ohio", Boolean(inBmv && ohBmv));

  const suffix = Date.now().toString(36).toUpperCase();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

  // ---------------------------------------------------------------- seed existing vehicle/customer/deal
  const customer = await one(
    `INSERT INTO customers (first_name, last_name, customer_number, phone, email, dealership_location_id, dealership_location, created_by)
     VALUES ('BMVQA', $1, $2, '555-0199', $3, $4, 'VIP Motors IN', $5)
     RETURNING id, customer_number, first_name, last_name`,
    [`Customer ${suffix}`, `BQA-${suffix}`, `bmvqa+${suffix.toLowerCase()}@example.test`, inId, admin.id],
  );
  seeded.customerIds.push(customer.id);
  const customerName = `${customer.first_name} ${customer.last_name}`;
  const vinSuffix = suffix.replace(/[IOQ]/g, "X");
  const vin = `BMVA${vinSuffix}`.padEnd(17, "X").slice(0, 17);
  const dealNumber = `BMVQA-${suffix}`;
  const vehicle = await one(
    `INSERT INTO vehicles
       (vin, year, make, model, customer_id, deal_number, dealership_location_id, dealership_location,
        vehicle_location, status, created_by)
     VALUES ($1, 2022, 'BMVQA', $2, $3, $4, $5, 'VIP Motors IN', 'VIP Motors IN', 'in_inventory', $6)
     RETURNING id`,
    [vin, `Model ${suffix}`, customer.id, dealNumber, inId, admin.id],
  );
  seeded.vehicleIds.push(vehicle.id);
  await pool.query(
    `INSERT INTO title_records (vehicle_id, title_status, title_location, title_location_id, deal_number)
     VALUES ($1, 'waiting_to_receive', 'VIP Motors IN', $2, $3)`,
    [vehicle.id, inId, dealNumber],
  );
  const deal = await one(
    `INSERT INTO deals (deal_number, customer_id, vehicle_id, location_id, dealership_location, created_by)
     VALUES ($1, $2, $3, $4, 'VIP Motors IN', $5) RETURNING id`,
    [dealNumber, customer.id, vehicle.id, inId, admin.id],
  );
  seeded.dealIds.push(deal.id);
  await pool.query("UPDATE vehicles SET deal_id = $2 WHERE id = $1", [vehicle.id, deal.id]);
  await pool.query(
    "INSERT INTO customer_vehicles (customer_id, vehicle_id, relationship, is_current, start_date) VALUES ($1, $2, 'customer', true, CURRENT_DATE)",
    [customer.id, vehicle.id],
  );
  must("Seeded existing customer, vehicle, deal and title record", Boolean(customer.id && vehicle.id && deal.id));

  // ---------------------------------------------------------------- permissions / unauthenticated
  const unauthOptions = await getJson("", "/api/bmv/options");
  check("Unauthenticated BMV API request is rejected", unauthOptions.status === 401, `status ${unauthOptions.status}`);
  const unauthPage = await getPage("", "/bmv-documents");
  check("Unauthenticated BMV page redirects to login", [302, 307].includes(unauthPage.status), `status ${unauthPage.status}`);
  const staffTemplateCreate = await request(staffCookie, "POST", "/api/bmv/templates", {
    state_code: "IN",
    name: `Staff Template ${suffix}`,
    transaction_type: "Repossession Title",
    requirements: [{ name: "Doc", required: true, display_order: 1 }],
  });
  check("Staff cannot create workflow templates", staffTemplateCreate.status === 403, `status ${staffTemplateCreate.status}`);
  const staffStateAdd = await request(staffCookie, "POST", "/api/bmv/states", { code: "WI" });
  check("Staff cannot add states", staffStateAdd.status === 403, `status ${staffStateAdd.status}`);

  // ---------------------------------------------------------------- template builder
  const inTemplateName = `Repossession Title QA-${suffix}`;
  const inRequirementNames = [
    "Repossession Affidavit",
    "Original Certificate of Title",
    "Lien Release Documentation",
    "Application for Certificate of Title",
    "Supporting Repossession Documentation",
  ];
  const invalidTemplate = await request(adminCookie, "POST", "/api/bmv/templates", {
    state_code: "IN",
    name: `Invalid ${suffix}`,
    transaction_type: "Repossession Title",
    requirements: [],
  });
  check("Template builder requires at least one requirement", invalidTemplate.status === 400, `status ${invalidTemplate.status}`);

  const inTemplateRes = await request(adminCookie, "POST", "/api/bmv/templates", {
    state_code: "IN",
    name: inTemplateName,
    transaction_type: "Repossession Title",
    description: "QA editable example template. Not verified legal requirements.",
    instructions: "Collect all five required documents before submission.",
    active: true,
    requirements: inRequirementNames.map((name, index) => ({
      name,
      description: `QA description for ${name}`,
      required: true,
      instructions: `QA instructions for ${name}`,
      display_order: index + 1,
    })),
  });
  must("Admin creates Indiana Repossession Title template with five required documents", inTemplateRes.status === 201 && inTemplateRes.data?.template?.requirements?.length === 5, JSON.stringify(inTemplateRes.data).slice(0, 500));
  const inTemplate = inTemplateRes.data.template;
  seeded.templateIds.push(inTemplate.id);
  check(
    "Indiana template requirements are required and ordered 1–5",
    inTemplate.requirements.every((req, index) => req.required === true && req.display_order === index + 1 && req.name === inRequirementNames[index]),
    JSON.stringify(inTemplate.requirements.map((req) => [req.name, req.required, req.display_order])),
  );

  const duplicateRes = await request(adminCookie, "POST", `/api/bmv/templates/${inTemplate.id}/duplicate`);
  must("Admin duplicates a workflow template", duplicateRes.status === 201 && duplicateRes.data?.template?.id, JSON.stringify(duplicateRes.data).slice(0, 300));
  const duplicateTemplate = duplicateRes.data.template;
  seeded.templateIds.push(duplicateTemplate.id);
  check("Duplicated template keeps all five requirements", duplicateTemplate.requirements.length === 5 && duplicateTemplate.name.includes("(Copy)"), duplicateTemplate.name);
  const deactivateRes = await request(adminCookie, "PATCH", `/api/bmv/templates/${duplicateTemplate.id}`, { active: false });
  check("Admin deactivates a template", deactivateRes.status === 200 && deactivateRes.data?.template?.active === false, `status ${deactivateRes.status}`);
  const staffTemplatePatch = await request(staffCookie, "PATCH", `/api/bmv/templates/${inTemplate.id}`, { active: false });
  check("Staff cannot deactivate workflow templates", staffTemplatePatch.status === 403, `status ${staffTemplatePatch.status}`);

  // ---------------------------------------------------------------- start workflow + auto-population
  const startRes = await request(adminCookie, "POST", "/api/bmv/workflows", {
    state_code: "IN",
    template_id: inTemplate.id,
    vehicle_id: vehicle.id,
    start_date: today,
  });
  must("Start workflow for existing vehicle", startRes.status === 201 && startRes.data?.workflow?.id, JSON.stringify(startRes.data).slice(0, 400));
  const inWorkflowId = startRes.data.workflow.id;
  seeded.workflowIds.push(inWorkflowId);
  const inDetailRes = await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`);
  must("Workflow detail loads after start", inDetailRes.status === 200 && inDetailRes.data?.workflow, `status ${inDetailRes.status}`);
  let inDetail = inDetailRes.data;
  check(
    "Start workflow auto-populates customer, VIN, deal number, dealership location and employee",
    inDetail.workflow.customer_id === customer.id &&
      inDetail.workflow.customer_name === customerName &&
      inDetail.workflow.vin === vin &&
      inDetail.workflow.deal_number === dealNumber &&
      inDetail.workflow.dealership_location_id === inId &&
      inDetail.workflow.dealership_location === "VIP Motors IN" &&
      inDetail.workflow.assigned_user_id === admin.id &&
      inDetail.workflow.assigned_user_name === admin.name,
    JSON.stringify({
      customer: inDetail.workflow.customer_id,
      vin: inDetail.workflow.vin,
      deal: inDetail.workflow.deal_number,
      location: inDetail.workflow.dealership_location_id,
      employee: inDetail.workflow.assigned_user_id,
    }),
  );
  check(
    "Workflow starts In Progress with a five-requirement snapshot at 0%",
    inDetail.workflow.status === "in_progress" &&
      inDetail.requirements.length === 5 &&
      inDetail.requirements.every((req) => req.required && req.name && req.documents.length === 0) &&
      inDetail.progress.required_total === 5 &&
      inDetail.progress.required_completed === 0 &&
      inDetail.progress.percent === 0,
    JSON.stringify(inDetail.progress),
  );

  // Snapshot isolation: change template after workflow started.
  const updatedTemplateRes = await request(adminCookie, "PATCH", `/api/bmv/templates/${inTemplate.id}`, {
    state_code: "IN",
    name: inTemplateName,
    transaction_type: "Repossession Title",
    description: "QA template updated after workflow start.",
    instructions: "Updated instructions after workflow start.",
    active: true,
    requirements: [
      { id: inTemplate.requirements[1].id, name: inTemplate.requirements[1].name, description: "Reordered", required: true, instructions: "Reordered", display_order: 1 },
      { id: inTemplate.requirements[0].id, name: inTemplate.requirements[0].name, description: "Reordered", required: true, instructions: "Reordered", display_order: 2 },
      { id: inTemplate.requirements[2].id, name: inTemplate.requirements[2].name, description: "Reordered", required: true, instructions: "Reordered", display_order: 3 },
      { id: inTemplate.requirements[3].id, name: inTemplate.requirements[3].name, description: "Reordered", required: true, instructions: "Reordered", display_order: 4 },
      { id: inTemplate.requirements[4].id, name: inTemplate.requirements[4].name, description: "Reordered", required: true, instructions: "Reordered", display_order: 5 },
      { name: "Extra Optional Document", description: "Added after workflow start", required: false, instructions: "Optional", display_order: 6 },
    ],
  });
  check("Template can be edited and reordered after workflow start", updatedTemplateRes.status === 200 && updatedTemplateRes.data?.template?.requirements?.length === 6, `status ${updatedTemplateRes.status}`);
  inDetail = (await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`)).data;
  check(
    "Existing workflow keeps its original requirement snapshot after template changes",
    inDetail.requirements.length === 5 &&
      inDetail.requirements.every((req, index) => req.name === inRequirementNames[index] && req.required === true) &&
      inDetail.workflow.template_instructions === "Collect all five required documents before submission.",
    JSON.stringify(inDetail.requirements.map((req) => req.name)),
  );

  // Status gating before documents complete.
  for (const status of ["ready_for_submission", "submitted", "completed"]) {
    const gated = await request(adminCookie, "PATCH", `/api/bmv/workflows/${inWorkflowId}`, { status });
    check(`Workflow cannot be marked ${status} before required documents are complete`, gated.status === 409, `status ${gated.status} ${JSON.stringify(gated.data).slice(0, 200)}`);
  }

  // ---------------------------------------------------------------- uploads, replace, remove, N/A, notes
  const reqs = inDetail.requirements;
  const r1 = reqs[0];
  const r2 = reqs[1];
  const r3 = reqs[2];
  const r4 = reqs[3];
  const r5 = reqs[4];

  const up1a = await uploadFile(adminCookie, `/api/bmv/workflows/${inWorkflowId}/requirements/${r1.id}/documents`, pdfFile("affidavit.pdf", suffix));
  check("Upload first document to requirement 1", up1a.status === 201 && up1a.data?.attachment?.id, `status ${up1a.status}`);
  const up1b = await uploadFile(adminCookie, `/api/bmv/workflows/${inWorkflowId}/requirements/${r1.id}/documents`, jpgFile("affidavit-extra.jpg", suffix));
  check("Upload additional file to same requirement", up1b.status === 201 && up1b.data?.attachment?.id, `status ${up1b.status}`);
  inDetail = (await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`)).data;
  check(
    "Requirement 1 stores multiple files and progress updates to 1 of 5 (20%)",
    inDetail.requirements[0].documents.length === 2 &&
      inDetail.requirements[0].completed === true &&
      inDetail.progress.required_completed === 1 &&
      inDetail.progress.percent === 20,
    JSON.stringify(inDetail.progress),
  );

  const up2 = await uploadFile(adminCookie, `/api/bmv/workflows/${inWorkflowId}/requirements/${r2.id}/documents`, pngFile("title.png", suffix));
  check("Upload document to requirement 2", up2.status === 201 && up2.data?.attachment?.id, `status ${up2.status}`);
  const oldTitleAttachmentId = up2.data.attachment.id;
  const replaceRes = await uploadFile(adminCookie, `/api/bmv/documents/${oldTitleAttachmentId}/replace`, pdfFile("title-replaced.pdf", suffix));
  check("Replace an uploaded document", replaceRes.status === 201 && replaceRes.data?.attachment?.id && replaceRes.data.attachment.id !== oldTitleAttachmentId, `status ${replaceRes.status}`);
  const oldAttachmentRow = await one("SELECT id, deleted_at, deleted_by FROM attachments WHERE id = $1", [oldTitleAttachmentId]);
  check("Replaced document is soft-deleted and kept in upload history", Boolean(oldAttachmentRow?.deleted_at && oldAttachmentRow?.deleted_by), JSON.stringify(oldAttachmentRow));
  inDetail = (await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`)).data;
  check(
    "Requirement 2 shows only the current file and progress is 2 of 5 (40%)",
    inDetail.requirements[1].documents.length === 1 &&
      inDetail.requirements[1].documents[0].original_filename === "title-replaced.pdf" &&
      inDetail.progress.required_completed === 2 &&
      inDetail.progress.percent === 40,
    JSON.stringify(inDetail.progress),
  );

  const up3 = await uploadFile(adminCookie, `/api/bmv/workflows/${inWorkflowId}/requirements/${r3.id}/documents`, jpgFile("lien.jpg", suffix));
  check("Upload document to requirement 3", up3.status === 201 && up3.data?.attachment?.id, `status ${up3.status}`);
  const removeRes = await request(adminCookie, "DELETE", `/api/bmv/documents/${up3.data.attachment.id}`);
  check("Remove an uploaded document", removeRes.status === 200, `status ${removeRes.status}`);
  inDetail = (await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`)).data;
  check(
    "Removing a document lowers progress to 2 of 5 (40%)",
    inDetail.requirements[2].documents.length === 0 && inDetail.progress.required_completed === 2 && inDetail.progress.percent === 40,
    JSON.stringify(inDetail.progress),
  );
  const up3b = await uploadFile(adminCookie, `/api/bmv/workflows/${inWorkflowId}/requirements/${r3.id}/documents`, pdfFile("lien-release.pdf", suffix));
  check("Re-upload document to requirement 3", up3b.status === 201, `status ${up3b.status}`);

  const naNoReason = await request(adminCookie, "PATCH", `/api/bmv/workflows/${inWorkflowId}/requirements/${r4.id}`, { not_applicable: true });
  check("Not Applicable requires an explanation", naNoReason.status === 400, `status ${naNoReason.status}`);
  const naYes = await request(adminCookie, "PATCH", `/api/bmv/workflows/${inWorkflowId}/requirements/${r4.id}`, {
    not_applicable: true,
    reason: "No lien is recorded on this title.",
  });
  check("Mark requirement Not Applicable with explanation", naYes.status === 200, `status ${naYes.status}`);
  inDetail = (await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`)).data;
  check(
    "Not Applicable counts toward required progress (4 of 5, 80%)",
    inDetail.requirements[3].not_applicable === true &&
      inDetail.requirements[3].not_applicable_reason === "No lien is recorded on this title." &&
      inDetail.progress.required_completed === 4 &&
      inDetail.progress.percent === 80,
    JSON.stringify(inDetail.progress),
  );
  const naReopen = await request(adminCookie, "PATCH", `/api/bmv/workflows/${inWorkflowId}/requirements/${r4.id}`, { not_applicable: false });
  check("Reopen a Not Applicable requirement", naReopen.status === 200, `status ${naReopen.status}`);
  inDetail = (await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`)).data;
  check("Reopening requirement lowers progress to 3 of 5 (60%)", inDetail.progress.required_completed === 3 && inDetail.progress.percent === 60, JSON.stringify(inDetail.progress));
  const up4 = await uploadFile(adminCookie, `/api/bmv/workflows/${inWorkflowId}/requirements/${r4.id}/documents`, jpgFile("application.jpg", suffix));
  check("Upload document to requirement 4", up4.status === 201, `status ${up4.status}`);

  const badUpload = await uploadFile(adminCookie, `/api/bmv/workflows/${inWorkflowId}/requirements/${r5.id}/documents`, {
    name: "notes.txt",
    type: "text/plain",
    data: Buffer.from("not allowed"),
  });
  check("Unsupported file type is rejected", badUpload.status === 400, `status ${badUpload.status}`);
  const up5 = await uploadFile(staffCookie, `/api/bmv/workflows/${inWorkflowId}/requirements/${r5.id}/documents`, heicFile("supporting.heic", suffix));
  check("Staff can upload a HEIC document", up5.status === 201 && up5.data?.attachment?.id, `status ${up5.status}`);
  inDetail = (await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`)).data;
  check(
    "All five required documents complete at 100% and workflow is not auto-completed",
    inDetail.progress.required_completed === 5 &&
      inDetail.progress.required_total === 5 &&
      inDetail.progress.percent === 100 &&
      inDetail.workflow.status === "in_progress" &&
      inDetail.requirements.every((req) => req.completed === true),
    JSON.stringify({ progress: inDetail.progress, status: inDetail.workflow.status }),
  );
  check(
    "Uploaded files record uploader names",
    inDetail.requirements[0].documents[0].uploaded_by_name === admin.name &&
      inDetail.requirements[4].documents[0].uploaded_by_name === staff.name,
    JSON.stringify([inDetail.requirements[0].documents[0].uploaded_by_name, inDetail.requirements[4].documents[0].uploaded_by_name]),
  );

  const emptyWorkflowNote = await request(adminCookie, "POST", `/api/bmv/workflows/${inWorkflowId}/notes`, { note: "   " });
  check("Empty workflow note is rejected", emptyWorkflowNote.status === 400, `status ${emptyWorkflowNote.status}`);
  const wn1 = await request(adminCookie, "POST", `/api/bmv/workflows/${inWorkflowId}/notes`, { note: "First workflow note from admin." });
  const wn2 = await request(staffCookie, "POST", `/api/bmv/workflows/${inWorkflowId}/notes`, { note: "Second workflow note from staff." });
  check("Workflow notes append for admin and staff", wn1.status === 201 && wn2.status === 201, `${wn1.status}/${wn2.status}`);
  const emptyDocNote = await request(adminCookie, "POST", `/api/bmv/workflows/${inWorkflowId}/requirements/${r1.id}/notes`, { note: "" });
  check("Empty document note is rejected", emptyDocNote.status === 400, `status ${emptyDocNote.status}`);
  const dn1 = await request(adminCookie, "POST", `/api/bmv/workflows/${inWorkflowId}/requirements/${r1.id}/notes`, { note: "Affidavit looks complete." });
  const dn2 = await request(staffCookie, "POST", `/api/bmv/workflows/${inWorkflowId}/requirements/${r1.id}/notes`, { note: "Verified signature on affidavit." });
  check("Document notes append for admin and staff", dn1.status === 201 && dn2.status === 201, `${dn1.status}/${dn2.status}`);
  inDetail = (await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`)).data;
  check(
    "Workflow notes preserve chronological history with author and timestamp",
    inDetail.workflow_notes.length === 2 &&
      inDetail.workflow_notes[0].note === "First workflow note from admin." &&
      inDetail.workflow_notes[0].created_by_name === admin.name &&
      inDetail.workflow_notes[1].note === "Second workflow note from staff." &&
      inDetail.workflow_notes[1].created_by_name === staff.name &&
      Boolean(inDetail.workflow_notes[0].created_at),
    JSON.stringify(inDetail.workflow_notes),
  );
  check(
    "Document notes preserve chronological history with author and timestamp",
    inDetail.requirements[0].notes.length === 2 &&
      inDetail.requirements[0].notes[0].note === "Affidavit looks complete." &&
      inDetail.requirements[0].notes[0].created_by_name === admin.name &&
      inDetail.requirements[0].notes[1].note === "Verified signature on affidavit." &&
      inDetail.requirements[0].notes[1].created_by_name === staff.name,
    JSON.stringify(inDetail.requirements[0].notes),
  );

  // ---------------------------------------------------------------- dashboard + filters before completion
  const dashIn = await getPage(adminCookie, "/bmv-documents?state=IN");
  check(
    "Dashboard shows summary cards, state directory and selected state content",
    dashIn.status === 200 &&
      ["Active Workflows", "Missing Documents", "Ready for Submission", "Submitted", "Completed", "State Directory", "Indiana", "Ohio", "Kentucky", "Recent Activity"].every((label) => dashIn.html.includes(label)) &&
      dashIn.html.includes(inTemplateName) &&
      dashIn.html.includes(inWorkflowId),
    `status ${dashIn.status}`,
  );
  const filteredList = await getJson(
    adminCookie,
    `/api/bmv/workflows?state=IN&status=in_progress&vin=${encodeURIComponent(vin)}&dealNumber=${encodeURIComponent(dealNumber)}&customer=${encodeURIComponent("BMVQA")}&assignedUserId=${admin.id}&dateFrom=${today}&dateTo=${today}`,
  );
  check(
    "Workflow filters match state, status, VIN, deal number, customer, employee and date range",
    filteredList.status === 200 && filteredList.data.workflows.some((workflow) => workflow.id === inWorkflowId),
    JSON.stringify(filteredList.data).slice(0, 300),
  );
  const filteredOut = await getJson(adminCookie, `/api/bmv/workflows?state=IN&vin=NOTTHEVIN`);
  check("Workflow VIN filter excludes non-matching workflows", filteredOut.status === 200 && !filteredOut.data.workflows.some((workflow) => workflow.id === inWorkflowId));

  // ---------------------------------------------------------------- status, submission, completion
  const readyRes = await request(staffCookie, "PATCH", `/api/bmv/workflows/${inWorkflowId}`, { status: "ready_for_submission" });
  check("Staff marks workflow Ready for Submission after required documents complete", readyRes.status === 200 && readyRes.data?.workflow?.status === "ready_for_submission", `status ${readyRes.status} ${JSON.stringify(readyRes.data).slice(0, 200)}`);
  const submissionRes = await request(adminCookie, "PATCH", `/api/bmv/workflows/${inWorkflowId}`, {
    bmv_location_id: inBmv.id,
    submission_date: today,
    receipt_number: `RCPT-${suffix}`,
    tracking_number: `TRK-${suffix}`,
    return_date: today,
    final_notes: "Submitted in person at the Indiana BMV office.",
  });
  check(
    "Submission information is recorded",
    submissionRes.status === 200 &&
      submissionRes.data?.workflow?.bmv_location_id === inBmv.id &&
      submissionRes.data?.workflow?.submission_date === today &&
      submissionRes.data?.workflow?.receipt_number === `RCPT-${suffix}` &&
      submissionRes.data?.workflow?.tracking_number === `TRK-${suffix}` &&
      submissionRes.data?.workflow?.return_date === today &&
      submissionRes.data?.workflow?.final_notes === "Submitted in person at the Indiana BMV office.",
    `status ${submissionRes.status} ${JSON.stringify(submissionRes.data).slice(0, 300)}`,
  );
  const submittedRes = await request(adminCookie, "PATCH", `/api/bmv/workflows/${inWorkflowId}`, { status: "submitted" });
  check("Mark workflow as Submitted", submittedRes.status === 200 && submittedRes.data?.workflow?.status === "submitted" && Boolean(submittedRes.data?.workflow?.submitted_at), `status ${submittedRes.status}`);
  const completedRes = await request(adminCookie, "PATCH", `/api/bmv/workflows/${inWorkflowId}`, { status: "completed" });
  check("Mark workflow as Completed", completedRes.status === 200 && completedRes.data?.workflow?.status === "completed" && Boolean(completedRes.data?.workflow?.completed_at), `status ${completedRes.status}`);

  // Reopen after refresh.
  const reopened = await getJson(adminCookie, `/api/bmv/workflows/${inWorkflowId}`);
  const reopenedDetail = reopened.data;
  const activityTypes = new Set(reopenedDetail.activities.map((activity) => activity.activity_type));
  check(
    "Reopened workflow keeps all files, notes, submission fields and history",
    reopened.status === 200 &&
      reopenedDetail.workflow.status === "completed" &&
      reopenedDetail.requirements[0].documents.length === 2 &&
      reopenedDetail.requirements[1].documents[0].original_filename === "title-replaced.pdf" &&
      reopenedDetail.requirements[2].documents[0].original_filename === "lien-release.pdf" &&
      reopenedDetail.requirements[3].documents[0].original_filename === "application.jpg" &&
      reopenedDetail.requirements[4].documents[0].original_filename === "supporting.heic" &&
      reopenedDetail.workflow_notes.length === 2 &&
      reopenedDetail.requirements[0].notes.length === 2 &&
      reopenedDetail.workflow.receipt_number === `RCPT-${suffix}` &&
      reopenedDetail.workflow.final_notes === "Submitted in person at the Indiana BMV office." &&
      reopenedDetail.progress.percent === 100,
    JSON.stringify({ status: reopenedDetail.workflow?.status, progress: reopenedDetail.progress }).slice(0, 400),
  );
  check(
    "Activity history records uploads, replace, remove, N/A, notes, status changes and completion",
    ["workflow.created", "document.uploaded", "document.replaced", "document.removed", "requirement.not_applicable", "requirement.reopened", "workflow.note_added", "requirement.note_added", "workflow.status_changed", "workflow.submission_updated", "workflow.submitted", "workflow.completed"].every((type) => activityTypes.has(type)),
    JSON.stringify([...activityTypes]),
  );
  const auditRows = await pool.query(
    "SELECT event_type FROM audit_log WHERE details->>'workflowId' = $1",
    [inWorkflowId],
  );
  const auditTypes = new Set(auditRows.rows.map((row) => row.event_type));
  check(
    "Audit log records BMV workflow, upload, replace, remove and update events",
    ["bmv.workflow.created", "bmv.document.uploaded", "bmv.document.replaced", "bmv.document.removed", "bmv.workflow.updated"].every((type) => auditTypes.has(type)),
    JSON.stringify([...auditTypes]),
  );

  const detailPage = await getPage(adminCookie, `/bmv-documents/workflows/${inWorkflowId}`);
  check(
    "Workflow page renders files, notes, progress, status and mobile upload controls",
    detailPage.status === 200 &&
      detailPage.html.includes(inTemplateName) &&
      detailPage.html.includes("affidavit.pdf") &&
      detailPage.html.includes("title-replaced.pdf") &&
      detailPage.html.includes("First workflow note from admin.") &&
      detailPage.html.includes("Verified signature on affidavit.") &&
      detailPage.html.includes("Completed") &&
      detailPage.html.includes("100%") &&
      detailPage.html.includes("Take photo") &&
      detailPage.html.includes("Photo library") &&
      detailPage.html.includes("min-h-[44px]"),
    `status ${detailPage.status}`,
  );

  const fileResponse = await fetch(`${BASE_URL}/api/attachments/${up1a.data.attachment.id}/file`, {
    headers: { Cookie: adminCookie },
  });
  const fileBytes = Buffer.from(await fileResponse.arrayBuffer());
  check("Uploaded BMV document can be viewed/downloaded from storage", fileResponse.status === 200 && fileBytes.toString("utf8").includes("BMV QA"), `status ${fileResponse.status}`);
  const downloadResponse = await fetch(`${BASE_URL}/api/attachments/${up1a.data.attachment.id}/file?download=1`, {
    headers: { Cookie: adminCookie },
  });
  check("Uploaded BMV document download response is valid", downloadResponse.status === 200 && (downloadResponse.headers.get("content-disposition") ?? "").includes("attachment"), `status ${downloadResponse.status}`);

  // Vehicle and customer integration.
  const vehiclePage = await getPage(adminCookie, `/vehicles/${vehicle.id}`);
  check(
    "Vehicle page shows associated BMV workflow with state, status, completion, employee and direct link",
    vehiclePage.status === 200 &&
      vehiclePage.html.includes("BMV Documents") &&
      vehiclePage.html.includes(inTemplateName) &&
      vehiclePage.html.includes("Completed") &&
      vehiclePage.html.includes("100%") &&
      vehiclePage.html.includes(admin.name) &&
      vehiclePage.html.includes(`/bmv-documents/workflows/${inWorkflowId}`),
    `status ${vehiclePage.status}`,
  );
  const customerPage = await getPage(adminCookie, `/customers/${customer.id}?tab=documents`);
  check(
    "Customer page shows associated BMV workflow with direct link",
    customerPage.status === 200 &&
      customerPage.html.includes("BMV Documents") &&
      customerPage.html.includes(inTemplateName) &&
      customerPage.html.includes("Completed") &&
      customerPage.html.includes(`/bmv-documents/workflows/${inWorkflowId}`),
    `status ${customerPage.status}`,
  );

  // ---------------------------------------------------------------- Ohio workflow + location separation
  const ohTemplateRes = await request(adminCookie, "POST", "/api/bmv/templates", {
    state_code: "OH",
    name: `Title Transfer QA-${suffix}`,
    transaction_type: "Title Transfer",
    description: "QA Ohio template",
    instructions: "Collect Ohio title transfer documents.",
    active: true,
    requirements: [
      { name: "Ohio Title Application", description: "QA", required: true, instructions: "QA", display_order: 1 },
      { name: "Ohio Supporting Document", description: "QA", required: true, instructions: "QA", display_order: 2 },
    ],
  });
  must("Admin creates Ohio template", ohTemplateRes.status === 201 && ohTemplateRes.data?.template?.id, JSON.stringify(ohTemplateRes.data).slice(0, 300));
  const ohTemplate = ohTemplateRes.data.template;
  seeded.templateIds.push(ohTemplate.id);
  const ohStart = await request(adminCookie, "POST", "/api/bmv/workflows", {
    state_code: "OH",
    template_id: ohTemplate.id,
    vehicle_id: vehicle.id,
    dealership_location_id: ohId,
    start_date: today,
  });
  must("Start Ohio workflow for existing vehicle with Ohio dealership location", ohStart.status === 201 && ohStart.data?.workflow?.id, JSON.stringify(ohStart.data).slice(0, 300));
  const ohWorkflowId = ohStart.data.workflow.id;
  seeded.workflowIds.push(ohWorkflowId);
  let ohDetail = (await getJson(adminCookie, `/api/bmv/workflows/${ohWorkflowId}`)).data;
  check(
    "Ohio workflow keeps dealership location separate from vehicle location and auto-populates vehicle/customer",
    ohDetail.workflow.state_code === "OH" &&
      ohDetail.workflow.dealership_location_id === ohId &&
      ohDetail.workflow.dealership_location === "VIP Motors OH" &&
      ohDetail.workflow.vehicle_id === vehicle.id &&
      ohDetail.workflow.customer_id === customer.id &&
      ohDetail.workflow.vin === vin &&
      ohDetail.workflow.deal_number === dealNumber,
    JSON.stringify(ohDetail.workflow).slice(0, 400),
  );
  for (const req of ohDetail.requirements) {
    const up = await uploadFile(adminCookie, `/api/bmv/workflows/${ohWorkflowId}/requirements/${req.id}/documents`, pdfFile(`oh-${req.display_order}.pdf`, suffix));
    check(`Ohio document ${req.display_order} uploads`, up.status === 201, `status ${up.status}`);
  }
  const ohReady = await request(adminCookie, "PATCH", `/api/bmv/workflows/${ohWorkflowId}`, { status: "ready_for_submission" });
  const ohSubmitted = await request(adminCookie, "PATCH", `/api/bmv/workflows/${ohWorkflowId}`, {
    status: "submitted",
    bmv_location_id: ohBmv.id,
    submission_date: today,
    receipt_number: `OH-RCPT-${suffix}`,
    final_notes: "Ohio submission complete.",
  });
  const ohCompleted = await request(adminCookie, "PATCH", `/api/bmv/workflows/${ohWorkflowId}`, { status: "completed" });
  check(
    "Ohio workflow completes ready → submitted → completed with submission info",
    ohReady.status === 200 && ohSubmitted.status === 200 && ohCompleted.status === 200 && ohCompleted.data?.workflow?.status === "completed" && ohCompleted.data?.workflow?.bmv_location_id === ohBmv.id,
    `${ohReady.status}/${ohSubmitted.status}/${ohCompleted.status}`,
  );

  // Global and page-level dealership location filtering.
  const inScopedList = await getJson(withLocation(adminCookie, inId), "/api/bmv/workflows?state=OH");
  check("Global Indiana location filter hides Ohio workflow", inScopedList.status === 200 && !inScopedList.data.workflows.some((workflow) => workflow.id === ohWorkflowId), JSON.stringify(inScopedList.data).slice(0, 300));
  const ohScopedList = await getJson(withLocation(adminCookie, ohId), "/api/bmv/workflows?state=OH");
  check("Global Ohio location filter shows Ohio workflow", ohScopedList.status === 200 && ohScopedList.data.workflows.some((workflow) => workflow.id === ohWorkflowId));
  const inScopedDetail = await getJson(withLocation(adminCookie, inId), `/api/bmv/workflows/${ohWorkflowId}`);
  check("Workflow detail respects global location scope", inScopedDetail.status === 404, `status ${inScopedDetail.status}`);
  const ohScopedDetail = await getJson(withLocation(adminCookie, ohId), `/api/bmv/workflows/${ohWorkflowId}`);
  check("Ohio workflow detail is visible under Ohio global scope", ohScopedDetail.status === 200, `status ${ohScopedDetail.status}`);
  const pageFiltered = await getJson(withLocation(adminCookie, "all"), `/api/bmv/workflows?state=OH&locations=${ohId}`);
  check("Page-level dealership location filter works", pageFiltered.status === 200 && pageFiltered.data.workflows.some((workflow) => workflow.id === ohWorkflowId));
  const ohPageIn = await getPage(withLocation(adminCookie, inId), "/bmv-documents/workflows?state=OH");
  const ohPageOh = await getPage(withLocation(adminCookie, ohId), "/bmv-documents/workflows?state=OH");
  check(
    "Workflows page respects global dealership location filter",
    ohPageIn.status === 200 && !ohPageIn.html.includes(ohWorkflowId) && ohPageOh.status === 200 && ohPageOh.html.includes(ohWorkflowId),
    `in=${ohPageIn.status} oh=${ohPageOh.status}`,
  );

  // ---------------------------------------------------------------- Kentucky standalone workflow + archive
  const kyTemplateRes = await request(adminCookie, "POST", "/api/bmv/templates", {
    state_code: "KY",
    name: `Title Correction QA-${suffix}`,
    transaction_type: "Title Correction",
    description: "QA Kentucky template",
    instructions: "Collect Kentucky title correction document.",
    active: true,
    requirements: [{ name: "Kentucky Title Correction Form", description: "QA", required: true, instructions: "QA", display_order: 1 }],
  });
  must("Admin creates Kentucky template", kyTemplateRes.status === 201 && kyTemplateRes.data?.template?.id, JSON.stringify(kyTemplateRes.data).slice(0, 300));
  const kyTemplate = kyTemplateRes.data.template;
  seeded.templateIds.push(kyTemplate.id);
  const kyBmvRes = await request(adminCookie, "POST", "/api/bmv-locations", {
    name: `KY BMV QA-${suffix}`,
    state: "KY",
    city: "Frankfort",
    active: true,
  });
  must("Admin creates temporary Kentucky BMV location", kyBmvRes.status === 201 && kyBmvRes.data?.location?.id, JSON.stringify(kyBmvRes.data).slice(0, 300));
  const kyBmvId = kyBmvRes.data.location.id;
  seeded.bmvLocationIds.push(kyBmvId);

  const kyStart = await request(adminCookie, "POST", "/api/bmv/workflows", {
    state_code: "KY",
    template_id: kyTemplate.id,
    assigned_user_id: staff.id,
    start_date: today,
  });
  must("Start standalone Kentucky workflow without vehicle association", kyStart.status === 201 && kyStart.data?.workflow?.id, JSON.stringify(kyStart.data).slice(0, 300));
  const kyWorkflowId = kyStart.data.workflow.id;
  seeded.workflowIds.push(kyWorkflowId);
  let kyDetail = (await getJson(adminCookie, `/api/bmv/workflows/${kyWorkflowId}`)).data;
  check(
    "Standalone workflow has no vehicle, VIN or customer and uses assigned employee",
    kyDetail.workflow.vehicle_id === null &&
      kyDetail.workflow.vin === null &&
      kyDetail.workflow.customer_id === null &&
      kyDetail.workflow.assigned_user_id === staff.id &&
      kyDetail.workflow.assigned_user_name === staff.name &&
      kyDetail.requirements.length === 1,
    JSON.stringify(kyDetail.workflow).slice(0, 400),
  );
  const kyUpload = await uploadFile(staffCookie, `/api/bmv/workflows/${kyWorkflowId}/requirements/${kyDetail.requirements[0].id}/documents`, pdfFile("ky-correction.pdf", suffix));
  check("Staff uploads Kentucky standalone document", kyUpload.status === 201, `status ${kyUpload.status}`);
  const kyReady = await request(staffCookie, "PATCH", `/api/bmv/workflows/${kyWorkflowId}`, { status: "ready_for_submission" });
  const kySubmitted = await request(adminCookie, "PATCH", `/api/bmv/workflows/${kyWorkflowId}`, {
    status: "submitted",
    bmv_location_id: kyBmvId,
    submission_date: today,
    receipt_number: `KY-RCPT-${suffix}`,
  });
  const kyCompleted = await request(adminCookie, "PATCH", `/api/bmv/workflows/${kyWorkflowId}`, { status: "completed" });
  check(
    "Kentucky standalone workflow completes ready → submitted → completed",
    kyReady.status === 200 && kySubmitted.status === 200 && kyCompleted.status === 200 && kyCompleted.data?.workflow?.status === "completed" && kyCompleted.data?.workflow?.bmv_location_id === kyBmvId,
    `${kyReady.status}/${kySubmitted.status}/${kyCompleted.status}`,
  );

  // VIN-only workflow auto-links existing vehicle; test archive/restore and permissions.
  const vinStart = await request(adminCookie, "POST", "/api/bmv/workflows", {
    state_code: "KY",
    template_id: kyTemplate.id,
    vin,
    start_date: today,
  });
  must("Start workflow with VIN only", vinStart.status === 201 && vinStart.data?.workflow?.id, JSON.stringify(vinStart.data).slice(0, 300));
  const vinWorkflowId = vinStart.data.workflow.id;
  seeded.workflowIds.push(vinWorkflowId);
  const vinDetail = (await getJson(adminCookie, `/api/bmv/workflows/${vinWorkflowId}`)).data;
  check(
    "VIN-only workflow auto-links the existing vehicle, customer, deal and dealership location",
    vinDetail.workflow.vehicle_id === vehicle.id &&
      vinDetail.workflow.vin === vin &&
      vinDetail.workflow.customer_id === customer.id &&
      vinDetail.workflow.deal_number === dealNumber &&
      vinDetail.workflow.dealership_location_id === inId,
    JSON.stringify(vinDetail.workflow).slice(0, 400),
  );
  const staffArchive = await request(staffCookie, "POST", `/api/bmv/workflows/${vinWorkflowId}/archive`, { archived: true });
  check("Staff cannot archive workflows", staffArchive.status === 403, `status ${staffArchive.status}`);
  const adminArchive = await request(adminCookie, "POST", `/api/bmv/workflows/${vinWorkflowId}/archive`, { archived: true });
  check("Admin archives a workflow", adminArchive.status === 200, `status ${adminArchive.status}`);
  const archivedDetail = await getJson(adminCookie, `/api/bmv/workflows/${vinWorkflowId}`);
  check("Archived workflow is read-only", archivedDetail.status === 200 && Boolean(archivedDetail.data?.workflow?.archived_at), `status ${archivedDetail.status}`);
  const archivedPatch = await request(adminCookie, "PATCH", `/api/bmv/workflows/${vinWorkflowId}`, { status: "on_hold" });
  check("Archived workflow rejects changes", archivedPatch.status === 409, `status ${archivedPatch.status}`);
  const defaultList = await getJson(adminCookie, "/api/bmv/workflows?state=KY");
  const archivedList = await getJson(adminCookie, "/api/bmv/workflows?state=KY&includeArchived=1");
  check(
    "Archived workflow is hidden by default and visible with includeArchived",
    !defaultList.data.workflows.some((workflow) => workflow.id === vinWorkflowId) &&
      archivedList.data.workflows.some((workflow) => workflow.id === vinWorkflowId),
  );
  const restoreRes = await request(adminCookie, "POST", `/api/bmv/workflows/${vinWorkflowId}/archive`, { archived: false });
  check("Admin restores an archived workflow", restoreRes.status === 200, `status ${restoreRes.status}`);

  // ---------------------------------------------------------------- states
  const existingStateCodes = (await pool.query("SELECT code FROM bmv_states")).rows.map((row) => row.code);
  const newStateCode = ["MI", "WI", "IL", "MN", "MO"].find((code) => !existingStateCodes.includes(code));
  must("An unused US state code is available for the Add State test", Boolean(newStateCode));
  const addStateRes = await request(adminCookie, "POST", "/api/bmv/states", { code: newStateCode });
  check("Admin adds a new state to the State Directory", addStateRes.status === 201 && addStateRes.data?.state?.code === newStateCode, `status ${addStateRes.status}`);
  if (addStateRes.status === 201) seeded.stateCodes.push(newStateCode);
  const invalidStateRes = await request(adminCookie, "POST", "/api/bmv/states", { code: "ZZ" });
  check("Invalid state code is rejected", invalidStateRes.status === 400, `status ${invalidStateRes.status}`);
  const deactivateStateRes = await request(adminCookie, "PATCH", `/api/bmv/states/${newStateCode}`, { active: false });
  check("Admin deactivates a state", deactivateStateRes.status === 200 && deactivateStateRes.data?.state?.active === false, `status ${deactivateStateRes.status}`);
  const staffStatePatch = await request(staffCookie, "PATCH", `/api/bmv/states/${newStateCode}`, { active: true });
  check("Staff cannot change state status", staffStatePatch.status === 403, `status ${staffStatePatch.status}`);
  const statesPageAdmin = await getPage(adminCookie, "/bmv-documents/states");
  const statesPageStaff = await getPage(staffCookie, "/bmv-documents/states");
  check(
    "States page shows Add State for admin and hides it for staff",
    statesPageAdmin.status === 200 && statesPageAdmin.html.includes("Add State") && statesPageStaff.status === 200 && !statesPageStaff.html.includes("Add State"),
    `admin=${statesPageAdmin.status} staff=${statesPageStaff.status}`,
  );

  // ---------------------------------------------------------------- document library
  const libraryName = `Indiana Repossession Affidavit Blank QA-${suffix}`;
  const staffLibDenied = await uploadLibraryForm(
    staffCookie,
    {
      name: `Forbidden ${libraryName}`,
      state_code: "IN",
      document_type: "Affidavit",
      workflow_type: "Repossession Title",
      active: true,
    },
    pdfFile("forbidden.pdf", suffix),
  );
  check("Staff cannot create shared BMV library forms (admin only)", staffLibDenied.status === 403, `status ${staffLibDenied.status}`);
  const libCreate = await uploadLibraryForm(
    adminCookie,
    {
      name: libraryName,
      state_code: "IN",
      document_type: "Affidavit",
      workflow_type: "Repossession Title",
      description: "Blank reusable affidavit form for QA.",
      notes: "Reference form only — not a customer document.",
      active: true,
      template_ids: [inTemplate.id],
    },
    pdfFile("blank-affidavit.pdf", suffix),
  );
  must("Admin uploads a blank form to the Document Library", libCreate.status === 201 && libCreate.data?.form?.id, JSON.stringify(libCreate.data).slice(0, 400));
  const libraryForm = libCreate.data.form;
  seeded.libraryFormIds.push(libraryForm.id);
  check(
    "Library form stores metadata, template association and current file",
    libraryForm.name === libraryName &&
      libraryForm.state_code === "IN" &&
      libraryForm.document_type === "Affidavit" &&
      libraryForm.workflow_type === "Repossession Title" &&
      libraryForm.template_ids.includes(inTemplate.id) &&
      Boolean(libraryForm.current_attachment_id) &&
      libraryForm.current_filename === "blank-affidavit.pdf",
    JSON.stringify(libraryForm).slice(0, 500),
  );
  const libAttachmentRow = await one("SELECT entity_type, entity_id, original_filename FROM attachments WHERE id = $1", [libraryForm.current_attachment_id]);
  check("Library file is stored as a separate bmv_library_form attachment", libAttachmentRow?.entity_type === "bmv_library_form" && libAttachmentRow?.entity_id === libraryForm.id, JSON.stringify(libAttachmentRow));
  const libFileRes = await fetch(`${BASE_URL}/api/attachments/${libraryForm.current_attachment_id}/file`, { headers: { Cookie: staffCookie } });
  check("Library blank form can be viewed/downloaded", libFileRes.status === 200, `status ${libFileRes.status}`);
  const libReplace = await uploadFile(adminCookie, `/api/bmv/library/${libraryForm.id}/replace`, pdfFile("blank-affidavit-v2.pdf", suffix));
  check(
    "Library form file can be replaced with version history",
    libReplace.status === 201 &&
      libReplace.data?.form?.current_attachment_id !== libraryForm.current_attachment_id &&
      libReplace.data?.form?.current_filename === "blank-affidavit-v2.pdf" &&
      libReplace.data?.form?.version_count >= 2,
    `status ${libReplace.status} ${JSON.stringify(libReplace.data).slice(0, 300)}`,
  );
  const oldLibAttachment = await one("SELECT id FROM attachments WHERE id = $1", [libraryForm.current_attachment_id]);
  check("Previous library form version remains in attachment history", Boolean(oldLibAttachment?.id));
  const libUpdate = await request(adminCookie, "PATCH", `/api/bmv/library/${libraryForm.id}`, {
    name: libraryName,
    state_code: "IN",
    document_type: "Affidavit",
    workflow_type: "Repossession Title",
    description: "Updated blank form description.",
    notes: "Updated library notes.",
    active: true,
    template_ids: [inTemplate.id],
  });
  check(
    "Library form descriptions, notes and template associations can be edited",
    libUpdate.status === 200 &&
      libUpdate.data?.form?.description === "Updated blank form description." &&
      libUpdate.data?.form?.notes === "Updated library notes." &&
      libUpdate.data?.form?.template_ids.includes(inTemplate.id),
    `status ${libUpdate.status}`,
  );
  const libFiltered = await getJson(staffCookie, `/api/bmv/library?state=IN&documentType=Affidavit&workflowType=${encodeURIComponent("Repossession Title")}&search=${encodeURIComponent("Blank QA")}`);
  check("Library filters by state, document type, workflow type and search", libFiltered.status === 200 && libFiltered.data.forms.some((form) => form.id === libraryForm.id), JSON.stringify(libFiltered.data).slice(0, 300));
  const libOtherState = await getJson(staffCookie, "/api/bmv/library?state=OH");
  check("Library state filter excludes forms from other states", libOtherState.status === 200 && !libOtherState.data.forms.some((form) => form.id === libraryForm.id));
  const libraryPage = await getPage(staffCookie, `/bmv-documents/library?state=IN&documentType=Affidavit`);
  check("Document Library page renders matching blank forms and upload controls", libraryPage.status === 200 && libraryPage.html.includes(libraryName) && libraryPage.html.includes("Upload Blank Form") && libraryPage.html.includes("blank-affidavit-v2.pdf"), `status ${libraryPage.status}`);
  const staffLibArchive = await request(staffCookie, "DELETE", `/api/bmv/library/${libraryForm.id}`);
  check("Staff cannot archive shared BMV library forms (admin only)", staffLibArchive.status === 403, `status ${staffLibArchive.status}`);
  const libArchive = await request(adminCookie, "DELETE", `/api/bmv/library/${libraryForm.id}`);
  check("Admin can archive a library form", libArchive.status === 200, `status ${libArchive.status}`);
  const libAfterArchive = await getJson(staffCookie, "/api/bmv/library?state=IN");
  const libArchivedList = await getJson(staffCookie, "/api/bmv/library?state=IN&includeArchived=1");
  check(
    "Archived library form is hidden by default and visible with includeArchived",
    !libAfterArchive.data.forms.some((form) => form.id === libraryForm.id) &&
      libArchivedList.data.forms.some((form) => form.id === libraryForm.id),
  );

  // ---------------------------------------------------------------- final dashboard + counts
  const finalDash = await getPage(adminCookie, "/bmv-documents?state=IN");
  check(
    "Final dashboard shows completed workflow activity and state directory",
    finalDash.status === 200 &&
      finalDash.html.includes("Completed") &&
      finalDash.html.includes("Recent Activity") &&
      finalDash.html.includes("Indiana") &&
      finalDash.html.includes("Ohio") &&
      finalDash.html.includes("Kentucky"),
    `status ${finalDash.status}`,
  );
  const completedList = await getJson(adminCookie, "/api/bmv/workflows?status=completed");
  const completedIds = new Set(completedList.data.workflows.map((workflow) => workflow.id));
  check(
    "Completed workflows for Indiana, Ohio and Kentucky are listed",
    completedList.status === 200 && completedIds.has(inWorkflowId) && completedIds.has(ohWorkflowId) && completedIds.has(kyWorkflowId),
    JSON.stringify([...completedIds]),
  );
  const vehicleWorkflowCount = await one("SELECT COUNT(*)::int AS count FROM bmv_workflows WHERE vehicle_id = $1", [vehicle.id]);
  check("Vehicle workflows are not duplicated by starting or linking", vehicleWorkflowCount.count === 3, `count=${vehicleWorkflowCount.count}`);

  // Mobile/desktop markup sanity checks.
  const mobilePage = await getPage(adminCookie, `/bmv-documents/workflows/${inWorkflowId}`);
  check(
    "BMV pages include responsive viewport and mobile-friendly controls",
    mobilePage.status === 200 &&
      mobilePage.html.includes("width=device-width") &&
      mobilePage.html.includes("min-h-[44px]") &&
      mobilePage.html.includes("Take photo") &&
      mobilePage.html.includes("Photo library") &&
      !mobilePage.html.includes("<table"),
    `status ${mobilePage.status}`,
  );
}

try {
  await main();
} catch (error) {
  console.error("QA error:", error);
  process.exitCode = 1;
} finally {
  await cleanup();
  await pool.end();
  const failed = results.filter((result) => !result.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length) {
    console.log("Failed checks:");
    for (const item of failed) console.log(`- ${item.name}${item.detail ? ` — ${item.detail}` : ""}`);
    process.exitCode = 1;
  }
}
