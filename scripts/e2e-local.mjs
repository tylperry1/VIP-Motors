/**
 * Local end-to-end check for the VIP Motors Title Tracker.
 * Usage: node scripts/e2e-local.mjs   (dev server must be running)
 * Exercises auth, vehicles, filters, status history, users and document authorization.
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

const baseVehicle = {
  vin: "1HGCM82633A000001",
  year: "2015",
  make: "Mercedes-Benz",
  model: "GL450",
  customer_name: "Brandon Stuart",
  customer_phone: "317-555-0134",
  customer_email: "brandon@example.com",
  state: "KY",
  date_added: "2026-12-02",
  purchase_date: "2026-11-20",
  sale_date: "",
  title_number: "T-100200",
  title_source: "auction",
  status: "awaiting_title",
  notes: "Awaiting original title from auction.",
};

res = await req("/api/vehicles", { method: "POST", body: { ...baseVehicle, vin: "1HGCM82633A00001" } });
ok("16-character VIN rejected without confirmation", res.status === 400 && Boolean(res.json?.fields?.vin), `status ${res.status}`);

res = await req("/api/vehicles", { method: "POST", body: baseVehicle });
ok("vehicle created", res.status === 201 && Boolean(res.json?.vehicle?.id), `status ${res.status}`);
const vehicleId = res.json?.vehicle?.id;

res = await req("/api/vehicles", { method: "POST", body: { ...baseVehicle, make: "Duplicate" } });
ok("duplicate VIN rejected with 409", res.status === 409, `status ${res.status}`);

res = await req("/api/vehicles", {
  method: "POST",
  body: { ...baseVehicle, vin: "VIN12345", nonstandardVin: true, make: "Ford", model: "Model T", year: "1925", customer_name: "Historical Owner" },
});
ok("historical non-standard VIN accepted", res.status === 201, `status ${res.status} ${JSON.stringify(res.json?.fields ?? {})}`);

const makes = ["Honda", "Chevrolet", "Ford", "Jeep", "Honda", "Toyota", "BMW", "Audi", "Subaru", "Kia", "Mazda", "Nissan"];
const states = ["IN", "OH", "KY", "IN", "OH", "KY", "IN", "OH", "KY", "IN", "OH", "KY"];
const statuses = ["awaiting_title", "title_received", "needs_processing", "submitted_bmv", "issue_rejection", "title_issued", "completed", "awaiting_title", "title_received", "submitted_bmv", "title_issued", "completed"];
for (let index = 0; index < makes.length; index += 1) {
  await req("/api/vehicles", {
    method: "POST",
    body: {
      ...baseVehicle,
      vin: `1HGCM82633A${String(100001 + index).padStart(6, "0")}`,
      make: makes[index],
      model: `Model ${index}`,
      customer_name: `Customer ${index}`,
      state: states[index],
      status: statuses[index],
      title_number: `T-200${index}`,
    },
  });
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

res = await req(`/api/vehicles/${vehicleId}`, {
  method: "PATCH",
  body: { ...baseVehicle, model: "GL450 4MATIC", notes: "Updated note.", title_number: "T-999999" },
});
ok("vehicle edit saves", res.status === 200 && res.json.vehicle.model === "GL450 4MATIC" && res.json.vehicle.title_number === "T-999999", `status ${res.status}`);

res = await req(`/api/vehicles/${vehicleId}`, { method: "PATCH", body: { ...baseVehicle, customer_name: "" } });
ok("edit validation error returned", res.status === 400 && Boolean(res.json?.fields?.customer_name), `status ${res.status}`);

res = await req(`/api/vehicles/${vehicleId}/status`, { method: "PATCH", body: { status: "title_issued" } });
ok("status change saves", res.status === 200 && res.json.vehicle.status === "title_issued", `status ${res.status}`);

res = await req(`/api/vehicles/${vehicleId}/status`, { method: "PATCH", body: { status: "not_a_status" } });
ok("invalid status rejected", res.status === 400, `status ${res.status}`);

res = await req(`/vehicles/${vehicleId}`);
ok(
  "detail page renders history and documents section",
  res.status === 200 && res.text.includes("GL450 4MATIC") && res.text.includes("Status History") && res.text.includes("Title Documents"),
  `status ${res.status}`,
);

res = await req("/vehicles?search=Honda");
ok("vehicle list page renders rows", res.status === 200 && res.text.includes("1HGCM82633A100001"), `status ${res.status}`);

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
ok("reset link generated", res.status === 200 && resetUrl.includes("/reset-password?token="), `status ${res.status}`);
const token = new URL(resetUrl).searchParams.get("token") ?? "";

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

cookie = adminCookie;

res = await req("/api/documents/confirm", { method: "POST", body: { vehicleId, pathname: "vip-motors/documents/x/y.pdf", category: "other" }, useCookie: false });
ok("document metadata requires authentication", res.status === 401, `status ${res.status}`);

res = await req("/api/documents/00000000-0000-4000-8000-000000000000/file", { useCookie: false });
ok("private document stream requires authentication", res.status === 401, `status ${res.status}`);

res = await req("/api/documents/confirm", { method: "POST", body: { vehicleId, pathname: "../etc/passwd", category: "other" } });
ok("invalid document path rejected", res.status === 400, `status ${res.status}`);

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
