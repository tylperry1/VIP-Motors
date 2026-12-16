"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon, PlusIcon, XIcon } from "./Icons";
import type { Customer } from "@/lib/customers";

export function CustomerPicker({
  value,
  initialLabel,
  onChange,
  placeholder = "Search customers…",
  allowCreate = true,
}: {
  value: string;
  initialLabel?: string;
  onChange: (customer: Customer | null) => void;
  placeholder?: string;
  allowCreate?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedLabel, setSelectedLabel] = useState(initialLabel ?? "");
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedLabel(initialLabel ?? "");
  }, [initialLabel]);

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

  function choose(customer: Customer) {
    setSelectedLabel(customer.name || `${customer.first_name} ${customer.last_name}`.trim());
    onChange(customer);
    setOpen(false);
    setQuery("");
  }

  function clear() {
    setSelectedLabel("");
    onChange(null);
  }

  async function createCustomer() {
    setCreating(true);
    setCreateError(null);
    try {
      const response = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName, phone: newPhone }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        customer?: Customer;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.customer) {
        setCreateError(data.fields?.name ?? data.error ?? "Unable to create the customer.");
        return;
      }
      choose(data.customer);
      setAdding(false);
      setNewName("");
      setNewPhone("");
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
        className="input flex items-center justify-between gap-2 text-left"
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
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <XIcon className="h-3.5 w-3.5" />
            </span>
          ) : null}
          <ChevronDownIcon className="h-4 w-4 text-slate-400" />
        </span>
      </button>

      {open ? (
        <div className="absolute left-0 right-0 z-40 mt-1 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name, phone or email…"
              className="input py-2"
            />
          </div>

          {allowCreate ? (
            <div className="border-b border-slate-100 p-2">
              {adding ? (
                <div className="space-y-2 rounded-lg bg-slate-50 p-2">
                  <input
                    className="input py-2"
                    placeholder="Customer name"
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                  />
                  <input
                    className="input py-2"
                    placeholder="Phone (optional)"
                    value={newPhone}
                    onChange={(event) => setNewPhone(event.target.value)}
                  />
                  {createError ? <p className="text-xs text-red-600">{createError}</p> : null}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn-primary px-3 py-1.5 text-xs"
                      disabled={creating || !newName.trim()}
                      onClick={createCustomer}
                    >
                      {creating ? "Saving…" : "Save customer"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary px-3 py-1.5 text-xs"
                      onClick={() => setAdding(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm font-medium text-brand-700 hover:bg-brand-50"
                  onClick={() => {
                    setAdding(true);
                    setNewName(query.trim());
                    setCreateError(null);
                  }}
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  Add new customer
                </button>
              )}
            </div>
          ) : null}

          <div className="max-h-60 overflow-y-auto">
            {loading ? <p className="px-3 py-2 text-sm text-slate-400">Searching…</p> : null}
            {!loading && customers.length === 0 ? (
              <p className="px-3 py-2 text-sm text-slate-400">No customers found.</p>
            ) : (
              customers.map((customer) => (
                <button
                  key={customer.id}
                  type="button"
                  onClick={() => choose(customer)}
                  className={`block w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                    customer.id === value ? "bg-brand-50 font-semibold" : ""
                  }`}
                >
                  <span className="block truncate text-slate-800">{customer.name || customer.customer_number}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {[customer.customer_number, customer.phone, customer.email].filter(Boolean).join(" · ")}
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
