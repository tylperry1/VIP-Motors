import { ApiError } from "./api";
import { query } from "./db";
import { formatDate } from "./format";
import { TITLE_TRANSACTION_CATEGORIES } from "./constants";
import { isUuid } from "./validation";

export {
  DEAL_JACKET_SECTIONS,
  DEAL_JACKET_REVIEW_ITEMS,
  DEAL_JACKET_CHECKLIST_DEFS,
} from "./deal-jacket-shared";
export type {
  DealJacketFieldDef,
  DealJacketSectionDef,
  DealJacketChecklistStatus,
  DealJacketChecklistDef,
  DealJacketChecklistItem,
  DealJacketData,
  DealJacketDeal,
} from "./deal-jacket-shared";
import {
  DEAL_JACKET_SECTIONS,
  DEAL_JACKET_REVIEW_ITEMS,
  DEAL_JACKET_CHECKLIST_DEFS,
  type DealJacketChecklistItem,
  type DealJacketChecklistStatus,
  type DealJacketData,
  type DealJacketDeal,
} from "./deal-jacket-shared";

export type DealJacketOverrides = {
  fields?: Record<string, unknown>;
  review?: Record<string, unknown>;
  checklist?: Record<string, unknown>;
  notes?: unknown;
};

const FIELD_KEYS = new Set<string>(DEAL_JACKET_SECTIONS.flatMap((section) => section.fields.map((field) => field.key)));
const REVIEW_KEYS = new Set<string>(DEAL_JACKET_REVIEW_ITEMS.map((item) => item.key));
const CHECKLIST_STATUSES = new Set<DealJacketChecklistStatus>(["present", "missing", "not_applicable", "needs_review"]);

function clean(value: unknown, max = 240): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function multiLineText(value: unknown, max = 1800): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, max);
}

function dateText(value: unknown): string {
  if (!value) return "";
  const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  return formatDate(text);
}

export async function listDealsForVehicle(vehicleId: string): Promise<DealJacketDeal[]> {
  if (!isUuid(vehicleId)) return [];
  return query<DealJacketDeal>(
    `SELECT d.id, d.deal_number, d.customer_id,
            NULLIF(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS customer_name,
            d.vehicle_id, COALESCE(l.name, d.dealership_location) AS dealership_location,
            d.deal_date::text AS deal_date, d.notes, u.name AS created_by_name, d.created_at
       FROM deals d
       LEFT JOIN customers c ON c.id = d.customer_id
       LEFT JOIN locations l ON l.id = d.location_id
       LEFT JOIN users u ON u.id = d.created_by
      WHERE d.vehicle_id = $1
         OR d.id = (SELECT vehicle_deal.deal_id FROM vehicles vehicle_deal WHERE vehicle_deal.id = $1)
      ORDER BY d.created_at DESC, d.id DESC`,
    [vehicleId],
  );
}

export async function resolveDealJacketDeal(
  vehicleId: string,
  dealId?: string | null,
  options: { requireSelectionWhenMultiple?: boolean } = {},
): Promise<{ deals: DealJacketDeal[]; selectedDeal: DealJacketDeal | null }> {
  const deals = await listDealsForVehicle(vehicleId);
  const requested = clean(dealId, 64);
  if (requested) {
    if (!isUuid(requested)) throw new ApiError(400, "Select a valid deal.");
    const selected = deals.find((deal) => deal.id === requested);
    if (!selected) throw new ApiError(400, "The selected deal is not linked to this vehicle.");
    return { deals, selectedDeal: selected };
  }
  if (deals.length > 1 && options.requireSelectionWhenMultiple) {
    throw new ApiError(400, "Select the deal to use for this deal jacket.");
  }
  return { deals, selectedDeal: deals.length === 1 ? deals[0] : null };
}

