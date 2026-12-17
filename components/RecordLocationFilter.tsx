"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DropdownMenu, DropdownTrigger } from "./Dropdown";
import { MapPinIcon } from "./Icons";
import type { DealershipLocation } from "@/lib/location-filter";

/**
 * Multi-select dealership location filter for a record list form.
 * Selection lives in component state and hidden inputs stay in the form DOM,
 * so closing the menu never drops the selected locations before Apply.
 */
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
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<string[]>(selected);
  const anchorRef = useRef<HTMLDivElement>(null);
  const selectedKey = selected.join("|");

  useEffect(() => {
    setChecked(selectedKey ? selectedKey.split("|") : []);
  }, [selectedKey]);

  const labels = checked
    .map((token) => (token === "unassigned" ? "Unassigned" : locations.find((location) => location.id === token)?.name))
    .filter(Boolean) as string[];
  const summary =
    labels.length === 0
      ? "All locations"
      : labels.length <= 2
        ? labels.join(", ")
        : `${labels[0]} + ${labels.length - 1} more`;

  function toggle(token: string, isChecked: boolean) {
    setChecked((current) =>
      isChecked ? [...current.filter((item) => item !== token), token] : current.filter((item) => item !== token),
    );
  }

  return (
    <div ref={anchorRef} className="relative min-w-0">
      <span className="label">Dealership location</span>
      <DropdownTrigger
        id={`${idPrefix}-summary`}
        display={
          <span className="flex min-w-0 items-center gap-1.5">
            <MapPinIcon className="h-4 w-4 shrink-0 text-slate-400" />
            <span className="truncate">{summary}</span>
          </span>
        }
        hasValue
        open={open}
        onToggle={() => setOpen((current) => !current)}
        ariaLabel={`Dealership location filter: ${summary}`}
        title={summary}
      />
      {checked.map((token) => (
        <input key={token} type="hidden" name="locations" value={token} />
      ))}
      <DropdownMenu
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        portal={false}
        minWidth={280}
        ariaLabel="Filter records by dealership location"
      >
        <div className="dropdown-list max-h-72">
          <p className="px-2.5 py-2 text-xs text-slate-500">
            Select one or more. Leave unchecked to use the global location.
          </p>
          <label className="dropdown-check-option">
            <input
              type="checkbox"
              value="unassigned"
              checked={checked.includes("unassigned")}
              onChange={(event) => toggle("unassigned", event.target.checked)}
              className="h-5 w-5 rounded border-slate-300"
            />
            <span className="min-w-0 truncate">Unassigned</span>
          </label>
          {locations.map((location) => (
            <label key={location.id} className="dropdown-check-option">
              <input
                type="checkbox"
                value={location.id}
                checked={checked.includes(location.id)}
                onChange={(event) => toggle(location.id, event.target.checked)}
                className="h-5 w-5 rounded border-slate-300"
              />
              <span className="min-w-0 truncate">{location.name}</span>
            </label>
          ))}
          {clearHref ? (
            <Link
              href={clearHref}
              onClick={() => {
                setChecked([]);
                setOpen(false);
              }}
              className="mt-1 flex min-h-[44px] items-center justify-center rounded-md border border-slate-200 px-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"
            >
              Clear filters
            </Link>
          ) : null}
        </div>
      </DropdownMenu>
    </div>
  );
}
