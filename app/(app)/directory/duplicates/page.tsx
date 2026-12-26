import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/Badge";
import { ContactMergeButton } from "@/components/ContactMergeButton";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import {
  DIRECTORY_TYPE_LABELS,
  listDirectoryDuplicateGroups,
  listDirectoryMergeLogs,
} from "@/lib/directory";
import { formatDateTime } from "@/lib/format";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Directory Duplicate Review" };

const TYPE_TONES = {
  customer: "blue",
  contact: "purple",
  dealer: "green",
  bmv_office: "yellow",
  location: "slate",
} as const;

export default async function DirectoryDuplicatesPage() {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!isAdminRole(user.role) && !accessHas(access, "administration:manage")) redirect("/directory");
  const [groups, mergeLog] = await Promise.all([listDirectoryDuplicateGroups(), listDirectoryMergeLogs(100)]);
  const exact = groups.filter((group) => group.match_kind === "exact");
  const possible = groups.filter((group) => group.match_kind === "possible");
  const canMergeContacts = isAdminRole(user.role) && accessHas(access, "customers:edit");

  function renderGroup(group: (typeof groups)[number]) {
    const [left, right] = group.records;
    return (
      <article key={group.key} className={`rounded-xl border p-4 ${group.match_kind === "exact" ? "border-red-200 bg-red-50/40" : "border-amber-200 bg-amber-50/40"}`}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TYPE_TONES[group.record_type]}>{DIRECTORY_TYPE_LABELS[group.record_type]}</Badge>
          <Badge tone={group.match_kind === "exact" ? "red" : "yellow"}>{group.match_kind === "exact" ? "Exact match" : "Possible match"}</Badge>
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">{group.reason}</span>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {[left, right].map((record) => (
            <div key={record.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
              <Link href={record.href} className="font-semibold text-brand-700 hover:text-brand-600">{record.title}</Link>
              <p className="mt-1 break-words text-xs text-slate-500">{record.subtitle || "No additional details"}</p>
              <Link href={record.href} className="btn-secondary btn-sm mt-2">Open profile</Link>
            </div>
          ))}
        </div>
        {group.record_type === "contact" && canMergeContacts ? (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <ContactMergeButton targetId={left.id} sourceId={right.id} targetName={left.title} sourceName={right.title} />
            <ContactMergeButton targetId={right.id} sourceId={left.id} targetName={right.title} sourceName={left.title} />
          </div>
        ) : (
          <p className="mt-3 rounded-lg border border-slate-200 bg-white/70 px-3 py-2 text-xs text-slate-600">
            Manual review required. Nothing is merged automatically. Open each profile, confirm the records are the same, and preserve historical references before making changes.
          </p>
        )}
      </article>
    );
  }

  return (
    <div className="mx-auto max-w-7xl" data-directory-duplicates>
      <Link href="/directory" className="inline-flex min-h-[40px] items-center text-sm font-medium text-brand-700 hover:text-brand-600">← Back to Directory</Link>
      <div className="mt-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand-600">Directory</p>
        <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">Duplicate Review</h1>
        <p className="mt-1 text-sm text-slate-500">
          Duplicate checks compare names, business names, phone numbers, emails, addresses, dealer license numbers and websites. Ambiguous records are never merged automatically. Every approved contact merge is logged and keeps historical IDs.
        </p>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Groups found</p><p className="mt-1 text-xl font-extrabold text-slate-900">{groups.length}</p></div>
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Exact matches</p><p className="mt-1 text-xl font-extrabold text-red-700">{exact.length}</p></div>
        <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Possible matches</p><p className="mt-1 text-xl font-extrabold text-amber-700">{possible.length}</p></div>
      </div>

      <section className="mt-5">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Exact duplicate candidates</h2>
        {exact.length === 0 ? <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">No exact duplicate candidates found.</p> : <div className="mt-3 space-y-3">{exact.map(renderGroup)}</div>}
      </section>

      <section className="mt-6">
        <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Possible duplicate candidates</h2>
        {possible.length === 0 ? <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-500">No possible duplicate candidates found.</p> : <div className="mt-3 space-y-3">{possible.map(renderGroup)}</div>}
      </section>

      <section className="card mt-6 overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Approved merge log</h2>
          <p className="mt-1 text-xs text-slate-500">Immutable audit history of merges performed from the Directory or contact tools.</p>
        </div>
        {mergeLog.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">No merges have been recorded yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3 font-semibold">When</th>
                  <th className="px-4 py-3 font-semibold">Type</th>
                  <th className="px-4 py-3 font-semibold">Source → Target</th>
                  <th className="px-4 py-3 font-semibold">Actor</th>
                  <th className="px-4 py-3 font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mergeLog.map((log) => (
                  <tr key={log.id}>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDateTime(log.created_at)}</td>
                    <td className="px-4 py-3"><Badge tone="slate">{log.record_type}</Badge></td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{log.source_id.slice(0, 8)} → {log.target_id.slice(0, 8)}</td>
                    <td className="px-4 py-3 text-slate-600">{log.actor_name || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{log.reason || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
