"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertIcon, ChevronDownIcon, ChevronUpIcon, PlusIcon, TrashIcon } from "./Icons";
import type { BmvState, BmvTemplateWithRequirements } from "@/lib/bmv-documents";

type RequirementDraft = {
  key: string;
  id?: string;
  name: string;
  description: string;
  required: boolean;
  instructions: string;
};

type TemplateDraft = {
  state_code: string;
  name: string;
  transaction_type: string;
  description: string;
  instructions: string;
  active: boolean;
  requirements: RequirementDraft[];
};

const EXAMPLE_REQUIREMENTS: RequirementDraft[] = [
  {
    key: "example-1",
    name: "Repossession Affidavit",
    description: "Editable example requirement. Confirm the current form and wording with the BMV.",
    required: true,
    instructions: "Attach the completed and signed repossession affidavit.",
  },
  {
    key: "example-2",
    name: "Original Certificate of Title",
    description: "Editable example requirement. Confirm the current form and wording with the BMV.",
    required: true,
    instructions: "Attach a clear copy of the original certificate of title.",
  },
  {
    key: "example-3",
    name: "Lien Release Documentation",
    description: "Editable example requirement. Confirm the current form and wording with the BMV.",
    required: true,
    instructions: "Attach lien release documentation if a lien was recorded.",
  },
  {
    key: "example-4",
    name: "Application for Certificate of Title",
    description: "Editable example requirement. Confirm the current form and wording with the BMV.",
    required: true,
    instructions: "Attach the completed title application.",
  },
  {
    key: "example-5",
    name: "Supporting Repossession Documentation",
    description: "Editable example requirement. Confirm the current form and wording with the BMV.",
    required: true,
    instructions: "Attach any supporting repossession notices or correspondence.",
  },
];

