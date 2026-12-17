"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon, PlusIcon, XIcon } from "./Icons";
import { LocationSelect, type LocationOption } from "./LocationSelect";
import type { Customer, DuplicateMatch } from "@/lib/customers";

export function CustomerPicker({
  value,
  initialLabel,
  onChange,
  placeholder = "Search customers…",
  allowCreate = true,
  locations,
}: {
  value: string;
  initialLabel?: string;
  onChange: (customer: Customer | null) => void;
  placeholder?: string;
  allowCreate?: boolean;
  locations?: LocationOption[];
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedLabel, setSelectedLabel] = useState(initialLabel ?? "");
  const [adding, setAdding] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newLocation, setNewLocation] = useState("");
  const [locationOptions, setLocationOptions] = useState<LocationOption[]>(locations ?? []);
  const [createError, setCreateError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [creating, setCreating] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedLabel(initialLabel ?? "");
  }, [initialLabel]);

  useEffect(() => {
    if (locations) setLocationOptions(locations);
  }, [locations]);

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/customers?search=${encodeURIComponent(query.trim())}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) {
          const data = (await response.json()) as { customers: Customer[] };
          setCustomers(data.customers ?? []);
        }
      } catch (error) {
        if ((error as Error).name !== "AbortError") setCustomers([]);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  async function ensureLocations() {
    if (locationOptions.length > 0 || locations) return;
    try {
      const response = await fetch("/api/locations", { cache: "no-store" });
      if (response.ok) {
        const data = (await response.json()) as { locations?: LocationOption[] };
        setLocationOptions(data.locations ?? []);
      }
    } catch {
      // Location is optional for quick customer creation.
    }
  }

  function choose(customer: Customer) {
    setSelectedLabel(customer.name || `${customer.first_name} ${customer.last_name}`.trim());
    onChange(customer);
    setOpen(false);
    setQuery("");
    setAdding(false);
  }

  function clear() {
    setSelectedLabel("");
    onChange(null);
  }

  function startAdding() {
    const clean = query.trim();
    if (clean && !firstName && !lastName) {
      const parts = clean.split(/\s+/);
      setFirstName(parts[0] ?? "");
      setLastName(parts.slice(1).join(" "));
    }
    setAdding(true);
    setCreateError(null);
    setDuplicates([]);
    void ensureLocations();
  }

  async function useExistingContact(match: DuplicateMatch) {
    if (!match.contact_id) return;
    setCreating(true);
    setCreateError(null);
    try {
      const response = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ existing_contact_id: match.contact_id }),
      });
      const data = (await response.json().catch(() => ({}))) as { customer?: Customer; error?: string };
      if (!response.ok || !data.customer) {
        setCreateError(data.error ?? "Unable to use the existing contact.");
        return;
      }
      choose(data.customer);
      setAdding(false);
      setDuplicates([]);
    } catch {
      setCreateError("Network error. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  async function createCustomer(confirmDuplicate = false) {
    setCreating(true);
    setCreateError(null);
    try {
      const response = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: firstName,
          last_name: lastName,
          phone: newPhone,
          email: newEmail,
          dealership_location: newLocation || null,
          confirmDuplicate,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        customer?: Customer;
        duplicates?: DuplicateMatch[];
        error?: string;
        fields?: Record<string, string>;
      };
      if (response.status === 409) {
        setDuplicates(data.duplicates ?? []);
        setCreateError(data.error ?? "Possible duplicate customer. Confirm to save anyway.");
        return;
      }
      if (!response.ok || !data.customer) {
        setCreateError(
          data.fields?.first_name ??
            data.fields?.email ??
            data.fields?.phone ??
            data.fields?.dealership_location ??
            data.error ??
            "Unable to create the customer.",
        );
        return;
      }
      choose(data.customer);
      setAdding(false);
      setFirstName("");
      setLastName("");
      setNewPhone("");
      setNewEmail("");
      setNewLocation("");
      setDuplicates([]);
    } catch {
      setCreateError("Network error. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="input flex items-center justify-between gap-2 !py-0 text-left"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={`truncate ${value && selectedLabel ? "" : "text-slate-400"}`}>
          {value && selectedLabel ? selectedLabel : placeholder}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {value ? (
            <span
              role="button"
              tabIndex={0}
              aria-label="Clear customer"
              onClick={(event) => {
                event.stopPropagation();
                clear();
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  clear();
                }
              }}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <XIcon className="h-3.5 w-3.5" />
            </span>
          ) : null}
          <ChevronDownIcon className="h-4 w-4 text-slate-400" />
        </span>
      </button>

      {open ? (
        <div className="absolute left-0 right-0 z-40 mt-1 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name, phone, email, VIN or deal…"
              className="input py-2"
            />
          </div>

          {allowCreate ? (
            <div className="border-b border-slate-100 p-2">
              {adding ? (
                <div className="space-y-2 rounded-lg bg-slate-50 p-2">
                  <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
                    <input
                      className="input py-2"
                      placeholder="First name"
                      value={firstName}
                      onChange={(event) => setFirstName(event.target.value)}
                      aria-label="New customer first name"
                    />
                    <input
                      className="input py-2"
                      placeholder="Last name"
                      value={lastName}
                      onChange={(event) => setLastName(event.target.value)}
                      aria-label="New customer last name"
                    />
                  </div>
                  <input
                    className="input py-2"
                    placeholder="Phone (optional)"
                    value={newPhone}
                    onChange={(event) => setNewPhone(event.target.value)}
                    aria-label="New customer phone"
                  />
                  <input
                    className="input py-2"
                    type="email"
                    placeholder="Email (optional)"
                    value={newEmail}
                    onChange={(event) => setNewEmail(event.target.value)}
                    aria-label="New customer email"
                  />
                  {locationOptions.length > 0 ? (
                    <LocationSelect
                      locations={locationOptions}
                      value={newLocation}
                      onChange={setNewLocation}
                      placeholder="Dealership location (optional)"
                      emptyLabel="No dealership location"
                    />
                  ) : null}
                  {duplicates.length > 0 ? (
                    <div role="alert" className="rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                      <p className="font-semibold">Possible existing contact — use it instead of creating a duplicate:</p>
                      {duplicates.map((match) => (
                        <div key={match.contact_id ?? match.id} className="mt-1">
                          <p>
                            {match.name} ({match.customer_number}) — {match.reasons.join(" and ")}
                            {match.roles.length > 0 ? ` · ${match.roles.join(" / ")}` : ""}
                          </p>
                          {match.contact_id ? (
                            <button
                              type="button"
                              className="btn-secondary mt-1 px-2 py-1 text-[11px]"
                              disabled={creating}
                              onClick={() => void useExistingContact(match)}
                            >
                              {match.customer_id ? "Use existing customer" : "Use contact + add Customer role"}
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {createError ? <p className="text-xs text-red-600">{createError}</p> : null}
                  <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
                    <button
                      type="button"
                      className="btn-primary w-full px-3 py-1.5 text-xs"
                      disabled={creating || !firstName.trim()}
                      onClick={() => void createCustomer(duplicates.length > 0)}
                    >
                      {creating ? "Saving…" : duplicates.length > 0 ? "Save anyway" : "Save customer"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary w-full px-3 py-1.5 text-xs"
                      onClick={() => {
                        setAdding(false);
                        setCreateError(null);
                        setDuplicates([]);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    The new customer is selected here without closing or resetting the current form.
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-medium text-brand-700 hover:bg-brand-50"
                  onClick={startAdding}
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  Add new customer
                </button>
              )}
            </div>
          ) : null}

          <div>
            {loading ? <p className="px-3 py-2 text-sm text-slate-400">Searching…</p> : null}
            {!loading && customers.length === 0 ? (
              <p className="px-3 py-2 text-sm text-slate-400">No customers found.</p>
            ) : (
              customers.map((customer) => (
                <button
                  key={customer.id}
                  type="button"
                  onClick={() => choose(customer)}
                  className={`block min-h-[44px] w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                    customer.id === value ? "bg-brand-50 font-semibold" : ""
                  }`}
                >
                  <span className="block truncate text-slate-800">{customer.name || customer.customer_number}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {[customer.customer_number, customer.phone, customer.email, customer.dealership_location]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
