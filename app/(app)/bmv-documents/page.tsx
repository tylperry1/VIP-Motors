import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/Badge";
import { BmvAddStateButton } from "@/components/BmvAddStateButton";
import { BmvLocationFilter } from "@/components/BmvLocationFilter";
import { BmvWorkflowSummaryList } from "@/components/BmvWorkflowSummaryList";
import { PlusIcon } from "@/components/Icons";
import { accessHasAny, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { getBmvDashboardData } from "@/lib/bmv-documents";
import { listSmartFormHistory } from "@/lib/smart-forms";
import { listBmvLocations } from "@/lib/bmv-locations";
import { BMV_WORKFLOW_STATUSES } from "@/lib/constants";
import { formatDateTime } from "@/lib/format";
import { resolveLocationFilter } from "@/lib/location-filter";
import { isAdminRole } from "@/lib/roles";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "BMV Document Center" };

type SearchParams = Promise<{ state?: string; bmvLocationId?: string; locations?: string | string[] }>;

export default async function BmvDocumentsOverviewPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const [location, bmvLocations] = await Promise.all([
    resolveLocationFilter(params.locations),
    listBmvLocations({ includeInactive: true }),
  ]);
  const bmvLocationId = params.bmvLocationId && isUuid(params.bmvLocationId) ? params.bmvLocationId : "";
  const selectedBmvOffice = bmvLocations.find((office) => office.id === bmvLocationId) ?? null;
  const data = await getBmvDashboardData(location.scope, params.state, bmvLocationId);
  const access = await loadAccessContext(user);
  const canSmartForms = accessHasAny(access, ["documents:view", "vehicles:view"]);
  const generatedForms = canSmartForms ? await listSmartFormHistory({ limit: 12 }, access) : [];
  const isAdmin = isAdminRole(user.role);
  const selectedState = data.states.find((state) => state.code === data.selected_state) ?? null;
  const bmvQuery = bmvLocationId ? `&bmvLocationId=${encodeURIComponent(bmvLocationId)}` : "";
  function stateHref(code: string) {
    return `/bmv-documents?state=${code}${bmvQuery}`;
  }

  const cards = [
    {
      label: "Active Workflows",
      value: data.counts.active,
      hint: "Open workflows not yet completed",
      href: "/bmv-documents/workflows",
      tone: "blue" as const,
    },
    {
      label: "Missing Documents",
      value: data.counts.missing_documents,
      hint: "Active workflows with incomplete required documents",
      href: "/bmv-documents/workflows",
      tone: "yellow" as const,
    },
    {
      label: "Ready for Submission",
      value: data.counts.ready_for_submission,
      hint: "Required documents complete",
      href: "/bmv-documents/workflows?status=ready_for_submission",
      tone: "purple" as const,
    },
    {
      label: "Submitted",
      value: data.counts.submitted,
      hint: "Sent to the BMV",
      href: "/bmv-documents/workflows?status=submitted",
      tone: "blue" as const,
    },
    {
      label: "Completed",
      value: data.counts.completed,
      hint: "Finished transactions",
      href: "/bmv-documents/workflows?status=completed",
      tone: "green" as const,
    },
  ];

  return (
    <div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">BMV Document Center</h1>
          <p className="mt-1 text-sm text-slate-500">
            Workflow checklists, document uploads, submission tracking and reusable BMV forms · {location.label}
            {selectedBmvOffice ? ` · BMV office: ${selectedBmvOffice.name}` : ""}
          </p>
        </div>
        <div className="action-group w-full lg:w-auto lg:shrink-0 lg:justify-end">
          {canSmartForms ? (
            <Link
              href="/forms"
              className="btn-secondary w-full min-[420px]:w-auto"
              data-bmv-generate-form
            >
              Generate Form
            </Link>
          ) : null}
          <Link
            href="/bmv-documents/library"
            className="btn-secondary w-full min-[420px]:w-auto"
          >
            Document Library
          </Link>
          <Link
            href="/bmv-documents/workflows/new"
            className="btn-primary w-full min-[420px]:w-auto"
          >
            <PlusIcon /> Start New Workflow
          </Link>
        </div>
      </div>

      <form method="get" action="/bmv-documents" className="card mt-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
        {params.state ? <input type="hidden" name="state" value={params.state} /> : null}
        <div>
          <label htmlFor="bmv-dashboard-bmv-office" className="label">
            Filter by BMV office
          </label>
          <BmvLocationFilter
            id="bmv-dashboard-bmv-office"
            name="bmvLocationId"
            defaultValue={bmvLocationId}
            locations={bmvLocations}
            placeholder="All BMV offices"
            emptyLabel="All BMV offices"
          />
        </div>
        <button type="submit" className="btn-primary w-full sm:w-auto">
          Apply Filter
        </button>
        <Link href="/bmv-documents" className="btn-secondary w-full sm:w-auto">
          Clear
        </Link>
      </form>

      <div className="mt-4 grid auto-rows-fr grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
        {cards.map((card) => (
          <Link
            key={card.label}
            href={card.href}
            className="card flex min-h-[112px] min-w-0 flex-col justify-between p-4 transition-colors hover:border-brand-300 hover:bg-brand-50/30"
          >
            <p className="break-words text-[11px] font-semibold uppercase leading-tight tracking-wide text-slate-500">{card.label}</p>
            <p className="mt-2 text-3xl font-extrabold leading-none tracking-tight text-slate-900">{card.value}</p>
            <p className="mt-1 text-[11px] leading-snug text-slate-500">{card.hint}</p>
          </Link>
        ))}
      </div>

      <section className="card mt-5 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">State Directory</h2>
            <p className="mt-1 text-xs text-slate-500">
              Select a state to see its workflow templates and active workflows. States are managed separately from
              dealership and BMV locations.
            </p>
          </div>
          <div className="action-group w-full sm:w-auto sm:shrink-0 sm:justify-end">
            <Link href="/bmv-documents/states" className="btn-secondary w-full min-[380px]:w-auto">
              Manage States
            </Link>
            {isAdmin ? (
              <BmvAddStateButton
                activeCodes={data.states.map((state) => state.code)}
                className="btn-primary w-full min-[380px]:w-auto"
              />
            ) : null}
          </div>
        </div>

        {data.states.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No active states in the directory yet.</p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2 lg:grid-cols-4">
            {data.states.map((state) => {
              const selected = state.code === data.selected_state;
              return (
                <Link
                  key={state.code}
                  href={stateHref(state.code)}
                  aria-current={selected ? "true" : undefined}
                  className={`flex min-h-[72px] items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-colors ${
                    selected
                      ? "border-brand-400 bg-brand-50 text-brand-900"
                      : "border-slate-200 bg-white text-slate-800 hover:border-brand-300 hover:bg-slate-50"
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block break-words text-base font-bold">{state.name}</span>
                    <span className="mt-0.5 block text-xs text-slate-500">
                      {state.template_count ?? 0} template{(state.template_count ?? 0) === 1 ? "" : "s"} ·{" "}
                      {state.active_workflow_count ?? 0} active
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-semibold uppercase tracking-wide text-slate-400">{state.code}</span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {selectedState ? (
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">
                  {selectedState.name} Workflow Templates
                </h2>
                <p className="mt-1 text-xs text-slate-500">Active templates available for new workflows in this state.</p>
              </div>
              <Link
                href={`/bmv-documents/templates?state=${selectedState.code}`}
                className="inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600"
              >
                View templates
              </Link>
            </div>
            {data.state_templates.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">
                No active workflow templates for {selectedState.name} yet.
                {isAdmin ? (
                  <>
                    {" "}
                    <Link href="/bmv-documents/templates/new" className="font-semibold text-brand-700">
                      Create a template
                    </Link>
                    .
                  </>
                ) : null}
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {data.state_templates.map((template) => (
                  <article key={template.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="break-words text-sm font-bold text-slate-900">{template.name}</h3>
                          <Badge tone={template.active ? "green" : "slate"}>
                            {template.active ? "Active" : "Inactive"}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {template.transaction_type} · {template.requirement_count ?? 0} requirement
                          {(template.requirement_count ?? 0) === 1 ? "" : "s"}
                        </p>
                      </div>
                      {isAdmin ? (
                        <Link
                          href={`/bmv-documents/templates/${template.id}`}
                          className="inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600"
                        >
                          Edit template
                        </Link>
                      ) : null}
                    </div>
                    {template.description ? (
                      <p className="mt-1.5 whitespace-pre-wrap break-words text-xs text-slate-600">{template.description}</p>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">
                  {selectedState.name} Active Workflows
                </h2>
                <p className="mt-1 text-xs text-slate-500">Open workflows for this state, most recently updated first.</p>
              </div>
              <Link
                href={`/bmv-documents/workflows?state=${selectedState.code}`}
                className="inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600"
              >
                View workflows
              </Link>
            </div>
            <BmvWorkflowSummaryList
              workflows={data.state_workflows}
              showVehicle
              emptyText={`No active workflows for ${selectedState.name} yet.`}
            />
          </section>
        </div>
      ) : null}

      {canSmartForms ? (
        <section className="card mt-5 p-4 sm:p-5" data-bmv-generated-forms>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Generated State Forms</h2>
              <p className="mt-1 text-xs text-slate-500">
                Saved official state forms associated with vehicles and BMV workflows. Each PDF is stored once in the vehicle document library.
              </p>
            </div>
            <Link href="/forms" className="inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600">
              Open Form Center
            </Link>
          </div>
          {generatedForms.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No state forms have been generated yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {generatedForms.map((item) => (
                <li key={item.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3" data-bmv-generated-form={item.id}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold text-slate-900">
                        {item.state_code} Form {item.form_number} · {item.form_name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {item.vehicle_id ? (
                          <Link href={`/vehicles/${item.vehicle_id}`} className="font-semibold text-brand-700 hover:underline">
                            {item.vehicle_label || "Vehicle"}{item.vin ? ` · ${item.vin}` : ""}
                          </Link>
                        ) : "Vehicle unavailable"}
                        {item.bmv_workflow_id ? " · BMV workflow" : ""}
                        {item.title_transaction_id ? " · Title transaction" : ""}
                        {" "}· Generated {formatDateTime(item.generated_at)}{item.generated_by_name ? ` by ${item.generated_by_name}` : ""}
                      </p>
                    </div>
                    {item.attachment_id ? (
                      <a href={`/api/attachments/${item.attachment_id}/file`} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm shrink-0">
                        Open PDF
                      </a>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section className="card mt-5 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Recent Activity</h2>
            <p className="mt-1 text-xs text-slate-500">
              Recently uploaded documents, updated workflows and completed transactions.
            </p>
          </div>
          <Link
            href="/bmv-documents/workflows"
            className="inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600"
          >
            All workflows
          </Link>
        </div>
        {data.recent_activity.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            No BMV workflow activity yet. Start a workflow to begin tracking documents.
          </p>
        ) : (
          <ol className="mt-3 space-y-3">
            {data.recent_activity.map((activity) => (
              <li key={activity.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm text-slate-800">{activity.description}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {formatDateTime(activity.created_at)}
                      {activity.actor_name ? ` · ${activity.actor_name}` : ""}
                    </p>
                  </div>
                  <Badge tone={BMV_WORKFLOW_STATUSES.tone(activity.workflow_status)}>
                    {BMV_WORKFLOW_STATUSES.label(activity.workflow_status)}
                  </Badge>
                </div>
                <Link
                  href={`/bmv-documents/workflows/${activity.workflow_id}`}
                  className="mt-1 inline-flex min-h-[44px] items-center text-xs font-semibold text-brand-700 hover:text-brand-600"
                >
                  {activity.workflow_number} · {activity.workflow_name} ({activity.state_code})
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