function newKey(): string {
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function emptyRequirement(): RequirementDraft {
  return { key: newKey(), name: "", description: "", required: true, instructions: "" };
}

function draftFromTemplate(template: BmvTemplateWithRequirements): TemplateDraft {
  return {
    state_code: template.state_code,
    name: template.name,
    transaction_type: template.transaction_type,
    description: template.description ?? "",
    instructions: template.instructions ?? "",
    active: template.active,
    requirements: template.requirements.map((requirement) => ({
      key: requirement.id,
      id: requirement.id,
      name: requirement.name,
      description: requirement.description ?? "",
      required: requirement.required,
      instructions: requirement.instructions ?? "",
    })),
  };
}

export function BmvTemplateBuilder({
  states,
  initialTemplate,
}: {
  states: BmvState[];
  initialTemplate?: BmvTemplateWithRequirements;
}) {
  const router = useRouter();
  const editing = Boolean(initialTemplate);
  const [draft, setDraft] = useState<TemplateDraft>(() =>
    initialTemplate
      ? draftFromTemplate(initialTemplate)
      : {
          state_code: states.find((state) => state.active)?.code ?? "",
          name: "",
          transaction_type: "",
          description: "",
          instructions: "",
          active: true,
          requirements: [emptyRequirement()],
        },
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function updateRequirement(index: number, patch: Partial<RequirementDraft>) {
    setDraft((current) => ({
      ...current,
      requirements: current.requirements.map((requirement, i) => (i === index ? { ...requirement, ...patch } : requirement)),
    }));
  }

  function addRequirement() {
    setDraft((current) => ({ ...current, requirements: [...current.requirements, emptyRequirement()] }));
  }

  function removeRequirement(index: number) {
    setDraft((current) => ({
      ...current,
      requirements: current.requirements.filter((_, i) => i !== index),
    }));
  }

  function moveRequirement(index: number, targetIndex: number) {
    setDraft((current) => {
      const next = [...current.requirements];
      const target = Math.max(0, Math.min(next.length - 1, targetIndex));
      if (target === index) return current;
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...current, requirements: next };
    });
  }

  function loadExample() {
    const hasContent = draft.name.trim() || draft.requirements.some((requirement) => requirement.name.trim());
    if (
      hasContent &&
      !window.confirm(
        "Replace the current form with the editable Indiana Repossession Title example? These are example requirements, not verified legal requirements.",
      )
    ) {
      return;
    }
    setDraft((current) => ({
      ...current,
      state_code: "IN",
      name: "Repossession Title",
      transaction_type: "Repossession Title",
      description:
        "Editable example workflow for a repossessed vehicle title. These are sample requirements, not verified legal requirements — confirm all forms and instructions with the BMV.",
      instructions:
        "Collect every required document, review the details, then mark the workflow Ready for Submission. Confirm current BMV requirements before submitting.",
      active: true,
      requirements: EXAMPLE_REQUIREMENTS.map((requirement) => ({ ...requirement, key: newKey() })),
    }));
    setError(null);
    setFieldErrors({});
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFieldErrors({});
    const body = {
      state_code: draft.state_code,
      name: draft.name,
      transaction_type: draft.transaction_type,
      description: draft.description,
      instructions: draft.instructions,
      active: draft.active,
      requirements: draft.requirements.map((requirement, index) => ({
        id: requirement.id || undefined,
        name: requirement.name,
        description: requirement.description,
        required: requirement.required,
        instructions: requirement.instructions,
        display_order: index + 1,
      })),
    };
    try {
      const response = await fetch(
        editing && initialTemplate ? `/api/bmv/templates/${initialTemplate.id}` : "/api/bmv/templates",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = (await response.json().catch(() => ({}))) as {
        template?: BmvTemplateWithRequirements;
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !data.template) {
        setError(data.error ?? "Unable to save the workflow template.");
        setFieldErrors(data.fields ?? {});
        return;
      }
      router.push(`/bmv-documents/templates/${data.template.id}`);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const requirementErrors = Object.entries(fieldErrors).filter(([key]) => key.startsWith("requirements."));

  return (
    <form onSubmit={save} className="mt-5 space-y-5" noValidate>
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <p>{error}</p>
            {requirementErrors.length > 0 ? (
              <ul className="mt-1 list-disc pl-4 text-xs">
                {requirementErrors.map(([key, message]) => (
                  <li key={key}>{message}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}

      <section className="card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Template Details</h2>
            <p className="mt-1 text-xs text-slate-500">
              Templates define the document checklist copied into each new workflow. Changes here never alter workflows that
              have already started.
            </p>
          </div>
          <button type="button" className="btn-secondary w-full sm:w-auto" onClick={loadExample}>
            Load Indiana Repossession Title example
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          The example is editable and clearly labeled. It is not a verified statement of official BMV requirements.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="bmv-template-name" className="label">
              Workflow Name
            </label>
            <input
              id="bmv-template-name"
              className={`input ${fieldErrors.name ? "input-error" : ""}`}
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              placeholder="e.g. Repossession Title"
              required
            />
            {fieldErrors.name ? <p className="field-error">{fieldErrors.name}</p> : null}
          </div>
          <div>
            <label htmlFor="bmv-template-state" className="label">
              State
            </label>
            <select
              id="bmv-template-state"
              className={`input ${fieldErrors.state_code ? "input-error" : ""}`}
              value={draft.state_code}
              onChange={(event) => setDraft({ ...draft, state_code: event.target.value })}
            >
              <option value="">Select a state…</option>
              {states.map((state) => (
                <option key={state.code} value={state.code} disabled={!state.active && state.code !== draft.state_code}>
                  {state.code} — {state.name}
                  {state.active ? "" : " (Inactive)"}
                </option>
              ))}
            </select>
            {fieldErrors.state_code ? <p className="field-error">{fieldErrors.state_code}</p> : null}
          </div>
          <div>
            <label htmlFor="bmv-template-transaction" className="label">
              Transaction Type
            </label>
            <input
              id="bmv-template-transaction"
              className={`input ${fieldErrors.transaction_type ? "input-error" : ""}`}
              value={draft.transaction_type}
              onChange={(event) => setDraft({ ...draft, transaction_type: event.target.value })}
              placeholder="e.g. Repossession Title"
              required
            />
            {fieldErrors.transaction_type ? <p className="field-error">{fieldErrors.transaction_type}</p> : null}
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="bmv-template-description" className="label">
              Description
            </label>
            <textarea
              id="bmv-template-description"
              className={`input min-h-[80px] ${fieldErrors.description ? "input-error" : ""}`}
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
            {fieldErrors.description ? <p className="field-error">{fieldErrors.description}</p> : null}
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="bmv-template-instructions" className="label">
              Instructions
            </label>
            <textarea
              id="bmv-template-instructions"
              className={`input min-h-[90px] ${fieldErrors.instructions ? "input-error" : ""}`}
              value={draft.instructions}
              onChange={(event) => setDraft({ ...draft, instructions: event.target.value })}
            />
            {fieldErrors.instructions ? <p className="field-error">{fieldErrors.instructions}</p> : null}
          </div>
          <div className="sm:col-span-2">
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <input
                type="checkbox"
                className="h-5 w-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                checked={draft.active}
                onChange={(event) => setDraft({ ...draft, active: event.target.checked })}
              />
              <span>
                <span className="block text-sm font-semibold text-slate-900">Active</span>
                <span className="block text-xs text-slate-500">
                  Active templates can be selected when starting a new workflow. Inactive templates stay available for
                  editing and history.
                </span>
              </span>
            </label>
          </div>
        </div>
      </section>

      <section className="card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">Document Requirements</h2>
            <p className="mt-1 text-xs text-slate-500">
              Add unlimited requirements. Each requirement is copied into a workflow when it starts. Use the order controls to
              change the checklist order.
            </p>
          </div>
          <button type="button" className="btn-primary w-full sm:w-auto" onClick={addRequirement}>
            <PlusIcon className="h-4 w-4" /> Add Requirement
          </button>
        </div>
        {fieldErrors.requirements ? <p className="field-error mt-2">{fieldErrors.requirements}</p> : null}

        <div className="mt-4 space-y-4">
          {draft.requirements.map((requirement, index) => {
            const nameError = fieldErrors[`requirements.${index}.name`];
            const descriptionError = fieldErrors[`requirements.${index}.description`];
            const instructionsError = fieldErrors[`requirements.${index}.instructions`];
            return (
              <article key={requirement.key} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">Requirement {index + 1}</span>
                    <span className="text-xs text-slate-500">Display order</span>
                    <input
                      type="number"
                      min={1}
                      max={draft.requirements.length}
                      value={index + 1}
                      onChange={(event) => {
                        const target = Number(event.target.value);
                        if (Number.isFinite(target)) moveRequirement(index, target - 1);
                      }}
                      aria-label={`Display order for requirement ${index + 1}`}
                      className="input h-11 w-20 py-1 text-center"
                      style={{ width: "5rem" }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => moveRequirement(index, index - 1)}
                      disabled={index === 0}
                      aria-label={`Move requirement ${index + 1} up`}
                      title="Move up"
                    >
                      <ChevronUpIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => moveRequirement(index, index + 1)}
                      disabled={index === draft.requirements.length - 1}
                      aria-label={`Move requirement ${index + 1} down`}
                      title="Move down"
                    >
                      <ChevronDownIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      className="icon-button hover:text-red-600"
                      onClick={() => removeRequirement(index)}
                      aria-label={`Delete requirement ${index + 1}`}
                      title="Delete requirement"
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label htmlFor={`bmv-req-name-${requirement.key}`} className="label">
                      Document Name
                    </label>
                    <input
                      id={`bmv-req-name-${requirement.key}`}
                      className={`input ${nameError ? "input-error" : ""}`}
                      value={requirement.name}
                      onChange={(event) => updateRequirement(index, { name: event.target.value })}
                      required
                    />
                    {nameError ? <p className="field-error">{nameError}</p> : null}
                  </div>
                  <div>
                    <label htmlFor={`bmv-req-required-${requirement.key}`} className="label">
                      Requirement
                    </label>
                    <select
                      id={`bmv-req-required-${requirement.key}`}
                      className="input"
                      value={requirement.required ? "required" : "optional"}
                      onChange={(event) => updateRequirement(index, { required: event.target.value === "required" })}
                    >
                      <option value="required">Required</option>
                      <option value="optional">Optional</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor={`bmv-req-description-${requirement.key}`} className="label">
                      Description
                    </label>
                    <textarea
                      id={`bmv-req-description-${requirement.key}`}
                      className={`input min-h-[70px] ${descriptionError ? "input-error" : ""}`}
                      value={requirement.description}
                      onChange={(event) => updateRequirement(index, { description: event.target.value })}
                    />
                    {descriptionError ? <p className="field-error">{descriptionError}</p> : null}
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor={`bmv-req-instructions-${requirement.key}`} className="label">
                      Instructions
                    </label>
                    <textarea
                      id={`bmv-req-instructions-${requirement.key}`}
                      className={`input min-h-[70px] ${instructionsError ? "input-error" : ""}`}
                      value={requirement.instructions}
                      onChange={(event) => updateRequirement(index, { instructions: event.target.value })}
                    />
                    {instructionsError ? <p className="field-error">{instructionsError}</p> : null}
                  </div>
                </div>
              </article>
            );
          })}
          {draft.requirements.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
              No requirements yet. Use Add Requirement to add the first document.
            </p>
          ) : null}
        </div>
      </section>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
        <Link href="/bmv-documents/templates" className="btn-secondary w-full sm:w-auto">
          Cancel
        </Link>
        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving}>
          {saving ? "Saving…" : editing ? "Save Template" : "Create Template"}
        </button>
      </div>
    </form>
  );
}
