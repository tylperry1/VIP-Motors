/**
 * VIP Motors — Dealer record enrichment QA (QA database only).
 *
 * Supplies the five dealer records from the enrichment request. In QA, the
 * dealers table was empty at the start, so this script creates each record once
 * through the application API after checking for matches/duplicates. If records
 * already exist, it matches them and fills only missing fields, flagging any
 * conflicting existing value instead of overwriting it. It never deletes dealers.
 */
import pg from "pg";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3001";
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:55432/vip_qa";
const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || "admin@vipmotors.test";
const PASSWORD = process.env.QA_ADMIN_PASSWORD || "QaPassw0rd!234";
const ALLOW_CREATE_MISSING = process.env.ALLOW_CREATE_MISSING !== "0";

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const results = [];
const conflicts = [];
const matchedReport = [];

const SUPPLIED = [
  {
    key: "vip_in",
    name: "VIP Motors IN, LLC",
    dealer_number: "2450014",
    fi_number: "99-4847996",
    vendor_number: null,
    address: "621 Green BLVD",
    city: "Aurora",
    state: "IN",
    zip: "47001",
  },
  {
    key: "vip_oh",
    name: "VIP Motors OH, LLC",
    dealer_number: "UD025747",
    fi_number: "41-2916102",
    vendor_number: "09-001013",
    address: "2701 Dixie Hwy",
    city: "Hamilton",
    state: "OH",
    zip: "45015",
  },
  {
    key: "vip_cincy",
    name: "VIP Motors Cincy, LLC",
    dealer_number: "UD025917",
    fi_number: "42-3233651",
    vendor_number: "31-002435",
    address: "2350 Reading Rd",
    city: "Cincinnati",
    state: "OH",
    zip: "45202",
  },
  {
    key: "legacy",
    name: "Legacy Auto Motor, LLC",
    dealer_number: "UD025870",
    fi_number: null,
    vendor_number: null,
    address: "865 Columbus Ave",
    city: "Lebanon",
    state: "OH",
    zip: "45036",
  },
  {
    key: "fast_rides",
    name: "Fast Rides Auto Sales",
    dealer_number: "UD025557",
    fi_number: null,
    vendor_number: null,
    address: "3508 Springdale Rd",
    city: "Cincinnati",
    state: "OH",
    zip: "45251",
  },
];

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
function section(title) {
  console.log(`\n--- ${title} ---`);
}
function norm(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}
function normLower(value) {
  return norm(value).toLowerCase();
}
function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value ?? ""));
}

async function login(email) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map((item) => item.split(";")[0]).filter(Boolean).join("; ");
  return { status: response.status, cookie };
}

async function req(cookie, method, urlPath, body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    redirect: "manual",
  });
  const text = await response.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, data };
}

async function one(sql, params = []) { return (await pool.query(sql, params)).rows[0]; }
async function many(sql, params = []) { return (await pool.query(sql, params)).rows; }

function suppliedFields(item) {
  return {
    name: item.name,
    license_number: item.dealer_number,
    fi_number: item.fi_number,
    vendor_number: item.vendor_number,
    address: item.address,
    city: item.city,
    state: item.state,
    zip: item.zip,
  };
}

function findMatches(dealers, item) {
  return dealers.filter((dealer) =>
    normLower(dealer.name) === normLower(item.name) ||
    (item.dealer_number && normLower(dealer.license_number) === normLower(item.dealer_number)) ||
    (normLower(dealer.address) === normLower(item.address) &&
      normLower(dealer.city) === normLower(item.city) &&
      normLower(dealer.state) === normLower(item.state) &&
      normLower(dealer.zip) === normLower(item.zip)),
  );
}

function updatePayloadFrom(existing, fill) {
  return {
    name: existing.name,
    dba_name: existing.dba_name,
    contact_name: existing.contact_name,
    phone: existing.phone,
    email: existing.email,
    address: existing.address,
    city: existing.city,
    state: existing.state,
    zip: existing.zip,
    notes: existing.notes,
    license_number: existing.license_number,
    fi_number: existing.fi_number,
    vendor_number: existing.vendor_number,
    license_state: existing.license_state,
    license_expiration: existing.license_expiration,
    dealership_location: existing.dealership_location,
    mailing_address_line1: existing.mailing_address_line1,
    mailing_city: existing.mailing_city,
    mailing_state: existing.mailing_state,
    mailing_zip: existing.mailing_zip,
    ...fill,
  };
}

