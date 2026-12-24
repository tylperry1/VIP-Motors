import { ATTACHMENT_CATEGORIES } from "./constants";

export type DocumentLike = {
  original_filename?: string | null;
  category?: string | null;
  document_type?: string | null;
};

export type DocumentFilterKey =
  | "all"
  | "original_title"
  | "bmv_forms"
  | "title_applications"
  | "reassignment_forms"
  | "receipts"
  | "supporting_documents"
  | "customer_documents"
  | "transaction_documents"
  | "deal_jackets"
  | "other";

export const DOCUMENT_FILTERS: Array<{ key: DocumentFilterKey; label: string }> = [
  { key: "all", label: "All Documents" },
  { key: "original_title", label: "Original Titles" },
  { key: "bmv_forms", label: "BMV Forms" },
  { key: "title_applications", label: "Title Applications" },
  { key: "reassignment_forms", label: "Reassignment Forms" },
  { key: "receipts", label: "Receipts" },
  { key: "supporting_documents", label: "Supporting Documents" },
  { key: "customer_documents", label: "Customer Documents" },
  { key: "transaction_documents", label: "Transaction Documents" },
  { key: "deal_jackets", label: "Deal Jackets" },
  { key: "other", label: "Other" },
];

const CATEGORY_ALIASES: Record<string, string> = {
  title: "original_title",
  title_document: "original_title",
  bmv_document: "bmv_application",
  bmv_form: "bmv_application",
  bmv_receipt: "submission_receipt",
  receipt: "submission_receipt",
  id: "customer_paperwork",
  customer_identification: "customer_paperwork",
  customer_agreement: "customer_paperwork",
  title_completion: "supporting_document",
  insurance: "supporting_document",
  vehicle_document: "supporting_document",
  deal_document: "dealer_paperwork",
  deal_jacket: "deal_jacket",
  purchase_agreement: "purchase_agreement",
  buyers_order: "buyers_order",
  buyers_guide: "buyers_guide",
  tax_document: "tax_document",
};

export function categoryValueOf(doc: DocumentLike): string {
  const raw = (doc.category || doc.document_type || "other").trim();
  return raw || "other";
}

export function categoryLabelOf(doc: DocumentLike): string {
  const value = categoryValueOf(doc);
  return ATTACHMENT_CATEGORIES.label(value) || value.replace(/_/g, " ");
}

export function isOriginalTitleDocument(doc: DocumentLike): boolean {
  return doc.category === "original_title" || doc.document_type === "original_title" || doc.category === "title" || doc.category === "title_document";
}

const TITLE_RELEVANT_CATEGORIES = new Set([
  "original_title",
  "title",
  "title_document",
  "reassignment_form",
  "title_assignment",
  "bmv_application",
  "bmv_document",
  "bmv_form",
  "bmv_receipt",
  "submission_receipt",
  "odometer_disclosure",
  "vin_inspection",
  "power_of_attorney",
  "lien_release",
  "bill_of_sale",
  "registration",
  "customer_paperwork",
  "customer_identification",
  "customer_agreement",
  "dealer_paperwork",
  "supporting_document",
  "supporting_correspondence",
  "title_completion",
  "insurance",
  "vehicle_document",
  "deal_document",
  "purchase_agreement",
  "buyers_order",
  "buyers_guide",
  "tax_document",
  "deal_jacket",
  "smart_form",
]);

/** Relevant shared vehicle documents for a title transaction. Unrelated files stay out until linked. */
export function isTitleRelevantDocument(doc: DocumentLike): boolean {
  const category = categoryValueOf(doc);
  const docType = (doc.document_type || "").trim();
  return isOriginalTitleDocument(doc) || TITLE_RELEVANT_CATEGORIES.has(category) || TITLE_RELEVANT_CATEGORIES.has(docType);
}

export function documentFilterKey(doc: DocumentLike & { entity_type?: string }): DocumentFilterKey {
  const category = categoryValueOf(doc);
  const docType = (doc.document_type || "").trim();
  const canonical = CATEGORY_ALIASES[category] || category;
  if (category === "deal_jacket" || docType === "deal_jacket") return "deal_jackets";
  if (canonical === "original_title" || isOriginalTitleDocument(doc)) return "original_title";
  if (["bmv_application", "bmv_form", "bmv_document", "smart_form"].includes(category) || canonical === "bmv_application") return "bmv_forms";
  if (category === "title_application" || canonical === "title_application") return "title_applications";
  if (category === "reassignment_form" || category === "title_assignment" || canonical === "reassignment_form") return "reassignment_forms";
  if (["submission_receipt", "bmv_receipt", "receipt"].includes(category) || canonical === "submission_receipt") return "receipts";
  if (["supporting_document", "supporting_correspondence", "title_completion", "insurance", "vehicle_document", "vin_inspection", "odometer_disclosure", "power_of_attorney", "lien_release", "bill_of_sale", "registration"].includes(category) || canonical === "supporting_document") return "supporting_documents";
  if (["customer_paperwork", "customer_identification", "customer_agreement", "id"].includes(category) || canonical === "customer_paperwork") return "customer_documents";
  if (doc.entity_type === "title_transaction" || ["deal_document", "dealer_paperwork"].includes(category)) return "transaction_documents";
  return "other";
}

export function matchesDocumentFilter(doc: DocumentLike & { entity_type?: string; title_transaction_id?: string | null }, filter: DocumentFilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "transaction_documents") {
    return doc.entity_type === "title_transaction" || Boolean(doc.title_transaction_id);
  }
  return documentFilterKey(doc) === filter;
}

/** Filename suggestion only. The user must confirm or change it before upload. */
export function suggestDocumentCategory(filename: string, context: "vehicle" | "title_transaction" | "bmv" = "vehicle"): string {
  const name = filename.toLowerCase();
  if (/original[_\s-]*title|title[_\s-]*front|title[_\s-]*back|certificate[_\s-]*of[_\s-]*title/.test(name)) return "original_title";
  if (/odometer/.test(name)) return "odometer_disclosure";
  if (/vin[_\s-]*inspect|inspection/.test(name)) return "vin_inspection";
  if (/power[_\s-]*of[_\s-]*attorney|\bpoa\b/.test(name)) return "power_of_attorney";
  if (/lien[_\s-]*release/.test(name)) return "lien_release";
  if (/reassign|assignment/.test(name)) return "reassignment_form";
  if (/bill[_\s-]*of[_\s-]*sale/.test(name)) return "bill_of_sale";
  if (/receipt/.test(name)) return "submission_receipt";
  if (/registration|registration[_\s-]*card/.test(name)) return "registration";
  if (/bmv|st[_\s-]*108|st[_\s-]*921|application/.test(name)) {
    return /application|st[_\s-]*108/.test(name) ? "bmv_application" : "bmv_form";
  }
  if (/license|identification|customer|id[_\s-]*card/.test(name)) return "customer_paperwork";
  if (/dealer|wholesale/.test(name)) return "dealer_paperwork";
  if (context === "title_transaction") return "supporting_document";
  if (context === "bmv") return "bmv_form";
  return "other";
}

export function safeCategoryValue(value: unknown): string {
  return typeof value === "string" && ATTACHMENT_CATEGORIES.values.includes(value) ? value : "other";
}
