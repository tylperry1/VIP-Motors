/**
 * End-to-end check for the VIP Motors Title Tracker.
 * Usage: node scripts/e2e-local.mjs   (a server must be running)
 *
 * Set E2E_SKIP_SETUP=1 with E2E_ADMIN_EMAIL/E2E_ADMIN_PASSWORD to run against a
 * deployment whose first administrator already exists.
 */
const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || "admin@vipmotors.test";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || "VipMotors2026";
const SKIP_SETUP = process.env.E2E_SKIP_SETUP === "1";
let cookie = "";
let pass = 0;
let fail = 0;
const failures = [];

function ok(name, condition, detail = "") {
  if (condition) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function req(path, { method = "GET", body, useCookie = true } = {}) {
  const headers = {};
  if (body) headers["Content-Type"] = "application/json";
  if (useCookie && cookie) headers.Cookie = cookie;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  for (const entry of setCookie) {
    const pair = entry.split(";")[0];
    if (pair.startsWith("vip_session=")) cookie = pair;
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* html response */
  }
  return { status: res.status, json, text, location: res.headers.get("location") };
}

let res;

if (!SKIP_SETUP) {
  res = await req("/setup", { useCookie: false });
  ok("setup page available before any account", res.status === 200 && res.text.includes("Create Administrator"), `status ${res.status}`);

  res = await req("/vehicles", { useCookie: false });
  ok("unauthenticated page redirects to login", res.status === 307 && (res.location ?? "").includes("/login"), `${res.status} ${res.location}`);

  res = await req("/api/vehicles", { useCookie: false });
  ok("unauthenticated API returns 401", res.status === 401, `status ${res.status}`);

  res = await req("/api/setup", { method: "POST", body: { name: "Test Admin", email: ADMIN_EMAIL, password: "short" } });
  ok("weak setup password rejected", res.status === 400, `status ${res.status}`);

  res = await req("/api/setup", { method: "POST", body: { name: "Tyler Perry", email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  ok("administrator created through setup", res.status === 200 && cookie.startsWith("vip_session="), `status ${res.status}`);

  res = await req("/api/setup", { method: "POST", body: { name: "Second", email: "second@vipmotors.test", password: "VipMotors2026" } });
  ok("setup is closed once an account exists", res.status === 403, `status ${res.status}`);
} else {
  res = await req("/vehicles", { useCookie: false });
  ok("unauthenticated page redirects to login", res.status === 307 && (res.location ?? "").includes("/login"), `${res.status} ${res.location}`);
  res = await req("/api/vehicles", { useCookie: false });
  ok("unauthenticated API returns 401", res.status === 401, `status ${res.status}`);
  res = await req("/api/setup", { method: "POST", body: { name: "Intruder", email: "intruder@example.com", password: "Intruder1234" } });
  ok("setup rejects an unauthorized email", res.status === 403, `status ${res.status}`);
  res = await req("/api/auth/login", { method: "POST", body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  ok("administrator can sign in", res.status === 200, `status ${res.status}`);
}

res = await req("/api/locations");
const locations = res.json?.locations ?? [];
ok(
  "three dealership locations are seeded",
  res.status === 200 &&
    locations.length === 3 &&
    ["VIP Motors IN", "VIP Motors OH", "VIP Motors Cincy"].every((name) => locations.some((l) => l.location_name === name)),
  `status ${res.status} ${JSON.stringify(locations.map((l) => l.location_name))}`,
);
const byName = (name) => locations.find((location) => location.location_name === name);
const locIn = byName("VIP Motors IN");
const locOh = byName("VIP Motors OH");
const locCincy = byName("VIP Motors Cincy");

const baseVehicle = {
  vin: "1HGCM82633A000001",
  year: "2015",
  make: "Mercedes-Benz",
  model: "GL450",
  location_id: locIn?.id ?? "",
  sale_status: "sold",
  customer_name: "Brandon Stuart",
  customer_phone: "317-555-0134",
  customer_email: "brandon@example.com",
  state: "KY",
  date_added: "2026-12-02",
  purchase_date: "2026-11-20",
  sale_date: "2026-12-01",
  title_number: "T-100200",
  title_source: "auction",
  status: "awaiting_title",
  notes: "Awaiting original title from auction.",
};

res = await req("/api/vehicles", { method: "POST", body: { ...baseVehicle, vin: "1HGCM82633A00001" } });
ok("16-character VIN rejected without confirmation", res.status === 400 && Boolean(res.json?.fields?.vin), `status ${res.status}`);

res = await req("/api/vehicles", { method: "POST", body: { ...baseVehicle, location_id: "" } });
ok("dealership location is required", res.status === 400 && Boolean(res.json?.fields?.location_id), `status ${res.status}`);

res = await req("/api/vehicles", { method: "POST", body: { ...baseVehicle, sale_status: "sold", customer_name: "" } });
ok("sold vehicle without a customer is rejected", res.status === 400 && Boolean(res.json?.fields?.customer_name), `status ${res.status}`);

res = await req("/api/vehicles", { method: "POST", body: baseVehicle });
ok("vehicle created", res.status === 201 && Boolean(res.json?.vehicle?.id), `status ${res.status}`);
const vehicleId = res.json?.vehicle?.id;

res = await req(`/api/vehicles/${vehicleId}`);
ok(
  "location and sale status are returned with the record",
  res.status === 200 && res.json?.vehicle?.location_name === "VIP Motors IN" && res.json?.vehicle?.sale_status === "sold",
  `${res.json?.vehicle?.location_name} / ${res.json?.vehicle?.sale_status}`,
);

res = await req("/api/vehicles", { method: "POST", body: { ...baseVehicle, make: "Duplicate" } });
ok("duplicate VIN rejected with 409", res.status === 409, `status ${res.status}`);

res = await req("/api/vehicles", {
  method: "POST",
  body: {
    ...baseVehicle,
    vin: "VIN12345",
    nonstandardVin: true,
    make: "Ford",
    model: "Model T",
    year: "1925",
    customer_name: "Historical Owner",
    location_id: locOh?.id ?? "",
  },
});
ok("historical non-standard VIN accepted", res.status === 201, `status ${res.status} ${JSON.stringify(res.json?.fields ?? {})}`);

res = await req("/api/vin/decode", { method: "POST", body: { vin: "1HGCM82633A000001" } });
const decoded = res.json?.result;
ok(
  "VIN decoder returns year, make and model",
  res.status === 200 && /\d{4}/.test(decoded?.year ?? "") && /honda/i.test(decoded?.make ?? "") && /accord/i.test(decoded?.model ?? "") && decoded?.decoded === true,
  `status ${res.status} ${JSON.stringify(decoded ?? res.json)}`,
);

res = await req("/api/vin/decode", { method: "POST", body: { vin: "SHORTVIN" } });
ok("VIN decoder rejects an incomplete VIN", res.status === 400, `status ${res.status}`);

res = await req("/api/vin/decode", { method: "POST", body: { vin: "1HGCM82633A000001" }, useCookie: false });
ok("VIN decoder requires authentication", res.status === 401, `status ${res.status}`);

const makes = ["Honda", "Chevrolet", "Ford", "Jeep", "Honda", "Toyota", "BMW", "Audi", "Subaru", "Kia", "Mazda", "Nissan"];
const states = ["IN", "OH", "KY", "IN", "OH", "KY", "IN", "OH", "KY", "IN", "OH", "KY"];
const statuses = ["awaiting_title", "title_received", "needs_processing", "submitted_bmv", "issue_rejection", "title_issued", "completed", "awaiting_title", "title_received", "submitted_bmv", "title_issued", "completed"];
const locationCycle = [locIn, locOh, locCincy];
let inventoryId = null;

for (let index = 0; index < makes.length; index += 1) {
  const inventory = index === 0;
  const body = {
    ...baseVehicle,
    vin: `1HGCM82633A${String(100001 + index).padStart(6, "0")}`,
    make: makes[index],
    model: `Model ${index}`,
    location_id: locationCycle[index % 3]?.id ?? "",
    sale_status: inventory ? "in_inventory" : "sold",
    customer_name: inventory ? "" : `Customer ${index}`,
    customer_phone: inventory ? "" : "317-555-0100",
    customer_email: inventory ? "" : `customer${index}@example.com`,
    sale_date: inventory ? "" : "2026-11-30",
    state: states[index],
    status: statuses[index],
    title_number: `T-200${index}`,
  };
  const created = await req("/api/vehicles", { method: "POST", body });
  if (inventory) {
    inventoryId = created.json?.vehicle?.id ?? null;
    ok("inventory vehicle saves without customer details", created.status === 201, `status ${created.status}`);
  }
}

res = await req("/api/vehicles");
ok("list returns paginated results", res.status === 200 && res.json.total === 14 && res.json.pageSize === 10 && res.json.vehicles.length === 10, `total ${res.json?.total}`);

res = await req("/api/vehicles?page=2");
ok("second page returns remaining rows", res.status === 200 && res.json.vehicles.length === 4 && res.json.page === 2, `len ${res.json?.vehicles?.length}`);

res = await req("/api/vehicles?search=Honda");
ok("search matches make", res.status === 200 && res.json.total === 2 && res.json.vehicles.every((v) => v.make === "Honda"), `total ${res.json?.total}`);

res = await req("/api/vehicles?search=GL450");
ok("search matches model", res.status === 200 && res.json.total >= 1, `total ${res.json?.total}`);

res = await req("/api/vehicles?search=Brandon");
ok("search matches customer name", res.status === 200 && res.json.total >= 1, `total ${res.json?.total}`);

res = await req("/api/vehicles?search=1HGCM82633A000001");
ok("search matches VIN", res.status === 200 && res.json.total === 1, `total ${res.json?.total}`);

res = await req("/api/vehicles?status=issue_rejection");
ok("status filter works", res.status === 200 && res.json.total === 1 && res.json.vehicles[0].status === "issue_rejection", `total ${res.json?.total}`);

res = await req("/api/vehicles?state=OH");
ok("state filter works", res.status === 200 && res.json.total === 4 && res.json.vehicles.every((v) => v.state === "OH"), `total ${res.json?.total}`);

res = await req("/api/vehicles?search=Honda&state=OH");
ok("combined search and filter works", res.status === 200 && res.json.total === 1, `total ${res.json?.total}`);

res = await req(`/api/vehicles?location=${locCincy?.id}`);
ok(
  "location filter returns only that store's vehicles",
  res.status === 200 && res.json.total === 4 && res.json.vehicles.every((v) => v.location_id === locCincy?.id),
  `total ${res.json?.total}`,
);

res = await req("/api/vehicles?saleStatus=in_inventory");
ok(
  "sale status filter returns inventory vehicles",
  res.status === 200 && res.json.total === 1 && res.json.vehicles[0].customer_name === null,
  `total ${res.json?.total}`,
);

res = await req("/api/vehicles?search=VIP%20Motors%20Cincy");
ok("search matches a dealership location", res.status === 200 && res.json.total === 4, `total ${res.json?.total}`);

res = await req(`/api/locations/${locCincy?.id}`, { method: "PATCH", body: { location_name: "VIP Motors Cincy North" } });
ok("administrator renames a location", res.status === 200 && res.json?.location?.location_name === "VIP Motors Cincy North", `status ${res.status}`);
res = await req("/api/vehicles?location=" + locCincy?.id);
ok("renamed location shows on vehicle records", res.json?.vehicles?.every((v) => v.location_name === "VIP Motors Cincy North"), "location name not updated");
res = await req(`/api/locations/${locCincy?.id}`, { method: "PATCH", body: { location_name: "VIP Motors Cincy" } });
ok("location name restored", res.status === 200 && res.json?.location?.location_name === "VIP Motors Cincy", `status ${res.status}`);

res = await req(`/api/vehicles/${inventoryId}`, {
  method: "PATCH",
  body: { ...baseVehicle, vin: "1HGCM82633A100001", make: "Honda", model: "Model 0", location_id: locCincy?.id, sale_status: "in_inventory", customer_name: "", sale_date: "" },
});
ok(
  "inventory vehicle moves to another location without a customer",
  res.status === 200 && res.json?.vehicle?.location_id === locCincy?.id && res.json?.vehicle?.customer_name === null,
  `status ${res.status}`,
);

res = await req(`/api/vehicles/${inventoryId}`, {
  method: "PATCH",
  body: { ...baseVehicle, vin: "1HGCM82633A100001", make: "Honda", model: "Model 0", location_id: locCincy?.id, sale_status: "sold", customer_name: "Sold Customer", sale_date: "2026-12-02" },
});
ok(
  "inventory vehicle transitions to sold with customer details",
  res.status === 200 && res.json?.vehicle?.sale_status === "sold" && res.json?.vehicle?.customer_name === "Sold Customer",
  `status ${res.status}`,
);

res = await req(`/api/vehicles/${vehicleId}`, {
  method: "PATCH",
  body: { ...baseVehicle, model: "GL450 4MATIC", notes: "Updated note.", title_number: "T-999999" },
});
ok("vehicle edit saves", res.status === 200 && res.json.vehicle.model === "GL450 4MATIC" && res.json.vehicle.title_number === "T-999999", `status ${res.status}`);

res = await req(`/api/vehicles/${vehicleId}`, { method: "PATCH", body: { ...baseVehicle, customer_name: "" } });
ok("sold vehicle edit without customer is rejected", res.status === 400 && Boolean(res.json?.fields?.customer_name), `status ${res.status}`);

res = await req(`/api/vehicles/${vehicleId}/status`, { method: "PATCH", body: { status: "title_issued" } });
ok("status change saves", res.status === 200 && res.json.vehicle.status === "title_issued", `status ${res.status}`);

res = await req(`/api/vehicles/${vehicleId}/status`, { method: "PATCH", body: { status: "not_a_status" } });
ok("invalid status rejected", res.status === 400, `status ${res.status}`);

res = await req(`/vehicles/${vehicleId}`);
ok(
  "detail page renders history, location and documents section",
  res.status === 200 &&
    res.text.includes("GL450 4MATIC") &&
    res.text.includes("VIP Motors IN") &&
    res.text.includes("Status History") &&
    res.text.includes("Title Documents"),
  `status ${res.status}`,
);

res = await req("/vehicles?search=Honda");
ok("vehicle list page renders rows", res.status === 200 && res.text.includes("1HGCM82633A100001"), `status ${res.status}`);

res = await req("/vehicles?search=Historical%20Owner");
ok(
  "vehicle list page shows location and sale columns",
  res.status === 200 &&
    res.text.includes("Location") &&
    res.text.includes("Sale") &&
    res.text.includes("VIP Motors OH") &&
    res.text.includes("All sale statuses"),
  `status ${res.status}`,
);

res = await req("/manifest.webmanifest", { useCookie: false });
ok(
  "web app manifest is served",
  res.status === 200 && res.text.includes("VIP Motors Title Tracker") && res.text.includes("standalone") && res.text.includes("/icons/icon-512.png"),
  `status ${res.status}`,
);

res = await req("/offline.html", { useCookie: false });
ok("offline fallback is served", res.status === 200 && res.text.includes("Connection required"), `status ${res.status}`);

res = await req("/sw.js", { useCookie: false });
ok("service worker is served", res.status === 200 && res.text.includes("offline.html"), `status ${res.status}`);

res = await req("/icons/icon-512.png", { useCookie: false });
ok("512px app icon is served", res.status === 200, `status ${res.status}`);

res = await req("/api/auth/logout", { method: "POST" });
ok("logout clears session", res.status === 200);
cookie = "";
res = await req("/api/vehicles");
ok("API blocked after logout", res.status === 401, `status ${res.status}`);

res = await req("/api/auth/login", { method: "POST", body: { email: ADMIN_EMAIL, password: "WrongPassword1" } });
ok("invalid credentials rejected", res.status === 401, `status ${res.status}`);

res = await req("/api/auth/login", { method: "POST", body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
ok("valid login succeeds", res.status === 200 && cookie.startsWith("vip_session="), `status ${res.status}`);

res = await req("/api/vehicles");
ok("records persist after logout and login", res.status === 200 && res.json.total === 14, `total ${res.json?.total}`);

res = await req("/api/users", { method: "POST", body: { name: "Staff Member", email: "staff@vipmotors.test", password: "StaffPass123", role: "user" } });
ok("administrator creates a user", res.status === 201, `status ${res.status}`);
const staffId = res.json?.id;

res = await req("/api/users", { method: "POST", body: { name: "Dup", email: "staff@vipmotors.test", password: "StaffPass123", role: "user" } });
ok("duplicate user email rejected", res.status === 409, `status ${res.status}`);

res = await req(`/api/users/${staffId}/reset-link`, { method: "POST" });
const resetUrl = res.json?.url ?? "";
ok("reset link generated", res.status === 200 && resetUrl.includes("/reset-password?token="), `status ${res.status} ${res.json?.error ?? ""}`);
const token = resetUrl ? new URL(resetUrl).searchParams.get("token") ?? "" : "";

res = await req("/api/auth/reset-password", { method: "POST", body: { token, password: "NewStaffPass456" }, useCookie: false });
ok("password reset completes", res.status === 200, `status ${res.status} ${res.json?.error ?? ""}`);

res = await req("/api/auth/reset-password", { method: "POST", body: { token, password: "NewStaffPass789" }, useCookie: false });
ok("reset token is single-use", res.status === 400, `status ${res.status}`);

const adminCookie = cookie;
cookie = "";
res = await req("/api/auth/login", { method: "POST", body: { email: "staff@vipmotors.test", password: "NewStaffPass456" } });
ok("staff can sign in with reset password", res.status === 200, `status ${res.status}`);

res = await req("/users");
ok("staff cannot open administrator Users screen", res.status === 307 && (res.location ?? "").includes("/vehicles"), `${res.status} ${res.location}`);

res = await req("/api/users", { method: "POST", body: { name: "Nope", email: "nope@vipmotors.test", password: "NopePass123", role: "user" } });
ok("staff cannot create users", res.status === 403, `status ${res.status}`);

res = await req(`/api/locations/${locCincy?.id}`, { method: "PATCH", body: { location_name: "Hijacked" } });
ok("staff cannot rename dealership locations", res.status === 403, `status ${res.status}`);

cookie = adminCookie;

res = await req("/api/documents/confirm", { method: "POST", body: { vehicleId, pathname: "vip-motors/documents/x/y.pdf", category: "other" }, useCookie: false });
ok("document metadata requires authentication", res.status === 401, `status ${res.status}`);

res = await req("/api/documents/00000000-0000-4000-8000-000000000000/file", { useCookie: false });
ok("private document stream requires authentication", res.status === 401, `status ${res.status}`);

res = await req("/api/documents/confirm", { method: "POST", body: { vehicleId, pathname: "../etc/passwd", category: "other" } });
ok("invalid document path rejected", res.status === 400, `status ${res.status}`);

// ---------------------------------------------------------------- resources
res = await req("/api/resources", { useCookie: false });
ok("resource list requires authentication", res.status === 401, `status ${res.status}`);

res = await req("/api/resources?status=all");
const allResources = res.json?.resources ?? [];
ok("every archive file is imported", res.status === 200 && allResources.length === 22, `count ${allResources.length}`);
ok(
  "fillable forms detected",
  allResources.filter((item) => item.is_fillable).length === 15,
  `fillable ${allResources.filter((item) => item.is_fillable).length}`,
);
ok(
  "both TC 96-182 versions retained",
  allResources.filter((item) => item.original_filename.startsWith("TC 96-182")).length === 2,
);
ok(
  "unverified state form kept in review section",
  allResources.some((item) => item.category === "review" && item.review_status === "needs_review"),
);

res = await req("/api/resources?state=OH");
ok("state filter narrows the list", (res.json?.resources ?? []).length === 3, `count ${(res.json?.resources ?? []).length}`);
res = await req("/api/resources?fillable=fillable");
ok("fillable filter narrows the list", (res.json?.resources ?? []).length === 15, `count ${(res.json?.resources ?? []).length}`);
res = await req("/api/resources?q=TC%2096-182");
ok("search finds the Kentucky forms", (res.json?.resources ?? []).length === 2, `count ${(res.json?.resources ?? []).length}`);

const reassignment = allResources.find((item) => item.original_filename === "20070 fill-in.pdf");
const { createHash } = await import("node:crypto");
const fileResponse = await fetch(`${BASE}/api/resources/${reassignment.id}/file`, { headers: { Cookie: cookie } });
const fileBytes = Buffer.from(await fileResponse.arrayBuffer());
ok(
  "preview streams the original file bytes",
  fileResponse.status === 200 && createHash("sha256").update(fileBytes).digest("hex").startsWith("1a0d7208"),
  `status ${fileResponse.status} bytes ${fileBytes.length}`,
);
const downloadResponse = await fetch(`${BASE}/api/resources/${reassignment.id}/file?download=1`, { headers: { Cookie: cookie } });
ok(
  "download is an attachment",
  downloadResponse.status === 200 && (downloadResponse.headers.get("content-disposition") ?? "").startsWith("attachment"),
  downloadResponse.headers.get("content-disposition") ?? "",
);

const adminResourceCookie = cookie;
cookie = "";
await req("/api/auth/login", { method: "POST", body: { email: "staff@vipmotors.test", password: "NewStaffPass456" } });
res = await req(`/api/resources/${reassignment.id}`, { method: "PATCH", body: { title: "Renamed by staff" } });
ok("staff cannot edit resources", res.status === 403, `status ${res.status}`);
cookie = adminResourceCookie;

res = await req(`/api/resources/${reassignment.id}`, { method: "PATCH", body: { status: "archived" } });
ok("administrator can archive a resource", res.status === 200 && res.json?.resource?.status === "archived", `status ${res.status}`);
res = await req("/api/resources");
ok("archived resources are excluded from the active list",
  (res.json?.resources ?? []).filter((item) => item.id === reassignment.id).length === 0,
  `count ${(res.json?.resources ?? []).length}`);
res = await req(`/api/resources/${reassignment.id}`, { method: "PATCH", body: { status: "active" } });
ok("resource restored to active", res.status === 200 && res.json?.resource?.status === "active", `status ${res.status}`);

for (const [path, needle] of [
  ["/resources", "Resource Center"],
  [`/resources/${reassignment.id}`, "resource"],
  ["/checklists", "Indiana Title Submission"],
  ["/checklists/cvr_psb_submission", "PSB E-Auditing Batch Cover Sheet"],
  ["/admin/registration", "not configured"],
]) {
  res = await req(path);
  ok(`page ${path} renders`, res.status === 200 && res.text.toLowerCase().includes(needle.toLowerCase()), `status ${res.status}`);
}

const vehiclePage = await req(`/vehicles/${vehicleId}`);
ok(
  "vehicle record exposes registration and resource tabs",
  vehiclePage.status === 200 &&
    vehiclePage.text.includes("Registration History") &&
    vehiclePage.text.includes("Related Resources"),
  `status ${vehiclePage.status}`,
);

// ---------------------------------------------------------------- checklists
res = await req("/api/checklists");
const checklists = res.json?.checklists ?? res.json ?? [];
ok("six checklist templates exist", Array.isArray(checklists) && checklists.length === 6, `count ${checklists?.length}`);
ok(
  "unverified templates are flagged for review",
  Array.isArray(checklists) && checklists.filter((item) => item.review_status === "needs_review").length === 4,
);

res = await req("/api/checklists/indiana_title_submission");
const indianaItems = res.json?.items ?? res.json?.checklist?.items ?? [];
ok("Indiana checklist carries its sourced items", indianaItems.length === 15, `items ${indianaItems.length}`);
const firstItem = indianaItems[0];

res = await req(`/api/checklists/indiana_title_submission/items/${firstItem.id}`, { method: "PATCH", body: { is_complete: true } });
ok("checklist item can be checked", res.status === 200, `status ${res.status}`);
res = await req("/api/checklists/indiana_title_submission");
const persistedItem = (res.json?.items ?? res.json?.checklist?.items ?? []).find((item) => item.id === firstItem.id);
ok("completion state persists", persistedItem?.is_complete === true, `is_complete ${persistedItem?.is_complete}`);
res = await req(`/api/checklists/indiana_title_submission/items/${firstItem.id}`, { method: "PATCH", body: { is_complete: false } });
ok("checklist item can be unchecked", res.status === 200, `status ${res.status}`);

const adminChecklistCookie = cookie;
cookie = "";
await req("/api/auth/login", { method: "POST", body: { email: "staff@vipmotors.test", password: "NewStaffPass456" } });
res = await req("/api/checklists/ohio_title_processing", { method: "PATCH", body: { title: "Changed by staff" } });
ok("staff cannot edit checklist templates", res.status === 403, `status ${res.status}`);
res = await req("/admin/registration");
ok("staff cannot open registration administration", res.status === 307, `status ${res.status}`);
cookie = adminChecklistCookie;

// ---------------------------------------------------------------- vehicle resources
res = await req(`/api/vehicles/${vehicleId}/resources`);
const suggestions = res.json?.suggestions ?? [];
ok("vehicle resource suggestions are produced", res.status === 200 && suggestions.length > 0, `count ${suggestions.length}`);
const suggestionId = suggestions[0]?.resource?.id ?? suggestions[0]?.id;
res = await req(`/api/vehicles/${vehicleId}/resources`, { method: "POST", body: { resourceId: suggestionId } });
ok("resource can be attached to a vehicle", res.status === 200 || res.status === 201, `status ${res.status}`);
res = await req(`/api/vehicles/${vehicleId}/resources`);
ok("attached resource appears on the vehicle", (res.json?.pinned ?? []).length === 1, `pinned ${(res.json?.pinned ?? []).length}`);
res = await req(`/api/vehicles/${vehicleId}/resources?resourceId=${suggestionId}`, { method: "DELETE" });
ok("resource can be detached", res.status === 200, `status ${res.status}`);

// ---------------------------------------------------------------- registration history
res = await req(`/api/vehicles/${vehicleId}/registration`);
ok("registration history endpoint responds", res.status === 200, `status ${res.status}`);
ok(
  "providers report their real configuration state",
  Array.isArray(res.json?.providers) && res.json.providers.length === 5 && res.json.providers.every((provider) => provider.configured === false || provider.status === "not_configured"),
  JSON.stringify(res.json?.providers?.map((provider) => provider.status)),
);
ok("no fabricated registration records", Array.isArray(res.json?.events) && res.json.events.length === 0, `events ${res.json?.events?.length}`);

res = await req(`/api/vehicles/${vehicleId}/registration/lookup`, { method: "POST" });
ok("refresh reports unconfigured providers honestly",
  res.status === 200 && (res.json?.results ?? res.json?.providers ?? []).every((entry) => entry.outcome === "not_configured" || entry.outcome === "error"),
  `status ${res.status}`);
res = await req(`/api/vehicles/${vehicleId}/registration`);
ok("a failed lookup stores no registration records", (res.json?.events ?? []).length === 0, `events ${(res.json?.events ?? []).length}`);

res = await req(`/api/vehicles/${vehicleId}/registration/events`, {
  method: "POST",
  body: { state_code: "IN", registration_date: "2024-03-01", plate_number: "ABC123", registration_type: "Passenger", record_status: "expired" },
});
const manualEventId = res.json?.event?.id ?? res.json?.id;
ok("manual registration record can be added", res.status === 201 && Boolean(manualEventId), `status ${res.status}`);
res = await req(`/api/vehicles/${vehicleId}/registration`);
const manualEvent = (res.json?.events ?? []).find((event) => event.id === manualEventId);
ok("manual record is labelled unverified", manualEvent?.source_type === "manual" && manualEvent?.verification_status === "unverified", `${manualEvent?.source_type} ${manualEvent?.verification_status}`);
res = await req(`/api/registration/events/${manualEventId}`, { method: "DELETE" });
ok("manual registration record can be removed", res.status === 200, `status ${res.status}`);

res = await req("/api/vehicles/00000000-0000-4000-8000-000000000000/registration", { useCookie: false });
ok("registration history requires authentication", res.status === 401, `status ${res.status}`);

res = await req(`/api/vehicles/${vehicleId}`, { method: "DELETE" });
ok("vehicle delete succeeds", res.status === 200, `status ${res.status}`);
res = await req(`/api/vehicles/${vehicleId}`);
ok("deleted vehicle is gone", res.status === 404, `status ${res.status}`);
res = await req("/api/vehicles");
ok("remaining records intact after delete", res.status === 200 && res.json.total === 13, `total ${res.json?.total}`);

console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`);
if (fail > 0) {
  console.log("FAILURES:\n" + failures.map((f) => ` - ${f}`).join("\n"));
  process.exit(1);
}
