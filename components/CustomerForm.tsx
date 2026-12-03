"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertIcon } from "./Icons";
import { US_STATES } from "@/lib/constants";
import type { Customer } from "@/lib/customers";

type Props = {
  mode: "create" | "edit";
  customer?: Customer;
};

type Values = {
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  address_line1: string;
  city: string;
  state: string;
  zip: string;
  notes: string;
};

export function CustomerForm({ mode, customer }: Props) {
  const router = useRouter();
  const [values, setValues] = useState<Values>({
    first_name: customer?.first_name ?? "",
    last_name: customer?.last_name ?? "",
    phone: customer?.phone ?? "",
    email: customer?.email ?? "",
    address_line1: customer?.address_line1 ?? "",
    city: customer?.city ?? "",
    state: customer?.state ?? "",
    zip: customer?.zip ?? "",
    notes: customer?.notes ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [duplicates, setDuplicates] = useState<Customer[]>([]);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);

  function update(key: keyof Values, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setConfirmDuplicate(false);
    setDuplicates([]);
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setErrors({});

    try {
      const response = await fetch(
        mode === "create" ? "/api/customers" : `/api/customers/${customer?.id}`,
        {
          method: mode === "create" ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...values, confirmDuplicate }),
        },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        customer?: Customer;
        duplicate?: boolean;
        duplicates?: Customer[];
      };

      if (!response.ok) {
        setErrors(payload.fields ?? {});
        setFormError(payload.error ?? "Unable to save the customer.");
        if (payload.duplicates) setDuplicates(payload.duplicates);
        return;
      }

      router.push(`/customers/${payload.customer?.id ?? customer?.id ?? ""}`);
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const fieldError = (key: keyof Values) =>
    errors[key] ? <p className="field-error">{errors[key]}</p> : null;
  const inputClass = (key: keyof Values) => `input ${errors[key] ? "input-error" : ""}`;

  return (
    <form onSubmit={submit} noValidate className="mt-6">
      {formError ? (
        <div role="alert" className="mb-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      ) : null}

      {duplicates.length > 0 ? (
        <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Possible duplicate customer</p>
          <ul className="mt-2 space-y-1.5">
            {duplicates.map((entry) => (
              <li key={entry.id}>
                <Link href={`/customers/${entry.id}`} className="font-medium underline">
                  {entry.first_name} {entry.last_name} · {entry.customer_number}
                </Link>
                <span className="text-xs"> {entry.phone ?? entry.email ?? ""}</span>
              </li>
            ))}
          </ul>
          <label className="mt-3 flex items-start gap-2 font-medium">
            <input
              type="checkbox"
              checked={confirmDuplicate}
              onChange={(event) => setConfirmDuplicate(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-amber-400 text-brand-600 focus:ring-brand-500"
            />
            This is a separate customer — save a new record anyway.
          </label>
        </div>
      ) : null}

      <div className="card p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="first_name" className="label">
              First Name <span className="text-red-500">*</span>
            </label>
            <input
              id="first_name"
              className={inputClass("first_name")}
              value={values.first_name}
              onChange={(event) => update("first_name", event.target.value)}
            />
            {fieldError("first_name")}
          </div>
          <div>
            <label htmlFor="last_name" className="label">
              Last Name
            </label>
            <input
              id="last_name"
              className={inputClass("last_name")}
              value={values.last_name}
              onChange={(event) => update("last_name", event.target.value)}
            />
            {fieldError("last_name")}
          </div>
          <div>
            <label htmlFor="phone" className="label">
              Phone
            </label>
            <input
              id="phone"
              type="tel"
              className={inputClass("phone")}
              value={values.phone}
              onChange={(event) => update("phone", event.target.value)}
              placeholder="(317) 555-0134"
            />
            {fieldError("phone")}
          </div>
          <div>
            <label htmlFor="email" className="label">
              Email
            </label>
            <input
              id="email"
              type="email"
              className={inputClass("email")}
              value={values.email}
              onChange={(event) => update("email", event.target.value)}
            />
            {fieldError("email")}
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="address_line1" className="label">
              Address
            </label>
            <input
              id="address_line1"
              className={inputClass("address_line1")}
              value={values.address_line1}
              onChange={(event) => update("address_line1", event.target.value)}
            />
            {fieldError("address_line1")}
          </div>
          <div>
            <label htmlFor="city" className="label">
              City
            </label>
            <input
              id="city"
              className={inputClass("city")}
              value={values.city}
              onChange={(event) => update("city", event.target.value)}
            />
            {fieldError("city")}
          </div>
          <div>
            <label htmlFor="state" className="label">
              State
            </label>
            <select
              id="state"
              className={inputClass("state")}
              value={values.state}
              onChange={(event) => update("state", event.target.value)}
            >
              <option value="">Select State</option>
              {US_STATES.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.name}
                </option>
              ))}
            </select>
            {fieldError("state")}
          </div>
          <div>
            <label htmlFor="zip" className="label">
              ZIP
            </label>
            <input
              id="zip"
              className={inputClass("zip")}
              value={values.zip}
              onChange={(event) => update("zip", event.target.value)}
            />
            {fieldError("zip")}
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor="notes" className="label">
              Notes
            </label>
            <textarea
              id="notes"
              rows={4}
              className={inputClass("notes")}
              value={values.notes}
              onChange={(event) => update("notes", event.target.value)}
              placeholder="Customer preferences, contact notes or anything the team should know…"
            />
            {fieldError("notes")}
          </div>
        </div>
      </div>

      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button
          type="button"
          className="btn-secondary"
          onClick={() => router.push(customer ? `/customers/${customer.id}` : "/customers")}
          disabled={saving}
        >
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? "Saving…" : mode === "create" ? "Create Customer" : "Save Changes"}
        </button>
      </div>
    </form>
  );
}
