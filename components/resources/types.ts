export type ResourceCategory = "indiana" | "ohio" | "kentucky" | "cvr" | "review";

export type ResourceRecord = {
  id: string;
  title: string;
  description: string | null;
  original_filename: string;
  source_path: string;
  storage_path: string | null;
  mime_type: string;
  file_size: number;
  category: ResourceCategory;
  state_code: string | null;
  document_type: string;
  is_fillable: boolean;
  status: "active" | "archived";
  review_status: "verified" | "needs_review";
  provenance_note: string | null;
  version: number;
  view_count?: number;
  download_count?: number;
  last_reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ResourceVersion = {
  id: string;
  resource_id: string;
  version: number;
  original_filename: string;
  mime_type: string;
  file_size: number;
  created_at: string;
  replaced_by_name?: string | null;
};

export type ResourceFiltersState = {
  q: string;
  category: string;
  state: string;
  documentType: string;
  fillable: string;
  status: string;
};

export const RESOURCE_CATEGORIES: { value: ResourceCategory; label: string; blurb: string }[] = [
  { value: "indiana", label: "Indiana BMV", blurb: "Title, tax, odometer and inspection forms used for Indiana deals." },
  { value: "ohio", label: "Ohio BMV", blurb: "Ohio title paperwork and odometer statements." },
  { value: "kentucky", label: "Kentucky Title Forms", blurb: "Kentucky title, registration and repossession affidavits." },
  { value: "cvr", label: "CVR Procedures", blurb: "PSB submission instructions, cover sheets and shipping guidance." },
  { value: "review", label: "Additional / Review", blurb: "Documents held back until their state or purpose is verified." },
];

export const DOCUMENT_TYPES: { value: string; label: string }[] = [
  { value: "bmv_form", label: "BMV form" },
  { value: "tax_form", label: "Tax form" },
  { value: "odometer_disclosure", label: "Odometer disclosure" },
  { value: "vin_inspection", label: "VIN inspection" },
  { value: "reassignment", label: "Reassignment" },
  { value: "repossession", label: "Repossession" },
  { value: "title_application", label: "Title application" },
  { value: "affidavit", label: "Affidavit" },
  { value: "disclosure", label: "Disclosure" },
  { value: "procedure", label: "Procedure" },
  { value: "presentation", label: "Presentation" },
  { value: "cover_sheet", label: "Cover sheet" },
  { value: "shipping", label: "Shipping" },
  { value: "other", label: "Other" },
];

export function categoryLabel(value: string): string {
  return RESOURCE_CATEGORIES.find((category) => category.value === value)?.label ?? value;
}

export function documentTypeLabel(value: string): string {
  return DOCUMENT_TYPES.find((type) => type.value === value)?.label ?? value;
}

const EXTENSION_LABELS: Record<string, string> = {
  pdf: "PDF",
  docx: "DOCX",
  doc: "DOC",
  pptx: "PPTX",
  ppt: "PPT",
  jpg: "JPG",
  jpeg: "JPG",
  png: "PNG",
};

export function fileTypeLabel(resource: Pick<ResourceRecord, "mime_type" | "original_filename">): string {
  const extension = resource.original_filename.split(".").pop()?.toLowerCase() ?? "";
  if (EXTENSION_LABELS[extension]) return EXTENSION_LABELS[extension];
  if (resource.mime_type === "application/pdf") return "PDF";
  if (resource.mime_type.startsWith("image/")) return resource.mime_type.replace("image/", "").toUpperCase();
  return "FILE";
}

export function isPreviewable(resource: Pick<ResourceRecord, "mime_type" | "original_filename">): boolean {
  return fileTypeLabel(resource) === "PDF" || resource.mime_type.startsWith("image/");
}

export function fillableLabel(resource: Pick<ResourceRecord, "is_fillable">): string {
  return resource.is_fillable ? "Fillable" : "Non-fillable";
}
