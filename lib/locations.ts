import { query } from "./db";

export type DealershipLocation = {
  id: string;
  location_name: string;
  active: boolean;
  created_at: string;
  updated_at: string;
};

export async function listLocations(): Promise<DealershipLocation[]> {
  return query<DealershipLocation>(
    "SELECT id, location_name, active, created_at, updated_at FROM locations ORDER BY created_at ASC, location_name ASC",
  );
}

export async function getLocation(id: string): Promise<DealershipLocation | null> {
  const rows = await query<DealershipLocation>(
    "SELECT id, location_name, active, created_at, updated_at FROM locations WHERE id = $1 LIMIT 1",
    [id],
  );
  return rows[0] ?? null;
}

export function validateLocationName(value: unknown): string | null {
  if (typeof value !== "string") return "Location name is required.";
  const name = value.trim();
  if (!name) return "Location name is required.";
  if (name.length > 80) return "Location name must be 80 characters or fewer.";
  return null;
}
