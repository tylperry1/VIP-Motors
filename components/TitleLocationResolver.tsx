"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/Badge";
import {
  formatCustodyDetails,
  formatCustodyLocation,
  isMissingCustodyLocation,
  TITLE_LOCATION_VERIFICATION_LABELS,
  titleLocationVerificationStatus,
  titleLocationVerificationTone,
  type CustodyLocationType,
  type CustodyPerson,
  type TitleCustodyOptions,
  type TitleLocationVerificationStatus,
} from "@/lib/title-custody";

type LocationChoice = CustodyLocationType | "registered" | "new" | "unknown";

type Props = {
  vehicleId: string;
  transactionId?: string | null;
  currentLocation?: string | null;
  currentLocationType?: string | null;
  currentLocationDetails?: Record<string, unknown> | null;
  currentCustodian?: string | null;
  currentVerified: boolean;
  originalTitleReceived?: boolean;
  currentVerificationAttachmentId?: string | null;
  unresolvedException?: { id: string; description: string } | null;
  canEdit?: boolean;
};

const LOCATION_CHOICES: Array<{ value: LocationChoice; label: string }> = [
  { value: "registered", label: "Saved location (office, BMV, in transit, customer, storage)" },
  { value: "dealership", label: "Dealership location" },
  { value: "bmv", label: "BMV office" },
  { value: "person", label: "Person or other holder" },
  { value: "new", label: "Add a new saved location" },
  { value: "unknown", label: "Unknown — physical location not confirmed" },
];

