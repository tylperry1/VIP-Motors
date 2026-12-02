/** Shared types for the vehicle registration history module. */

export type RegistrationSourceType = "government" | "licensed_third_party" | "nmvtis" | "manual";

export type RegistrationVerification = "verified" | "unverified" | "conflict";

export type RegistrationRecordStatus = "current" | "expired" | "unknown";

export type ProviderOutcome = "success" | "no_records" | "not_configured" | "error";

/** A record returned by a provider, before it is stored against a vehicle. */
export type CandidateEvent = {
  stateCode: string;
  registrationDate: string | null;
  expirationDate: string | null;
  plateNumber: string | null;
  plateType: string | null;
  plateYear: number | null;
  registrationType: string | null;
  recordStatus: RegistrationRecordStatus;
  sourceType: RegistrationSourceType;
  verificationStatus: RegistrationVerification;
  sourceReference: string | null;
  rawSummary: Record<string, unknown> | null;
};

export type ProviderLookupResult = {
  outcome: ProviderOutcome;
  message: string;
  events: CandidateEvent[];
  httpStatus?: number;
  durationMs?: number;
};

export type ProviderConfiguration = {
  configured: boolean;
  missingEnv: string[];
  /** Names of the environment variables the adapter reads. Never their values. */
  env: string[];
};

export type ProviderAdapter = {
  code: string;
  label: string;
  kind: "state" | "commercial" | "nmvtis";
  stateCode: string | null;
  env: string[];
  supportsPlateSearch: boolean;
  supportsHistory: boolean;
  /** True when this provider's records describe title history rather than registration. */
  titleHistory: boolean;
  describeConfiguration: () => ProviderConfiguration;
  lookup: (input: LookupInput) => Promise<ProviderLookupResult>;
};

export type LookupInput = {
  vin: string;
  plateNumber?: string | null;
  stateCode?: string | null;
};

export type ProviderStatus = {
  code: string;
  label: string;
  kind: "state" | "commercial" | "nmvtis";
  stateCode: string | null;
  enabled: boolean;
  configured: boolean;
  missingEnv: string[];
  supportsPlateSearch: boolean;
  supportsHistory: boolean;
  titleHistory: boolean;
  lastStatus: string;
  lastStatusMessage: string | null;
  lastCheckedAt: string | null;
};

export type RegistrationEvent = {
  id: string;
  vehicle_id: string;
  state_code: string;
  registration_date: string | null;
  expiration_date: string | null;
  plate_number: string | null;
  plate_type: string | null;
  plate_year: number | null;
  registration_type: string | null;
  record_status: RegistrationRecordStatus;
  source_type: RegistrationSourceType;
  provider_code: string;
  provider_label: string | null;
  verification_status: RegistrationVerification;
  verification_date: string | null;
  retrieved_at: string;
  source_reference: string | null;
  conflict_note: string | null;
  document_id: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

export type RegistrationConflict = {
  key: string;
  eventIds: string[];
  detail: string;
};

export type RegistrationLookupRecord = {
  id: string;
  vehicle_id: string | null;
  vin: string | null;
  plate_number: string | null;
  provider_code: string;
  outcome: ProviderOutcome;
  http_status: number | null;
  duration_ms: number | null;
  message: string | null;
  records_found: number;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_at: string;
};

export type RegistrationPayload = {
  events: RegistrationEvent[];
  latest: RegistrationEvent | null;
  conflicts: RegistrationConflict[];
  providers: ProviderStatus[];
  lookups: RegistrationLookupRecord[];
};
