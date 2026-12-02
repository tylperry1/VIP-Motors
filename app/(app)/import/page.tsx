import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ImportPanel } from "@/components/ImportPanel";
import { requirePageUser } from "@/lib/auth";
import { listImportBatches } from "@/lib/excel-import";
import { formatDateTime } from "@/lib/format";
import { canOverrideDuplicate } from "@/lib/roles";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Excel Import" };

export default async function ImportPage() {
  const user = await requirePageUser();
  if (!canOverrideDuplicate(user.role)) redirect("/dashboard");

  const batches = await listImportBatches(10);

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Excel Import</h1>
      <p className="mt-1 text-sm text-slate-500">
        Bring the existing VIP Motors workbook into the title tracker. Source sheets and skipped rows are kept for
        historical traceability.
      </p>

      <div className="mt-6">
        <ImportPanel />
      </div>

      <section className="mt-6 card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">Import History</h2>
          <p className="mt-0.5 text-xs text-slate-500">Every import keeps its source file name and summary.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <th scope="col" className="px-4 py-3 font-semibold">Workbook</th>
                <th scope="col" className="px-4 py-3 font-semibold">Imported</th>
                <th scope="col" className="px-4 py-3 font-semibold">Skipped</th>
                <th scope="col" className="px-4 py-3 font-semibold">Review</th>
                <th scope="col" className="px-4 py-3 font-semibold">By</th>
                <th scope="col" className="px-4 py-3 font-semibold">When</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.map((batch) => {
                const summary = batch.summary ?? ({} as typeof batch.summary);
                return (
                  <tr key={batch.id} className="bg-white">
                    <td className="max-w-[240px] truncate px-4 py-3 font-medium text-slate-800">{batch.filename}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {(summary.imported?.titles ?? 0) + (summary.imported?.submissions ?? 0) + (summary.imported?.expenses ?? 0)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{summary.skipped ?? 0}</td>
                    <td className="px-4 py-3 text-slate-600">{summary.review ?? 0}</td>
                    <td className="px-4 py-3 text-slate-600">{batch.uploaded_by_name ?? "Unknown"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDateTime(batch.created_at)}</td>
                    <td className="px-4 py-3 text-right">
                      <Link href={`/import/${batch.id}`} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
                        View
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-500">
                    No workbooks have been imported yet.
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
