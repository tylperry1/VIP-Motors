import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/Badge";
import { SearchIcon } from "@/components/Icons";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { US_STATES } from "@/lib/constants";
import {
  DIRECTORY_TYPE_LABELS,
  DIRECTORY_TYPES,
  listDirectoryRecords,
  type DirectoryRecord,
  type DirectoryRecordType,
} from "@/lib/directory";
import { formatDate } from "@/lib/format";
import { listDealershipLocations, resolveLocationFilter } from "@/lib/location-filter";
import { isAdminRole } from "@/lib/roles";

type SearchParams = Record<string, string | string[] | undefined>;

const TYPE_TONES: Record<DirectoryRecordType, "blue" | "purple" | "green" | "yellow" | "slate"> = {
  customer: "blue",
  contact: "purple",
  dealer: "green",
  bmv_office: "yellow",
  location: "slate",
};

const TYPE_PAGES: Record<DirectoryRecordType, string> = {
  customer: "/directory/customers",
  contact: "/directory/contacts",
  dealer: "/directory/dealers",
  bmv_office: "/directory/bmv-offices",
  location: "/directory/locations",
};

export function allowedDirectoryTypes(access: Awaited<ReturnType<typeof loadAccessContext>>): DirectoryRecordType[] {
  const types: DirectoryRecordType[] = [];
  if (accessHas(access, "customers:view")) types.push("customer", "contact");
  if (accessHas(access, "dealers:view")) types.push("dealer");
  if (accessHas(access, "bmv:view")) types.push("bmv_office");
  if (accessHas(access, "administration:view") || accessHas(access, "administration:manage")) types.push("location");
  return types;
}

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function pagerHref(base: string, params: SearchParams, page: number): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "page" || value === undefined) continue;
    if (Array.isArray(value)) value.forEach((item) => query.append(key, item));
    else query.set(key, value);
  }
  query.set("page", String(page));
  return `${base}?${query.toString()}`;
}

function RecordRow({ record }: { record: DirectoryRecord }) {
  return (
    <>
      <article className="card p-4 lg:hidden" data-directory-record={record.record_type}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link href={record.href} className="inline-flex min-h-[44px] items-center break-words text-base font-bold text-slate-900 hover:text-brand-700">
              {record.title}
            </Link>
            <p className="mt-0.5 break-words text-xs text-slate-500">
              {[record.reference, record.dealership_location].filter(Boolean).join(" · ") || DIRECTORY_TYPE_LABELS[record.record_type]}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            <Badge tone={TYPE_TONES[record.record_type]}>{DIRECTORY_TYPE_LABELS[record.record_type]}</Badge>
            {!record.is_active ? <Badge tone="slate">Inactive</Badge> : null}
          </div>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Phone</dt>
            <dd className="mt-0.5 break-words text-slate-700">{record.phone || "—"}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Email</dt>
            <dd className="mt-0.5 break-all text-slate-700">{record.email || "—"}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Location</dt>
            <dd className="mt-0.5 break-words text-slate-700">
              {[record.address, record.city, record.state, record.zip].filter(Boolean).join(", ") || "—"}
            </dd>
          </div>
        </dl>
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">Updated {formatDate(record.updated_at)}</span>
          <Link href={record.href} className="btn-secondary btn-sm">
            Open profile
          </Link>
        </div>
      </article>
      <tr className="hidden hover:bg-slate-50/70 lg:table-row" data-directory-record={record.record_type}>
        <td className="px-4 py-3">
          <Link href={record.href} className="font-semibold text-slate-900 hover:text-brand-700">
            {record.title}
          </Link>
          <p className="mt-0.5 text-xs text-slate-500">
            {record.organization_names || record.reference || "—"}
          </p>
        </td>
        <td className="px-4 py-3">
          <Badge tone={TYPE_TONES[record.record_type]}>{DIRECTORY_TYPE_LABELS[record.record_type]}</Badge>
        </td>
        <td className="px-4 py-3 text-slate-600">{record.reference || "—"}</td>
        <td className="px-4 py-3 text-slate-600">
          <p>{record.phone || "—"}</p>
          <p className="break-all text-xs text-slate-500">{record.email || ""}</p>
        </td>
        <td className="px-4 py-3 text-slate-600">
          <p>{[record.city, record.state].filter(Boolean).join(", ") || "—"}</p>
          <p className="text-xs text-slate-500">{record.dealership_location || ""}</p>
        </td>
        <td className="px-4 py-3">
          <Badge tone={record.is_active ? "green" : "slate"}>{record.is_active ? "Active" : "Inactive"}</Badge>
        </td>
        <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(record.updated_at)}</td>
      </tr>
    </>
  );
}

