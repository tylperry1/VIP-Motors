/** Client-safe deal jacket metadata shared by the preview UI and PDF renderer. */
export type DealJacketFieldDef = { key: string; label: string };
export type DealJacketSectionDef = { key: string; title: string; fields: DealJacketFieldDef[] };

export const DEAL_JACKET_SECTIONS: DealJacketSectionDef[] = [
  {
    key: "transaction",
    title: "Transaction Identification",
    fields: [
      { key: "dealNumber", label: "Deal No." },
      { key: "stockNumber", label: "Stock No." },
      { key: "dealershipLocation", label: "Dealership / Location" },
      { key: "datePurchased", label: "Date Purchased" },
      { key: "dateSold", label: "Date Sold" },
      { key: "salesperson", label: "Salesperson" },
      { key: "dealType", label: "Deal Type" },
    ],
  },
  {
    key: "vehicle",
    title: "Vehicle & Acquisition",
    fields: [
      { key: "year", label: "Year" },
      { key: "make", label: "Make" },
      { key: "model", label: "Model" },
      { key: "vin", label: "VIN" },
      { key: "color", label: "Color" },
      { key: "odometer", label: "Odometer" },
      { key: "modelNumber", label: "Model No." },
      { key: "motorNumber", label: "Motor No." },
      { key: "keyNumberFob", label: "Key No. / FOB" },
      { key: "titleNumber", label: "Title No." },
      { key: "licenseNumber", label: "License No." },
      { key: "purchasedFromTradeIn", label: "Purchased From / Trade-In" },
      { key: "sellerAddress", label: "Seller Address" },
      { key: "sellerCity", label: "City" },
      { key: "sellerState", label: "State" },
      { key: "sellerZip", label: "ZIP" },
      { key: "acquisitionDate", label: "Acquisition Date" },
      { key: "vehicleLocation", label: "Vehicle Location" },
    ],
  },
  {
    key: "buyer",
    title: "Buyer Information",
    fields: [
      { key: "buyerFullName", label: "Sold To / Buyer Full Name" },
      { key: "buyerAddress", label: "Address" },
      { key: "buyerCity", label: "City" },
      { key: "buyerState", label: "State" },
      { key: "buyerZip", label: "ZIP" },
      { key: "residencePhone", label: "Phone (Residence)" },
      { key: "businessMobilePhone", label: "Phone (Business/Mobile)" },
      { key: "buyerEmail", label: "Email" },
      { key: "coBuyer", label: "Co-Buyer" },
      { key: "coBuyerPhone", label: "Co-Buyer Phone" },
      { key: "county", label: "County" },
      { key: "dateOfBirth", label: "Date of Birth (if required)" },
    ],
  },
  {
    key: "sale",
    title: "Sale & Payment Details",
    fields: [
      { key: "invoiceNumber", label: "Invoice No." },
      { key: "internalRoNumber", label: "Internal R.O. No." },
      { key: "salePrice", label: "Sale Price" },
      { key: "tradeAllowance", label: "Trade Allowance" },
      { key: "downPayment", label: "Down Payment" },
      { key: "amountFinanced", label: "Amount Financed" },
      { key: "taxCollected", label: "Tax Collected" },
      { key: "titleFee", label: "Title Fee" },
      { key: "otherFees", label: "Other Fees" },
      { key: "paymentMethod", label: "Payment Method" },
      { key: "receiptReferenceNumber", label: "Receipt / Ref. No." },
    ],
  },
  {
    key: "titleProcessing",
    title: "Title Processing & Final File Review",
    fields: [
      { key: "stateSubmitted", label: "State Submitted" },
      { key: "submissionDate", label: "Submission Date" },
      { key: "submittedBy", label: "Submitted By" },
      { key: "submissionMethod", label: "Submission Method" },
      { key: "bmvClerkReceiptNumber", label: "BMV / Clerk Receipt No." },
      { key: "receiptDate", label: "Receipt Date" },
      { key: "expectedReturn", label: "Expected Return" },
      { key: "titleReceived", label: "Title Received" },
      { key: "deliveredMailed", label: "Delivered / Mailed" },
      { key: "mailTrackingNumber", label: "Mail / Tracking No." },
    ],
  },
];

export const DEAL_JACKET_REVIEW_ITEMS = [
  { key: "titleWorkCompleted", label: "Title work completed" },
  { key: "titleDeliveredToCustomer", label: "Title delivered to customer" },
  { key: "finalDealFileReviewed", label: "Final deal file reviewed" },
] as const;

export type DealJacketChecklistStatus = "present" | "missing" | "not_applicable" | "needs_review";

export type DealJacketChecklistDef = {
  key: string;
  label: string;
  categories: string[];
};

export const DEAL_JACKET_CHECKLIST_DEFS: DealJacketChecklistDef[] = [
  { key: "purchase_agreement", label: "Purchase agreement / bill of sale", categories: ["bill_of_sale", "purchase_agreement", "purchase_documents"] },
  { key: "original_title", label: "Original title / certificate of origin", categories: ["original_title", "title", "title_document"] },
  { key: "title_assignment", label: "Title assignment / reassignment", categories: ["reassignment_form", "title_assignment"] },
  { key: "odometer_disclosure", label: "Odometer disclosure / certification", categories: ["odometer_disclosure"] },
  { key: "buyers_guide", label: "Buyer's Guide (used vehicle)", categories: ["buyers_guide"] },
  { key: "buyers_order", label: "Buyer's order / contract signed", categories: ["buyers_order", "customer_agreement"] },
  { key: "buyer_identification", label: "Buyer identification", categories: ["customer_identification", "id"] },
  { key: "proof_of_insurance", label: "Proof of insurance", categories: ["insurance"] },
  { key: "power_of_attorney", label: "Power of attorney", categories: ["power_of_attorney"] },
  { key: "state_tax_forms", label: "State tax forms / tax receipt", categories: ["tax_document"] },
  { key: "temporary_tag", label: "Temporary tag / registration", categories: ["temp_tag", "registration"] },
  { key: "lien_release", label: "Lien release / payoff", categories: ["lien_release"] },
];

export type DealJacketChecklistItem = {
  key: string;
  label: string;
  status: DealJacketChecklistStatus;
  detail: string;
  documents: Array<{ id: string; original_filename: string }>;
};

export type DealJacketDealer = {
  id: string;
  legal_name: string;
  dealer_number: string | null;
  fi_number: string | null;
  vendor_number: string | null;
  street_address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
};

export type DealJacketData = {
  vehicleId: string;
  dealId: string | null;
  dealNumber: string | null;
  vehicleLabel: string;
  vin: string;
  dealer: DealJacketDealer | null;
  fields: Record<string, string>;
  review: Record<string, boolean>;
  checklist: DealJacketChecklistItem[];
  notes: string;
  missingFields: Array<{ section: string; key: string; label: string }>;
  buyerInfoRestricted: boolean;
  generatedAt: string;
};

export type DealJacketDeal = {
  id: string;
  deal_number: string;
  customer_id: string | null;
  customer_name: string | null;
  vehicle_id: string | null;
  dealership_location: string | null;
  deal_date: string | null;
  notes: string | null;
  created_by_name: string | null;
  created_at: string;
};

export type DealJacketPermissions = {
  canViewCustomerInfo: boolean;
  canSave: boolean;
};

export const DEAL_JACKET_STATUS_LABELS: Record<DealJacketChecklistStatus, string> = {
  present: "Present",
  missing: "Missing",
  not_applicable: "Not applicable",
  needs_review: "Needs review",
};
