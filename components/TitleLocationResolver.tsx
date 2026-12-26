"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  formatCustodyDetails,
  formatCustodyLocation,
  isMissingCustodyLocation,
  type CustodyLocationType,
  type CustodyPerson,
  type TitleCustodyOptions,
} from "@/lib/title-custody";

type LocationChoice = CustodyLocationType | "registered" | "new";

type Props = {
  vehicleId: string;
  transactionId?: string | null;
  currentLocation?: string | null;
  currentLocationType?: string | null;
  currentLocationDetails?: Record<string, unknown> | null;
  currentCustodian?: string | null;
  currentVerified: boolean;
  unresolvedException?: { id: string; description: string } | null;
};

const LOCATION_CHOICES: Array<{ value: LocationChoice; label: string }> = [
  { value: "dealership", label: "Existing dealership location" },
  { value: "bmv", label: "Existing BMV office" },
  { value: "registered", label: "Another registered location" },
  { value: "new", label: "Create a new location" },
  { value: "person", label: "Person or other holder" },
];

function cleanCustodian(value?: string | null): string {
  const name = (value ?? "").trim();
  return name && name !== "—" && name !== "Unmapped" ? name : "";
}

function initialChoice(type?: string | null): LocationChoice {
  if (type === "bmv") return "bmv";
  if (type === "registered" || type === "new") return "registered";
  if (type === "person") return "person";
  return "dealership";
}