export async function DirectoryListPage({
  fixedType,
  title,
  description,
  searchParams,
}: {
  fixedType?: DirectoryRecordType;
  title: string;
  description: string;
  searchParams: SearchParams;
}) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const allowedTypes = allowedDirectoryTypes(access);
  if (allowedTypes.length === 0) redirect("/dashboard");
  if (fixedType && !allowedTypes.includes(fixedType)) redirect("/directory");

  const location = await resolveLocationFilter(searchParams.locations, access);
  const basePath = fixedType ? TYPE_PAGES[fixedType] : "/directory";
  const filters = {
    search: single(searchParams.search),
    type: fixedType ?? single(searchParams.type),
    state: single(searchParams.state).toUpperCase(),
    dealership: single(searchParams.dealership),
    active: ["active", "inactive", "all"].includes(single(searchParams.active)) ? single(searchParams.active) : "active",
    sort: single(searchParams.sort),
    dir: single(searchParams.dir),
    page: Number(single(searchParams.page) || "1") || 1,
    pageSize: Number(single(searchParams.pageSize) || "25") || 25,
  };
  const [result, dealerships] = await Promise.all([
    listDirectoryRecords(filters, { allowedTypes, locationScope: location.scope }),
    listDealershipLocations(),
  ]);
  const canAddContact = accessHas(access, "customers:create");
  const canAddCustomer = accessHas(access, "customers:create");
  const canAddDealer = accessHas(access, "dealers:create");
  const canAddBmv = accessHas(access, "administration:edit") || accessHas(access, "bmv:create");
  const canAddLocation = accessHas(access, "administration:edit");
  const showDuplicates = isAdminRole(user.role) || accessHas(access, "administration:manage");
  const activeType = fixedType ?? (DIRECTORY_TYPES.includes(filters.type as DirectoryRecordType) ? (filters.type as DirectoryRecordType) : undefined);

  return (
    <div className="mx-auto max-w-7xl" data-directory-page={fixedType ?? "all"}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">Directory</p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
          <p className="mt-1 text-sm text-slate-500">{description} Showing {location.label}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAddCustomer ? <Link href="/customers?new=1" className="btn-primary btn-sm">+ Customer</Link> : null}
          {canAddContact ? <Link href="/directory/new?type=contact" className="btn-primary btn-sm">+ Contact</Link> : null}
          {canAddDealer ? <Link href="/dealers" className="btn-secondary btn-sm">+ Dealer</Link> : null}
          {canAddBmv ? <Link href="/settings/bmv-locations" className="btn-secondary btn-sm">+ BMV Office</Link> : null}
          {canAddLocation ? <Link href="/settings/locations" className="btn-secondary btn-sm">+ Location</Link> : null}
          {showDuplicates ? <Link href="/directory/duplicates" className="btn-secondary btn-sm">Duplicate review</Link> : null}
        </div>
      </div>

      <nav aria-label="Directory record types" className="mt-4 flex flex-wrap gap-1.5">
        <Link href="/directory" className={`inline-flex min-h-[40px] items-center rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset lg:min-h-0 ${!activeType ? "bg-navy-800 text-white ring-navy-800" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
          All Records
        </Link>
        {DIRECTORY_TYPES.filter((type) => allowedTypes.includes(type)).map((type) => (
          <Link
            key={type}
            href={TYPE_PAGES[type]}
            className={`inline-flex min-h-[40px] items-center rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset lg:min-h-0 ${activeType === type ? "bg-navy-800 text-white ring-navy-800" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}
          >
            {type === "bmv_office" ? "BMV Offices" : type === "customer" ? "Customers" : type === "contact" ? "Contacts" : type === "dealer" ? "Dealers" : "Locations"}
          </Link>
        ))}
      </nav>

      <form method="get" action={basePath} className="card mt-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <label htmlFor="directory-search" className="label">Search directory</label>
          <SearchIcon className="pointer-events-none absolute left-3 top-[38px] h-4 w-4 text-slate-400" />
          <input id="directory-search" name="search" defaultValue={filters.search} className="input pl-9" placeholder="Name, phone, email, license, state, address…" />
        </div>
        {!fixedType ? (
          <div>
            <label htmlFor="directory-type" className="label">Record type</label>
            <select id="directory-type" name="type" defaultValue={fixedType ?? filters.type} className="input">
              <option value="">All types</option>
              {DIRECTORY_TYPES.filter((type) => allowedTypes.includes(type)).map((type) => (
                <option key={type} value={type}>{DIRECTORY_TYPE_LABELS[type]}</option>
              ))}
            </select>
          </div>
        ) : (
          <input type="hidden" name="type" value={fixedType} />
        )}
        <div>
          <label htmlFor="directory-state" className="label">State</label>
          <select id="directory-state" name="state" defaultValue={filters.state} className="input">
            <option value="">All states</option>
            {US_STATES.map((state) => (
              <option key={state.code} value={state.code}>{state.code} — {state.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="directory-dealership" className="label">Dealership</label>
          <select id="directory-dealership" name="dealership" defaultValue={filters.dealership} className="input">
            <option value="">All dealerships</option>
            {dealerships.map((dealership) => (
              <option key={dealership.id} value={dealership.id}>{dealership.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="directory-active" className="label">Status</label>
          <select id="directory-active" name="active" defaultValue={filters.active} className="input">
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="all">All statuses</option>
          </select>
        </div>
        <div>
          <label htmlFor="directory-sort" className="label">Sort</label>
          <select id="directory-sort" name="sort" defaultValue={filters.sort || "name"} className="input">
            <option value="name">Name A–Z</option>
            <option value="updated">Recently updated</option>
            <option value="type">Record type</option>
            <option value="state">State</option>
            <option value="status">Status</option>
          </select>
        </div>
        {location.pageTokens.map((token) => <input key={token} type="hidden" name="locations" value={token} />)}
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-6">
          <button type="submit" className="btn-primary">Apply filters</button>
          <Link href={basePath} className="btn-secondary">Clear filters</Link>
          <span className="text-xs text-slate-500 lg:ml-auto lg:self-center">
            {result.total} record{result.total === 1 ? "" : "s"} match · page {result.total === 0 ? 0 : result.page} of {result.totalPages}
          </span>
        </div>
      </form>

      {result.records.length === 0 ? (
        <div className="card mt-4 p-8 text-center text-sm text-slate-500">No directory records match these filters.</div>
      ) : (
        <>
          <div className="mt-4 space-y-3 lg:hidden">
            {result.records.map((record) => <RecordRow key={`${record.record_type}-${record.id}`} record={record} />)}
          </div>
          <div className="card mt-4 hidden overflow-hidden lg:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3 font-semibold">Record</th>
                    <th className="px-4 py-3 font-semibold">Type</th>
                    <th className="px-4 py-3 font-semibold">Reference</th>
                    <th className="px-4 py-3 font-semibold">Contact</th>
                    <th className="px-4 py-3 font-semibold">Location</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {result.records.map((record) => <RecordRow key={`${record.record_type}-${record.id}`} record={record} />)}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {result.totalPages > 1 ? (
        <nav aria-label="Directory pagination" className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <Link
            href={pagerHref(basePath, searchParams, Math.max(1, result.page - 1))}
            className={`btn-secondary btn-sm ${result.page <= 1 ? "pointer-events-none opacity-50" : ""}`}
            aria-disabled={result.page <= 1}
          >
            ← Previous
          </Link>
          <span className="text-xs text-slate-500">Page {result.page} of {result.totalPages}</span>
          <Link
            href={pagerHref(basePath, searchParams, Math.min(result.totalPages, result.page + 1))}
            className={`btn-secondary btn-sm ${result.page >= result.totalPages ? "pointer-events-none opacity-50" : ""}`}
            aria-disabled={result.page >= result.totalPages}
          >
            Next →
          </Link>
        </nav>
      ) : null}
    </div>
  );
}
