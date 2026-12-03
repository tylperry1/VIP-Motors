"use client";

import { useEffect, useRef, useState } from "react";
import { PlusIcon, SearchIcon, XIcon } from "./Icons";
import { US_STATES } from "@/lib/constants";
import type { Customer } from "@/lib/customers";

type Props = {
  value: string;
  onChange: (customerId: string, customer: Customer | null) => void;
  label?: string;
  required?: boolean;
  error?: string;
  helpText?: string;
};

type Draft = {
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  state: string;
};

const EMPTY_DRAFT: Draft = { first_name: "", last_name: "", phone: "", email: "", state: "" };

export function CustomerPicker({
  value,
  onChange,
  label = "Customer",
  required = false,
  error,
  helpText,
}: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<Customer[]>([]);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [createError, setCreateError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<Customer[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDocumentClick(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocumentClick);
    return () => document.removeEventListener("mousedown", onDocumentClick);
  }, []);

  useEffect(() => {
    if (!value) {
      setSelected(null);
      return;
    }
    if (selected?.id === value) return;
    let cancelled = false;
    fetch(`/api/customers/${value}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { customer?: Customer } | null) => {
        if (!cancelled && payload?.customer) setSelected(payload.customer);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [value, selected?.id]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/customers?search=${encodeURIComponent(search)}&pageSize=12`, {
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => ({}))) as { customers?: Customer[] };
        setOptions(payload.customers ?? []);
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [open, search]);

  function choose(customer: Customer) {
    setSelected(customer);
    onChange(customer.id, customer);
    setOpen(false);
    setShowCreate(false);
    setCreateError(null);
    setDuplicates([]);
  }

  function clear() {
    setSelected(null);
    onChange("", null);
    setSearch("");
  }

  async function createCustomer(confirmDuplicate = false) {
    setCreating(true);
    setCreateError(null);
    try {
      const response = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, confirmDuplicate }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        customer?: Customer;
        error?: string;
        duplicate?: boolean;
        duplicates?: Customer[];
        fields?: Record<string, string>;
      };
      if (response.status === 409 && payload.duplicates) {
        setDuplicates(payload.duplicates);
        setCreateError(payload.error ?? "A matching customer already exists.");
        return;
      }
      if (!response.ok || !payload.customer) {
        setCreateError(
          payload.fields ? Object.values(payload.fields)[0] : payload.error ?? "Unable to create the customer.",
        );
        return;
      }
      choose(payload.customer);
      setDraft(EMPTY_DRAFT);
      setDuplicates([]);
    } catch {
      setCreateError("Network error. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <label className="label">
        {label} {required ? <span className="text-red-500">*</span> : <span className="text-slate-400">(optional)</span>}
      </label>

      {selected ? (
        <div className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${error ? "border-red-300" : "border-slate-300"} bg-white`}>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">
              {selected.first_name} {selected.last_name}
            </p>
            <p className="truncate text-xs text-slate-500">
              {selected.customer_number}
              {selected.phone ? ` · ${selected.phone}` : ""}
              {selected.email ? ` · ${selected.email}` : ""}
            </p>
          </div>
          <button type="button" className="icon-button h-7 w-7" onClick={clear} aria-label="Clear customer">
            <XIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={`input flex items-center justify-between text-left ${error ? "input-error" : ""}`}
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
        >
          <span className="text-slate-500">Search by name, phone or email…</span>
          <SearchIcon className="h-4 w-4 text-slate-400" />
        </button>
      )}
      {error ? <p className="field-error">{error}</p> : null}
      {helpText ? <p className="mt-1 text-xs text-slate-500">{helpText}</p> : null}

      {open ? (
        <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              autoFocus
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Type a name, phone or email"
              className="input"
            />
          </div>
          <ul className="max-h-64 overflow-y-auto">
            {loading ? <li className="px-3 py-3 text-sm text-slate-500">Searching…</li> : null}
            {!loading && options.length === 0 ? (
              <li className="px-3 py-3 text-sm text-slate-500">No customers match. Add a new customer below.</li>
            ) : null}
            {options.map((customer) => (
              <li key={customer.id}>
                <button
                  type="button"
                  onClick={() => choose(customer)}
                  className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left hover:bg-slate-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900">
                      {customer.first_name} {customer.last_name}
                    </span>
                    <span className="block truncate text-xs text-slate-500">
                      {customer.customer_number}
                      {customer.phone ? ` · ${customer.phone}` : ""}
                      {customer.email ? ` · ${customer.email}` : ""}
                    </span>
                  </span>
                  {customer.needs_review ? (
                    <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      Review
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>

          <div className="border-t border-slate-100 p-2">
            {!showCreate ? (
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"
                onClick={() => setShowCreate(true)}
              >
                <PlusIcon className="h-4 w-4" />
                Add new customer
              </button>
            ) : (
              <div className="space-y-2 p-1">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="input"
                    placeholder="First name *"
                    value={draft.first_name}
                    onChange={(event) => setDraft({ ...draft, first_name: event.target.value })}
                  />
                  <input
                    className="input"
                    placeholder="Last name"
                    value={draft.last_name}
                    onChange={(event) => setDraft({ ...draft, last_name: event.target.value })}
                  />
                  <input
                    className="input"
                    type="tel"
                    placeholder="Phone"
                    value={draft.phone}
                    onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
                  />
                  <input
                    className="input"
                    type="email"
                    placeholder="Email"
                    value={draft.email}
                    onChange={(event) => setDraft({ ...draft, email: event.target.value })}
                  />
                  <select
                    className="input"
                    value={draft.state}
                    onChange={(event) => setDraft({ ...draft, state: event.target.value })}
                  >
                    <option value="">State</option>
                    {US_STATES.map((state) => (
                      <option key={state.code} value={state.code}>
                        {state.code}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-primary justify-center"
                    onClick={() => createCustomer(false)}
                    disabled={creating || !draft.first_name.trim()}
                  >
                    {creating ? "Saving…" : "Save customer"}
                  </button>
                </div>
                {createError ? <p className="text-xs font-medium text-red-600">{createError}</p> : null}
                {duplicates.length > 0 ? (
                  <div className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-2">
                    <p className="text-xs font-semibold text-amber-900">Possible existing customer</p>
                    {duplicates.map((customer) => (
                      <button
                        key={customer.id}
                        type="button"
                        className="block w-full rounded bg-white px-2 py-1.5 text-left text-xs hover:bg-amber-100"
                        onClick={() => choose(customer)}
                      >
                        <span className="font-semibold">
                          {customer.first_name} {customer.last_name}
                        </span>
                        <span className="block text-slate-500">
                          {customer.customer_number}
                          {customer.phone ? ` · ${customer.phone}` : ""}
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      className="text-xs font-semibold text-amber-900 underline"
                      onClick={() => createCustomer(true)}
                      disabled={creating}
                    >
                      None of these — create a separate customer
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
