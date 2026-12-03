import type { Metadata } from "next";
import Link from "next/link";
import { DownloadIcon, FileIcon, SearchIcon } from "@/components/Icons";
import { DOCUMENT_CATEGORIES, documentCategoryLabel } from "@/lib/constants";
import { listDocuments } from "@/lib/documents";
import { formatBytes, formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Documents & Receipts" };

type SearchParams = Promise<{ search?: string; category?: string; page?: string }>;

function linkedRecords(document: {
  customer_id: string | null;
  customer_name: string | null;
  customer_number: string | null;
  vehicle_id: string | null;
  vehicle_label: string | null;
  vin: string | null;
  deal_id: string | null;
  deal_number: string | null;
  total_loss_id: string | null;
  total_loss_claim: string | null;
  expense_id: string | null;
  expense_description: string | null;
  title_submission_id: string | null;
  submission_vehicle_id: string | null;
  submission_vehicle_label: string | null;
  submission_vin: string | null;
}) {
  const links: { href: string; label: string }[] = [];
  if (document.customer_id) {
    links.push({
      href: `/customers/${document.customer_id}`,
      label: document.customer_name
        ? `${document.customer_name}${document.customer_number ? ` (${document.customer_number})` : ""}`
        : "Customer",
    });
  }
  if (document.vehicle_id) {
    links.push({
      href: `/vehicles/${document.vehicle_id}`,
      label: document.vehicle_label ? `${document.vehicle_label} · ${document.vin ?? ""}` : "Vehicle",
    });
  }
  if (document.deal_id) links.push({ href: `/deals/${document.deal_id}`, label: `Deal ${document.deal_number ?? ""}` });
  if (document.total_loss_id) {
    links.push({
      href: `/total-loss/${document.total_loss_id}`,
      label: `Claim ${document.total_loss_claim ?? ""}`,
    });
  }
  if (document.expense_id) {
    links.push({ href: `/expenses/${document.expense_id}`, label: document.expense_description ?? "Expense" });
  }
  if (document.title_submission_id) {
    const vehicle = document.submission_vehicle_label;
    links.push({
      href: document.submission_vehicle_id ? `/vehicles/${document.submission_vehicle_id}?tab=titles-out` : "/titles-out",
      label: vehicle
        ? `Title submission · ${vehicle}${document.submission_vin ? ` · ${document.submission_vin}` : ""}`
        : "Title submission",
    });
  }
  return links;
}

export default async function DocumentsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const search = params.search ?? "";
  const category = params.category ?? "";
  const page = Number(params.page ?? "1") || 1;
  const result = await listDocuments({ search, category, page, pageSize: 30 });

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Documents & Receipts</h1>
          <p className="mt-1 text-sm text-slate-500">
            One library for every uploaded file. Documents also appear on each linked customer, vehicle, deal,
            title, total-loss case and expense.
          </p>
        </div>
      </div>

      <form method="get" className="mt-6 card grid grid-cols-1 gap-2 p-3 sm:grid-cols-[1fr_220px_auto_auto]">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="search"
            name="search"
            defaultValue={search}
            placeholder="Search file name or category…"
            className="input pl-9"
            aria-label="Search documents"
          />
        </div>
        <select name="category" defaultValue={category} className="input" aria-label="Filter by category">
          <option value="">All categories</option>
          {DOCUMENT_CATEGORIES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button type="submit" className="btn-secondary">
          Filter
        </button>
        {search || category ? (
          <Link href="/documents" className="btn-secondary justify-center">
            Clear
          </Link>
        ) : null}
      </form>

      <div className="mt-4 card overflow-hidden">
        <div className="hidden grid-cols-[2fr_1fr_1fr_1fr_40px] gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500 lg:grid">
          <span>Document</span>
          <span>Linked records</span>
          <span>Uploaded by</span>
          <span>Uploaded</span>
          <span />
        </div>
        <ul className="divide-y divide-slate-100">
          {result.documents.map((document) => {
            const links = linkedRecords(document);
            return (
              <li key={document.id} className="grid grid-cols-1 gap-3 px-5 py-4 lg:grid-cols-[2fr_1fr_1fr_1fr_40px] lg:items-center">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                    <FileIcon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{document.original_filename}</p>
                    <p className="text-xs text-slate-500">
                      {documentCategoryLabel(document.document_category)} · {formatBytes(document.file_size)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {links.length > 0 ? (
                    links.map((link) => (
                      <Link
                        key={`${link.href}-${link.label}`}
                        href={link.href}
                        className="rounded-full bg-brand-50 px-2 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-100"
                      >
                        {link.label}
                      </Link>
                    ))
                  ) : (
                    <span className="text-xs text-slate-500">General dealership document</span>
                  )}
                </div>
                <p className="text-xs text-slate-600">{document.uploaded_by_name ?? "System"}</p>
                <p className="text-xs text-slate-600">{formatDateTime(document.created_at)}</p>
                <a
                  href={`/api/documents/${document.id}/file?download=1`}
                  className="icon-button justify-self-start lg:justify-self-end"
                  aria-label={`Download ${document.original_filename}`}
                  title="Download"
                >
                  <DownloadIcon className="h-4 w-4" />
                </a>
              </li>
            );
          })}
          {result.documents.length === 0 ? (
            <li className="px-5 py-16 text-center">
              <p className="text-sm font-medium text-slate-700">No documents found</p>
              <p className="mt-1 text-sm text-slate-500">
                Upload files from a customer, vehicle, deal, total-loss case or expense. They will appear here.
              </p>
            </li>
          ) : null}
        </ul>
      </div>

      <div className="mt-4 flex items-center justify-between text-sm text-slate-500">
        <p>
          Showing {result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1}–
          {Math.min(result.page * result.pageSize, result.total)} of {result.total}
        </p>
        <div className="flex gap-2">
          {result.page > 1 ? (
            <Link
              href={`/documents?${new URLSearchParams({ ...(search ? { search } : {}), ...(category ? { category } : {}), page: String(result.page - 1) }).toString()}`}
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              Previous
            </Link>
          ) : null}
          {result.page < result.totalPages ? (
            <Link
              href={`/documents?${new URLSearchParams({ ...(search ? { search } : {}), ...(category ? { category } : {}), page: String(result.page + 1) }).toString()}`}
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              Next
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