type VehicleJacketRow = {
  id: string;
  vin: string;
  year: number | string;
  make: string;
  model: string;
  trim: string | null;
  body_style: string | null;
  exterior_color: string | null;
  deal_number: string | null;
  deal_id: string | null;
  customer_id: string | null;
  dealership_location: string | null;
  dealership_location_name: string | null;
  vehicle_location: string | null;
  status: string;
  notes: string | null;
  created_at: string;
  title_number: string | null;
  title_state: string | null;
  title_holder: string | null;
  title_location: string | null;
  tracking_number: string | null;
  title_status: string | null;
  title_notes: string | null;
  processing_status: string | null;
  title_transaction_type: string | null;
  physical_location: string | null;
  physical_location_verified: boolean | null;
  original_title_received: boolean | null;
  original_title_receipt_date: string | null;
  assigned_employee_name: string | null;
  follow_up_date: string | null;
  follow_up_notes: string | null;
  next_required_action: string | null;
  filed_at: string | null;
  date_received: string | null;
  date_sent: string | null;
};

type CustomerJacketRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  email: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  mailing_address_line1: string | null;
  mailing_city: string | null;
  mailing_state: string | null;
  mailing_zip: string | null;
  notes: string | null;
};

type TitleTransactionRow = {
  id: string;
  transaction_type: string;
  title_transaction_type: string | null;
  transaction_date: string | null;
  submission_date: string | null;
  destination_state: string | null;
  receipt_number: string | null;
  receipt_date: string | null;
  tracking_number: string | null;
  new_holder: string | null;
  bmv_location_id: string | null;
  dealer_id: string | null;
  party_type: string | null;
  party_name: string | null;
  received_from: string | null;
  given_by: string | null;
  created_by_name: string | null;
  bmv_location_name: string | null;
  submission_reference: string | null;
};

type DealerJacketRow = {
  id: string;
  name: string;
  dealer_number: string | null;
  fi_number: string | null;
  vendor_number: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
};

type BmvSubmissionRow = {
  id: string;
  submission_date: string | null;
  submitted_by_name: string | null;
  receipt_number: string | null;
  confirmation_number: string | null;
  bmv_location_name: string | null;
};

type BmvWorkflowRow = {
  id: string;
  state_code: string | null;
  status: string | null;
  submission_date: string | null;
  receipt_number: string | null;
  tracking_number: string | null;
  return_date: string | null;
  bmv_location_name_snapshot: string | null;
};

type DocumentRow = {
  id: string;
  original_filename: string;
  category: string | null;
  document_type: string | null;
  entity_type: string | null;
  entity_id: string | null;
  vehicle_id: string | null;
  created_at: string;
};

type ExceptionRow = { description: string; exception_type: string; follow_up_date: string | null; next_action: string | null };

function checklistForDocuments(
  documents: DocumentRow[],
  receiptConfirmed: boolean,
): DealJacketChecklistItem[] {
  return DEAL_JACKET_CHECKLIST_DEFS.map((definition) => {
    const matched = documents.filter((document) => {
      const values = [document.category, document.document_type].filter(Boolean).map((value) => String(value));
      return values.some((value) => definition.categories.includes(value));
    });
    if (matched.length === 0) {
      return {
        key: definition.key,
        label: definition.label,
        status: "missing" as const,
        detail: "No associated document found for this category.",
        documents: [],
      };
    }
    if (definition.key === "original_title" && !receiptConfirmed) {
      return {
        key: definition.key,
        label: definition.label,
        status: "needs_review" as const,
        detail: "Original title scan uploaded; physical receipt of the paper title is not confirmed.",
        documents: matched.map((document) => ({ id: document.id, original_filename: document.original_filename })),
      };
    }
    return {
      key: definition.key,
      label: definition.label,
      status: "present" as const,
      detail: `${matched.length} associated document${matched.length === 1 ? "" : "s"}.`,
      documents: matched.map((document) => ({ id: document.id, original_filename: document.original_filename })),
    };
  });
}

function missingFieldsFor(fields: Record<string, string>): Array<{ section: string; key: string; label: string }> {
  const missing: Array<{ section: string; key: string; label: string }> = [];
  for (const section of DEAL_JACKET_SECTIONS) {
    for (const field of section.fields) {
      if (!clean(fields[field.key])) {
        missing.push({ section: section.title, key: field.key, label: field.label });
      }
    }
  }
  return missing;
}

