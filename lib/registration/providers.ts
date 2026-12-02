import { STATE_CODES } from "../constants";
import type {
  CandidateEvent,
  LookupInput,
  ProviderAdapter,
  ProviderConfiguration,
  ProviderLookupResult,
  RegistrationRecordStatus,
  RegistrationSourceType,
  RegistrationVerification,
} from "./types";

/**
 * Provider adapters.
 *
 * Every adapter reads its endpoint and credentials from the environment. No
 * endpoint path is hardcoded: the base URL must be the exact URL documented in
 * the dealership's provider agreement or dealer-service instructions, so the
 * app never guesses at an official API surface.
 *
 * Expected payload (documented contract for whoever lands the credentials):
 *
 *   GET <BASE_URL>?vin=<VIN>[&plate=<PLATE>][&state=<ST>]
 *   Authorization: Bearer <API_KEY>
 *   -> 200 { "records": [ { "state": "IN", "registration_date": "2024-03-01",
 *            "expiration_date": "2025-02-28", "plate_number": "ABC123",
 *            "plate_type": "PC", "plate_year": 2024,
 *            "registration_type": "Passenger", "status": "current" } ] }
 *
 * A single object, a `vehicles` array and a bare array are also accepted. Every
 * field is mapped defensively: a missing field stays null, and no value is ever
 * invented. Until a provider answers, the platform reports it as unconfigured.
 */

const TIMEOUT_MS = 12_000;

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

function configurationFor(names: string[]): ProviderConfiguration {
  const missing = names.filter((name) => !env(name));
  return { configured: missing.length === 0, missingEnv: missing, env: names };
}

function pickString(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function pickRecord(source: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const value = source[key];
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function normalizeDate(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) && !Number.isNaN(Date.parse(`${trimmed}T00:00:00Z`))) {
    return trimmed;
  }
  // Accept MM/DD/YYYY, a common BMV export format.
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
  if (match) {
    const [, month, day, year] = match;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  return null;
}

function deriveStatus(expirationDate: string | null, reported: string | null): RegistrationRecordStatus {
  if (reported === "current" || reported === "expired" || reported === "unknown") return reported;
  if (!expirationDate) return "unknown";
  const today = new Date().toISOString().slice(0, 10);
  return expirationDate >= today ? "current" : "expired";
}

function extractRows(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object");
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    for (const key of ["records", "vehicles", "results", "data"]) {
      const value = record[key];
      if (Array.isArray(value)) {
        return value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object");
      }
    }
    if (record.vin || record.registration_date || record.plate_number || record.plate) return [record];
  }
  return [];
}

function toCandidate(
  row: Record<string, unknown>,
  fallbackState: string,
  sourceType: RegistrationSourceType,
  verification: RegistrationVerification,
  sourceReference: string,
): CandidateEvent | null {
  const nested = pickRecord(row, "registration") ?? pickRecord(row, "vehicle") ?? row;
  const rawState = pickString(nested, ["state", "state_code", "registration_state", "jurisdiction"]);
  const stateCode = (rawState ?? fallbackState ?? "").toUpperCase().slice(0, 2);
  if (!stateCode || !STATE_CODES.includes(stateCode as (typeof STATE_CODES)[number])) return null;

  const registrationDate = normalizeDate(
    pickString(nested, ["registration_date", "transaction_date", "registered_on", "date", "issue_date"]),
  );
  const expirationDate = normalizeDate(
    pickString(nested, ["expiration_date", "expiration", "plate_expiration", "expires_on", "expiry"]),
  );
  const plateNumber = pickString(nested, ["plate_number", "plate", "current_plate", "license_plate"]);
  const registrationType = pickString(nested, ["registration_type", "type", "plate_type_description"]);

  // A row with neither a date nor a plate carries no verifiable registration information.
  if (!registrationDate && !expirationDate && !plateNumber && !registrationType) return null;

  const yearRaw = pickString(nested, ["plate_year", "year"]);
  const plateYear = yearRaw && /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : null;

  return {
    stateCode,
    registrationDate,
    expirationDate,
    plateNumber,
    plateType: pickString(nested, ["plate_type", "plate_class"]),
    plateYear,
    registrationType,
    recordStatus: deriveStatus(expirationDate, pickString(nested, ["status", "record_status"])),
    sourceType,
    verificationStatus: verification,
    sourceReference,
    rawSummary: nested,
  };
}

