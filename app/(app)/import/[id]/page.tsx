import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeftIcon } from "@/components/Icons";
import { requirePageUser } from "@/lib/auth";
import { getImportBatch, listReferenceRows } from "@/lib/excel-import";
import { formatDateTime } from "@/lib/format";
import { canOverrideDuplicate } from "@/lib/roles";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: "Import Summary" };

export default async function ImportBatchPage({ params }: Params) {
  const user = await requirePageUser();
  if (!canOverrideDuplicate(user.role)) redirect("/dashboard");

  const { id } = await params;
  if (!isUuid(id)) notFound();

  const batch = await getImportBatch(id);
  if (!batch) notFound();

  const references = await listReferenceRows(id, 300);
  const summary = batch.summary;
  const importedTotal =
    (summary.imported?.titles ?? 0) + (summary.imported?.submissions ?? 0) + (summary.imported?.expenses ?? 0);

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/import" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-700">
        <ChevronLeftIcon className="h-4 w-4" />
        Back to Excel Import
      </Link>

      <div className="mt-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Import Summary</h1>
        <p className="mt-1 text-sm text-slate-500">
          {batch.filename} · {formatDateTime(batch.created_at)} · {batch.uploaded_by_name ?? "Unknown user"}
        </p>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {[
          { label: "Imported", value: importedTotal },
          { label: "Titles", value: summary.imported?.titles ?? 0 },
          { label: "Titles Out", value: summary.imported?.submissions ?? 0 },
          { label: "Expenses", value: summary.imported?.expenses ?? 0 },
          { label: "Skipped", value: summary.skipped ?? 0 },
          { label: "Duplicates", value: summary.duplicates ?? 0 },
          { label: "Needs review", value: summary.review ?? 0 },
        ].map((tile) => (
          <div key={tile.label} className="card px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{tile.label}</p>
            <p className="mt-1 text-xl font-bold text-slate-900">{tile.value}</p>
          </div>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Missing VIN</p>
          <p className="mt-1 text-xl font-bold text-slate-900">{summary.missingVin ?? 0}</p>
        </div>
        <div className="card px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Invalid records</p>
          <p className="mt-1 text-xl font-bold text-slate-900">{summary.invalid ?? 0}</p>
        </div>
        <div className="card px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Reference sheets</p>
          <p className="mt-1 text-xl font-bold text-slate-900">{summary.referenceSheets?.length ?? 0}</p>
        </div>
        <div className="card px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Sheet count</p>
          <p className="mt-1 text-xl font-bold text-slate-900">{summary.sheets?.length ?? 0}</p>
        </div>
      </div>

      <section className="mt-6 card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Sheet Results</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th scope="col" className="px-4 py-3 font-semibold">Sheet</th>
                <th scope="col" className="px-4 py-3 font-semibold">Rows</th>
                <th scope="col" className="px-4 py-3 font-semibold">Titles</th>
                <th scope="col" className="px-4 py-3 font-semibold">Titles Out</th>
                <th scope="col" className="px-4 py-3 font-semibold">Expenses</th>
                <th scope="col" className="px-4 py-3 font-semibold">Skipped</th>
                <th scope="col" className="px-4 py-3 font-semibold">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(summary.sheets ?? []).map((sheet) => (
                <tr key={sheet.name} className="bg-white">
                  <td className="px-4 py-3 font-medium text-slate-800">{sheet.name}</td>
                  <td className="px-4 py-3 text-slate-600">{sheet.rows}</td>
                  <td className="px-4 py-3 text-slate-600">{sheet.importedVehicles}</td>
                  <td className="px-4 py-3 text-slate-600">{sheet.importedSubmissions}</td>
                  <td className="px-4 py-3 text-slate-600">{sheet.importedExpenses}</td>
                  <td className="px-4 py-3 text-slate-600">{sheet.skipped}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{sheet.note ?? ""}</td>
                </tr>
              ))}
              {(summary.sheets ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-sm text-slate-500">
                    No sheet details were recorded for this import.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      {(summary.issues ?? []).length > 0 ? (
        <section className="mt-6 card overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Records Requiring Attention</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Up to 300 issues are listed. Skipped rows are preserved below and in the database.
            </p>
          </div>
          <ul className="max-h-[420px] divide-y divide-slate-100 overflow-y-auto">
            {(summary.issues ?? []).map((issue, index) => (
              <li key={`${issue.sheet}-${issue.row}-${index}`} className="flex flex-col gap-1 px-5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
                <span className="font-medium text-slate-700">
                  {issue.sheet} · row {issue.row}
                </span>
                <span className="text-slate-500">{issue.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-6 card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Preserved Reference Rows</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Sheet24, zzzz, CVR and rows that need manual review. The first {references.length} are shown.
          </p>
        </div>
        <div className="max-h-[560px] overflow-auto">
          <table className="w-full min-w-[720px] border-collapse text-left text-[12px]">
            <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-semibold">Sheet</th>
                <th scope="col" className="px-4 py-2.5 font-semibold">Row</th>
                <th scope="col" className="px-4 py-2.5 font-semibold">Reason</th>
                <th scope="col" className="px-4 py-2.5 font-semibold">Data</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {references.map((row) => (
                <tr key={row.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-2 font-medium text-slate-700">{row.sheet_name}</td>
                  <td className="px-4 py-2 text-slate-500">{row.row_number ?? "—"}</td>
                  <td className="px-4 py-2 text-slate-500">{row.reason ?? ""}</td>
                  <td className="px-4 py-2">
                    <code className="block max-w-[520px] break-words text-[10px] text-slate-600">
                      {JSON.stringify(row.data)}
                    </code>
                  </td>
                </tr>
              ))}
              {references.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-sm text-slate-500">
                    No reference rows were preserved for this import.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