function cleanCustodian(value?: string | null): string {
  const name = (value ?? "").trim();
  return name && name !== "—" && name !== "Unmapped" ? name : "";
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function initialChoice(location: string | null | undefined, type?: string | null): LocationChoice {
  if (isMissingCustodyLocation(location)) return "unknown";
  if (type === "bmv") return "bmv";
  if (type === "person") return "person";
  if (type === "dealership") return "dealership";
  return "registered";
}

export function TitleLocationResolver({
  vehicleId,
  transactionId = null,
  currentLocation,
  currentLocationType,
  currentLocationDetails,
  currentCustodian,
  currentVerified,
  originalTitleReceived = false,
  currentVerificationAttachmentId = null,
  unresolvedException = null,
  canEdit = true,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<TitleCustodyOptions | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const currentStatus = titleLocationVerificationStatus({
    location: currentLocation,
    verified: currentVerified,
    originalTitleReceived,
    hasLocationException: Boolean(unresolvedException),
  });
  const hasRecordedLocation = !isMissingCustodyLocation(currentLocation);
  const currentLocationLabel = hasRecordedLocation
    ? formatCustodyLocation(currentLocation, currentLocationType, currentLocationDetails)
    : "Unknown — not recorded";
  const currentCustodianLabel = cleanCustodian(currentCustodian) || "Not recorded";
  const currentDetails = formatCustodyDetails(currentLocationDetails);

  const [choice, setChoice] = useState<LocationChoice>(initialChoice(currentLocation, currentLocationType));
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
  const [verificationStatus, setVerificationStatus] = useState<TitleLocationVerificationStatus>(currentStatus);
  const [verifiedDate, setVerifiedDate] = useState(todayIso());
  const [verifiedByUserId, setVerifiedByUserId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [verificationNotes, setVerificationNotes] = useState("");
  const [attachmentId, setAttachmentId] = useState("");

  const currentDocument = currentVerificationAttachmentId
    ? (options?.documents ?? []).find((item) => item.id === currentVerificationAttachmentId)
    : null;
  const selectedDocument = attachmentId
    ? (options?.documents ?? []).find((item) => item.id === attachmentId)
    : null;

  async function loadOptions() {
    setLoadingOptions(true);
    try {
      const response = await fetch(`/api/title-custody/options?vehicle_id=${encodeURIComponent(vehicleId)}`, { cache: "no-store" });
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
      const nextChoice = initialChoice(currentLocation, currentLocationType);
      setChoice(nextChoice);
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
      setVerificationStatus(currentStatus);
      setVerifiedDate(todayIso());
      setVerifiedByUserId("");
      setConfirmed(false);
      setVerificationNotes("");
      setAttachmentId("");
      await loadOptions();
    }
  }

  function chooseLocationChoice(value: LocationChoice) {
    setChoice(value);
    if (value === "unknown") {
      setVerificationStatus("unknown");
      setConfirmed(false);
    } else if (verificationStatus === "unknown" || verificationStatus === "verification_required") {
      setVerificationStatus("unverified");
    }
  }

  function chooseVerificationStatus(value: TitleLocationVerificationStatus) {
    setVerificationStatus(value);
    if (value === "unknown") {
      setChoice("unknown");
      setConfirmed(false);
      setVerificationNotes("");
    }
    if (value !== "verified") setConfirmed(false);
  }

  function chooseSavedLocation(value: string) {
    setRegisteredId(value);
    if (value && (verificationStatus === "unknown" || verificationStatus === "verification_required")) {
      setVerificationStatus("unverified");
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!options) {
      setError("Location options are still loading.");
      return;
    }
    setError(null);
    setNotice(null);
    const verify = verificationStatus === "verified";
    if (verify && choice === "unknown") {
      setError("Select the actual physical location before marking it verified.");
      return;
    }
    if (verify && !confirmed) {
      setError("Tick the confirmation box to confirm the paper title is physically at this location.");
      return;
    }
    if (verify && !verificationNotes.trim()) {
      setError("Enter a short note that says how you confirmed the physical location.");
      return;
    }
    if (verify && !verifiedDate) {
      setError("Enter the date the physical location was verified.");
      return;
    }

    const locationDetails: Record<string, unknown> = {};
    let locationName = "";
    let locationType: string = choice;
    if (choice === "unknown") {
      locationType = "unknown";
    } else if (choice === "dealership") {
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
        setError("Select a saved location, or choose Add a new saved location.");
        return;
      }
      locationName = selected.name;
      locationDetails.custody_location_id = selected.id;
    } else if (choice === "new") {
      const name = newLocationName.trim();
      if (!name) {
        setError("Enter a name for the new saved location.");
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
      verification_status: verificationStatus,
      verify,
      confirmed: verify ? confirmed : false,
      ...(verify ? { verification_date: verifiedDate, verified_by_user_id: verifiedByUserId || null } : {}),
      verification_notes: verificationNotes.trim() || null,
      attachment_id: attachmentId || null,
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
          ? `Physical title location verified at ${locationName}.`
          : verificationStatus === "unknown"
            ? "Physical title location marked unknown."
            : verificationStatus === "verification_required"
              ? "Physical title location saved. Verification is required."
              : `Physical title location saved at ${locationName}. It is not verified.`,
      );
      router.refresh();
    } catch {
      setError("Network error while saving the physical title location.");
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
    <div id="title-location-resolver" className="min-w-0 scroll-mt-24" data-title-location-resolver>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={currentStatus === "verified" ? "btn-secondary btn-sm" : "btn-primary btn-sm"}
          onClick={() => void toggleOpen()}
          aria-expanded={open}
          data-open-location-resolver
        >
          {open ? "Close physical title location form" : "Update Physical Title Location"}
        </button>
        {notice ? <span role="status" className="text-xs font-medium text-emerald-700">{notice}</span> : null}
      </div>

      {open ? (
        <form onSubmit={(event) => void save(event)} className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs" data-location-resolver-form>
          <div className="rounded border border-slate-200 bg-white px-2.5 py-2 text-slate-700">
            <p className="font-semibold text-slate-900">Current physical title record</p>
            <p className="mt-0.5">Physical title location: {currentLocationLabel}{currentDetails ? ` · ${currentDetails}` : ""}</p>
            <p className="mt-0.5">Current custodian: {currentCustodianLabel}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
              Verification:
              <Badge tone={titleLocationVerificationTone(currentStatus)}>{TITLE_LOCATION_VERIFICATION_LABELS[currentStatus]}</Badge>
            </p>
            {currentVerificationAttachmentId ? (
              <p className="mt-0.5">
                Verification document:{" "}
                <a href={`/api/attachments/${currentVerificationAttachmentId}/file`} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 hover:underline">
                  {currentDocument?.original_filename || "Open verification document"}
                </a>
              </p>
            ) : null}
            {unresolvedException ? (
              <p className="mt-0.5 text-amber-700">Open location exception: {unresolvedException.description}</p>
            ) : null}
          </div>

          {loadingOptions && !options ? <p className="text-slate-500">Loading locations, BMV offices, employees and documents…</p> : null}
          {error ? <p role="alert" className="rounded border border-red-200 bg-white px-2 py-1.5 text-red-700">{error}</p> : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="resolver-location-choice" className="label">Actual physical title location</label>
              <select
                id="resolver-location-choice"
                name="location_choice"
                className="input"
                value={choice}
                onChange={(event) => chooseLocationChoice(event.target.value as LocationChoice)}
                required
              >
                {LOCATION_CHOICES.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-500">The vehicle dealership is not assumed as the physical title location.</p>
            </div>

            {choice === "dealership" ? (
              <div className="min-w-0">
                <label htmlFor="resolver-dealership" className="label">Dealership location</label>
                <select id="resolver-dealership" name="dealership_id" className="input" value={dealershipId} onChange={(event) => setDealershipId(event.target.value)} required>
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
                <select id="resolver-bmv-office" name="bmv_office_id" className="input" value={bmvOfficeId} onChange={(event) => setBmvOfficeId(event.target.value)} required>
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
                <label htmlFor="resolver-registered" className="label">Saved location</label>
                <select id="resolver-registered" name="custody_location_id" className="input" value={registeredId} onChange={(event) => chooseSavedLocation(event.target.value)} required>
                  <option value="">Select a saved location…</option>
                  {(options?.custodyLocations ?? []).map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
                {(options?.custodyLocations ?? []).length === 0 ? (
                  <p className="mt-1 text-[11px] text-slate-500">No saved locations yet. Choose Add a new saved location.</p>
                ) : null}
              </div>
            ) : null}

            {choice === "new" ? (
              <div className="min-w-0">
                <label htmlFor="resolver-new-location" className="label">New saved location name</label>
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
                <p className="mt-1 text-[11px] text-slate-500">This adds the location to the saved title location list.</p>
              </div>
            ) : null}

            {choice === "person" ? (
              <div className="min-w-0 space-y-2">
                <div>
                  <label htmlFor="resolver-person-name" className="label">Person, lienholder or processor name</label>
                  <input id="resolver-person-name" name="person_name" className="input" value={personName} onChange={(event) => setPersonName(event.target.value)} placeholder="Full name or organization" required />
                </div>
                <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                  <input aria-label="Person phone" className="input" value={personPhone} onChange={(event) => setPersonPhone(event.target.value)} placeholder="Phone (optional)" />
                  <input aria-label="Person company" className="input" value={personCompany} onChange={(event) => setPersonCompany(event.target.value)} placeholder="Company (optional)" />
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
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="resolver-custodian" className="label">Current custodian (separate from location)</label>
              <select
                id="resolver-custodian"
                name="custodian_selection"
                className="input"
                value={custodianSelection}
                onChange={(event) => setCustodianSelection(event.target.value)}
              >
                <option value="keep">Keep current custodian{currentCustodianLabel !== "Not recorded" ? ` (${currentCustodianLabel})` : ""}</option>
                {groupedPeople.map(([label, people]) =>
                  people.length > 0 ? (
                    <optgroup key={label} label={label}>
                      {people.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name}{person.company && person.company !== person.name ? ` · ${person.company}` : ""}
                        </option>
                      ))}
                    </optgroup>
                  ) : null,
                )}
                <option value="manual">Other person or organization…</option>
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

          <div className="space-y-3 rounded border border-slate-200 bg-white p-2.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="resolver-verification-status" className="label">Verification status</label>
                <select
                  id="resolver-verification-status"
                  name="verification_status"
                  className="input"
                  value={verificationStatus}
                  onChange={(event) => chooseVerificationStatus(event.target.value as TitleLocationVerificationStatus)}
                  data-verification-status
                >
                  <option value="verified">Verified</option>
                  <option value="unverified">Unverified (location recorded, not confirmed)</option>
                  <option value="unknown">Unknown (physical location not confirmed)</option>
                  <option value="verification_required">Verification required (follow-up needed)</option>
                </select>
              </div>
              {verificationStatus === "verified" ? (
                <div className="min-w-0">
                  <label htmlFor="resolver-verified-date" className="label">Date verified</label>
                  <input
                    id="resolver-verified-date"
                    name="verification_date"
                    type="date"
                    className="input"
                    value={verifiedDate}
                    onChange={(event) => setVerifiedDate(event.target.value)}
                    required
                    data-verification-date
                  />
                </div>
              ) : null}
            </div>

            {verificationStatus === "verified" ? (
              <>
                <div className="min-w-0">
                  <label htmlFor="resolver-verified-by" className="label">Verified by</label>
                  <select
                    id="resolver-verified-by"
                    name="verified_by_user_id"
                    className="input"
                    value={verifiedByUserId}
                    onChange={(event) => setVerifiedByUserId(event.target.value)}
                  >
                    <option value="">My account</option>
                    {(options?.people ?? []).filter((person) => person.type === "employee").map((person) => (
                      <option key={person.id} value={person.rawId}>{person.name}</option>
                    ))}
                  </select>
                </div>
                <label className="flex items-start gap-2 text-slate-700">
                  <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} data-confirm-location />
                  <span>I confirm I physically verified the paper title at this location.</span>
                </label>
              </>
            ) : null}

            <div className="min-w-0">
              <label htmlFor="resolver-verification-notes" className="label">
                Notes {verificationStatus === "verified" ? "(required to verify)" : "(optional)"}
              </label>
              <textarea
                id="resolver-verification-notes"
                name="verification_notes"
                className="input min-h-[60px]"
                value={verificationNotes}
                onChange={(event) => setVerificationNotes(event.target.value)}
                placeholder="How was the location confirmed? Include delivery or tracking notes when needed."
                maxLength={2000}
                required={verificationStatus === "verified"}
                data-verification-notes
              />
            </div>

            <div className="min-w-0">
              <label htmlFor="resolver-document" className="label">Supporting document (optional)</label>
              <select id="resolver-document" name="attachment_id" className="input" value={attachmentId} onChange={(event) => setAttachmentId(event.target.value)}>
                <option value="">No document linked</option>
                {(options?.documents ?? []).map((doc) => (
                  <option key={doc.id} value={doc.id}>{doc.original_filename}</option>
                ))}
              </select>
              {selectedDocument ? (
                <a href={`/api/attachments/${selectedDocument.id}/file`} target="_blank" rel="noreferrer" className="mt-1 inline-flex font-semibold text-brand-700 hover:underline">
                  Open {selectedDocument.original_filename}
                </a>
              ) : null}
              <p className="mt-1 text-[11px] text-slate-500">
                Uploading a scanned title does not by itself confirm physical receipt or verify this location. Verification is recorded only when you select Verified and save.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="btn-primary btn-sm" disabled={busy || !options} data-save-location data-verify-location>
              {busy ? "Saving…" : "Save Physical Title Location"}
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