export async function buildDealJacketData(input: {
  vehicleId: string;
  dealId?: string | null;
  canViewCustomerInfo: boolean;
  requireDealSelection?: boolean;
}): Promise<{ data: DealJacketData; deals: DealJacketDeal[]; selectedDeal: DealJacketDeal | null }> {
  if (!isUuid(input.vehicleId)) throw new ApiError(404, "Vehicle not found.");
  const { deals, selectedDeal } = await resolveDealJacketDeal(input.vehicleId, input.dealId, {
    requireSelectionWhenMultiple: input.requireDealSelection,
  });

  const vehicleRows = await query<VehicleJacketRow>(
    `SELECT v.id, v.vin, v.year, v.make, v.model, v.trim, v.body_style, v.exterior_color,
            COALESCE(dl.deal_number, v.deal_number) AS deal_number, v.deal_id, v.customer_id,
            v.dealership_location, l.name AS dealership_location_name, v.vehicle_location, v.status, v.notes, v.created_at,
            tr.title_number, tr.title_state, tr.title_holder, tr.title_location, tr.tracking_number,
            tr.title_status, tr.notes AS title_notes, tr.processing_status, tr.title_transaction_type,
            tr.physical_location, tr.physical_location_verified, tr.original_title_received,
            tr.original_title_receipt_date::text AS original_title_receipt_date,
            au.name AS assigned_employee_name, tr.follow_up_date::text AS follow_up_date,
            tr.follow_up_notes, tr.next_required_action, tr.filed_at::text AS filed_at,
            tr.date_received::text AS date_received, tr.date_sent::text AS date_sent
       FROM vehicles v
       LEFT JOIN deals dl ON dl.id = v.deal_id
       LEFT JOIN locations l ON l.id = v.dealership_location_id
       LEFT JOIN title_records tr ON tr.vehicle_id = v.id AND tr.deleted_at IS NULL
       LEFT JOIN users au ON au.id = tr.assigned_employee_id
      WHERE v.id = $1 AND v.deleted_at IS NULL
      LIMIT 1`,
    [input.vehicleId],
  );
  const vehicle = vehicleRows[0];
  if (!vehicle) throw new ApiError(404, "Vehicle not found.");

  const customerId = selectedDeal?.customer_id ?? null;
  const customerRows = customerId
    ? await query<CustomerJacketRow>(
        `SELECT id, first_name, last_name, phone, email, address_line1, city, state, zip,
                mailing_address_line1, mailing_city, mailing_state, mailing_zip, notes
           FROM customers WHERE id = $1 LIMIT 1`,
        [customerId],
      )
    : [];
  const customer = customerRows[0] ?? null;

  const [transactions, submissions, workflows, exceptions, documents] = await Promise.all([
    query<TitleTransactionRow>(
      `SELECT t.id, t.transaction_type, t.title_transaction_type, t.transaction_date::text AS transaction_date,
              t.submission_date::text AS submission_date, t.destination_state, t.receipt_number,
              t.receipt_date::text AS receipt_date, t.tracking_number, t.new_holder, t.bmv_location_id, t.dealer_id, t.party_type, t.party_name,
              t.received_from, t.given_by, u.name AS created_by_name, b.name AS bmv_location_name,
              t.submission_reference
         FROM title_transactions t
         LEFT JOIN users u ON u.id = t.created_by
         LEFT JOIN bmv_locations b ON b.id = t.bmv_location_id
        WHERE t.vehicle_id = $1 AND t.deleted_at IS NULL
        ORDER BY t.transaction_date DESC, t.created_at DESC`,
      [input.vehicleId],
    ),
    query<BmvSubmissionRow>(
      `SELECT s.id, s.submission_date::text AS submission_date,
              COALESCE(s.submitted_by_name, u.name) AS submitted_by_name,
              s.receipt_number, s.confirmation_number, s.bmv_location_name
         FROM title_bmv_submissions s
         LEFT JOIN users u ON u.id = s.submitted_by
        WHERE s.vehicle_id = $1
        ORDER BY s.submission_date DESC, s.created_at DESC`,
      [input.vehicleId],
    ),
    query<BmvWorkflowRow>(
      `SELECT w.id, w.state_code, w.status, w.submission_date::text AS submission_date,
              w.receipt_number, w.tracking_number, w.return_date::text AS return_date,
              w.bmv_location_name_snapshot
         FROM bmv_workflows w
        WHERE w.vehicle_id = $1 AND w.archived_at IS NULL
        ORDER BY w.created_at DESC`,
      [input.vehicleId],
    ),
    query<ExceptionRow>(
      `SELECT exception_type, description, follow_up_date::text AS follow_up_date, next_action
         FROM title_exceptions
        WHERE vehicle_id = $1 AND status = 'open'
        ORDER BY opened_at DESC LIMIT 12`,
      [input.vehicleId],
    ),
    query<DocumentRow>(
      `SELECT a.id, a.original_filename, a.category, a.document_type, a.entity_type, a.entity_id, a.vehicle_id, a.created_at
         FROM attachments a
        WHERE a.deleted_at IS NULL AND a.superseded_at IS NULL
          AND (a.vehicle_id = $1
            OR (a.entity_type = 'vehicle' AND a.entity_id = $1)
            OR (a.entity_type = 'title_record' AND a.entity_id IN (
                  SELECT id FROM title_records WHERE vehicle_id = $1
                ))
            OR (a.entity_type = 'title_transaction' AND a.entity_id IN (
                  SELECT id FROM title_transactions WHERE vehicle_id = $1 AND deleted_at IS NULL
                ))
            OR (a.entity_type = 'deal' AND a.entity_id IN (
                  SELECT id FROM deals WHERE vehicle_id = $1
                  UNION SELECT id FROM deals WHERE id = (SELECT deal_id FROM vehicles WHERE id = $1)
                )))
        ORDER BY a.created_at DESC`,
      [input.vehicleId],
    ),
  ]);

  // Deal-specific documents from another deal stay out. With no selected deal,
  // deal-only files are not treated as vehicle documents.
  const associatedDocuments = documents.filter((document) => {
    if (document.entity_type !== "deal") return true;
    return Boolean(selectedDeal && document.entity_id === selectedDeal.id);
  });

  const linkedCustomer = customerId && input.canViewCustomerInfo ? customer : null;
  const latestBmvTx =
    transactions.find((tx) => tx.submission_date || tx.bmv_location_id || tx.receipt_number || tx.destination_state) ??
    transactions[0] ??
    null;
  const latestSubmission = submissions[0] ?? null;
  const latestWorkflow = workflows[0] ?? null;
  const acquisitionTx =
    [...transactions]
      .reverse()
      .find(
        (tx) =>
          tx.transaction_type === "title_received" ||
          ["auction_dealer_acquisition", "dealer_to_dealer_transfer"].includes(String(tx.title_transaction_type ?? "")),
      ) ?? null;
  const deliveredTx =
    transactions.find((tx) => tx.transaction_type === "customer_title_transfer") ??
    transactions.find((tx) => tx.transaction_type === "title_sent" && tx.new_holder === "Customer") ??
    null;
  const dealerId = acquisitionTx?.dealer_id ?? transactions.find((tx) => tx.dealer_id)?.dealer_id ?? null;
  const dealerRows = dealerId
    ? await query<DealerJacketRow>(
        `SELECT id, name, license_number AS dealer_number, fi_number, vendor_number,
                address, city, state, zip, phone, email
           FROM public.dealers
          WHERE id = $1 AND deleted_at IS NULL
          LIMIT 1`,
        [dealerId],
      )
    : [];
  const dealerRow = dealerRows[0] ?? null;
  const dealer: DealJacketData["dealer"] = dealerRow
    ? {
        id: dealerRow.id,
        legal_name: dealerRow.name,
        dealer_number: dealerRow.dealer_number,
        fi_number: dealerRow.fi_number,
        vendor_number: dealerRow.vendor_number,
        street_address: dealerRow.address,
        city: dealerRow.city,
        state: dealerRow.state,
        zip: dealerRow.zip,
        phone: dealerRow.phone,
        email: dealerRow.email,
      }
    : null;
  const receiptConfirmed = vehicle.original_title_received === true;
  const buyerName = linkedCustomer
    ? clean(joinName(linkedCustomer.first_name, linkedCustomer.last_name))
    : "";
  const buyerAddress = linkedCustomer
    ? clean(linkedCustomer.address_line1 || linkedCustomer.mailing_address_line1)
    : "";
  const buyerCity = linkedCustomer ? clean(linkedCustomer.city || linkedCustomer.mailing_city) : "";
  const buyerState = linkedCustomer ? clean(linkedCustomer.state || linkedCustomer.mailing_state) : "";
  const buyerZip = linkedCustomer ? clean(linkedCustomer.zip || linkedCustomer.mailing_zip) : "";

  const fields: Record<string, string> = {
    dealNumber: clean(selectedDeal?.deal_number || vehicle.deal_number),
    stockNumber: "",
    dealershipLocation: clean(selectedDeal?.dealership_location || vehicle.dealership_location_name || vehicle.dealership_location),
    datePurchased: dateText(acquisitionTx?.transaction_date),
    dateSold: dateText(selectedDeal?.deal_date),
    salesperson: clean(selectedDeal?.created_by_name || vehicle.assigned_employee_name),
    dealType: selectedDeal
      ? clean(latestBmvTx?.title_transaction_type ? TITLE_TRANSACTION_CATEGORIES.label(latestBmvTx.title_transaction_type) : "")
      : "",
    year: clean(vehicle.year),
    make: clean(vehicle.make),
    model: clean([vehicle.model, vehicle.trim].filter(Boolean).join(" ")),
    vin: clean(vehicle.vin),
    color: clean(vehicle.exterior_color),
    odometer: "",
    modelNumber: "",
    motorNumber: "",
    keyNumberFob: "",
    titleNumber: clean(vehicle.title_number),
    licenseNumber: "",
    purchasedFromTradeIn: clean(dealer?.legal_name || acquisitionTx?.party_name || acquisitionTx?.received_from || acquisitionTx?.given_by),
    sellerAddress: clean(dealer?.street_address),
    sellerCity: clean(dealer?.city),
    sellerState: clean(dealer?.state),
    sellerZip: clean(dealer?.zip),
    acquisitionDate: dateText(acquisitionTx?.transaction_date),
    vehicleLocation: clean(vehicle.vehicle_location),
    buyerFullName: clean(buyerName),
    buyerAddress,
    buyerCity,
    buyerState,
    buyerZip,
    residencePhone: clean(linkedCustomer?.phone),
    businessMobilePhone: "",
    buyerEmail: clean(linkedCustomer?.email),
    coBuyer: "",
    coBuyerPhone: "",
    county: "",
    dateOfBirth: "",
    invoiceNumber: "",
    internalRoNumber: "",
    salePrice: "",
    tradeAllowance: "",
    downPayment: "",
    amountFinanced: "",
    taxCollected: "",
    titleFee: "",
    otherFees: "",
    paymentMethod: "",
    receiptReferenceNumber: "",
    stateSubmitted: clean(
      latestBmvTx?.destination_state ||
        latestWorkflow?.state_code ||
        vehicle.title_state ||
        "",
    ),
    submissionDate: dateText(latestBmvTx?.submission_date || latestSubmission?.submission_date || latestWorkflow?.submission_date),
    submittedBy: clean(latestSubmission?.submitted_by_name || latestBmvTx?.created_by_name),
    submissionMethod: "",
    bmvClerkReceiptNumber: clean(
      latestSubmission?.receipt_number ||
        latestBmvTx?.receipt_number ||
        latestWorkflow?.receipt_number ||
        "",
    ),
    receiptDate: dateText(latestBmvTx?.receipt_date),
    expectedReturn: "",
    titleReceived: receiptConfirmed
      ? `Yes${vehicle.original_title_receipt_date ? ` - ${dateText(vehicle.original_title_receipt_date)}` : ""}`
      : "No",
    deliveredMailed: deliveredTx
      ? `Yes - ${dateText(deliveredTx.transaction_date)}`
      : vehicle.title_status === "with_customer"
        ? "Yes"
        : "",
    mailTrackingNumber: clean(
      vehicle.tracking_number || latestBmvTx?.tracking_number || latestWorkflow?.tracking_number,
    ),
  };

  const review: Record<string, boolean> = {
    titleWorkCompleted:
      ["completed", "filed_stored"].includes(String(vehicle.processing_status ?? "")) ||
      Boolean(vehicle.filed_at),
    titleDeliveredToCustomer:
      vehicle.title_status === "with_customer" ||
      transactions.some((tx) => tx.transaction_type === "customer_title_transfer"),
    finalDealFileReviewed: false,
  };

  const checklist = checklistForDocuments(associatedDocuments, receiptConfirmed);
  const notesParts = [
    selectedDeal?.notes ? `Deal: ${multiLineText(selectedDeal.notes)}` : null,
    vehicle.notes ? `Vehicle: ${multiLineText(vehicle.notes)}` : null,
    vehicle.title_notes ? `Title: ${multiLineText(vehicle.title_notes)}` : null,
    exceptions.length > 0
      ? `Open exceptions: ${exceptions
          .map((exception) => `${exception.exception_type.replace(/_/g, " ")} - ${multiLineText(exception.description, 220)}`)
          .join("; ")}`
      : null,
    vehicle.follow_up_date || vehicle.follow_up_notes || vehicle.next_required_action
      ? `Follow-up: ${[
          vehicle.follow_up_date ? dateText(vehicle.follow_up_date) : null,
          vehicle.follow_up_notes ? multiLineText(vehicle.follow_up_notes) : null,
          vehicle.next_required_action ? multiLineText(vehicle.next_required_action) : null,
        ]
          .filter(Boolean)
          .join(" - ")}`
      : null,
  ].filter(Boolean) as string[];

  const data: DealJacketData = {
    vehicleId: vehicle.id,
    dealId: selectedDeal?.id ?? null,
    dealNumber: selectedDeal?.deal_number ?? vehicle.deal_number ?? null,
    vehicleLabel: clean(`${vehicle.year} ${vehicle.make} ${vehicle.model}${vehicle.trim ? ` ${vehicle.trim}` : ""}`),
    vin: vehicle.vin,
    dealer,
    fields,
    review,
    checklist,
    notes: multiLineText(notesParts.join("\n")),
    missingFields: missingFieldsFor(fields),
    buyerInfoRestricted: Boolean(customerId && !input.canViewCustomerInfo),
    generatedAt: new Date().toISOString(),
  };
  return { data, deals, selectedDeal };
}

