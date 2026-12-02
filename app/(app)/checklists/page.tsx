import type { Metadata } from "next";
import Link from "next/link";
import { AlertIcon, CheckCircleIcon } from "@/components/Icons";
import { requirePageUser } from "@/lib/auth";
import { listChecklists } from "@/lib/checklists";
import { formatDate } from "@/lib/format";
import { US_STATES } from "@/lib/constants";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Title Processing Checklists" };

function stateName(code: string | null): string | null {
  if (!code) return null;
  return US_STATES.find((state) => state.code === code)?.name ?? code;
}

function ReviewBadge({ status }: { status: string }) {
  if (status === "verified") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
        <CheckCircleIcon className="h-3.5 w-3.5" />
        Sourced
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
      <AlertIcon className="h-3.5 w-3.5" />
      Needs Review
    </span>
  );
}

export default async function ChecklistsPage() {
  await requirePageUser();
  const checklists = await listChecklists();

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Title Processing Checklists</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Working checklists for the title packets your team assembles. Progress and notes are shared with everyone
            signed in.
          </p>
        </div>
        <Link href="/resources" className="btn-secondary shrink-0 self-start">
          Resource Center
        </Link>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {checklists.map((checklist) => {
          const percent = checklist.item_count === 0 ? 0 : Math.round((checklist.completed_count / checklist.item_count) * 100);
          const state = stateName(checklist.state_code);
          return (
            <section key={checklist.id} className="card flex flex-col">
              <div className="flex flex-1 flex-col gap-3 px-5 py-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="text-base font-semibold text-slate-900">{checklist.title}</h2>
                  <ReviewBadge status={checklist.review_status} />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-500">
                  {state ? (
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">{state}</span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">State varies</span>
                  )}
                  <span>
                    {checklist.completed_count} of {checklist.item_count} complete
                  </span>
                  {checklist.last_reviewed_at ? <span>· Reviewed {formatDate(checklist.last_reviewed_at)}</span> : null}
                </div>

                {checklist.description ? (
                  <p className="text-sm leading-relaxed text-slate-600">{checklist.description}</p>
                ) : null}

                <div className="mt-auto">
                  <div
                    className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
                    role="progressbar"
                    aria-valuenow={percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${checklist.title} completion`}
                  >
                    <div
                      className={`h-full rounded-full transition-all ${percent === 100 ? "bg-emerald-500" : "bg-brand-500"}`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500">{percent}% complete</span>
                    <Link href={`/checklists/${checklist.template_key}`} className="btn-primary px-3 py-2 text-xs">
                      Open checklist
                    </Link>
                  </div>
                </div>
              </div>
            </section>
          );
        })}

        {checklists.length === 0 ? (
          <div className="card px-5 py-10 text-center text-sm text-slate-500">
            No checklists have been created yet. An administrator can add them from this screen.
          </div>
        ) : null}
      </div>

      <p className="mt-6 max-w-3xl text-xs leading-relaxed text-slate-500">
        Checklists marked <span className="font-semibold text-amber-700">Needs Review</span> are working templates. Their
        steps have not been confirmed against an official procedure, so confirm requirements with the relevant agency
        before relying on them.
      </p>
    </div>
  );
}
