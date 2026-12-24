"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { XIcon } from "./Icons";

type LocationOption = {
  id: string;
  source: "location" | "bmv";
  category: "dealership" | "bmv" | "mailing" | "internal_storage" | "employee_custodian" | "other";
  name: string;
  label: string;
  state: string | null;
  address: string | null;
};

const CATEGORIES: Array<{ value: LocationOption["category"]; label: string }> = [
  { value: "dealership", label: "Dealership" },
  { value: "bmv", label: "BMV office" },
  { value: "employee_custodian", label: "Employee / custodian" },
  { value: "mailing", label: "Mailing / in transit" },
  { value: "internal_storage", label: "Internal storage" },
  { value: "other", label: "Other / custom location" },
];

export function QuickLocationUpdate({
  vehicleId,
  titleRecordId,
  currentLocation,
  currentCustodian,
  className = "btn-secondary btn-sm",
  label = "Update Physical Location",
  disabled = false,
}: {
  vehicleId: string;
  titleRecordId?: string | null;
  currentLocation?: string | null;
  currentCustodian?: string | null;
  className?: string;
  label?: string;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<LocationOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [category, setCategory] = useState<LocationOption["category"]>("dealership");
  const [locationId, setLocationId] = useState("");
  const [customName, setCustomName] = useState("");
  const [custodian, setCustodian] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoadingOptions(true);
    setOptionsError(null);
    let cancelled = false;
    fetch("/api/central-locations?options=1", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as { options?: LocationOption[]; error?: string };
        if (!response.ok) throw new Error(data.error ?? "Unable to load locations.");
        if (!cancelled) setOptions(data.options ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setOptionsError(err instanceof Error ? err.message : "Unable to load locations.");
      })
      .finally(() => {
        if (!cancelled) setLoadingOptions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const matchingOptions = options.filter((option) => option.category === category);

  function openDialog() {
    setOpen(true);
    setError(null);
    setSaved(null);
    setFile(null);
    setNotes("");
    setCustodian("");
    setLocationId("");
    setCustomName("");
    const existing = currentLocation ? currentLocation.toLowerCase() : "";
    const current = options.find((option) => option.name.toLowerCase() === existing);
    if (current) {
      setCategory(current.category);
      setLocationId(current.id);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      let attachmentId: string | undefined;
      if (file) {
        if (!titleRecordId && !vehicleId) {
          throw new Error("Save the title record before attaching a supporting file.");
        }
        const form = new FormData();
        form.set("entityType", titleRecordId ? "title_record" : "vehicle");
        form.set("entityId", titleRecordId || vehicleId);
        form.set("file", file);
        form.set("category", "supporting_document");
        form.set("documentType", "title_location_update");
        form.set("documentNotes", "Supporting document or photo for physical title location update.");
        const upload = await fetch("/api/attachments", { method: "POST", body: form });
        const uploaded = (await upload.json().catch(() => ({}))) as { attachment?: { id: string }; error?: string };
        if (!upload.ok || !uploaded.attachment) {
          throw new Error(uploaded.error ?? "Unable to upload the supporting document.");
        }
        attachmentId = uploaded.attachment.id;
      }

      const selected = matchingOptions.find((option) => option.id === locationId);
      const isCustom = category === "other" && (!selected || locationId === "__custom__");
      if (!isCustom && !selected) throw new Error("Select a location from the centralized Locations directory.");
      if (isCustom && !customName.trim()) throw new Error("Enter the custom location name.");

      const locationDetails: Record<string, string> = {};
      if (selected && !isCustom) {
        if (category === "dealership") locationDetails.dealership_id = selected.id;
        else if (category === "bmv") locationDetails.bmv_office_id = selected.id;
        else locationDetails.location_id = selected.id;
        locationDetails.name = selected.name;
      } else {
        locationDetails.name = customName.trim();
      }

      const body: Record<string, unknown> = {
        action: "resolve_location",
        location_type: category,
        location_details: locationDetails,
        location_name: isCustom ? customName.trim() : selected?.name,
        custodian_mode: custodian.trim() ? "set" : "keep",
        notes: notes.trim() || undefined,
      };
      if (custodian.trim()) body.custodian_name = custodian.trim();
      if (attachmentId) body.attachment_id = attachmentId;

      const response = await fetch(`/api/vehicles/${vehicleId}/title-operations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; fieldErrors?: Record<string, string> };
      if (!response.ok) {
        const fieldMessage = data.fieldErrors ? ` ${Object.values(data.fieldErrors).join(" ")}` : "";
        throw new Error(`${data.error ?? "Unable to update the physical location."}${fieldMessage}`);
      }
      setSaved("Physical location updated. Previous location and custodian were kept in title history.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update the physical location.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        className={className}
        data-quick-location-button
        disabled={disabled}
        onClick={openDialog}
      >
        {label}
      </button>
      {saved ? <span role="status" className="text-[11px] font-medium text-emerald-700">{saved}</span> : null}
      {open ? (
        <div className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto px-3 py-4 text-left sm:px-4 sm:py-8">
          <button type="button" aria-label="Close" className="fixed inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Update physical title location"
            className="relative my-auto w-full max-w-xl rounded-xl border border-slate-200 bg-white p-4 text-left shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Update Physical Location</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Current: {currentLocation || "Unknown / Needs Verification"}
                  {currentCustodian ? ` · Custodian: ${currentCustodian}` : ""}
                </p>
              </div>
              <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Close physical location update">
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={submit} className="mt-4 space-y-4" data-quick-location-form>
              <div>
                <label htmlFor="quick-location-type" className="label">Location type</label>
                <select
                  id="quick-location-type"
                  className="input"
                  value={category}
                  onChange={(event) => {
                    setCategory(event.target.value as LocationOption["category"]);
                    setLocationId("");
                    setCustomName("");
                  }}
                >
                  {CATEGORIES.map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="quick-location-select" className="label">
                  {category === "other" ? "Centralized location (or custom)" : "Location from centralized Locations"}
                </label>
                <select
                  id="quick-location-select"
                  className="input"
                  value={locationId}
                  onChange={(event) => setLocationId(event.target.value)}
                  disabled={loadingOptions}
                >
                  <option value="">{loadingOptions ? "Loading locations…" : "Select a location…"}</option>
                  {matchingOptions.map((option) => (
                    <option key={`${option.source}:${option.id}`} value={option.id}>
                      {option.label}{option.address ? ` — ${option.address}` : ""}
                    </option>
                  ))}
                  {category === "other" ? <option value="__custom__">Other / custom location (not in directory)</option> : null}
                </select>
                {optionsError ? <p className="field-error">{optionsError}</p> : null}
                {!loadingOptions && matchingOptions.length === 0 && category !== "other" ? (
                  <p className="mt-1 text-xs text-slate-500">
                    No active {CATEGORIES.find((item) => item.value === category)?.label.toLowerCase()} locations yet. Add one in Directory → Locations.
                  </p>
                ) : null}
              </div>

              {(category === "other" && (locationId === "__custom__" || !locationId)) || (category === "other" && matchingOptions.length === 0) ? (
                <div>
                  <label htmlFor="quick-location-custom" className="label">Custom location name</label>
                  <input
                    id="quick-location-custom"
                    className="input"
                    value={customName}
                    onChange={(event) => setCustomName(event.target.value)}
                    placeholder="e.g. Auction yard — North lot"
                    maxLength={200}
                  />
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="quick-location-custodian" className="label">Custodian (optional)</label>
                  <input
                    id="quick-location-custodian"
                    className="input"
                    value={custodian}
                    onChange={(event) => setCustodian(event.target.value)}
                    placeholder="Leave blank to keep current custodian"
                    maxLength={160}
                  />
                </div>
                <div>
                  <label htmlFor="quick-location-file" className="label">Supporting document / photo (optional)</label>
                  <input
                    id="quick-location-file"
                    type="file"
                    className="input py-2"
                    accept="image/*,application/pdf"
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="quick-location-notes" className="label">Notes (optional)</label>
                <textarea
                  id="quick-location-notes"
                  className="input min-h-[72px]"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="What happened to the physical title? Added to permanent history."
                  maxLength={2000}
                />
              </div>

              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                This updates only the physical title location/custodian and writes permanent history. It does not change
                processing status, ownership, legal title status, deal information, or automatically verify the location.
              </p>

              {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" className="btn-secondary" onClick={() => setOpen(false)} disabled={saving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>
                  {saving ? "Saving…" : "Save Physical Location"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </span>
  );
}
