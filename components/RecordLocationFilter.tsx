import Link from "next/link";
import { ChevronDownIcon, MapPinIcon } from "./Icons";
import type { DealershipLocation } from "@/lib/location-filter";

/** Multi-select dealership location filter for a record list form. */
export function RecordLocationFilter({
  locations,
  selected,
  clearHref,
  idPrefix = "record-location",
}: {
  locations: DealershipLocation[];
  selected: string[];
  clearHref?: string;
  idPrefix?: string;
}) {
  const labels = selected
    .map((token) => (token === "unassigned" ? "Unassigned" : locations.find((location) => location.id === token)?.name))
    .filter(Boolean) as string[];
  const summary =
    labels.length === 0
      ? "All locations"
      : labels.length <= 2
        ? labels.join(", ")
        : `${labels[0]} + ${labels.length - 1} more`;

  return (
    <div>
      <span className="label">Dealership location</span>
      <details className="group relative">
        <summary
          id={`${idPrefix}-summary`}
          className="input flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 text-left [&::-webkit-details-marker]:hidden"
          aria-label={`Dealership location filter: ${summary}`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <MapPinIcon className="h-4 w-4 shrink-0 text-slate-400" />
            <span className="truncate">{summary}</span>
          </span>
          <ChevronDownIcon className="h-4 w-4 shrink-0 text-slate-400" />
        </summary>
        <div className="absolute left-0 right-0 z-40 mt-1 max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-xl sm:min-w-[240px]">
          <p className="px-2 py-1 text-xs text-slate-500">
            Select one or more. Leave unchecked to use the global location.
          </p>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-slate-700 hover:bg-slate-50">
            <input
              type="checkbox"
              name="locations"
              value="unassigned"
              defaultChecked={selected.includes("unassigned")}
              className="h-5 w-5 rounded border-slate-300"
            />
            Unassigned
          </label>
          {locations.map((location) => (
            <label
              key={location.id}
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-slate-700 hover:bg-slate-50"
            >
              <input
                type="checkbox"
                name="locations"
                value={location.id}
                defaultChecked={selected.includes(location.id)}
                className="h-5 w-5 rounded border-slate-300"
              />
              <span className="min-w-0 truncate">{location.name}</span>
            </label>
          ))}
          {clearHref ? (
            <Link
              href={clearHref}
              className="mt-1 flex min-h-[44px] items-center justify-center rounded-md border border-slate-200 px-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"
            >
              Clear filters
            </Link>
          ) : null}
        </div>
      </details>
    </div>
  );
}
