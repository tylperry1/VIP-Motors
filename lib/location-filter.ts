import { cookies } from "next/headers";
import { listLocations } from "./locations";
import { isUuid } from "./validation";
import { loadAccessContext, type AccessContext } from "./access";

export const LOCATION_FILTER_COOKIE = "vip_location_filter";

export type DealershipLocation = {
  id: string;
  name: string;
};

export type GlobalLocationSelection = {
  value: string;
  kind: "all" | "unassigned" | "location";
  locationId: string | null;
  label: string;
};

export type LocationScope =
  | { mode: "all" }
  | { mode: "none" }
  | { mode: "filter"; ids: string[]; includeUnassigned: boolean };

export type LocationFilterContext = {
  selection: GlobalLocationSelection;
  locations: DealershipLocation[];
  pageTokens: string[];
  scope: LocationScope;
  globalScope: LocationScope;
  label: string;
};

export async function listDealershipLocations(): Promise<DealershipLocation[]> {
  const locations = await listLocations();
  return locations
    .filter((location) => location.active && location.is_dealership)
    .map((location) => ({ id: location.id, name: location.name }));
}

export function parseGlobalLocationSelection(
  raw: string | null | undefined,
  locations: DealershipLocation[],
): GlobalLocationSelection {
  if (raw === "unassigned") {
    return { value: "unassigned", kind: "unassigned", locationId: null, label: "Unassigned" };
  }
  const found = raw ? locations.find((location) => location.id === raw) : undefined;
  if (found) {
    return { value: found.id, kind: "location", locationId: found.id, label: found.name };
  }
  return { value: "all", kind: "all", locationId: null, label: "All Locations" };
}

export async function readGlobalLocationSelection(
  locations?: DealershipLocation[],
): Promise<{ selection: GlobalLocationSelection; locations: DealershipLocation[] }> {
  const allLocations = locations ?? (await listDealershipLocations());
  const store = await cookies();
  const selection = parseGlobalLocationSelection(store.get(LOCATION_FILTER_COOKIE)?.value, allLocations);
  return { selection, locations: allLocations };
}

export function normalizePageLocationTokens(
  input: string | string[] | null | undefined,
  locations: DealershipLocation[],
): string[] {
  const raw = Array.isArray(input) ? input : input ? [input] : [];
  const validIds = new Set(locations.map((location) => location.id));
  const tokens: string[] = [];
  for (const part of raw) {
    for (const piece of part.split(",")) {
      const token = piece.trim();
      if (!token) continue;
      const valid = token === "unassigned" || (isUuid(token) && validIds.has(token));
      if (valid && !tokens.includes(token)) tokens.push(token);
    }
  }
  return tokens;
}

function scopeFromSelection(selection: GlobalLocationSelection): LocationScope {
  if (selection.kind === "all") return { mode: "all" };
  if (selection.kind === "unassigned") return { mode: "filter", ids: [], includeUnassigned: true };
  return { mode: "filter", ids: [selection.locationId as string], includeUnassigned: false };
}

function scopeFromTokens(tokens: string[]): LocationScope {
  if (tokens.length === 0) return { mode: "all" };
  return {
    mode: "filter",
    ids: tokens.filter((token) => token !== "unassigned"),
    includeUnassigned: tokens.includes("unassigned"),
  };
}

function intersectScopes(globalScope: LocationScope, pageScope: LocationScope): LocationScope {
  if (globalScope.mode === "all") return pageScope;
  if (pageScope.mode === "all") return globalScope;
  if (globalScope.mode === "none" || pageScope.mode === "none") return { mode: "none" };
  const ids = pageScope.ids.filter((id) => globalScope.ids.includes(id));
  const includeUnassigned = globalScope.includeUnassigned && pageScope.includeUnassigned;
  if (ids.length === 0 && !includeUnassigned) return { mode: "none" };
  return { mode: "filter", ids, includeUnassigned };
}

