"use client";

import { useState } from "react";
import { BmvLocationSelect } from "./BmvLocationSelect";
import type { BmvLocation } from "@/lib/bmv-locations";

/** Searchable BMV office filter that submits through a normal GET form. */
export function BmvLocationFilter({
  id,
  name,
  defaultValue = "",
  locations,
  placeholder = "All BMV locations",
  emptyLabel = "All BMV locations",
}: {
  id: string;
  name: string;
  defaultValue?: string;
  locations: BmvLocation[];
  placeholder?: string;
  emptyLabel?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  return (
    <>
      <BmvLocationSelect
        id={id}
        value={value}
        onChange={setValue}
        locations={locations}
        placeholder={placeholder}
        emptyLabel={emptyLabel}
        allowClear
      />
      <input type="hidden" name={name} value={value} />
    </>
  );
}
