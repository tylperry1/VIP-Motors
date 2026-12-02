"use client";

import { useEffect, useState } from "react";
import { SearchIcon, XIcon } from "@/components/Icons";
import { US_STATES } from "@/lib/constants";
import { DOCUMENT_TYPES, RESOURCE_CATEGORIES, type ResourceFiltersState } from "./types";

export function ResourceFilters({
  value,
  onChange,
  showStatus,
  resultCount,
}: {
  value: ResourceFiltersState;
  onChange: (patch: Partial<ResourceFiltersState>) => void;
  showStatus: boolean;
  resultCount: number;
}) {
  const [term, setTerm] = useState(value.q);

  useEffect(() => {
    setTerm(value.q);
  }, [value.q]);

  useEffect(() => {
    if (term === value.q) return;
    const id = window.setTimeout(() => onChange({ q: term }), 250);
    return () => window.clearTimeout(id);
  }, [term, value.q, onChange]);

  const hasFilters =
    Boolean(value.q) ||
    Boolean(value.category) ||
    Boolean(value.state) ||
    Boolean(value.documentType) ||
    Boolean(value.fillable) ||
    Boolean(value.status);

  return (
    <div className="card p-4 sm:p-5">
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          className="input pl-9 pr-9"
          placeholder="Search forms and procedures by title, filename or description…"
          aria-label="Search resources"
        />
        {term ? (
          <button
            type="button"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700"
            onClick={() => {
              setTerm("");
              onChange({ q: "" });
            }}
            aria-label="Clear search"
          >
            <XIcon className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className="sr-only">Filter by state</span>
          <select
            className="input"
            value={value.state}
            onChange={(event) => onChange({ state: event.target.value })}
          >
            <option value="">All states</option>
            <option value="IN">Indiana</option>
            <option value="OH">Ohio</option>
            <option value="KY">Kentucky</option>
            <option value="none">Unassigned state</option>
            {US_STATES.filter((state) => !["IN", "OH", "KY"].includes(state.code)).map((state) => (
              <option key={state.code} value={state.code}>
                {state.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="sr-only">Filter by category</span>
          <select
            className="input"
            value={value.category}
            onChange={(event) => onChange({ category: event.target.value })}
          >
            <option value="">All categories</option>
            {RESOURCE_CATEGORIES.map((category) => (
              <option key={category.value} value={category.value}>
                {category.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="sr-only">Filter by document type</span>
          <select
            className="input"
            value={value.documentType}
            onChange={(event) => onChange({ documentType: event.target.value })}
          >
            <option value="">All document types</option>
            {DOCUMENT_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="sr-only">Filter by fillable status</span>
          <select
            className="input"
            value={value.fillable}
            onChange={(event) => onChange({ fillable: event.target.value })}
          >
            <option value="">Fillable and non-fillable</option>
            <option value="fillable">Fillable only</option>
            <option value="blank">Non-fillable only</option>
          </select>
        </label>

        {showStatus ? (
          <label className="block">
            <span className="sr-only">Filter by status</span>
            <select
              className="input"
              value={value.status}
              onChange={(event) => onChange({ status: event.target.value })}
            >
              <option value="">Active resources</option>
              <option value="archived">Archived only</option>
              <option value="all">Active and archived</option>
            </select>
          </label>
        ) : null}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 text-xs text-slate-500">
        <span>
          {resultCount} {resultCount === 1 ? "resource" : "resources"}
          {hasFilters ? " match these filters" : ""}
        </span>
        {hasFilters ? (
          <button
            type="button"
            className="font-semibold text-brand-700 hover:underline"
            onClick={() => {
              setTerm("");
              onChange({ q: "", category: "", state: "", documentType: "", fillable: "", status: "" });
            }}
          >
            Clear filters
          </button>
        ) : null}
      </div>
    </div>
  );
}