async function requestProvider(
  definition: { label: string; stateCode: string | null; env: string[] },
  input: LookupInput,
  options: { urlEnv: string; keyEnv: string; sourceType: RegistrationSourceType; extraHeaders?: Record<string, string> },
): Promise<ProviderLookupResult> {
  const config = configurationFor(definition.env);
  if (!config.configured) {
    return {
      outcome: "not_configured",
      message: `Not configured. Missing: ${config.missingEnv.join(", ")}.`,
      events: [],
    };
  }

  const baseUrl = env(options.urlEnv)!;
  const apiKey = env(options.keyEnv)!;
  const url = new URL(baseUrl);
  url.searchParams.set("vin", input.vin);
  if (input.plateNumber) url.searchParams.set("plate", input.plateNumber);
  if (input.stateCode) url.searchParams.set("state", input.stateCode);

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...options.extraHeaders,
      },
      signal: controller.signal,
      cache: "no-store",
    });
    const durationMs = Date.now() - started;

    if (response.status === 404) {
      return { outcome: "no_records", message: "No registration record returned for this VIN.", events: [], httpStatus: 404, durationMs };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        outcome: "error",
        message: `The provider rejected the dealer credentials (HTTP ${response.status}). Check the provider agreement and key.`,
        events: [],
        httpStatus: response.status,
        durationMs,
      };
    }
    if (!response.ok) {
      return {
        outcome: "error",
        message: `Provider returned HTTP ${response.status}.`,
        events: [],
        httpStatus: response.status,
        durationMs,
      };
    }

    const payload = (await response.json().catch(() => null)) as unknown;
    if (!payload) {
      return { outcome: "error", message: "Provider returned a response that was not valid JSON.", events: [], httpStatus: response.status, durationMs };
    }

    const rows = extractRows(payload);
    const events = rows
      .map((row) =>
        toCandidate(row, input.stateCode ?? definition.stateCode ?? "", options.sourceType, "verified", definition.label),
      )
      .filter((event): event is CandidateEvent => event !== null);

    if (events.length === 0) {
      return { outcome: "no_records", message: "Provider responded but returned no usable registration fields.", events: [], httpStatus: response.status, durationMs };
    }

    return {
      outcome: "success",
      message: `${events.length} record${events.length === 1 ? "" : "s"} returned.`,
      events,
      httpStatus: response.status,
      durationMs,
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      outcome: "error",
      message: aborted ? `Provider did not respond within ${TIMEOUT_MS / 1000} seconds.` : "Could not reach the provider.",
      events: [],
      durationMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

function makeAdapter(definition: {
  code: string;
  label: string;
  kind: "state" | "commercial" | "nmvtis";
  stateCode: string | null;
  env: string[];
  supportsPlateSearch: boolean;
  supportsHistory: boolean;
  sourceType: RegistrationSourceType;
  extraHeaders?: () => Record<string, string>;
}): ProviderAdapter {
  const adapter: ProviderAdapter = {
    code: definition.code,
    label: definition.label,
    kind: definition.kind,
    stateCode: definition.stateCode,
    env: definition.env,
    supportsPlateSearch: definition.supportsPlateSearch,
    supportsHistory: definition.supportsHistory,
    titleHistory: definition.kind === "nmvtis",
    describeConfiguration: () => configurationFor(definition.env),
    lookup: (input) =>
      requestProvider(
        { label: definition.label, stateCode: definition.stateCode, env: definition.env },
        input,
        {
          urlEnv: definition.env[0],
          keyEnv: definition.env[definition.env.length - 1],
          sourceType: definition.sourceType,
          extraHeaders: definition.extraHeaders?.(),
        },
      ),
  };
  return adapter;
}

export const providers: ProviderAdapter[] = [
  makeAdapter({
    code: "in_bmv_dealer",
    label: "Indiana BMV dealer services",
    kind: "state",
    stateCode: "IN",
    env: ["IN_BMV_API_URL", "IN_BMV_DEALER_ID", "IN_BMV_API_KEY"],
    supportsPlateSearch: true,
    supportsHistory: true,
    sourceType: "government",
    extraHeaders: () => ({ "X-Dealer-Id": env("IN_BMV_DEALER_ID") ?? "" }),
  }),
  makeAdapter({
    code: "oh_bmv",
    label: "Ohio BMV",
    kind: "state",
    stateCode: "OH",
    env: ["OH_BMV_API_URL", "OH_BMV_API_KEY"],
    supportsPlateSearch: false,
    supportsHistory: false,
    sourceType: "government",
  }),
  makeAdapter({
    code: "ky_tc",
    label: "Kentucky Transportation Cabinet",
    kind: "state",
    stateCode: "KY",
    env: ["KY_TC_API_URL", "KY_TC_API_KEY"],
    supportsPlateSearch: false,
    supportsHistory: false,
    sourceType: "government",
  }),
  makeAdapter({
    code: "nmvtis",
    label: "NMVTIS provider (title history)",
    kind: "nmvtis",
    stateCode: null,
    env: ["NMVTIS_API_URL", "NMVTIS_API_KEY", "NMVTIS_PROVIDER_NAME"],
    supportsPlateSearch: false,
    supportsHistory: true,
    sourceType: "nmvtis",
    extraHeaders: () => ({ "X-Provider": env("NMVTIS_PROVIDER_NAME") ?? "" }),
  }),
  makeAdapter({
    code: "commercial_history",
    label: "Commercial vehicle history provider",
    kind: "commercial",
    stateCode: null,
    env: ["VEHICLE_HISTORY_API_URL", "VEHICLE_HISTORY_API_KEY", "VEHICLE_HISTORY_PROVIDER_NAME"],
    supportsPlateSearch: true,
    supportsHistory: true,
    sourceType: "licensed_third_party",
    extraHeaders: () => ({ "X-Provider": env("VEHICLE_HISTORY_PROVIDER_NAME") ?? "" }),
  }),
];

export function getProvider(code: string): ProviderAdapter | undefined {
  return providers.find((provider) => provider.code === code);
}

/** Providers that could answer a lookup for a state, most relevant first. */
export function providersForState(stateCode: string | null): ProviderAdapter[] {
  const state = (stateCode ?? "").toUpperCase();
  return [...providers].sort((a, b) => {
    const score = (provider: ProviderAdapter) => {
      if (provider.stateCode && provider.stateCode === state) return 0;
      if (provider.kind === "state") return 1;
      if (provider.kind === "commercial") return 2;
      return 3;
    };
    return score(a) - score(b);
  });
}