export function applyDealJacketOverrides(data: DealJacketData, overrides: DealJacketOverrides | null | undefined): DealJacketData {
  if (!overrides || typeof overrides !== "object") return data;
  const fields = { ...data.fields };
  if (overrides.fields && typeof overrides.fields === "object") {
    for (const [key, value] of Object.entries(overrides.fields)) {
      if (FIELD_KEYS.has(key)) fields[key] = clean(value, 300);
    }
  }
  const review = { ...data.review };
  if (overrides.review && typeof overrides.review === "object") {
    for (const [key, value] of Object.entries(overrides.review)) {
      if (REVIEW_KEYS.has(key)) review[key] = value === true || value === "true" || value === "1" || value === "on";
    }
  }
  const checklist = data.checklist.map((item) => {
    if (!overrides.checklist || typeof overrides.checklist !== "object") return item;
    const next = overrides.checklist[item.key];
    if (typeof next !== "string" || !CHECKLIST_STATUSES.has(next as DealJacketChecklistStatus)) {
      if (next && typeof next === "object") {
        const status = (next as { status?: unknown }).status;
        if (typeof status === "string" && CHECKLIST_STATUSES.has(status as DealJacketChecklistStatus)) {
          return { ...item, status: status as DealJacketChecklistStatus };
        }
      }
      return item;
    }
    return { ...item, status: next as DealJacketChecklistStatus };
  });
  const notes = typeof overrides.notes === "string" ? multiLineText(overrides.notes) : data.notes;
  return {
    ...data,
    fields,
    review,
    checklist,
    notes,
    missingFields: missingFieldsFor(fields),
  };
}

function joinName(first: string | null, last: string | null): string {
  return [first, last].filter(Boolean).join(" ");
}

export function dealJacketFilename(data: DealJacketData): string {
  const key = data.dealNumber || data.vin || "Vehicle";
  const safe = String(key).replace(/[^a-z0-9._-]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "Vehicle";
  return `Deal_Jacket_${safe}.pdf`;
}
