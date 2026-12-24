"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { FormActions, FormSection } from "./FormSection";
import { LocationSelect, type LocationOption } from "./LocationSelect";
import { US_STATES } from "@/lib/constants";
import type { Customer, DuplicateMatch } from "@/lib/customers";

type CustomerDraft = {
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  address_line1: string;
  city: string;
  state: string;
  zip: string;
  dealership_location: string;
  notes: string;
};

function draftFrom(customer?: Customer | null, defaultDealershipLocation = ""): CustomerDraft {
  return {
    first_name: customer?.first_name ?? "",
    last_name: customer?.last_name ?? "",
    phone: customer?.phone ?? "",
    email: customer?.email ?? "",
    address_line1: customer?.address_line1 ?? "",
    city: customer?.city ?? "",
    state: customer?.state ?? "",
    zip: customer?.zip ?? "",
    dealership_location: customer ? (customer.dealership_location ?? "") : defaultDealershipLocation,
    notes: customer?.notes ?? "",
  };
}

function DuplicateNotice({
  duplicates,
  onUseExisting,
  busy,
}: {
  duplicates: DuplicateMatch[];
  onUseExisting?: (match: DuplicateMatch) => void;
  busy?: boolean;
}) {
  if (duplicates.length === 0) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
    >
      <p className="flex items-start gap-2 font-semibold">
        <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
        Possible existing contact
      </p>
      <p className="mt-1 text-xs text-amber-800">
        A matching name, business name, phone number or email already exists on file. Use the existing contact instead
        of creating a duplicate:
      </p>
      <ul className="mt-2 space-y-1">
        {duplicates.map((match) => (
          <li key={match.contact_id ?? match.id} className="rounded border border-amber-200 bg-white/70 px-2.5 py-1.5 text-xs">
            {match.customer_id ? (
              <Link href={`/customers/${match.customer_id}`} className="font-semibold text-brand-700 underline">
                {match.name}
              </Link>
            ) : (
              <span className="font-semibold text-slate-800">{match.name}</span>
            )}{" "}
            <span className="text-slate-600">
              ({match.customer_number}) · {match.reasons.join(" and ")}
              {match.roles.length > 0 ? ` · ${match.roles.join(" / ")}` : ""}
              {match.archived_at ? " · inactive" : ""}
            </span>
            <span className="block text-slate-500">{[match.phone, match.email].filter(Boolean).join(" · ")}</span>
            {onUseExisting && match.contact_id ? (
              <button
                type="button"
                className="btn-secondary btn-sm mt-1.5"
                disabled={busy}
                onClick={() => onUseExisting(match)}
              >
                {match.customer_id ? "Use this existing customer" : "Use this contact and add Customer role"}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CustomerForm({
  mode,
  customer,
  locations,
  defaultDealershipLocation = "",
  onSaved,
  onCancel,
}: {
  mode: "create" | "edit";
  customer?: Customer;
  locations: LocationOption[];
  defaultDealershipLocation?: string;
  onSaved?: (customer: Customer) => void;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<CustomerDraft>(() => draftFrom(customer, defaultDealershipLocation));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [confirmNeeded, setConfirmNeeded] = useState(false);

  useEffect(() => {
    const phone = draft.phone.trim();
    const email = draft.email.trim();
    const firstName = draft.first_name.trim();
    const lastName = draft.last_name.trim();
    if (!phone && !email && !firstName && !lastName) {
      setDuplicates([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (phone) params.set("phone", phone);
        if (email) params.set("email", email);
        if (firstName) params.set("first_name", firstName);
        if (lastName) params.set("last_name", lastName);
        if (customer?.id) params.set("excludeId", customer.id);
        const response = await fetch(`/api/customers/check-duplicates?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) {
          const data = (await response.json()) as { duplicates?: DuplicateMatch[] };
          setDuplicates(data.duplicates ?? []);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          // Duplicate lookup is a helper; saving still validates on the server.
        }
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft.phone, draft.email, draft.first_name, draft.last_name, customer?.id]);

  function update<K extends keyof CustomerDraft>(key: K, value: CustomerDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setConfirmNeeded(false);
    setError(null);
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function useExistingContact(match: DuplicateMatch) {
    if (!match.contact_id) return;
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const response = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ existing_contact_id: match.contact_id }),
      });
      const data = (await response.json().catch(() => ({}))) as { customer?: Customer; error?: string };
      if (!response.ok || !data.customer) {
        setError(data.error ?? "Unable to use the existing contact.");
        return;
      }
      setSaved(true);
      if (onSaved) {
        onSaved(data.customer);
        return;
      }
      router.push(`/customers/${data.customer.id}`);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function save(confirmDuplicate = false) {
    setSaving(true);
    setError(null);
    setFieldErrors({});
    setSaved(false);
    try {
      const url = mode === "create" ? "/api/customers" : `/api/customers/${customer?.id}`;
      const response = await fetch(url, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, confirmDuplicate }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        customer?: Customer;
        duplicates?: DuplicateMatch[];
        error?: string;
        fields?: Record<string, string>;
      };
      if (response.status === 409) {
        setDuplicates(data.duplicates ?? []);
        setConfirmNeeded(true);
        setError(data.error ?? "Possible duplicate customer. Confirm to save anyway.");
        return;
      }
      if (!response.ok || !data.customer) {
        setError(data.error ?? "Unable to save the customer.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      setDuplicates(data.duplicates ?? []);
      setConfirmNeeded(false);
      setSaved(true);
      if (onSaved) {
        onSaved(data.customer);
        return;
      }
      if (mode === "create") {
        router.push(`/customers/${data.customer.id}`);
        router.refresh();
        return;
      }
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save(false);
      }}
      className="space-y-4"
      noValidate
    >
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      {saved ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4" /> Customer saved.
        </div>
      ) : null}

      {duplicates.length > 0 ? (
        <DuplicateNotice
          duplicates={duplicates}
          onUseExisting={mode === "create" ? (match) => void useExistingContact(match) : undefined}
          busy={saving}
        />
      ) : null}
      {confirmNeeded ? (
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
          <button type="button" className="btn-primary w-full" onClick={() => void save(true)} disabled={saving}>
            {saving ? "Saving…" : "Save anyway"}
          </button>
          <button
            type="button"
            className="btn-secondary w-full"
            onClick={() => setConfirmNeeded(false)}
            disabled={saving}
          >
            Go back and edit
          </button>
        </div>
      ) : null}

      <FormSection title="Customer Information">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="customer-first-name" className="label">
            First name
          </label>
          <input
            id="customer-first-name"
            className={`input ${fieldErrors.first_name ? "input-error" : ""}`}
            value={draft.first_name}
            onChange={(event) => update("first_name", event.target.value)}
            required
          />
          {fieldErrors.first_name ? <p className="field-error">{fieldErrors.first_name}</p> : null}
        </div>
        <div>
          <label htmlFor="customer-last-name" className="label">
            Last name
          </label>
          <input
            id="customer-last-name"
            className={`input ${fieldErrors.last_name ? "input-error" : ""}`}
            value={draft.last_name}
            onChange={(event) => update("last_name", event.target.value)}
          />
          {fieldErrors.last_name ? <p className="field-error">{fieldErrors.last_name}</p> : null}
        </div>
        <div>
          <label htmlFor="customer-phone" className="label">
            Phone number
          </label>
          <input
            id="customer-phone"
            className={`input ${fieldErrors.phone ? "input-error" : ""}`}
            value={draft.phone}
            onChange={(event) => update("phone", event.target.value)}
            placeholder="e.g. 317-555-0142"
          />
          {fieldErrors.phone ? <p className="field-error">{fieldErrors.phone}</p> : null}
        </div>
        <div>
          <label htmlFor="customer-email" className="label">
            Email
          </label>
          <input
            id="customer-email"
            type="email"
            className={`input ${fieldErrors.email ? "input-error" : ""}`}
            value={draft.email}
            onChange={(event) => update("email", event.target.value)}
          />
          {fieldErrors.email ? <p className="field-error">{fieldErrors.email}</p> : null}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="customer-address" className="label">
            Street address
          </label>
          <input
            id="customer-address"
            className={`input ${fieldErrors.address_line1 ? "input-error" : ""}`}
            value={draft.address_line1}
            onChange={(event) => update("address_line1", event.target.value)}
          />
          {fieldErrors.address_line1 ? <p className="field-error">{fieldErrors.address_line1}</p> : null}
        </div>
        <div>
          <label htmlFor="customer-city" className="label">
            City
          </label>
          <input
            id="customer-city"
            className="input"
            value={draft.city}
            onChange={(event) => update("city", event.target.value)}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2">
          <div>
            <label htmlFor="customer-state" className="label">
              State
            </label>
            <select
              id="customer-state"
              className={`input ${fieldErrors.state ? "input-error" : ""}`}
              value={draft.state}
              onChange={(event) => update("state", event.target.value)}
            >
              <option value="">—</option>
              {US_STATES.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.code}
                </option>
              ))}
            </select>
            {fieldErrors.state ? <p className="field-error">{fieldErrors.state}</p> : null}
          </div>
          <div>
            <label htmlFor="customer-zip" className="label">
              ZIP
            </label>
            <input
              id="customer-zip"
              className="input"
              value={draft.zip}
              onChange={(event) => update("zip", event.target.value)}
            />
          </div>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="customer-location" className="label">
            Dealership location
          </label>
          <LocationSelect
            id="customer-location"
            locations={locations}
            value={draft.dealership_location}
            onChange={(name) => update("dealership_location", name)}
            placeholder="Select dealership location…"
            emptyLabel="No dealership location"
          />
          {fieldErrors.dealership_location ? <p className="field-error">{fieldErrors.dealership_location}</p> : null}
          <p className="mt-1 text-xs text-slate-500">
            Options come from the central location directory. Administrators manage the list under Settings → Locations.
          </p>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="customer-notes" className="label">
            Notes
          </label>
          <textarea
            id="customer-notes"
            className={`input min-h-[90px] ${fieldErrors.notes ? "input-error" : ""}`}
            value={draft.notes}
            onChange={(event) => update("notes", event.target.value)}
            placeholder="Important customer information"
          />
          {fieldErrors.notes ? <p className="field-error">{fieldErrors.notes}</p> : null}
        </div>
      </div>
      </FormSection>

      <FormActions>
        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
          {saving ? "Saving…" : mode === "create" ? "Save Customer" : "Save Changes"}
        </button>
        {onCancel ? (
          <button type="button" className="btn-secondary w-full sm:w-auto" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
        ) : null}
      </FormActions>
    </form>
  );
}
