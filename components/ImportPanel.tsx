"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { AlertIcon, CheckCircleIcon, UploadIcon } from "./Icons";
import type { ImportSummary } from "@/lib/excel-import";

export function ImportPanel() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ batchId: string; summary: ImportSummary } | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) {
      setError("Choose an .xlsx workbook first.");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError("The workbook is larger than 4 MB. Split it into smaller workbooks and import each one.");
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);

    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch("/api/import", { method: "POST", body });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        batchId?: string;
        summary?: ImportSummary;
      };
      if (!response.ok || !payload.summary || !payload.batchId) {
        setError(payload.error ?? "The workbook could not be imported.");
        return;
      }
      setResult({ batchId: payload.batchId, summary: payload.summary });
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-5 sm:p-6">
      <h2 className="text-base font-semibold text-slate-900">Import Workbook</h2>
      <p className="mt-1 text-sm text-slate-500">
        Upload <span className="font-medium">VIP MOTORS TITLE .xlsx</span>. Existing records are never modified or
        deleted, and duplicate VINs are skipped. The original workbook stays on your computer.
      </p>

      <form onSubmit={submit} className="mt-4">
        <label
          htmlFor="workbook"
          className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-4 py-8 text-center transition-colors hover:border-brand-400 hover:bg-brand-50/40"
        >
          <UploadIcon className="h-6 w-6 text-slate-400" />
          <span className="mt-2 text-sm font-semibold text-slate-700">
            {file ? file.name : "Choose an Excel workbook"}
          </span>
          <span className="mt-1 text-xs text-slate-500">
            {file ? `${Math.round(file.size / 1024)} KB selected` : ".xlsx or .xlsm · up to 4 MB"}
          </span>
          <input
            ref={inputRef}
            id="workbook"
            type="file"
            accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            disabled={busy}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setError(null);
            }}
          />
        </label>

        {error ? (
          <p role="alert" className="mt-3 flex items-start gap-2 text-sm font-medium text-red-600">
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Sheets mapped: VIP IN, VIP OH, VIP Cincy, Titles Out, Wholesale, MISC., Charge Offs, Charge Off - Repos,
            Missing, REIMBURSTMENTS 2026. CVR, Sheet24 and zzzz are preserved as reference data.
          </p>
          <button type="submit" className="btn-primary shrink-0" disabled={busy || !file}>
            {busy ? "Importing…" : "Import Workbook"}
          </button>
        </div>

        {busy ? (
          <p className="mt-3 text-xs text-slate-500">
            Reading every sheet, skipping empty rows and checking duplicates. This can take a minute for a large
            workbook.
          </p>
        ) : null}
      </form>

      {result ? (
        <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
            <CheckCircleIcon className="h-4 w-4" />
            Import complete
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <p className="rounded-md bg-white px-3 py-2">
              <span className="block text-[10px] uppercase tracking-wide text-slate-500">Titles imported</span>
              <span className="text-base font-bold text-slate-900">{result.summary.imported.titles}</span>
            </p>
            <p className="rounded-md bg-white px-3 py-2">
              <span className="block text-[10px] uppercase tracking-wide text-slate-500">Titles Out</span>
              <span className="text-base font-bold text-slate-900">{result.summary.imported.submissions}</span>
            </p>
            <p className="rounded-md bg-white px-3 py-2">
              <span className="block text-[10px] uppercase tracking-wide text-slate-500">Expenses</span>
              <span className="text-base font-bold text-slate-900">{result.summary.imported.expenses}</span>
            </p>
            <p className="rounded-md bg-white px-3 py-2">
              <span className="block text-[10px] uppercase tracking-wide text-slate-500">Skipped</span>
              <span className="text-base font-bold text-slate-900">{result.summary.skipped}</span>
            </p>
            <p className="rounded-md bg-white px-3 py-2">
              <span className="block text-[10px] uppercase tracking-wide text-slate-500">Duplicates</span>
              <span className="text-base font-bold text-slate-900">{result.summary.duplicates}</span>
            </p>
            <p className="rounded-md bg-white px-3 py-2">
              <span className="block text-[10px] uppercase tracking-wide text-slate-500">Missing VIN</span>
              <span className="text-base font-bold text-slate-900">{result.summary.missingVin}</span>
            </p>
            <p className="rounded-md bg-white px-3 py-2">
              <span className="block text-[10px] uppercase tracking-wide text-slate-500">Invalid</span>
              <span className="text-base font-bold text-slate-900">{result.summary.invalid}</span>
            </p>
            <p className="rounded-md bg-white px-3 py-2">
              <span className="block text-[10px] uppercase tracking-wide text-slate-500">Needs review</span>
              <span className="text-base font-bold text-slate-900">{result.summary.review}</span>
            </p>
          </div>
          <Link href={`/import/${result.batchId}`} className="mt-3 inline-block text-xs font-semibold text-emerald-800 underline">
            View import summary and reference rows
          </Link>
        </div>
      ) : null}
    </div>
  );
}
