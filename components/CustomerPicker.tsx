"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DropdownMenu, DropdownTrigger, useDropdownKeyboard } from "./Dropdown";
import { PlusIcon } from "./Icons";
import { LocationSelect, type LocationOption } from "./LocationSelect";
import type { Customer, DuplicateMatch } from "@/lib/customers";

export function CustomerPicker({
  id,
  value,
  initialLabel,
  onChange,
  placeholder = "Search customers…",
  allowCreate = true,
  locations,
}: {
  id?: string;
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
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedLabel(initialLabel ?? "");
  }, [initialLabel]);

  useEffect(() => {
    if (locations) setLocationOptions(locations);
  }, [locations]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setAdding(false);
      setCreateError(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/customers?status=all&search=${encodeURIComponent(query.trim())}`, {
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

  const { activeIndex, setActiveIndex, handleKeyDown } = useDropdownKeyboard({
    count: customers.length,
    onSelect: (index) => {
      const customer = customers[index];
      if (customer) choose(customer);
    },
    onClose: () => setOpen(false),
  });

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
    <div ref={anchorRef} className="relative min-w-0">
      <DropdownTrigger
        id={id}
        display={value && selectedLabel ? selectedLabel : placeholder}
        hasValue={Boolean(value)}
        open={open}
        onToggle={() => setOpen((current) => !current)}
        onClear={clear}
        clearLabel="Clear customer"
        title={value && selectedLabel ? selectedLabel : undefined}
      />
      <DropdownMenu
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        minWidth={300}
        maxWidth={560}
        ariaLabel="Customer search results"
      >
        <div className="dropdown-search-wrap">
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search by name, phone, email, VIN or deal…"
            className="dropdown-search"
            aria-label="Search customers"
          />
        </div>
        <div className="dropdown-list" role="listbox" aria-label="Customers">
          {allowCreate ? (
            <div className="border-b border-slate-100 p-2 pb-3">
              {adding ? (
                <div className="space-y-2 rounded-lg bg-slate-50 p-2">
                  <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
                    <input
                      className="input"
                      placeholder="First name"
                      value={firstName}
                      onChange={(event) => setFirstName(event.target.value)}
                      aria-label="New customer first name"
                    />
                    <input
                      className="input"
                      placeholder="Last name"
                      value={lastName}
                      onChange={(event) => setLastName(event.target.value)}
                      aria-label="New customer last name"
                    />
                  </div>
                  <input
                    className="input"
                    placeholder="Phone (optional)"
                    value={newPhone}
                    onChange={(event) => setNewPhone(event.target.value)}
                    aria-label="New customer phone"
                  />
                  <input
                    className="input"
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
                            {match.archived_at ? " · inactive" : ""}
                          </p>
                          <div className="mt-1 flex flex-wrap gap-2">
                            {match.contact_id ? (
                              <button
                                type="button"
                                className="btn-secondary btn-sm"
                                disabled={creating}
                                onClick={() => void useExistingContact(match)}
                              >
                                {match.customer_id ? "Use existing customer" : "Use contact + add Customer role"}
                              </button>
                            ) : null}
                            {match.customer_id ? (
                              <Link href={`/customers/${match.customer_id}`} className="btn-tertiary btn-sm">
                                Open customer record
                              </Link>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {createError ? <p className="text-xs text-red-600">{createError}</p> : null}
                  <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
                    <button
                      type="button"
                      className="btn-primary btn-sm w-full"
                      disabled={creating || !firstName.trim()}
                      onClick={() => void createCustomer(duplicates.length > 0)}
                    >
                      {creating ? "Saving…" : duplicates.length > 0 ? "Save anyway" : "Save customer"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-sm w-full"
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
                  className="btn-tertiary btn-sm w-full"
                  onClick={startAdding}
                >
                  <PlusIcon />
                  Add new customer
                </button>
              )}
            </div>
          ) : null}

          {loading ? <p className="dropdown-empty">Searching…</p> : null}
          {!loading && customers.length === 0 ? <p className="dropdown-empty">No customers found.</p> : null}
          {!loading
            ? customers.map((customer, index) => (
                <button
                  key={customer.id}
                  type="button"
                  role="option"
                  aria-selected={customer.id === value}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(customer)}
                  className={`dropdown-option ${customer.id === value ? "is-selected" : ""} ${
                    activeIndex === index ? "is-active" : ""
                  }`}
                >
                  <span className="dropdown-option-title">{customer.name || customer.customer_number}</span>
                  <span className="dropdown-option-subtitle">
                    {[
                      customer.customer_number,
                      customer.archived_at ? "Archived" : null,
                      customer.phone,
                      customer.email,
                      customer.dealership_location,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              ))
            : null}
        </div>
      </DropdownMenu>
    </div>
  );
}
