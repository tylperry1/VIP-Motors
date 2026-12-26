#!/usr/bin/env node
/**
 * One-time production dealer profile update for Smart State Forms.
 *
 * Sources:
 * - Dealer number, FI number, vendor number, address, city, state, ZIP:
 *   supplied dealer enrichment data from the owner request on 2026-12-24.
 * - Phone and email: official dealer websites:
 *   vipmotorsusa.com/contact-us, vipmotorscin.com, legacy865.com/contact-us,
 *   fastridesautosales.com/contact-us.
 *
 * Safety:
 * - Dry run by default. Set APPLY=1 to commit.
 * - Fills only blank fields or identical values. Conflicting existing values
 *   are reported and not overwritten.
 * - Updates only the five named dealer profiles and their linked contact rows.
 * - Does not delete or create dealers.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(new URL("../package.json", import.meta.url));
const { Client } = require("pg");

const PROD_URL = process.env.PROD_URL;
if (!PROD_URL) {
  console.error("PROD_URL is required.");
  process.exit(1);
}
const APPLY = process.env.APPLY === "1";
const ARTIFACT_DIR = path.resolve("qa-artifacts/smart-forms/production");
fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

const PROFILES = [
  {
    name: "VIP Motors IN, LLC",
    fields: {
      license_number: "2450014",
      license_state: "IN",
      fi_number: "99-4847996",
      vendor_number: null,
      address: "621 Green BLVD",
      city: "Aurora",
      state: "IN",
      zip: "47001",
      phone: "(812) 922-2228",
      email: "info@vipmotorsusa.com",
    },
    sources: [
      "Dealer number/FI/address: owner-supplied dealer enrichment data, 2026-12-24",
      "Phone/email: https://www.vipmotorsusa.com/contact-us",
    ],
  },
  {
    name: "VIP Motors OH, LLC",
    fields: {
      license_number: "UD025747",
      license_state: "OH",
      fi_number: "41-2916102",
      vendor_number: "09-001013",
      address: "2701 Dixie Hwy",
      city: "Hamilton",
      state: "OH",
      zip: "45015",
      phone: "(513) 999-5551",
      email: "info@vipmotorsusa.com",
    },
    sources: [
      "Dealer number/FI/vendor/address: owner-supplied dealer enrichment data, 2026-12-24",
      "Phone/email: https://www.vipmotorsusa.com/contact-us",
    ],
  },
  {
    name: "VIP Motors Cincy, LLC",
    fields: {
      license_number: "UD025917",
      license_state: "OH",
      fi_number: "42-3233651",
      vendor_number: "31-002435",
      address: "2350 Reading Rd",
      city: "Cincinnati",
      state: "OH",
      zip: "45202",
      phone: "(513) 746-0870",
      email: "info@vipmotorscin.com",
    },
    sources: [
      "Dealer number/FI/vendor/address: owner-supplied dealer enrichment data, 2026-12-24",
      "Phone/email: https://www.vipmotorscin.com/",
    ],
  },
  {
    name: "Legacy Auto Motor, LLC",
    fields: {
      license_number: "UD025870",
      license_state: "OH",
      fi_number: null,
      vendor_number: null,
      address: "865 Columbus Ave",
      city: "Lebanon",
      state: "OH",
      zip: "45036",
      phone: "(513) 932-2877",
      email: "legacy@legacy865.com",
    },
    sources: [
      "Dealer number/address: owner-supplied dealer enrichment data, 2026-12-24",
      "Phone/email: https://www.legacy865.com/contact-us",
    ],
  },
  {
    name: "Fast Rides Auto Sales, LLC",
    fields: {
      license_number: "UD025557",
      license_state: "OH",
      fi_number: null,
      vendor_number: null,
      address: "3508 Springdale Rd",
      city: "Cincinnati",
      state: "OH",
      zip: "45251",
      phone: "(513) 245-0237",
      email: "3508springdale@gmail.com",
    },
    sources: [
      "Dealer number/address: owner-supplied dealer enrichment data, 2026-12-24",
      "Phone/email: https://www.fastridesautosales.com/contact-us",
    ],
  },
];

const DEALER_FIELD_KEYS = [
  "license_number", "license_state", "fi_number", "vendor_number",
  "address", "city", "state", "zip", "phone", "email",
];

function normalize(value) {
  return String(value ?? "").trim();
}
function sameValue(a, b) {
  return normalize(a).toLowerCase() === normalize(b).toLowerCase();
}

const client = new Client({ connectionString: PROD_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
await client.query("BEGIN");
await client.query("SET LOCAL statement_timeout = '20s'");

const report = { started_at: new Date().toISOString(), apply: APPLY, dealers: [], conflicts: [], skipped: [] };

try {
  const before = [];
  for (const profile of PROFILES) {
    const dealerRes = await client.query("SELECT * FROM dealers WHERE lower(btrim(name)) = lower(btrim($1)) AND deleted_at IS NULL FOR UPDATE", [profile.name]);
    if (dealerRes.rows.length !== 1) {
      report.conflicts.push(`${profile.name}: expected exactly one dealer row, found ${dealerRes.rows.length}`);
      continue;
    }
    const dealer = dealerRes.rows[0];
    let contact = null;
    if (dealer.contact_id) {
      const contactRes = await client.query("SELECT * FROM contacts WHERE id = $1 FOR UPDATE", [dealer.contact_id]);
      contact = contactRes.rows[0] ?? null;
    }
    before.push({ dealer, contact });

    const fill = {};
    for (const key of DEALER_FIELD_KEYS) {
      const supplied = profile.fields[key];
      if (supplied === null || supplied === undefined || normalize(supplied) === "") continue;
      const current = normalize(dealer[key]);
      if (!current) {
        fill[key] = supplied;
      } else if (!sameValue(current, supplied)) {
        report.conflicts.push(`${profile.name}: ${key} existing ${JSON.stringify(current)} differs from supplied ${JSON.stringify(supplied)} — not overwritten`);
      }
    }

    if (Object.keys(fill).length > 0 && APPLY) {
      const sets = Object.keys(fill).map((key, index) => `${key} = $${index + 2}`);
      await client.query(
        `UPDATE dealers SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`,
        [dealer.id, ...Object.keys(fill).map((key) => fill[key])],
      );
    }

    // Mirror the application's syncContactForDealer behavior for the linked contact profile.
    let contactFill = {};
    if (contact) {
      const contactFields = {
        phone: profile.fields.phone,
        email: profile.fields.email,
        address_line1: profile.fields.address,
        city: profile.fields.city,
        state: profile.fields.state,
        zip: profile.fields.zip,
      };
      for (const [key, supplied] of Object.entries(contactFields)) {
        const current = normalize(contact[key]);
        if (!current) contactFill[key] = supplied;
        else if (!sameValue(current, supplied)) report.conflicts.push(`${profile.name} contact: ${key} existing ${JSON.stringify(current)} differs from supplied ${JSON.stringify(supplied)} — not overwritten`);
      }
      if (Object.keys(contactFill).length > 0 && APPLY) {
        const sets = Object.keys(contactFill).map((key, index) => `${key} = $${index + 2}`);
        await client.query(
          `UPDATE contacts SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`,
          [contact.id, ...Object.keys(contactFill).map((key) => contactFill[key])],
        );
      }
    } else {
      report.skipped.push(`${profile.name}: no linked contact_id`);
    }

    report.dealers.push({
      name: dealer.name,
      id: dealer.id,
      matched_contact_id: dealer.contact_id,
      dealer_fields_to_fill: fill,
      contact_fields_to_fill: contactFill,
      sources: profile.sources,
    });
  }

  // Capture before/after rows for the affected profiles only.
  const names = PROFILES.map((profile) => profile.name);
  const afterDealers = (await client.query("SELECT * FROM dealers WHERE lower(btrim(name)) = ANY($1::text[]) ORDER BY name", [names.map((n) => n.toLowerCase())])).rows;
  const contactIds = before.map((item) => item.dealer.contact_id).filter(Boolean);
  const afterContacts = contactIds.length
    ? (await client.query("SELECT * FROM contacts WHERE id = ANY($1::uuid[]) ORDER BY business_name", [contactIds])).rows
    : [];
  const untouchedDealers = (await client.query("SELECT id, name, license_number, address, city, state, zip, phone, email FROM dealers WHERE NOT (lower(btrim(name)) = ANY($1::text[])) AND deleted_at IS NULL ORDER BY name", [names.map((n) => n.toLowerCase())])).rows;

  report.after = { dealers: afterDealers, contacts: afterContacts, untouched_dealers: untouchedDealers };
  report.dealer_count_before = before.length;
  report.dealer_count_after = afterDealers.length;

  if (APPLY) {
    await client.query("COMMIT");
  } else {
    await client.query("ROLLBACK");
  }

  fs.writeFileSync(path.join(ARTIFACT_DIR, "dealer-profiles-before.json"), JSON.stringify(before, null, 2));
  fs.writeFileSync(path.join(ARTIFACT_DIR, "dealer-profiles-after.json"), JSON.stringify({ dealers: afterDealers, contacts: afterContacts, untouched_dealers: untouchedDealers }, null, 2));
  fs.writeFileSync(path.join(ARTIFACT_DIR, "dealer-profiles-update-report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    apply: APPLY,
    dealers_updated: report.dealers.map((d) => ({
      name: d.name,
      dealer_fields_filled: Object.keys(d.dealer_fields_to_fill),
      contact_fields_filled: Object.keys(d.contact_fields_to_fill),
    })),
    conflicts: report.conflicts,
    skipped: report.skipped,
    untouched: untouchedDealers.map((d) => d.name),
  }, null, 2));
  if (report.conflicts.length > 0) process.exitCode = 1;
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