export function TitleLocationResolver({
  vehicleId,
  transactionId = null,
  currentLocation,
  currentLocationType,
  currentLocationDetails,
  currentCustodian,
  currentVerified,
  unresolvedException = null,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<TitleCustodyOptions | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [choice, setChoice] = useState<LocationChoice>(initialChoice(currentLocationType));
  const [dealershipId, setDealershipId] = useState("");
  const [bmvOfficeId, setBmvOfficeId] = useState("");
  const [registeredId, setRegisteredId] = useState("");
  const [newLocationName, setNewLocationName] = useState("");
  const [personName, setPersonName] = useState("");
  const [personPhone, setPersonPhone] = useState("");
  const [personCompany, setPersonCompany] = useState("");
  const [storageDescription, setStorageDescription] = useState("");
  const [custodianSelection, setCustodianSelection] = useState("keep");
  const [manualCustodian, setManualCustodian] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [verificationNotes, setVerificationNotes] = useState("");

  const hasRecordedLocation = !isMissingCustodyLocation(currentLocation);
  const currentLocationLabel = hasRecordedLocation
    ? formatCustodyLocation(currentLocation, currentLocationType, currentLocationDetails)
    : "Not recorded";
  const currentCustodianLabel = cleanCustodian(currentCustodian) || "Not recorded";
  const currentDetails = formatCustodyDetails(currentLocationDetails);

  async function loadOptions() {
    setLoadingOptions(true);
    try {
      const response = await fetch("/api/title-custody/options", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as TitleCustodyOptions & { error?: string };
      if (!response.ok) {
        setError(data.error || "Unable to load location options.");
        return;
      }
      setOptions(data);
    } catch {
      setError("Network error while loading location options.");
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
      setChoice(initialChoice(currentLocationType));
      setDealershipId("");
      setBmvOfficeId("");
      setRegisteredId("");
      setNewLocationName("");
      setPersonName("");
      setPersonPhone("");
      setPersonCompany("");
      setStorageDescription("");
      setCustodianSelection("keep");
      setManualCustodian("");
      setConfirmed(false);
      setVerificationNotes("");
      if (!options) await loadOptions();
    }
  }

  function chooseBmvOffice(value: string) {
    setBmvOfficeId(value);
    const office = options?.bmvOffices.find((item) => item.id === value);
    setNewLocationName("");
    if (office) setPersonName("");
  }

  function chooseCustodianPerson(value: string) {
    setCustodianSelection(value);
    if (value === "manual") setManualCustodian("");
  }

  async function save(verify: boolean) {
    if (!options) {
      setError("Location options are still loading.");
      return;
    }
    setError(null);
    setNotice(null);
    if (verify && !confirmed) {
      setError("Tick the confirmation box to confirm the paper title is physically at this location.");
      return;
    }
    if (verify && !verificationNotes.trim()) {
      setError("Enter a short note that says how you confirmed the physical location.");
      return;
    }

    const locationDetails: Record<string, unknown> = {};
    let locationName = "";
    let locationType: string = choice;

    if (choice === "dealership") {
      const selected = options.dealerships.find((item) => item.id === dealershipId);
      if (!selected) {
        setError("Select an existing dealership location.");
        return;
      }
      locationName = selected.name;
      locationDetails.dealership_id = selected.id;
    } else if (choice === "bmv") {
      const selected = options.bmvOffices.find((item) => item.id === bmvOfficeId);
      if (!selected) {
        setError("Select an existing BMV office.");
        return;
      }
      locationName = selected.name;
      locationDetails.bmv_office_id = selected.id;
      locationDetails.office = selected.name;
      locationDetails.state = selected.state;
      locationDetails.address = selected.address;
    } else if (choice === "registered") {
      const selected = (options.custodyLocations ?? []).find((item) => item.id === registeredId);
      if (!selected) {
        setError("Select a registered location, or choose Create a new location.");
        return;
      }
      locationName = selected.name;
      locationDetails.custody_location_id = selected.id;
    } else if (choice === "new") {
      const name = newLocationName.trim();
      if (!name) {
        setError("Enter a name for the new location.");
        return;
      }
      locationName = name;
      locationType = "new";
    } else {
      const name = personName.trim();
      if (!name) {
        setError("Enter the person's full name.");
        return;
      }
      locationName = name;
      locationDetails.name = name;
      locationDetails.phone = personPhone.trim() || null;
      locationDetails.company = personCompany.trim() || null;
      locationDetails.contact_source = "manual";
    }
    if (storageDescription.trim()) locationDetails.storage_description = storageDescription.trim();

    const body: Record<string, unknown> = {
      action: "resolve_location",
      ...(transactionId ? { title_transaction_id: transactionId } : {}),
      location_type: locationType,
      location_name: locationName,
      location_details: locationDetails,
      storage_description: storageDescription.trim() || null,
      verify,
      confirmed: verify ? confirmed : false,
      verification_notes: verificationNotes.trim() || null,
    };

    if (custodianSelection === "keep") {
      body.custodian_mode = "keep";
    } else if (custodianSelection === "manual") {
      const name = manualCustodian.trim();
      if (!name) {
        setError("Enter the new custodian's name, or keep the current custodian.");
        return;
      }
      body.custodian_mode = "set";
      body.custodian_type = "person";
      body.custodian_name = name;
      body.custodian_details = { name, contact_source: "manual" };
    } else {
      const person: CustodyPerson | undefined = options.people.find((item) => item.id === custodianSelection);
      if (!person) {
        setError("Select a valid custodian, or keep the current custodian.");
        return;
      }
      body.custodian_mode = "set";
      body.custodian_type = person.type === "contact" ? "contact" : person.type === "employee" ? "employee" : "dealer_contact";
      body.custodian_name = person.name;
      body.custodian_contact_id = person.type === "contact" ? person.rawId : null;
      body.custodian_details = {
        name: person.name,
        phone: person.phone,
        company: person.company,
        contact_source: person.type,
        ...(person.type === "employee" ? { employee_id: person.rawId } : {}),
        ...(person.type === "dealer" ? { dealer_id: person.rawId } : {}),
        ...(person.type === "contact" ? { contact_id: person.rawId } : {}),
      };
    }

    setBusy(true);
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/title-operations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
      if (!response.ok) {
        const fieldMessage = data.fields ? Object.values(data.fields).filter(Boolean).join(" ") : "";
        setError(fieldMessage || data.error || "Unable to save the physical title location.");
        return;
      }
      setOpen(false);
      setNotice(
        verify
          ? `Physical title location confirmed and verified at ${locationName}.`
          : `Physical title location saved at ${locationName}. It is not verified yet.`,
      );
      router.refresh();
    } catch {
      setError("Network error while saving the physical title location.");
    } finally {
      setBusy(false);
    }
  }

  const groupedPeople = options
    ? ([
        ["Employees", options.people.filter((item) => item.type === "employee")],
        ["Dealer contacts", options.people.filter((item) => item.type === "dealer")],
        ["Saved contacts", options.people.filter((item) => item.type === "contact")],
      ] as Array<[string, CustodyPerson[]]>)
    : [];

  return (
    <div id="title-location-resolver" className="min-w-0 scroll-mt-24" data-title-location-resolver>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={currentVerified ? "btn-secondary btn-sm" : "btn-primary btn-sm"}
          onClick={() => void toggleOpen()}
          aria-expanded={open}
          data-open-location-resolver
        >
          {open ? "Close location form" : "Resolve Location"}
        </button>
        {notice ? <span role="status" className="text-xs font-medium text-emerald-700">{notice}</span> : null}
      </div>

      {open ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save(true);
          }}
          className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs"
          data-location-resolver-form
        >
          <div className="rounded border border-slate-200 bg-white px-2.5 py-2 text-slate-700">
            <p className="font-semibold text-slate-900">Current record</p>
            <p className="mt-0.5">Physical location: {currentLocationLabel}{currentDetails ? ` · ${currentDetails}` : ""}</p>
            <p className="mt-0.5">Custodian: {currentCustodianLabel}</p>
            <p className="mt-0.5">
              Status: {currentVerified ? "Verified." : hasRecordedLocation ? "Recorded but not verified yet." : "No physical title location is recorded."}
            </p>
            {unresolvedException ? (
              <p className="mt-0.5 text-amber-700">Open location exception: {unresolvedException.description}</p>
            ) : null}
          </div>

          {loadingOptions && !options ? <p className="text-slate-500">Loading locations, BMV offices and contacts…</p> : null}
          {error ? <p role="alert" className="rounded border border-red-200 bg-white px-2 py-1.5 text-red-700">{error}</p> : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="resolver-location-choice" className="label">Where is the paper title?</label>
              <select
                id="resolver-location-choice"
                name="location_choice"
                className="input"
                value={choice}
                onChange={(event) => setChoice(event.target.value as LocationChoice)}
                required
              >
                {LOCATION_CHOICES.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </select>
            </div>

            {choice === "dealership" ? (
              <div className="min-w-0">
                <label htmlFor="resolver-dealership" className="label">Dealership location</label>
                <select
                  id="resolver-dealership"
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
              </div>
            ) : null}

            {choice === "bmv" ? (
              <div className="min-w-0">
                <label htmlFor="resolver-bmv-office" className="label">BMV office</label>
                <select
                  id="resolver-bmv-office"
                  name="bmv_office_id"
                  className="input"
                  value={bmvOfficeId}
                  onChange={(event) => chooseBmvOffice(event.target.value)}
                  required
                >
                  <option value="">Select a BMV office…</option>
                  {(options?.bmvOffices ?? []).map((office) => (
                    <option key={office.id} value={office.id}>
                      {office.name}{office.state ? ` · ${office.state}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {choice === "registered" ? (
              <div className="min-w-0">
                <label htmlFor="resolver-registered" className="label">Registered location</label>
                <select
                  id="resolver-registered"
                  name="custody_location_id"
                  className="input"
                  value={registeredId}
                  onChange={(event) => setRegisteredId(event.target.value)}
                  required
                >
                  <option value="">Select a registered location…</option>
                  {(options?.custodyLocations ?? []).map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
                {(options?.custodyLocations ?? []).length === 0 ? (
                  <p className="mt-1 text-[11px] text-slate-500">No registered locations yet. Choose Create a new location.</p>
                ) : null}
              </div>
            ) : null}

            {choice === "new" ? (
              <div className="min-w-0">
                <label htmlFor="resolver-new-location" className="label">New location name</label>
                <input
                  id="resolver-new-location"
                  name="new_location_name"
                  className="input"
                  value={newLocationName}
                  onChange={(event) => setNewLocationName(event.target.value)}
                  placeholder="e.g. Title Vault - Indianapolis"
                  maxLength={120}
                  required
                  data-new-location-name
                />
                <p className="mt-1 text-[11px] text-slate-500">This adds the name to the registered location list.</p>
              </div>
            ) : null}

            {choice === "person" ? (
              <div className="min-w-0 space-y-2">
                <div>
                  <label htmlFor="resolver-person-name" className="label">Person full name</label>
                  <input
                    id="resolver-person-name"
                    name="person_name"
                    className="input"
                    value={personName}
                    onChange={(event) => setPersonName(event.target.value)}
                    placeholder="Full name"
                    required
                  />
                </div>
                <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                  <input
                    aria-label="Person phone"
                    className="input"
                    value={personPhone}
                    onChange={(event) => setPersonPhone(event.target.value)}
                    placeholder="Phone (optional)"
                  />
                  <input
                    aria-label="Person company"
                    className="input"
                    value={personCompany}
                    onChange={(event) => setPersonCompany(event.target.value)}
                    placeholder="Company (optional)"
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="min-w-0">
            <label htmlFor="resolver-storage-description" className="label">Exact storage place (optional)</label>
            <input
              id="resolver-storage-description"
              name="storage_description"
              className="input"
              value={storageDescription}
              onChange={(event) => setStorageDescription(event.target.value)}
              placeholder="e.g. Title safe, shelf 2, file 145"
              maxLength={1000}
            />
            <p className="mt-1 text-[11px] text-slate-500">Use this for the specific shelf, safe, drawer or folder.</p>
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="resolver-custodian" className="label">Custodian (separate from the physical location)</label>
              <select
                id="resolver-custodian"
                className="input"
                value={custodianSelection}
                onChange={(event) => chooseCustodianPerson(event.target.value)}
              >
                <option value="keep">Keep current custodian: {currentCustodianLabel}</option>
                <option value="manual">Enter another custodian</option>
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
            {custodianSelection === "manual" ? (
              <div className="min-w-0">
                <label htmlFor="resolver-custodian-name" className="label">New custodian name or organization</label>
                <input
                  id="resolver-custodian-name"
                  className="input"
                  value={manualCustodian}
                  onChange={(event) => setManualCustodian(event.target.value)}
                  placeholder="Person or organization holding the title"
                  required
                />
              </div>
            ) : null}
            <p className="text-[11px] text-slate-500 sm:col-span-2">
              Changing the custodian does not change the physical location or the title processing status.
            </p>
          </div>

          <div className="space-y-2 rounded border border-slate-200 bg-white p-2.5">
            <p className="font-semibold text-slate-900">Confirm the physical location</p>
            <label className="flex items-start gap-2 text-slate-700">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                data-confirm-location
              />
              <span>I confirm the paper title is physically at this location.</span>
            </label>
            <div className="min-w-0">
              <label htmlFor="resolver-verification-notes" className="label">How did you confirm it? (needed to verify)</label>
              <textarea
                id="resolver-verification-notes"
                name="verification_notes"
                className="input min-h-[60px]"
                value={verificationNotes}
                onChange={(event) => setVerificationNotes(event.target.value)}
                placeholder="e.g. Saw the paper title in the title safe with Tyler on 12/24"
                maxLength={2000}
                data-verification-notes
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Verification records your name and the time. Saving without confirmation does not mark the location verified and does not resolve an open location exception.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="btn-primary btn-sm" disabled={busy || !options} data-verify-location>
              {busy ? "Saving…" : "Confirm and verify location"}
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={busy || !options}
              onClick={() => void save(false)}
              data-save-location>
              Save location without verifying
            </button>
            <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