/**
 * Default dealership location for a new record, based on the global view filter.
 * The Unassigned view returns an empty default so the new record stays in that view.
 */
export function defaultRecordLocationName(
  selection: GlobalLocationSelection,
  locations: Array<{ name: string; active?: boolean; is_dealership?: boolean }>,
): string {
  if (selection.kind === "location") return selection.label;
  if (selection.kind === "unassigned") return "";
  return locations.find((location) => location.active !== false && location.is_dealership)?.name ?? "";
}

export function describeLocationScope(scope: LocationScope, locations: DealershipLocation[]): string {
  if (scope.mode === "all") return "All Locations";
  if (scope.mode === "none") return "No matching locations";
  const labels: string[] = [];
  for (const id of scope.ids) {
    const found = locations.find((location) => location.id === id);
    if (found) labels.push(found.name);
  }
  if (scope.includeUnassigned) labels.push("Unassigned");
  if (labels.length === 0) return "No matching locations";
  if (labels.length <= 2) return labels.join(" + ");
  return `${labels[0]} + ${labels.length - 1} more`;
}

/** The location scope a user is allowed to see, based on their database assignments. */
export function accessLocationScope(access: AccessContext): LocationScope {
  if (access.allLocations) return { mode: "all" };
  if (access.locationIds.length === 0) return { mode: "none" };
  return { mode: "filter", ids: [...access.locationIds], includeUnassigned: false };
}

export function intersectLocationScopes(a: LocationScope, b: LocationScope): LocationScope {
  return intersectScopes(a, b);
}

export async function resolveLocationFilter(
  pageInput?: string | string[] | null,
  access?: AccessContext,
): Promise<LocationFilterContext> {
  const { selection, locations } = await readGlobalLocationSelection();
  const pageTokens = normalizePageLocationTokens(pageInput, locations);
  const globalScope = scopeFromSelection(selection);
  let scope = intersectScopes(globalScope, scopeFromTokens(pageTokens));
  // The user's assigned dealership locations always cap what they can see.
  // The global selector can narrow the view but never widen it.
  let effectiveAccess = access;
  if (!effectiveAccess) {
    try {
      const { getCurrentUser } = await import("./auth");
      const user = await getCurrentUser();
      if (user) effectiveAccess = await loadAccessContext(user);
    } catch {
      effectiveAccess = undefined;
    }
  }
  if (effectiveAccess) {
    scope = intersectScopes(scope, accessLocationScope(effectiveAccess));
  }
  return {
    selection,
    locations,
    pageTokens,
    scope,
    globalScope,
    label: describeLocationScope(scope, locations),
  };
}

export function isAllLocationScope(scope: LocationScope): boolean {
  return scope.mode === "all";
}

export function locationScopeMatches(scope: LocationScope, locationId: string | null | undefined): boolean {
  if (scope.mode === "all") return true;
  if (scope.mode === "none") return false;
  if (!locationId) return scope.includeUnassigned;
  return scope.ids.includes(locationId);
}

type Clause = {
  sql: string;
  params: unknown[];
  nextIndex: number;
};

/** Builds a safe SQL predicate for a nullable location uuid column. */
export function locationScopeClause(column: string, scope: LocationScope, paramIndex: number): Clause {
  if (scope.mode === "all") return { sql: "TRUE", params: [], nextIndex: paramIndex };
  if (scope.mode === "none") return { sql: "FALSE", params: [], nextIndex: paramIndex };
  const parts: string[] = [];
  const params: unknown[] = [];
  let index = paramIndex;
  if (scope.ids.length > 0) {
    parts.push(`${column} = ANY($${index}::uuid[])`);
    params.push(scope.ids);
    index += 1;
  }
  if (scope.includeUnassigned) {
    parts.push(`${column} IS NULL`);
  }
  if (parts.length === 0) return { sql: "FALSE", params: [], nextIndex: paramIndex };
  return { sql: `(${parts.join(" OR ")})`, params, nextIndex: index };
}