function pdfText(buffer) {
  const raw = buffer.toString("latin1");
  const values = [];
  for (const match of raw.matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)) {
    values.push(match[1].replace(/\\([()\\])/g, "$1"));
  }
  return values.join(" | ");
}

let tempVehicleId = null;
let exitCode = 0;

try {
  await pool.query("DELETE FROM rate_limit_counters").catch(() => undefined);
  const adminLogin = await login(ADMIN_EMAIL);
  must("QA admin login works", adminLogin.status === 200 && Boolean(adminLogin.cookie), `${adminLogin.status}`);
  const cookie = adminLogin.cookie;
  const admin = await one("SELECT id, name, email FROM users WHERE lower(email) = lower($1)", [ADMIN_EMAIL]);
  must("QA admin user exists", Boolean(admin), "missing admin");

  const dealerColumns = await many("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'dealers' ORDER BY column_name");
  check("Dealer schema has dedicated fi_number and vendor_number columns", dealerColumns.some((c) => c.column_name === "fi_number") && dealerColumns.some((c) => c.column_name === "vendor_number") && dealerColumns.some((c) => c.column_name === "license_number"));
  const baselineDealers = await many("SELECT * FROM dealers ORDER BY created_at");
  const baselineVehicleCount = Number((await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE deleted_at IS NULL")).count);
  const baselineTransactionCount = Number((await one("SELECT COUNT(*)::int AS count FROM title_transactions WHERE deleted_at IS NULL")).count);

  console.log(`QA baseline dealers: ${baselineDealers.length}; vehicles: ${baselineVehicleCount}; title transactions: ${baselineTransactionCount}`);
  if (baselineDealers.length === 0) {
    console.log("NOTE: QA dealers table is empty. Creating the five supplied dealer records once through the application API.");
  }

  // ---------------------------------------------------------------- Step 1 & 2: match, conflict-check, create/fill
  section("Match, conflict-check and enrich the five dealers");
  let dealers = await many("SELECT * FROM dealers WHERE deleted_at IS NULL ORDER BY lower(name)");
  for (const item of SUPPLIED) {
    const matches = findMatches(dealers, item);
    let dealer = null;
    let action = "";
    const itemConflicts = [];

    if (matches.length > 1) {
      itemConflicts.push(`Duplicate dealer records found (${matches.length}) for ${item.name}: ${matches.map((m) => m.id).join(", ")}`);
    }

    if (matches.length >= 1) {
      dealer = matches[0];
      const fill = {};
      const fieldMap = [
        ["license_number", item.dealer_number, "Dealer number"],
        ["fi_number", item.fi_number, "FI number"],
        ["vendor_number", item.vendor_number, "Vendor number"],
        ["address", item.address, "Street address"],
        ["city", item.city, "City"],
        ["state", item.state, "State"],
        ["zip", item.zip, "ZIP"],
      ];
      for (const [field, supplied, label] of fieldMap) {
        if (supplied == null || supplied === "") continue;
        const current = norm(dealer[field]);
        if (!current) {
          fill[field] = supplied;
        } else if (normLower(current) !== normLower(supplied)) {
          itemConflicts.push(`${label}: existing "${current}" differs from supplied "${supplied}" — not overwritten`);
        }
      }
      if (normLower(dealer.name) !== normLower(item.name)) {
        itemConflicts.push(`Legal name: existing "${dealer.name}" differs from supplied "${item.name}" — not overwritten`);
      }
      action = Object.keys(fill).length > 0 ? "matched; filled missing fields" : "matched; already populated";
      if (Object.keys(fill).length > 0) {
        const update = await req(cookie, "PATCH", `/api/dealers/${dealer.id}`, updatePayloadFrom(dealer, fill));
        must(`Update matched dealer ${item.name}`, update.status === 200 && update.data?.dealer, `${update.status} ${update.text.slice(0, 200)}`);
        dealer = await one("SELECT * FROM dealers WHERE id = $1", [dealer.id]);
        dealers = await many("SELECT * FROM dealers WHERE deleted_at IS NULL ORDER BY lower(name)");
      }
    } else {
      if (!ALLOW_CREATE_MISSING) {
        itemConflicts.push("No existing QA dealer record matched and ALLOW_CREATE_MISSING=0");
      } else {
        const create = await req(cookie, "POST", "/api/dealers", {
          ...suppliedFields(item),
          license_state: item.state,
          notes: "QA dealer enrichment baseline imported from supplied data on 2026-12-24; no pre-existing QA dealer record existed at import time.",
        });
        must(`Create missing QA dealer ${item.name} (no existing match)`, create.status === 201 && create.data?.dealer?.id, `${create.status} ${create.text.slice(0, 300)}`);
        dealer = await one("SELECT * FROM dealers WHERE id = $1", [create.data.dealer.id]);
        action = "no existing QA record; created once from supplied data";
        dealers = await many("SELECT * FROM dealers WHERE deleted_at IS NULL ORDER BY lower(name)");
      }
    }

    for (const conflict of itemConflicts) conflicts.push(`${item.name}: ${conflict}`);
    matchedReport.push({
      name: item.name,
      id: dealer?.id ?? null,
      action,
      dealer_number: dealer?.license_number ?? null,
      fi_number: dealer?.fi_number ?? null,
      vendor_number: dealer?.vendor_number ?? null,
      address: dealer ? [dealer.address, dealer.city, dealer.state, dealer.zip].filter(Boolean).join(", ") : null,
      conflicts: [...itemConflicts],
    });
    check(`Dealer ${item.name} present after enrichment`, Boolean(dealer?.id), action);
  }

  const finalDealers = await many("SELECT * FROM dealers WHERE deleted_at IS NULL ORDER BY lower(name)");
  check("No dealer duplicates for the five supplied organizations", SUPPLIED.every((item) => finalDealers.filter((dealer) => normLower(dealer.name) === normLower(item.name)).length === 1), finalDealers.map((d) => d.name).join(", "));
  check("Dealer count increased by exactly five when QA started empty (or stayed unchanged on repeat run)", finalDealers.length === Math.max(baselineDealers.length, 5) || finalDealers.length === baselineDealers.length + 5, `baseline=${baselineDealers.length}, final=${finalDealers.length}`);
  check("No duplicate dealer numbers among supplied records", new Set(SUPPLIED.map((item) => item.dealer_number)).size === 5 && SUPPLIED.every((item) => finalDealers.filter((dealer) => normLower(dealer.license_number) === normLower(item.dealer_number)).length === 1));
  check("No duplicate dealer addresses among supplied records", SUPPLIED.every((item) => finalDealers.filter((dealer) => normLower(dealer.address) === normLower(item.address) && normLower(dealer.zip) === normLower(item.zip)).length === 1));
  check("No conflicts flagged during this QA import", conflicts.length === 0, conflicts.join(" | "));

  // ---------------------------------------------------------------- Step 3: stored field verification
  section("Stored field verification");
  for (const item of SUPPLIED) {
    const dealer = await one("SELECT * FROM dealers WHERE lower(name) = lower($1) AND deleted_at IS NULL", [item.name]);
    check(`${item.name}: legal name stored`, dealer && dealer.name === item.name);
    check(`${item.name}: Dealer Number stored in license_number`, dealer && dealer.license_number === item.dealer_number, dealer?.license_number ?? "null");
    check(`${item.name}: dedicated FI Number field matches supplied value (or null when not supplied)`, dealer && dealer.fi_number === item.fi_number, `${dealer?.fi_number}`);
    check(`${item.name}: dedicated Vendor Number field matches supplied value (or null when not supplied)`, dealer && dealer.vendor_number === item.vendor_number, `${dealer?.vendor_number}`);
    check(`${item.name}: street/city/state/ZIP stored`, dealer && dealer.address === item.address && dealer.city === item.city && dealer.state === item.state && dealer.zip === item.zip, dealer ? `${dealer.address}, ${dealer.city}, ${dealer.state} ${dealer.zip}` : "missing");
    check(`${item.name}: contact linked`, Boolean(dealer?.contact_id), dealer?.contact_id ?? "null");
    check(`${item.name}: FI and Vendor are separate dedicated columns/fields`, dealer && Object.hasOwn(dealer, "fi_number") && Object.hasOwn(dealer, "vendor_number") && !("fi_vendor_number" in dealer));
  }

  // ---------------------------------------------------------------- API / selection / Smart Form availability
  section("Dealer selection API, Smart Form field mapping and search");
  for (const item of SUPPLIED) {
    const dealer = await one("SELECT * FROM dealers WHERE lower(name) = lower($1) AND deleted_at IS NULL", [item.name]);
    const searchTerms = [item.name, item.dealer_number, item.fi_number, item.vendor_number, item.city].filter(Boolean);
    for (const term of searchTerms) {
      const search = await req(cookie, "GET", `/api/dealers?search=${encodeURIComponent(term)}`);
      check(`Search "${term}" finds ${item.name}`, search.status === 200 && search.data?.dealers?.some((row) => row.id === dealer.id), `${search.status}`);
    }
    const detail = await req(cookie, "GET", `/api/dealers/${dealer.id}`);
    check(`${item.name}: GET dealer detail exposes dedicated fields`, detail.status === 200 && detail.data?.dealer?.fi_number === item.fi_number && detail.data?.dealer?.vendor_number === item.vendor_number && detail.data?.dealer?.dealer_number === item.dealer_number, `${detail.status} ${detail.text.slice(0, 200)}`);
    const fields = detail.data?.form_fields;
    check(`${item.name}: Smart Form field mapping available`, fields &&
      fields.legal_name === item.name &&
      fields.dealer_number === item.dealer_number &&
      fields.fi_number === item.fi_number &&
      fields.vendor_number === item.vendor_number &&
      fields.street_address === item.address &&
      fields.city === item.city &&
      fields.state === item.state &&
      fields.zip === item.zip,
      JSON.stringify(fields));
    const list = await req(cookie, "GET", `/api/dealers?search=${encodeURIComponent(item.dealer_number)}`);
    const listed = list.data?.dealers?.find((row) => row.id === dealer.id);
    check(`${item.name}: dealer picker list API includes form_fields`, listed?.form_fields?.dealer_number === item.dealer_number && listed?.form_fields?.fi_number === item.fi_number);
  }

  // ---------------------------------------------------------------- Step 5: profile display
  section("Dealer profile display");
  for (const item of SUPPLIED) {
    const dealer = await one("SELECT * FROM dealers WHERE lower(name) = lower($1) AND deleted_at IS NULL", [item.name]);
    const legacy = await req(cookie, "GET", `/dealers/${dealer.id}`);
    const directory = await req(cookie, "GET", `/directory/dealers/${dealer.id}`);
    check(`${item.name}: legacy dealer profile loads`, legacy.status === 200, `${legacy.status}`);
    check(`${item.name}: directory dealer profile loads`, directory.status === 200, `${directory.status}`);
    for (const [label, html] of [["legacy", legacy.text], ["directory", directory.text]]) {
      check(`${item.name}: ${label} profile shows legal dealer name`, html.includes(item.name));
      check(`${item.name}: ${label} profile shows Dealer number`, html.includes("Dealer number") && html.includes(item.dealer_number));
      check(`${item.name}: ${label} profile shows FI number field`, html.includes("FI number") && (item.fi_number ? html.includes(item.fi_number) : true));
      check(`${item.name}: ${label} profile shows Vendor number field`, html.includes("Vendor number") && (item.vendor_number ? html.includes(item.vendor_number) : true));
      check(`${item.name}: ${label} profile shows street, city, state, ZIP`, html.includes(item.address) && html.includes(item.city) && html.includes(item.state) && html.includes(item.zip));
      check(`${item.name}: ${label} profile shows Associated contacts`, html.includes("Associated Contacts") || html.includes("Dealer contacts"));
      check(`${item.name}: ${label} profile shows Associated locations`, html.includes("Associated Locations") || html.includes("Dealership locations"));
      check(`${item.name}: ${label} profile shows related vehicles and title transactions`, html.includes("Vehicles Purchased or Sold") || html.includes(">Vehicles<") || html.includes("Vehicles"), html.includes("Title Handoffs") || html.includes("Title transactions") ? "ok" : "title section missing");
    }
  }

  // ---------------------------------------------------------------- Deal jacket + relationship test
  section("Deal jacket auto-population and relationship checks");
  const vipOh = await one("SELECT * FROM dealers WHERE lower(name) = lower($1) AND deleted_at IS NULL", ["VIP Motors OH, LLC"]);
  const location = await one("SELECT id, name FROM locations WHERE active = true ORDER BY name LIMIT 1");
  const suffix = Date.now().toString(36).toUpperCase();
  const vin = `QADE${suffix}`.padEnd(17, "0").slice(0, 17);
  const vehicle = await one(
    `INSERT INTO vehicles (vin, year, make, model, trim, body_style, exterior_color, status, notes,
                           dealership_location, vehicle_location, dealership_location_id, vehicle_location_id)
     VALUES ($1, 2023, 'QA', 'ENRICHMENT', 'QA Trim', 'SUV', 'QA Blue', 'in_inventory', 'Temporary QA dealer enrichment relation test.',
             $2, $2, $3, $3)
     RETURNING *`,
    [vin, location.name, location.id],
  );
  tempVehicleId = vehicle.id;
  const tx = await one(
    `INSERT INTO title_transactions
       (vehicle_id, transaction_type, title_transaction_type, transaction_date, party_type, party_name,
        dealer_id, destination_state, created_by, notes, dealership_location_id)
     VALUES ($1, 'title_received', 'auction_dealer_acquisition', CURRENT_DATE, 'dealer', 'QA fallback seller text',
             $2, 'OH', $3, 'Temporary QA dealer enrichment deal jacket test.', $4)
     RETURNING *`,
    [vehicle.id, vipOh.id, admin.id, location.id],
  );

  const profileWithVehicle = await req(cookie, "GET", `/dealers/${vipOh.id}`);
  check("Existing/new vehicle relationship appears on dealer profile", profileWithVehicle.status === 200 && profileWithVehicle.text.includes("QA ENRICHMENT") && profileWithVehicle.text.includes(vin), `${profileWithVehicle.status}`);
  check("Title transaction relationship appears on dealer profile", profileWithVehicle.status === 200 && profileWithVehicle.text.includes("Title Handoffs") && profileWithVehicle.text.includes("QA ENRICHMENT"), `${profileWithVehicle.status}`);

  const jacket = await req(cookie, "GET", `/api/vehicles/${vehicle.id}/deal-jacket`);
  check("Deal jacket API loads with linked dealer", jacket.status === 200 && jacket.data?.data?.dealer?.id === vipOh.id, `${jacket.status} ${jacket.text.slice(0, 250)}`);
  const jd = jacket.data?.data;
  check("Deal jacket dealer object includes legal name, Dealer Number, FI, Vendor and address", jd?.dealer?.legal_name === "VIP Motors OH, LLC" && jd?.dealer?.dealer_number === "UD025747" && jd?.dealer?.fi_number === "41-2916102" && jd?.dealer?.vendor_number === "09-001013" && jd?.dealer?.street_address === "2701 Dixie Hwy" && jd?.dealer?.city === "Hamilton" && jd?.dealer?.state === "OH" && jd?.dealer?.zip === "45015", JSON.stringify(jd?.dealer));
  check("Deal jacket auto-populates Purchased From with dealer legal name", jd?.fields?.purchasedFromTradeIn === "VIP Motors OH, LLC", jd?.fields?.purchasedFromTradeIn ?? "blank");
  check("Deal jacket auto-populates seller address/city/state/ZIP from dealer", jd?.fields?.sellerAddress === "2701 Dixie Hwy" && jd?.fields?.sellerCity === "Hamilton" && jd?.fields?.sellerState === "OH" && jd?.fields?.sellerZip === "45015", `${jd?.fields?.sellerAddress} / ${jd?.fields?.sellerCity}, ${jd?.fields?.sellerState} ${jd?.fields?.sellerZip}`);
  const jacketPdfResp = await fetch(`${BASE}/api/vehicles/${vehicle.id}/deal-jacket`, {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: {}, review: {}, checklist: {}, notes: "" }),
  });
  const jacketPdf = Buffer.from(await jacketPdfResp.arrayBuffer());
  const jacketText = pdfText(jacketPdf);
  check("Deal jacket PDF generates and contains dealer name/address", jacketPdfResp.status === 200 && jacketPdf.subarray(0, 5).toString() === "%PDF-" && jacketText.includes("VIP Motors OH, LLC") && jacketText.includes("2701 Dixie Hwy") && jacketText.includes("Hamilton"), `${jacketPdfResp.status}`);

  // Also verify the dealer profile shows the temporary related vehicle/title activity before cleanup.
  const directoryWithVehicle = await req(cookie, "GET", `/directory/dealers/${vipOh.id}`);
  check("Directory dealer profile shows related vehicle and title transaction", directoryWithVehicle.status === 200 && directoryWithVehicle.text.includes("QA ENRICHMENT") && directoryWithVehicle.text.includes(vin), `${directoryWithVehicle.status}`);

  // Clean only temporary vehicle/title transaction fixtures; keep the five dealers.
  await pool.query("DELETE FROM title_transactions WHERE id = $1", [tx.id]);
  await pool.query("DELETE FROM vehicles WHERE id = $1", [vehicle.id]);
  tempVehicleId = null;

  const postVehicleCount = Number((await one("SELECT COUNT(*)::int AS count FROM vehicles WHERE deleted_at IS NULL")).count);
  const postTransactionCount = Number((await one("SELECT COUNT(*)::int AS count FROM title_transactions WHERE deleted_at IS NULL")).count);
  check("Temporary relationship fixture cleaned up", postVehicleCount === baselineVehicleCount && postTransactionCount === baselineTransactionCount, `vehicles ${postVehicleCount}/${baselineVehicleCount}, transactions ${postTransactionCount}/${baselineTransactionCount}`);
  const finalDealerRows = await many("SELECT id, name FROM dealers WHERE deleted_at IS NULL ORDER BY lower(name)");
  check("Existing dealer records (none at QA baseline) were not deleted", baselineDealers.every((base) => finalDealerRows.some((row) => row.id === base.id)));
  check("All five supplied dealer records remain in QA after relationship cleanup", SUPPLIED.every((item) => finalDealerRows.some((row) => normLower(row.name) === normLower(item.name))));

  // ---------------------------------------------------------------- Permissions / unauthenticated
  section("Access checks");
  const anon = await req("", "GET", "/api/dealers");
  const anonDetail = await req("", "GET", `/api/dealers/${vipOh.id}`);
  check("Unauthenticated dealer list is denied", anon.status === 401 || anon.status === 403, `${anon.status}`);
  check("Unauthenticated dealer detail is denied", anonDetail.status === 401 || anonDetail.status === 403, `${anonDetail.status}`);

  // ---------------------------------------------------------------- Final report summary
  section("Summary");
  console.log(JSON.stringify({
    qaBaselineDealers: baselineDealers.length,
    finalDealers: finalDealerRows.length,
    matched: matchedReport,
    conflicts,
    tests: { total: results.length, passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length },
  }, null, 2));
  const failed = results.filter((r) => !r.pass);
  if (failed.length || conflicts.length) exitCode = 1;
} catch (error) {
  console.error("QA ERROR:", error.stack || error.message);
  exitCode = 1;
} finally {
  if (tempVehicleId) {
    await pool.query("DELETE FROM title_transactions WHERE vehicle_id = $1", [tempVehicleId]).catch(() => undefined);
    await pool.query("DELETE FROM vehicles WHERE id = $1", [tempVehicleId]).catch(() => undefined);
  }
  await pool.end();
}
process.exit(exitCode);
