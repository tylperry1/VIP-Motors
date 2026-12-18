"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon, UploadIcon } from "./Icons";
import { Badge } from "./Badge";
import type { BulkVinImportResult, BulkVinPreview, BulkVinRow, BulkVinRowStatus, BulkVinSummary } from "@/lib/bulk-vin-import";
import type { Tone } from "@/lib/constants";

type LocationOption = { id: string; name: string };

const STATUS_META: Record<BulkVinRowStatus, { label: string; tone: Tone }> = {
  ready: { label: "Ready to import", tone: "blue" },
  imported: { label: "Imported", tone: "green" },
  already_exists: { label: "Skipped — already exists", tone: "yellow" },
  duplicate_in_list: { label: "Skipped — duplicate in list", tone: "yellow" },
  invalid: { label: "Invalid VIN", tone: "red" },
  decode_failed: { label: "Could not decode", tone: "slate" },
  failed: { label: "Import failed", tone: "red" },
};

const SUMMARY_CARDS: Array<{ key: keyof BulkVinSummary; label: string }> = [
  { key: "totalSubmitted", label: "Total VINs submitted" },
  { key: "decoded", label: "Successfully decoded" },
  { key: "imported", label: "Successfully imported" },
  { key: "skippedExisting", label: "Skipped — already existed" },
  { key: "skippedDuplicate", label: "Skipped — duplicate in list" },
  { key: "invalid", label: "Invalid VINs" },
  { key: "decodeFailed", label: "Could not be decoded" },
  { key: "failed", label: "Failed imports" },
];

