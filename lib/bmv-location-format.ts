export type BmvLocationLike = {
  name: string;
  city?: string | null;
  state?: string | null;
  street_address?: string | null;
  zip?: string | null;
  phone?: string | null;
};

export function bmvLocationLabel(location: Pick<BmvLocationLike, "name" | "city" | "state">): string {
  const place = [location.city, location.state].filter(Boolean).join(", ");
  return place ? `${location.name} — ${place}` : location.name;
}

export function bmvLocationAddressLine(
  location: Pick<BmvLocationLike, "street_address" | "city" | "state" | "zip">,
): string {
  const cityState = [location.city, location.state].filter(Boolean).join(", ");
  return [location.street_address, [cityState, location.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}

export type BmvSnapshotFields = {
  bmv_location_name?: string | null;
  bmv_location_city?: string | null;
  bmv_location_state?: string | null;
  bmv_location_street_address?: string | null;
  bmv_location_zip?: string | null;
  bmv_location_phone?: string | null;
};

export function bmvSnapshotToLocation(fields: BmvSnapshotFields): BmvLocationLike | null {
  if (!fields.bmv_location_name) return null;
  return {
    name: fields.bmv_location_name,
    city: fields.bmv_location_city ?? null,
    state: fields.bmv_location_state ?? null,
    street_address: fields.bmv_location_street_address ?? null,
    zip: fields.bmv_location_zip ?? null,
    phone: fields.bmv_location_phone ?? null,
  };
}
