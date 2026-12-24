"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  type CustodyLocationType,
  type CustodyPerson,
  type TitleCustodyOptions,
} from "@/lib/title-custody";

type Props = {
  vehicleId: string;
  transactionId?: string | null;
  currentLocation?: string | null;
  currentCustodian?: string | null;
  currentLocationType?: string | null;
  canEdit?: boolean;
  onSaved?: () => void | Promise<void>;
};

const LOCATION_TYPES: Array<{ value: CustodyLocationType; label: string }> = [
  { value: "dealership", label: "Dealership" },
  { value: "bmv", label: "BMV" },
  { value: "person", label: "Person" },
];

function initialLocationType(type?: string | null): CustodyLocationType {
  return type === "bmv" || type === "person" ? type : "dealership";
}

function currentCustodianName(value?: string | null): string {
  const name = (value ?? "").trim();
  return name && name !== "—" && name !== "Unmapped" ? name : "";
}

export function TitleCustodyTransfer({
  vehicleId,
  transactionId = null,
  currentLocation,
  currentCustodian,
  currentLocationType,
  canEdit = false,
  onSaved,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<TitleCustodyOptions | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [locationType, setLocationType] = useState<CustodyLocationType>(initialLocationType(currentLocationType));
  const [dealershipId, setDealershipId] = useState("");
  const [dealershipOffice, setDealershipOffice] = useState("");
  const [addDealershipOpen, setAddDealershipOpen] = useState(false);
  const [newDealershipName, setNewDealershipName] = useState("");

  const [bmvOfficeId, setBmvOfficeId] = useState("");
  const [bmvOffice, setBmvOffice] = useState("");
  const [bmvState, setBmvState] = useState("");
  const [bmvAddress, setBmvAddress] = useState("");
  const [bmvReference, setBmvReference] = useState("");

  const [personId, setPersonId] = useState("");
  const [personName, setPersonName] = useState("");
  const [personPhone, setPersonPhone] = useState("");
  const [personCompany, setPersonCompany] = useState("");
  const [personNotes, setPersonNotes] = useState("");

  const [custodianChoice, setCustodianChoice] = useState("manual");
  const [custodianName, setCustodianName] = useState(currentCustodianName(currentCustodian));
  const [custodianPhone, setCustodianPhone] = useState("");
  const [custodianCompany, setCustodianCompany] = useState("");
  const [notes, setNotes] = useState("");

  async function loadOptions() {
    setLoadingOptions(true);
    setError(null);
    try {
      const response = await fetch("/api/title-custody/options", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as TitleCustodyOptions & { error?: string };
      if (!response.ok) {
        setError(data.error || "Unable to load custody options.");
        return;
      }
      setOptions(data);
    } catch {
      setError("Network error while loading custody options.");
    } finally {
      setLoadingOptions(false);
    }
  }

  async function toggleOpen() {
    const next = !open;
    setOpen(next);
    setError(null);
    setNotice(null);
    if (next) {
      setLocationType(initialLocationType(currentLocationType));
      setDealershipId("");
      setDealershipOffice("");
      setAddDealershipOpen(false);
      setNewDealershipName("");
      setBmvOfficeId("");
      setBmvOffice("");
      setBmvState("");
      setBmvAddress("");
      setBmvReference("");
      setPersonId("");
      setPersonName("");
      setPersonPhone("");
      setPersonCompany("");
      setPersonNotes("");
      setCustodianChoice("manual");
      setCustodianName(currentCustodianName(currentCustodian));
      setCustodianPhone("");
      setCustodianCompany("");
      setNotes("");
      if (!options) await loadOptions();
    }
  }

  function chooseBmvOffice(value: string) {
    setBmvOfficeId(value);
    const office = options?.bmvOffices.find((item) => item.id === value);
    if (office) {
      setBmvOffice(office.name);
      setBmvState(office.state ?? "");
      setBmvAddress(office.address ?? "");
    } else if (!value) {
      setBmvOffice("");
      setBmvState("");
      setBmvAddress("");
    }
  }

  function choosePerson(value: string) {
    setPersonId(value);
    const person = options?.people.find((item) => item.id === value);
    if (person) {
      setPersonName(person.name);
      setPersonPhone(person.phone ?? "");
      setPersonCompany(person.company ?? "");
    } else {
      setPersonName("");
      setPersonPhone("");
      setPersonCompany("");
    }
  }

  function chooseCustodian(value: string) {
    setCustodianChoice(value);
    if (value === "manual") {
      setCustodianName("");
      setCustodianPhone("");
      setCustodianCompany("");
      return;
    }
    const person = options?.people.find((item) => item.id === value);
    if (person) {
      setCustodianName(person.name);
      setCustodianPhone(person.phone ?? "");
      setCustodianCompany(person.company ?? "");
    }
  }

  async function addDealership() {
    const name = newDealershipName.trim();
    if (!name) {
      setError("Enter a dealership location name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, active: true, is_dealership: true }),
      });
      const data = (await response.json().catch(() => ({}))) as { location?: { id: string; name: string }; error?: string };
      if (!response.ok || !data.location) {
        setError(data.error || "Unable to add the dealership location.");
        return;
      }
      const created = data.location;
      setOptions((current) =>
        current
          ? {
              ...current,
              dealerships: current.dealerships.some((item) => item.id === created.id)
                ? current.dealerships
                : [...current.dealerships, { id: created.id, name: created.name, label: created.name, active: true }],
            }
          : current,
      );
      setDealershipId(created.id);
      setNewDealershipName("");
      setAddDealershipOpen(false);
      setNotice("Dealership location added and selected.");
    } catch {
      setError("Network error while adding the dealership location.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!options) {
      setError("Custody options are still loading.");
      return;
    }

    const dealership = options.dealerships.find((item) => item.id === dealershipId) ?? null;
    if (locationType === "dealership" && !dealership) {
      setError("Select an existing dealership location.");
      return;
    }
    if (locationType === "bmv" && !bmvOffice.trim()) {
      setError("Select or enter the BMV office.");
      return;
    }
    if (locationType === "person" && !personName.trim()) {
      setError("Enter the person's full name.");
      return;
    }

    const selectedPerson = options.people.find((item) => item.id === personId) ?? null;
    let custodian: { type: string; name: string; contactId: string | null; details: Record<string, unknown> };
    if (custodianChoice === "manual") {
      if (!custodianName.trim()) {
        setError("Select or enter the new custodian.");
        return;
      }
      custodian = {
        type: "person",
        name: custodianName.trim(),
        contactId: null,
        details: {
          name: custodianName.trim(),
          phone: custodianPhone.trim() || null,
          company: custodianCompany.trim() || null,
          contact_source: "manual",
        },
      };
    } else {
      const person = options.people.find((item) => item.id === custodianChoice);
      if (!person) {
        setError("Select a valid custodian.");
        return;
      }
      custodian = {
        type: person.type === "contact" ? "contact" : person.type === "employee" ? "employee" : "dealer_contact",
        name: person.name,
        contactId: person.type === "contact" ? person.rawId : null,
        details: {
          name: person.name,
          phone: person.phone,
          company: person.company,
          contact_source: person.type,
          ...(person.type === "employee" ? { employee_id: person.rawId } : {}),
          ...(person.type === "dealer" ? { dealer_id: person.rawId } : {}),
          ...(person.type === "contact" ? { contact_id: person.rawId } : {}),
        },
      };
    }

    let locationName = "";
    let locationDetails: Record<string, unknown> = {};
    if (locationType === "dealership") {
      const selected = dealership as NonNullable<typeof dealership>;
      locationName = selected.name;
      locationDetails = { dealership_id: selected.id, office: dealershipOffice.trim() || null };
    } else if (locationType === "bmv") {
      locationName = bmvOffice.trim();
      locationDetails = {
        bmv_office_id: bmvOfficeId || null,
        office: bmvOffice.trim(),
        state: bmvState.trim().toUpperCase() || null,
        address: bmvAddress.trim() || null,
        reference: bmvReference.trim() || null,
      };
    } else {
      locationName = personName.trim();
      locationDetails = {
        name: personName.trim(),
        phone: personPhone.trim() || null,
        company: personCompany.trim() || null,
        notes: personNotes.trim() || null,
        contact_id: selectedPerson?.type === "contact" ? selectedPerson.rawId : null,
        contact_source: selectedPerson?.type ?? "manual",
      };
    }

    setBusy(true);
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/title-operations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "movement",
          ...(transactionId ? { title_transaction_id: transactionId } : {}),
          location_type: locationType,
          location_name: locationName,
          location_details: locationDetails,
          custodian_type: custodian.type,
          custodian_name: custodian.name,
          custodian_contact_id: custodian.contactId,
          custodian_details: custodian.details,
          notes: notes.trim() || null,
          reason: notes.trim() || "Title custody transfer",
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error || "Unable to transfer title custody.");
        return;
      }
      setOpen(false);
      setNotice("Title custody transferred. The previous and new location and custodian are saved in history.");
      if (onSaved) await onSaved();
      router.refresh();
    } catch {
      setError("Network error while transferring title custody.");
    } finally {
      setBusy(false);
    }
  }

  if (!canEdit) return null;

  const groupedPeople = options
    ? ([
        ["Employees", options.people.filter((item) => item.type === "employee")],
        ["Dealer contacts", options.people.filter((item) => item.type === "dealer")],
        ["Saved contacts", options.people.filter((item) => item.type === "contact")],
      ] as Array<[string, CustodyPerson[]]>)
    : [];

  return (
    <div id="title-custody-transfer" className="min-w-0 scroll-mt-24" data-title-custody-transfer>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary btn-sm" onClick={() => void toggleOpen()} aria-expanded={open} data-open-custody-transfer>
          {open ? "Close transfer form" : "Transfer Title Custody"}
        </button>
        {notice ? <span role="status" className="text-xs font-medium text-emerald-700">{notice}</span> : null}
      </div>

      {open ? (
        <form onSubmit={submit} className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs" data-custody-transfer-form>
          {loadingOptions && !options ? <p className="text-slate-500">Loading location, BMV and contact options…</p> : null}
          {error ? <p role="alert" className="rounded border border-red-200 bg-white px-2 py-1.5 text-red-700">{error}</p> : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="custody-location-type" className="label">Physical title location type</label>
              <select
                id="custody-location-type"
                name="location_type"
                className="input"
                value={locationType}
                onChange={(event) => setLocationType(event.target.value as CustodyLocationType)}
                required
              >
                {LOCATION_TYPES.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </select>
            </div>

            {locationType === "dealership" ? (
              <div className="min-w-0">
                <label htmlFor="custody-dealership" className="label">Dealership / location</label>
                <select
                  id="custody-dealership"
                  name="dealership_id"
                  className="input"
                  value={dealershipId}
                  onChange={(event) => setDealershipId(event.target.value)}
                  required
                >
                  <option value="">Select a dealership location…</option>
                  {(options?.dealerships ?? []).map((item) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </select>
                {options?.canAddDealership ? (
                  <div className="mt-2">
                    {!addDealershipOpen ? (
                      <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => setAddDealershipOpen(true)} data-add-dealership-toggle>
                        Add another dealership location
                      </button>
                    ) : (
                      <div className="flex flex-col gap-2 min-[420px]:flex-row">
                        <input
                          aria-label="New dealership location name"
                          className="input min-w-0 flex-1"
                          value={newDealershipName}
                          onChange={(event) => setNewDealershipName(event.target.value)}
                          placeholder="New dealership name"
                          data-new-dealership-name
                        />
                        <button type="button" className="btn-secondary btn-sm shrink-0" disabled={busy} onClick={() => void addDealership()} data-add-dealership-submit>
                          Add dealership
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            {locationType === "bmv" ? (
              <div className="min-w-0">
                <label htmlFor="custody-bmv-office" className="label">BMV office</label>
                <select
                  id="custody-bmv-office"
                  className="input"
                  value={bmvOfficeId}
                  onChange={(event) => chooseBmvOffice(event.target.value)}
                  data-bmv-office-select
                >
                  <option value="">Select a saved BMV office (optional)</option>
                  {(options?.bmvOffices ?? []).map((office) => (
                    <option key={office.id} value={office.id}>
                      {office.name}{office.state ? ` · ${office.state}` : ""}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="BMV office name"
                  name="bmv_office_name"
                  className="input mt-2"
                  value={bmvOffice}
                  onChange={(event) => setBmvOffice(event.target.value)}
                  placeholder="Enter BMV office name"
                  required
                />
              </div>
            ) : null}

            {locationType === "person" ? (
              <div className="min-w-0">
                <label htmlFor="custody-person" className="label">Person</label>
                <select
                  id="custody-person"
                  className="input"
                  value={personId}
                  onChange={(event) => choosePerson(event.target.value)}
                  data-custody-person-select
                >
                  <option value="">Enter a person manually</option>
                  {groupedPeople.map(([label, list]) =>
                    list.length ? (
                      <optgroup key={label} label={label}>
                        {list.map((person) => (
                          <option key={person.id} value={person.id}>
                            {person.name}{person.company && person.company !== person.name ? ` · ${person.company}` : ""}
                          </option>
                        ))}
                      </optgroup>
                    ) : null,
                  )}
                </select>
                <input
                  aria-label="Person full name"
                  name="person_name"
                  className="input mt-2"
                  value={personName}
                  onChange={(event) => setPersonName(event.target.value)}
                  placeholder="Full name"
                  required
                />
              </div>
            ) : null}
          </div>

          {locationType === "dealership" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="custody-dealership-office" className="label">Office or storage location (optional)</label>
                <input
                  id="custody-dealership-office"
                  name="dealership_office"
                  className="input"
                  value={dealershipOffice}
                  onChange={(event) => setDealershipOffice(event.target.value)}
                  placeholder="e.g. Front office safe, title cabinet"
                />
              </div>
            </div>
          ) : null}

          {locationType === "bmv" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="custody-bmv-state" className="label">State</label>
                <select
                  id="custody-bmv-state"
                  name="bmv_state"
                  className="input"
                  value={bmvState}
                  onChange={(event) => setBmvState(event.target.value)}
                >
                  <option value="">Select state…</option>
                  {(options?.states ?? []).map((state) => (
                    <option key={state} value={state}>{state}</option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="custody-bmv-reference" className="label">Tracking / submission reference (optional)</label>
                <input
                  id="custody-bmv-reference"
                  name="bmv_reference"
                  className="input"
                  value={bmvReference}
                  onChange={(event) => setBmvReference(event.target.value)}
                  placeholder="Reference number or note"
                />
              </div>
              <div className="min-w-0 sm:col-span-2">
                <label htmlFor="custody-bmv-address" className="label">Office address (optional)</label>
                <input
                  id="custody-bmv-address"
                  name="bmv_address"
                  className="input"
                  value={bmvAddress}
                  onChange={(event) => setBmvAddress(event.target.value)}
                  placeholder="Street, city, state, ZIP"
                />
              </div>
            </div>
          ) : null}

          {locationType === "person" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="custody-person-phone" className="label">Phone (optional)</label>
                <input
                  id="custody-person-phone"
                  name="person_phone"
                  className="input"
                  value={personPhone}
                  onChange={(event) => setPersonPhone(event.target.value)}
                  placeholder="Phone number"
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="custody-person-company" className="label">Company / organization (optional)</label>
                <input
                  id="custody-person-company"
                  name="person_company"
                  className="input"
                  value={personCompany}
                  onChange={(event) => setPersonCompany(event.target.value)}
                  placeholder="Company or organization"
                />
              </div>
              <div className="min-w-0 sm:col-span-2">
                <label htmlFor="custody-person-notes" className="label">Person / custody notes (optional)</label>
                <input
                  id="custody-person-notes"
                  name="person_notes"
                  className="input"
                  value={personNotes}
                  onChange={(event) => setPersonNotes(event.target.value)}
                  placeholder="Notes about this person or custody arrangement"
                />
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="custody-custodian" className="label">Current custodian</label>
              <select
                id="custody-custodian"
                className="input"
                value={custodianChoice}
                onChange={(event) => chooseCustodian(event.target.value)}
                data-custodian-select
              >
                <option value="manual">Enter a person or organization manually</option>
                {groupedPeople.map(([label, list]) =>
                  list.length ? (
                    <optgroup key={label} label={label}>
                      {list.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name}{person.company && person.company !== person.name ? ` · ${person.company}` : ""}
                        </option>
                      ))}
                    </optgroup>
                  ) : null,
                )}
              </select>
            </div>
            {custodianChoice === "manual" ? (
              <>
                <div className="min-w-0">
                  <label htmlFor="custody-custodian-name" className="label">Custodian full name or organization</label>
                  <input
                    id="custody-custodian-name"
                    name="custodian_name"
                    className="input"
                    value={custodianName}
                    onChange={(event) => setCustodianName(event.target.value)}
                    placeholder="Person or organization holding the title"
                    required
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="custody-custodian-phone" className="label">Custodian phone (optional)</label>
                  <input
                    id="custody-custodian-phone"
                    name="custodian_phone"
                    className="input"
                    value={custodianPhone}
                    onChange={(event) => setCustodianPhone(event.target.value)}
                    placeholder="Phone number"
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="custody-custodian-company" className="label">Custodian company (optional)</label>
                  <input
                    id="custody-custodian-company"
                    name="custodian_company"
                    className="input"
                    value={custodianCompany}
                    onChange={(event) => setCustodianCompany(event.target.value)}
                    placeholder="Company or organization"
                  />
                </div>
              </>
            ) : (
              <div className="min-w-0">
                <p className="label">Selected custodian</p>
                <p className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm font-semibold text-slate-900">{custodianName || "—"}</p>
                {custodianCompany ? <p className="mt-1 text-[11px] text-slate-500">{custodianCompany}{custodianPhone ? ` · ${custodianPhone}` : ""}</p> : null}
              </div>
            )}
          </div>

          <div className="min-w-0">
            <label htmlFor="custody-transfer-notes" className="label">Custody transfer notes (optional)</label>
            <textarea
              id="custody-transfer-notes"
              name="notes"
              className="input min-h-[60px]"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Where the title was handed over, who recorded it, or any handoff details"
              maxLength={1000}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="btn-primary btn-sm" disabled={busy || !options} data-submit-custody-transfer>
              {busy ? "Saving…" : "Save custody transfer"}
            </button>
            <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <span className="text-[11px] text-slate-500">
              Records the previous and new location and custodian, date and time, and your employee name.
            </span>
          </div>
          {currentLocation ? (
            <p className="text-[11px] text-slate-500">
              Current: {currentLocation} · Custodian: {currentCustodianName(currentCustodian) || "—"}
              {currentLocationType ? ` · Type: ${currentLocationType}` : ""}
            </p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
