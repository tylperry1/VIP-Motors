import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/Badge";
import { SmartFormGenerator } from "@/components/SmartFormGenerator";
import { accessHas, accessHasAny, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { canManageSmartForms } from "@/lib/smart-forms-api";
import { listSmartFormHistory, listSmartFormTemplates } from "@/lib/smart-forms";
import { smartFormCategoryLabel, type SmartFormTemplateSummary } from "@/lib/smart-forms-shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Form Center" };

export default async function FormCenterPage() {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHasAny(access, ["documents:view", "vehicles:view"])) {
    redirect("/dashboard");
  }
  const [templates, history] = await Promise.all([
    listSmartFormTemplates(),
    listSmartFormHistory({ limit: 60 }, access),
  ]);
  const canGenerate = accessHas(access, "documents:create");
  const canManage = canManageSmartForms(user, access);

  const stateOrder = ["IN", "OH", "KY"];
  const stateNames = new Map<string, string>();
  for (const template of templates) stateNames.set(template.state_code, template.state_name ?? template.state_code);
  for (const code of stateOrder) if (stateNames.has(code)) stateNames.set(code, stateNames.get(code) ?? code);
  const stateCodes = Array.from(stateNames.keys()).sort((a, b) => {
    const ai = stateOrder.indexOf(a);
    const bi = stateOrder.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    return a.localeCompare(b);
  });

  const byState = new Map<string, SmartFormTemplateSummary[]>();
  for (const template of templates) {
    const list = byState.get(template.state_code) ?? [];
    list.push(template);
    byState.set(template.state_code, list);
  }

  const categoriesFor = (list: SmartFormTemplateSummary[]) => {
    const map = new Map<string, SmartFormTemplateSummary[]>();
    for (const template of list) {
      const items = map.get(template.category) ?? [];
      items.push(template);
      map.set(template.category, items);
    }
    return Array.from(map.entries()).sort((a, b) => smartFormCategoryLabel(a[0]).localeCompare(smartFormCategoryLabel(b[0])));
  };

  return (
    <div className="mx-auto min-w-0 max-w-6xl">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-brand-700">VIP Motors · Smart State Forms</p>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">Form Center</h1>
          <p className="mt-1 text-sm text-slate-500">
            Select a vehicle, state and official form. VIP Motors record data populates the original PDF layout, missing fields are shown, and you confirm every inspection detail, certification and signature.
          </p>
        </div>
        <div className="action-group w-full lg:w-auto lg:shrink-0 lg:justify-end">
          <Link href="/bmv-documents" className="btn-secondary w-full min-[420px]:w-auto">BMV Documents</Link>
          {canManage ? (
            <Link href="/forms/admin" className="btn-secondary w-full min-[420px]:w-auto" data-form-center-manage>
              Manage Forms
            </Link>
          ) : null}
          <SmartFormGenerator triggerLabel="Generate Form" triggerClassName="btn-primary w-full min-[420px]:w-auto" canGenerate={canGenerate} />
        </div>
      </div>

      {templates.length === 0 ? (
        <div className="card mt-5 p-6 text-sm text-slate-500" data-form-center-empty>
          No active state forms are available yet. {canManage ? <Link href="/forms/admin" className="font-semibold text-brand-700 hover:underline">Upload an official PDF template</Link> : "Ask an administrator to upload an official template."}
        </div>
      ) : (
        <div className="mt-5 space-y-5" data-form-center-catalog>
          {stateCodes.map((code) => {
            const stateTemplates = byState.get(code) ?? [];
            if (stateTemplates.length === 0) return null;
            return (
              <section key={code} className="card p-4 sm:p-5" data-form-center-state={code}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold tracking-tight text-slate-900">{stateNames.get(code) ?? code}</h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {stateTemplates.length} active form{stateTemplates.length === 1 ? "" : "s"} organized by category · state code {code}
                    </p>
                  </div>
                  <Badge tone="blue">{code}</Badge>
                </div>

                <div className="mt-4 space-y-4">
                  {categoriesFor(stateTemplates).map(([category, items]) => (
                    <div key={category} data-form-center-category={category}>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{smartFormCategoryLabel(category)}</h3>
                      <div className="mt-2 grid grid-cols-1 gap-3 lg:grid-cols-2">
                        {items.map((template) => {
                          const version = template.current_version;
                          return (
                            <article key={template.id} className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-4" data-form-card={template.id} data-form-number={template.form_number}>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge tone="blue">{template.state_code}</Badge>
                                  <Badge tone="slate">Form {template.form_number}</Badge>
                                  <Badge tone="purple">{template.category_label ?? smartFormCategoryLabel(template.category)}</Badge>
                                </div>
                                <h4 className="mt-2 break-words text-sm font-bold text-slate-900">{template.name}</h4>
                                {template.description ? <p className="mt-1 break-words text-xs text-slate-600">{template.description}</p> : null}
                                <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-[11px] text-slate-500 sm:grid-cols-2">
                                  <div><dt className="inline font-semibold text-slate-600">Revision: </dt><dd className="inline">{version?.revision || "Not recorded"}</dd></div>
                                  <div><dt className="inline font-semibold text-slate-600">Effective: </dt><dd className="inline">{version?.effective_date || "Not recorded"}</dd></div>
                                  <div><dt className="inline font-semibold text-slate-600">Original PDF: </dt><dd className="inline break-all">{version?.original_filename || "—"}</dd></div>
                                  <div><dt className="inline font-semibold text-slate-600">Required fields: </dt><dd className="inline">{version?.field_mapping.filter((field) => field.required).length ?? 0} · {version?.field_mapping.length ?? 0} mapped</dd></div>
                                </dl>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <SmartFormGenerator
                                  initialTemplateId={template.id}
                                  initialState={template.state_code}
                                  triggerLabel="Generate Form"
                                  triggerClassName="btn-primary btn-sm"
                                  canGenerate={canGenerate}
                                />
                                <span className="text-[11px] text-slate-400">Active · v{template.version_count ?? 1}</span>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <section className="card mt-5 p-4 sm:p-5" data-form-center-history>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Generated Form History</h2>
            <p className="mt-1 text-xs text-slate-500">
              Every saved form is stored once in the vehicle document library and remains linked to its vehicle, customer, deal, title transaction or BMV workflow when applicable.
            </p>
          </div>
          <Badge tone="slate">{history.length} recent</Badge>
        </div>
        {history.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No state forms have been generated yet.</p>
        ) : (
          <ul className="mt-3 space-y-2" data-form-history-list>
            {history.map((item) => (
              <li key={item.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3" data-form-history-row={item.id}>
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
                      {item.customer_name ? ` · Owner: ${item.customer_name}` : ""}
                      {item.deal_number ? ` · Deal ${item.deal_number}` : ""}
                      {item.title_transaction_id ? " · Linked to title transaction" : ""}
                      {item.bmv_workflow_id ? " · BMV workflow" : ""}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Generated {formatDateTime(item.generated_at)}{item.generated_by_name ? ` by ${item.generated_by_name}` : ""}
                      {item.template_revision ? ` · Template revision ${item.template_revision}` : ""}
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
    </div>
  );
}
