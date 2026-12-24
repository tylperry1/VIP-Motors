export type CustodyLocationType = "dealership" | "bmv" | "person";

export type CustodyDetails = {
  office?: string | null;
  state?: string | null;
  address?: string | null;
  reference?: string | null;
  name?: string | null;
  phone?: string | null;
  company?: string | null;
  notes?: string | null;
  contact_id?: string | null;
  contact_source?: string | null;
  employee_id?: string | null;
  dealer_id?: string | null;
};

export type CustodyPerson = {
  id: string;
  rawId: string;
  type: "employee" | "contact" | "dealer";
  name: string;
  phone: string | null;
  company: string | null;
};

export type CustodyDealershipOption = {
  id: string;
  name: string;
  label: string;
  active: boolean;
};

export type CustodyBmvOfficeOption = {
  id: string;
  name: string;
  state: string | null;
  address: string | null;
  phone: string | null;
};

export type CustodyRegisteredLocationOption = {
  id: string;
  name: string;
  active: boolean;
};

export type TitleCustodyOptions = {
  dealerships: CustodyDealershipOption[];
  bmvOffices: CustodyBmvOfficeOption[];
  custodyLocations: CustodyRegisteredLocationOption[];
  people: CustodyPerson[];
  states: string[];
  canAddDealership: boolean;
  canEdit: boolean;
};

/** True when a stored location is blank or an old placeholder, not a real place. */
export function isMissingCustodyLocation(name: string | null | undefined): boolean {
  const value = (name ?? "").trim();
  if (!value) return true;
  return /^(unknown|unknown location|unknown\s*\/\s*needs verification|needs verification)$/i.test(value);
}

/**
 * Display alias for the existing central location rows. Existing records keep
 * their stored names, so no duplicate location rows are created.
 */
export function custodyLocationLabel(name: string | null | undefined): string {
  const value = (name ?? "").trim();
  if (!value) return "Unknown / Needs Verification";
  const lower = value.toLowerCase();
  if (lower === "vip motors oh" || lower === "vip motors ohio") return "VIP Motors OHIO";
  if (lower === "vip cincy" || lower === "vip motors cincy") return "VIP Motors Cincy";
  return value;
}

export function custodyLocationTypeLabel(type: string | null | undefined): string {
  if (type === "dealership") return "Dealership";
  if (type === "bmv") return "BMV";
  if (type === "person") return "Person";
  return "Location";
}

export function formatCustodyLocation(
  name: string | null | undefined,
  type?: string | null,
  details?: Record<string, unknown> | null,
): string {
  if (isMissingCustodyLocation(name)) return "Unknown / Needs Verification";
  const label = custodyLocationLabel(name);
  const data = (details ?? {}) as Record<string, unknown>;
  if (type === "bmv") {
    const state = typeof data.state === "string" ? data.state.trim() : "";
    return state && !label.includes(`(${state})`) ? `${label} (${state})` : label;
  }
  if (type === "dealership") {
    const office = typeof data.office === "string" ? data.office.trim() : "";
    return office ? `${label} · ${office}` : label;
  }
  return label;
}

export function formatCustodyDetails(details?: Record<string, unknown> | null): string {
  const data = (details ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["storage_description", "office", "state", "address", "reference", "phone", "company", "notes"]) {
    const value = typeof data[key] === "string" ? (data[key] as string).trim() : "";
    if (value) parts.push(key === "reference" ? `Ref ${value}` : value);
  }
  return parts.join(" · ");
}

export function custodyDetailString(details: Record<string, unknown> | null | undefined, key: string): string {
  if (!details) return "";
  const value = details[key];
  return typeof value === "string" ? value : "";
}
