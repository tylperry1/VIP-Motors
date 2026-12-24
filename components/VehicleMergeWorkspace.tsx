"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon, SearchIcon } from "./Icons";
import { VEHICLE_STATUSES } from "@/lib/constants";

type Candidate = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  dealership_location: string | null;
  customer_name: string | null;
  status: string;
  deleted_at: string | null;
};

type Duplicate = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  dealership_location: string | null;
  customer_name: string | null;
  status: string;
  match_reasons: string[];
};

type Counts = {
  titleTransactions: number;
  titleRecords: number;
  documents: number;
  expenses: number;
  transfers: number;
  titleMovements: number;
  bmvSubmissions: number;
  earnings: number;
  deals: number;
  customerLinks: number;
  titleCompletions: number;
  insurance: number;
  registration: number;
  resources: number;
  temporaryTags: number;
  other: number;
};

type Comparison = {
  id: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  trim: string | null;
  body_style: string | null;
  exterior_color: string | null;
  dealership_location: string | null;
  dealership_location_id: string | null;
  vehicle_location: string | null;
  status: string;
  notes: string | null;
  deal_number: string | null;
  deal_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  created_at: string;
  updated_at: string;
  customers: Array<{ id: string; name: string; relationship: string | null; is_current: boolean }>;
  title: {
    title_status: string | null;
    title_state: string | null;
    title_number: string | null;
    title_holder: string | null;
    physical_location: string | null;
    physical_custodian: string | null;
    processing_status: string | null;
  } | null;
  counts: Counts;
  activityCount: number;
};

const RESOLVABLE_FIELDS = [
  "vin",
  "year",
  "make",
  "model",
  "trim",
  "body_style",
  "exterior_color",
  "deal_number",
  "dealership_location",
  "vehicle_location",
  "status",
  "notes",
] as const;

const FIELD_LABELS: Record<string, string> = {
  vin: "VIN",
  year: "Year",
  make: "Make",
  model: "Model",
  trim: "Trim",
  body_style: "Body style",
  exterior_color: "Exterior color",
  deal_number: "Deal number",
  dealership_location: "Dealership",
  vehicle_location: "Vehicle location",
  status: "Vehicle status",
  notes: "Notes",
  customer_id: "Customer ID",
  dealership_location_id: "Dealership ID",
  deal_id: "Deal ID",
};

function vehicleLabel(v: { year: number; make: string; model: string; trim?: string | null }) {
  return [v.year, v.make, v.model, v.trim].filter(Boolean).join(" ");
}

function displayValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "status") return VEHICLE_STATUSES.label(String(value));
  return String(value);
}

function keyFor(value: unknown): string {
  return value === null || value === undefined || value === "" ? "__EMPTY__" : JSON.stringify(value);
}

function decodeValue(key: string): unknown {
  if (key === "__EMPTY__") return null;
  try {
    return JSON.parse(key);
  } catch {
    return key;
  }
}