export function BulkVinImportPanel({
  locations,
  defaultLocationId,
}: {
  locations: LocationOption[];
  defaultLocationId: string;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
  const [fileName, setFileName] = useState("");
  const [locationId, setLocationId] = useState(defaultLocationId);
  const [preview, setPreview] = useState<BulkVinPreview | null>(null);
  const [result, setResult] = useState<BulkVinImportResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeResult = result ?? preview;
  const rows = activeResult?.rows ?? [];
  const readyRows = preview && !result ? preview.rows.filter((row) => row.status === "ready") : [];
  const skippedRows = rows.filter((row) => row.status !== "ready" && row.status !== "imported");

  function clearOutcome() {
    setPreview(null);
    setResult(null);
    setError(null);
  }

  async function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setError("The VIN list file is larger than 1 MB. Split it into smaller files.");
      event.target.value = "";
      return;
    }
    try {
      const text = await file.text();
      setInput(text);
      setFileName(file.name);
      clearOutcome();
    } catch {
      setError("The VIN list file could not be read.");
    } finally {
      event.target.value = "";
    }
  }

  async function runPreview() {
    if (!input.trim()) {
      setError("Paste or upload at least one VIN to check.");
      return;
    }
    setBusy("preview");
    setError(null);
    setResult(null);
    try {
      const response = await fetch("/api/vehicles/bulk-import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input }),
      });
      const data = (await response.json().catch(() => ({}))) as Partial<BulkVinPreview> & { error?: string };
      if (!response.ok || !data.summary || !Array.isArray(data.rows)) {
        setPreview(null);
        setError(data.error ?? "The VIN list could not be checked.");
        return;
      }
      setPreview({ summary: data.summary, rows: data.rows });
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function runImport() {
    if (!preview || readyRows.length === 0) return;
    if (!locationId) {
      setError("Select a dealership location before importing.");
      return;
    }
    setBusy("import");
    setError(null);
    try {
      const response = await fetch("/api/vehicles/bulk-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, location_id: locationId }),
      });
      const data = (await response.json().catch(() => ({}))) as Partial<BulkVinImportResult> & { error?: string };
      if (!response.ok || !data.summary || !Array.isArray(data.rows)) {
        setError(data.error ?? "The vehicles could not be imported.");
        return;
      }
      setResult({
        summary: data.summary,
        rows: data.rows,
        importedVehicles: data.importedVehicles ?? [],
      });
      setPreview(null);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  function resetList() {
    setInput("");
    setFileName("");
    setPreview(null);
    setResult(null);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  return (
    <div className="space-y-5">
      <section className="card p-4 sm:p-6" aria-label="Bulk VIN import list">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Paste or upload VINs</h2>
            <p className="mt-1 text-sm text-slate-500">
              Enter one VIN per line, or separate VINs with commas or spaces. Upload a .txt or .csv list if you
              prefer. Existing vehicles are never overwritten, and duplicate VINs are skipped automatically.
            </p>
          </div>
          <label
            htmlFor="bulk-vin-file"
            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-within:ring-2 focus-within:ring-brand-300"
          >
            <UploadIcon className="h-4 w-4" />
            {fileName ? "Change file" : "Upload list"}
            <input
              ref={fileInputRef}
              id="bulk-vin-file"
              type="file"
              accept=".txt,.csv,text/plain,text/csv"
              className="sr-only"
              disabled={busy !== null}
              onChange={onFileChange}
            />
          </label>
        </div>
        {fileName ? (
          <p className="mt-2 text-xs text-slate-500">
            Loaded from <span className="font-medium text-slate-700">{fileName}</span>. You can edit the list below.
          </p>
        ) : null}

        <div className="mt-4">
          <label htmlFor="bulk-vin-input" className="label">
            VIN list
          </label>
          <textarea
            id="bulk-vin-input"
            className="input min-h-[180px] w-full resize-y font-mono text-base leading-7 sm:text-sm"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              if (preview || result || error) clearOutcome();
            }}
            placeholder={"1HGCM82633A004352\n2HGCM82633A004353\n3HGCM82633A004354"}
            spellCheck={false}
            autoCapitalize="characters"
            autoComplete="off"
            disabled={busy !== null}
          />
          <p className="mt-1 text-xs text-slate-500">
            VINs are trimmed and converted to uppercase before comparison. Up to 200 VINs per batch.
          </p>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-end">
          <div>
            <label htmlFor="bulk-vin-location" className="label">
              Dealership location
            </label>
            <select
              id="bulk-vin-location"
              className="input"
              value={locationId}
              onChange={(event) => setLocationId(event.target.value)}
              disabled={busy !== null || locations.length === 0}
            >
              {locations.length === 0 ? <option value="">No active dealership locations</option> : null}
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Imported vehicles and their new title records use this dealership location.
            </p>
          </div>
          <div className="flex flex-col gap-2 min-[420px]:flex-row sm:justify-end">
            {input.trim() ? (
              <button type="button" className="btn-secondary w-full sm:w-auto" onClick={resetList} disabled={busy !== null}>
                Clear list
              </button>
            ) : null}
            <button
              type="button"
              className="btn-primary w-full sm:w-auto"
              onClick={runPreview}
              disabled={busy !== null || !input.trim() || locations.length === 0}
            >
              {busy === "preview" ? "Checking VINs…" : "Check & decode VINs"}
            </button>
          </div>
        </div>

        {error ? (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}
      </section>

      {activeResult ? (
        <>
          <section className="card p-4 sm:p-6" aria-label="Import summary">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {result ? "Import complete" : "Review before importing"}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {result
                    ? result.summary.imported > 0
                      ? `${result.summary.imported} vehicle${result.summary.imported === 1 ? "" : "s"} imported to ${locations.find((location) => location.id === locationId)?.name ?? "the selected location"}.`
                      : "No new vehicles were imported from this list."
                    : readyRows.length > 0
                      ? `${readyRows.length} decoded vehicle${readyRows.length === 1 ? " is" : "s are"} ready. Review the details below, then import.`
                      : "No vehicles are ready to import from this list."}
                </p>
              </div>
              {preview && !result && readyRows.length > 0 ? (
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                  <button
                    type="button"
                    className="btn-primary min-h-[52px] w-full text-base sm:w-auto"
                    onClick={runImport}
                    disabled={busy !== null || !locationId}
                  >
                    {busy === "import"
                      ? "Importing…"
                      : `Import ${readyRows.length} vehicle${readyRows.length === 1 ? "" : "s"}`}
                  </button>
                </div>
              ) : null}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {SUMMARY_CARDS.map((card) => (
                <div key={card.key} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{card.label}</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{activeResult.summary[card.key]}</p>
                </div>
              ))}
            </div>

            {result ? (
              <div className="mt-4 flex flex-col gap-2 min-[420px]:flex-row sm:justify-end">
                <button type="button" className="btn-secondary w-full sm:w-auto" onClick={resetList}>
                  Import another list
                </button>
              </div>
            ) : null}
          </section>

          <section className="card p-4 sm:p-5" aria-label="VIN list results">
            <h2 className="text-base font-semibold text-slate-900">
              {result ? "Processed VINs" : "Decoded vehicles and skipped VINs"}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Every submission is listed with its result. Skipped VINs show the exact reason.
            </p>
            <ul className="mt-4 space-y-3">
              {rows.map((row) => (
                <BulkVinResultRow key={`${row.position}-${row.input}`} row={row} />
              ))}
            </ul>
          </section>

          {skippedRows.length > 0 ? (
            <section className="card p-4 sm:p-5" aria-label="Skipped VINs">
              <h2 className="text-base font-semibold text-slate-900">Skipped VINs</h2>
              <p className="mt-1 text-xs text-slate-500">These VINs were not imported. No existing vehicle was changed.</p>
              <ul className="mt-3 divide-y divide-slate-100">
                {skippedRows.map((row) => (
                  <li key={`skipped-${row.position}-${row.input}`} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <span className="font-mono font-semibold text-slate-900 break-all">{row.vin || row.input}</span>
                    <span className="text-slate-600 sm:text-right">
                      {STATUS_META[row.status].label}: {row.reason ?? "Skipped."}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function BulkVinResultRow({ row }: { row: BulkVinRow }) {
  const meta = STATUS_META[row.status];
  const decodedLabel = row.make || row.model ? `${row.year ?? ""} ${row.make ?? ""} ${row.model ?? ""}`.trim() : "";
  return (
    <li className="rounded-lg border border-slate-200 p-3 sm:p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p className="font-mono text-sm font-semibold text-slate-900 break-all">{row.vin || row.input}</p>
          {row.input !== row.vin ? <p className="mt-1 text-xs text-slate-500 break-all">Submitted as: {row.input}</p> : null}
          {decodedLabel ? (
            <p className="mt-1 text-sm text-slate-700">
              {decodedLabel}
              {row.trim ? ` · ${row.trim}` : ""}
              {row.bodyStyle ? ` · ${row.bodyStyle}` : ""}
            </p>
          ) : null}
          {row.reason ? <p className="mt-1 text-xs text-slate-600">{row.reason}</p> : null}
        </div>
        <Badge tone={meta.tone} className="self-start">{meta.label}</Badge>
      </div>
    </li>
  );
}