export function VehicleMergeWorkspace({
  initialCandidates,
  suggested,
  initialPrimaryId,
  initialSelectedIds,
}: {
  initialCandidates: Candidate[];
  suggested: Duplicate[];
  initialPrimaryId: string | null;
  initialSelectedIds: string[];
}) {
  const router = useRouter();
  const [known, setKnown] = useState<Map<string, Candidate>>(() => {
    const map = new Map<string, Candidate>();
    for (const candidate of initialCandidates) map.set(candidate.id, candidate);
    return map;
  });
  const [list, setList] = useState<Candidate[]>(initialCandidates);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<string[]>(initialSelectedIds);
  const [primaryId, setPrimaryId] = useState<string | null>(initialPrimaryId);
  const [comparisons, setComparisons] = useState<Comparison[] | null>(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ mergeId: string; primaryId: string } | null>(null);

  const selectedCandidates = useMemo(
    () => selected.map((id) => known.get(id)).filter((entry): entry is Candidate => Boolean(entry)),
    [known, selected],
  );

  const conflicts = useMemo(() => {
    if (!comparisons) return [];
    return RESOLVABLE_FIELDS.filter((field) => {
      const values = comparisons.map((vehicle) => keyFor(vehicle[field]));
      return new Set(values).size > 1;
    });
  }, [comparisons]);

  useEffect(() => {
    if (initialSelectedIds.length >= 2 && initialCandidates.length >= 2) {
      const primary = initialPrimaryId && initialSelectedIds.includes(initialPrimaryId) ? initialPrimaryId : initialSelectedIds[0];
      setPrimaryId(primary);
      void compare(initialSelectedIds);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
    if (comparisons) setComparisons(null);
  }

  function addGroup(ids: string[]) {
    setSelected((current) => Array.from(new Set([...current, ...ids])));
    if (comparisons) setComparisons(null);
  }

  async function runSearch(event?: React.FormEvent) {
    event?.preventDefault();
    setSearching(true);
    try {
      const query = new URLSearchParams();
      if (search.trim()) query.set("search", search.trim());
      const ids = search.trim() ? [] : selected;
      if (ids.length > 0) query.set("ids", ids.join(","));
      const response = await fetch(`/api/vehicles/management/candidates?${query.toString()}`);
      const data = (await response.json().catch(() => ({}))) as { candidates?: Candidate[]; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Unable to search vehicles.");
      const next = data.candidates ?? [];
      setList(next);
      setKnown((current) => {
        const map = new Map(current);
        for (const candidate of next) map.set(candidate.id, candidate);
        return map;
      });
    } catch (error) {
      setCompareError(error instanceof Error ? error.message : "Unable to search vehicles.");
    } finally {
      setSearching(false);
    }
  }

  async function compare(idsToCompare: string[] = selected) {
    if (idsToCompare.length < 2) return;
    setComparing(true);
    setCompareError(null);
    setMergeError(null);
    setSuccess(null);
    try {
      const response = await fetch("/api/vehicles/management/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: idsToCompare }),
      });
      const data = (await response.json().catch(() => ({}))) as { vehicles?: Comparison[]; error?: string };
      if (!response.ok || !data.vehicles) throw new Error(data.error ?? "Unable to compare these vehicles.");
      setComparisons(data.vehicles);
      setResolutions({});
      setConfirmed(false);
      setConfirmText("");
      if (!primaryId || !idsToCompare.includes(primaryId)) {
        setPrimaryId(initialPrimaryId && idsToCompare.includes(initialPrimaryId) ? initialPrimaryId : idsToCompare[0]);
      }
    } catch (error) {
      setCompareError(error instanceof Error ? error.message : "Unable to compare these vehicles.");
    } finally {
      setComparing(false);
    }
  }

  async function submitMerge() {
    if (!comparisons || !primaryId || confirmed !== true || confirmText !== "MERGE" || merging) return;
    setMerging(true);
    setMergeError(null);
    try {
      const secondaryIds = comparisons.map((vehicle) => vehicle.id).filter((id) => id !== primaryId);
      const resolvedPayload: Record<string, unknown> = {};
      for (const [field, encoded] of Object.entries(resolutions)) {
        if (encoded) resolvedPayload[field] = decodeValue(encoded);
      }
      const response = await fetch("/api/vehicles/management/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          primaryId,
          secondaryIds,
          resolutions: resolvedPayload,
          confirm: true,
          confirmText,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        mergeId?: string;
        primaryId?: string;
      };
      if (!response.ok || !data.mergeId || !data.primaryId) {
        throw new Error(data.error ?? "The merge could not be completed. No records were changed.");
      }
      setSuccess({ mergeId: data.mergeId, primaryId: data.primaryId });
      router.refresh();
    } catch (error) {
      setMergeError(error instanceof Error ? error.message : "The merge could not be completed. No records were changed.");
    } finally {
      setMerging(false);
    }
  }

  if (success) {
    return (
      <div className="card mt-4 p-5" data-merge-success>
        <div className="flex items-start gap-2 text-emerald-800">
          <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <h2 className="text-lg font-bold text-slate-900">Vehicles merged</h2>
            <p className="mt-1 text-sm text-slate-600">
              Secondary records were archived after successful consolidation. Independent title transactions kept their original identifiers.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={`/vehicles/${success.primaryId}`} className="btn-primary">Open primary vehicle</Link>
              <Link href="/vehicles/merges" className="btn-secondary">Review Merge History</Link>
            </div>
            <p className="mt-2 break-all text-xs text-slate-400">Merge ID: {success.mergeId}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-vehicle-merge-workspace>
      {compareError ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" /> <span>{compareError}</span>
        </div>
      ) : null}

      {!comparisons ? (
        <>
          <section className="card p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Step 1 — Select duplicate records</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Select two or more vehicle records. VIN matching identifies candidates; it never merges automatically.
                </p>
              </div>
              <span className="inline-flex min-h-[34px] items-center rounded-full bg-brand-50 px-3 text-xs font-bold text-brand-800">
                {selected.length} selected
              </span>
            </div>

            {selectedCandidates.length > 0 ? (
              <div className="mt-3 rounded-lg border border-brand-200 bg-brand-50/40 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-800">Selected records</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {selectedCandidates.map((candidate) => (
                    <button
                      key={candidate.id}
                      type="button"
                      onClick={() => toggle(candidate.id)}
                      className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-brand-200 bg-white px-2.5 text-xs text-slate-700 hover:bg-brand-50"
                      title="Remove from selection"
                    >
                      <span className="font-semibold">{vehicleLabel(candidate)}</span>
                      <span className="font-mono text-[11px] text-slate-500">{candidate.vin}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="btn-primary" onClick={() => void compare()} disabled={selected.length < 2 || comparing}>
                    {comparing ? "Comparing…" : "Compare Selected Records"}
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => setSelected([])} disabled={selected.length === 0}>
                    Clear Selection
                  </button>
                </div>
                {selected.length < 2 ? <p className="mt-2 text-xs text-slate-500">Select at least two records to compare.</p> : null}
              </div>
            ) : null}

            <form onSubmit={runSearch} className="mt-4 flex flex-col gap-2 min-[420px]:flex-row">
              <div className="relative flex-1">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  className="input pl-9"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by VIN, year/make/model, customer, deal number or dealership"
                  aria-label="Search vehicles for merge"
                  autoComplete="off"
                />
              </div>
              <button type="submit" className="btn-secondary" disabled={searching}>
                {searching ? "Searching…" : "Search Vehicles"}
              </button>
            </form>

            <div className="mt-4 max-h-[420px] space-y-2 overflow-y-auto pr-1" data-merge-candidate-list>
              {list.length === 0 ? (
                <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">No active vehicles match this search.</p>
              ) : (
                list.map((candidate) => {
                  const checked = selected.includes(candidate.id);
                  return (
                    <label
                      key={candidate.id}
                      className={`flex min-h-[56px] cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${checked ? "border-brand-300 bg-brand-50/60" : "border-slate-200 bg-white hover:bg-slate-50"}`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 h-5 w-5 shrink-0"
                        checked={checked}
                        onChange={() => toggle(candidate.id)}
                        aria-label={`Select ${vehicleLabel(candidate)} ${candidate.vin}`}
                      />
                      <span className="min-w-0">
                        <span className="block font-semibold text-slate-900">{vehicleLabel(candidate)}</span>
                        <span className="block break-all font-mono text-xs text-slate-600">VIN {candidate.vin}</span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          {[candidate.dealership_location || "Unassigned", candidate.customer_name, VEHICLE_STATUSES.label(candidate.status)].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </section>

          {suggested.length > 0 ? (
            <section className="card p-4" data-merge-suggestions>
              <h2 className="text-base font-bold text-slate-900">Potential duplicate candidates</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Grouped by matching VIN or matching year, make, model and dealership. Review before selecting. Matching alone never authorizes a merge.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                {suggested.map((candidate) => (
                  <div key={candidate.id} className="flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/50 p-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">{vehicleLabel(candidate)}</p>
                      <p className="break-all font-mono text-xs text-slate-600">VIN {candidate.vin}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{candidate.dealership_location || "Unassigned"} · {candidate.match_reasons.join(" · ")}</p>
                    </div>
                    <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => addGroup([candidate.id])}>
                      {selected.includes(candidate.id) ? "Selected" : "Select"}
                    </button>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Select two or more records from the list above, then choose Compare Selected Records.
              </p>
            </section>
          ) : null}
        </>
      ) : (
        <>
          <section className="card p-4" data-merge-compare>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Step 2 &amp; 3 — Compare records and select the primary record</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Conflicting fields are highlighted in amber. Choose the record that will remain as the primary vehicle.
                </p>
              </div>
              <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => setComparisons(null)}>
                ← Change selected records
              </button>
            </div>

            <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="sticky left-0 z-10 min-w-[150px] bg-slate-50 px-3 py-3 font-semibold">Field</th>
                    {comparisons.map((vehicle) => (
                      <th key={vehicle.id} className={`min-w-[220px] px-3 py-3 align-top ${primaryId === vehicle.id ? "bg-brand-50" : ""}`}>
                        <label className="flex cursor-pointer items-start gap-2 normal-case tracking-normal">
                          <input
                            type="radio"
                            name="merge-primary"
                            className="mt-1 h-4 w-4"
                            checked={primaryId === vehicle.id}
                            onChange={() => setPrimaryId(vehicle.id)}
                            aria-label={`Use ${vehicleLabel(vehicle)} as primary record`}
                          />
                          <span>
                            <span className="block font-bold text-slate-900">{vehicleLabel(vehicle)}</span>
                            <span className="mt-0.5 block break-all font-mono text-[11px] text-slate-600">VIN {vehicle.vin}</span>
                            {primaryId === vehicle.id ? <span className="mt-1 inline-block rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold text-white">PRIMARY RECORD</span> : <span className="mt-1 inline-block text-[10px] text-slate-500">Select as primary</span>}
                          </span>
                        </label>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(["vin", "year", "make", "model", "trim", "body_style", "exterior_color", "status", "dealership_location", "vehicle_location", "deal_number", "notes"] as const).map((field) => {
                    const values = comparisons.map((vehicle) => keyFor(vehicle[field]));
                    const conflict = new Set(values).size > 1;
                    return (
                      <tr key={field} className={conflict ? "bg-amber-50/70" : ""}>
                        <th className="sticky left-0 z-10 bg-inherit px-3 py-2 font-semibold text-slate-700">
                          {FIELD_LABELS[field] || field}
                          {conflict ? <span className="mt-0.5 block text-[10px] font-bold uppercase text-amber-700">Conflicting</span> : null}
                        </th>
                        {comparisons.map((vehicle) => (
                          <td key={vehicle.id} className="break-words px-3 py-2 text-slate-800">
                            {displayValue(field, vehicle[field])}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                  <tr>
                    <th className="sticky left-0 z-10 bg-white px-3 py-2 font-semibold text-slate-700">Customer associations</th>
                    {comparisons.map((vehicle) => (
                      <td key={vehicle.id} className="px-3 py-2 text-xs text-slate-700">
                        {vehicle.customers.length === 0 ? "—" : vehicle.customers.map((customer) => (
                          <span key={customer.id} className="block">{customer.name}{customer.is_current ? " (current)" : ""}{customer.relationship ? ` · ${customer.relationship}` : ""}</span>
                        ))}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th className="sticky left-0 z-10 bg-white px-3 py-2 font-semibold text-slate-700">Title information</th>
                    {comparisons.map((vehicle) => (
                      <td key={vehicle.id} className="px-3 py-2 text-xs text-slate-700">
                        {vehicle.title ? (
                          <>
                            <span className="block">Status: {vehicle.title.title_status || "—"}{vehicle.title.title_state ? ` · ${vehicle.title.title_state}` : ""}</span>
                            <span className="block">State: {vehicle.title.title_state || "—"} · Title #: {vehicle.title.title_number || "—"}</span>
                            <span className="block">Holder: {vehicle.title.title_holder || "—"}</span>
                            <span className="block">Physical location: {vehicle.title.physical_location || "—"}</span>
                            <span className="block">Custodian: {vehicle.title.physical_custodian || "—"}</span>
                          </>
                        ) : "No title record"}
                      </td>
                    ))}
                  </tr>
                  {([
                    ["Title transactions", (c: Comparison) => c.counts.titleTransactions],
                    ["Documents", (c: Comparison) => c.counts.documents],
                    ["Expenses", (c: Comparison) => c.counts.expenses],
                    ["Activity history", (c: Comparison) => c.activityCount],
                    ["Title records", (c: Comparison) => c.counts.titleRecords],
                    ["Title custody movements", (c: Comparison) => c.counts.titleMovements],
                    ["BMV submissions", (c: Comparison) => c.counts.bmvSubmissions],
                    ["Payment / earnings records", (c: Comparison) => c.counts.earnings],
                    ["Customer transfers", (c: Comparison) => c.counts.transfers],
                    ["Deals", (c: Comparison) => c.counts.deals],
                    ["Customer associations", (c: Comparison) => c.counts.customerLinks],
                  ] as Array<[string, (c: Comparison) => number]>).map(([label, getter]) => (
                    <tr key={label}>
                      <th className="sticky left-0 z-10 bg-white px-3 py-2 font-semibold text-slate-700">{label}</th>
                      {comparisons.map((vehicle) => (
                        <td key={vehicle.id} className="px-3 py-2 font-semibold text-slate-800">{getter(vehicle)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card p-4" data-merge-review>
            <h2 className="text-base font-bold text-slate-900">Step 4 — Review information and resolve conflicting fields</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              The primary record keeps its values by default. Choose another record&apos;s value only where it should replace the primary value.
            </p>
            {conflicts.length === 0 ? (
              <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                No conflicting fields were found in the compared vehicle fields.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {conflicts.map((field) => {
                  const unique = Array.from(
                    new Map(comparisons.map((vehicle) => [keyFor(vehicle[field]), vehicle[field]] as const)).entries(),
                  );
                  const primaryVehicle = comparisons.find((vehicle) => vehicle.id === primaryId) ?? comparisons[0];
                  return (
                    <div key={field} className="grid grid-cols-1 gap-2 rounded-lg border border-amber-200 bg-amber-50/40 p-3 sm:grid-cols-[220px_1fr] sm:items-center">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{FIELD_LABELS[field] || field}</p>
                        <p className="text-xs text-amber-800">Conflicting values</p>
                      </div>
                      <select
                        className="input"
                        aria-label={`Resolve ${FIELD_LABELS[field] || field}`}
                        value={resolutions[field] ?? keyFor(primaryVehicle[field])}
                        onChange={(event) => setResolutions((current) => ({ ...current, [field]: event.target.value }))}
                      >
                        {unique.map(([encoded, value]) => (
                          <option key={encoded} value={encoded}>
                            {displayValue(field, value)}{encoded === keyFor(primaryVehicle[field]) ? " (primary value)" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-sm font-bold text-slate-900">Step 5 — Confirm merge</p>
              <p className="mt-1 text-xs text-slate-600">
                The primary record is <span className="font-semibold">{vehicleLabel(comparisons.find((v) => v.id === primaryId) ?? comparisons[0])}</span>.
                The secondary vehicle {comparisons.length - 1 === 1 ? "record" : "records"} will be archived and their associated records consolidated into the primary vehicle.
                All independent title transactions keep their original transaction identifiers and are never combined. Documents, expenses, title custody history, BMV records, notes, customer and dealer associations, vehicle location history and audit history are preserved.
              </p>
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-600">
                {comparisons.filter((vehicle) => vehicle.id !== primaryId).map((vehicle) => (
                  <li key={vehicle.id}>Archived secondary: {vehicleLabel(vehicle)} · VIN {vehicle.vin}</li>
                ))}
              </ul>
              <label className="mt-3 flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-800">
                <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={merging} />
                <span>I reviewed the comparison and confirm that secondary records will be archived and consolidated into the primary vehicle.</span>
              </label>
              <label className="label mt-3" htmlFor="merge-confirm-text">Type MERGE to confirm</label>
              <input
                id="merge-confirm-text"
                className="input font-mono"
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value)}
                placeholder="MERGE"
                autoComplete="off"
                disabled={merging}
              />
              {mergeError ? (
                <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                  <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" /> <span>{mergeError}</span>
                </div>
              ) : null}
              <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" className="btn-secondary" onClick={() => setComparisons(null)} disabled={merging}>Cancel</button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void submitMerge()}
                  disabled={!primaryId || !confirmed || confirmText !== "MERGE" || merging || comparisons.length < 2}
                  data-confirm-merge
                >
                  {merging ? "Merging…" : "Confirm Merge"}
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
