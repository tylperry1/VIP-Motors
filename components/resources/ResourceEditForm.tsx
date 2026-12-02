"use client";

import { useState } from "react";
import { AlertIcon } from "./icons";
import { DOCUMENT_TYPES, RESOURCE_CATEGORIES, type ResourceRecord } from "./types";

type Draft = {
  title: string;
  description: string;
  category: string;
  state_code: string;
  document_type: string;
  review_status: string;
  last_reviewed_at: string;
};

function draftFrom(resource: ResourceRecord): Draft {
  return {
    title: resource.title,
    description: resource.description ?? "",
    category: resource.category,
    state_code: resource.state_code ?? "",
    document_type: resource.document_type,
    review_status: resource.review_status,
    last_reviewed_at: resource.last_reviewed_at ? resource.last_reviewed_at.slice(0, 10) : "",
  };
}

export function ResourceEditForm({
  resource,
  onSaved,
  onCancel,
}: {
  resource: ResourceRecord;
  onSaved: (resource: ResourceRecord) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(draftFrom(resource));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/resources/${resource.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title,
          description: draft.description || null,
          category: draft.category,
          state_code: draft.state_code || null,
          document_type: draft.document_type,
          review_status: draft.review_status,
          last_reviewed_at: draft.last_reviewed_at || null,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string; resource?: ResourceRecord };
      if (!response.ok) {
        setError(payload.error ?? "Could not save the resource.");
        return;
      }
      onSaved(
        payload.resource ?? {
          ...resource,
          title: draft.title,
          description: draft.description || null,
          category: draft.category as ResourceRecord["category"],
          state_code: draft.state_code || null,
          document_type: draft.document_type,
          review_status: draft.review_status as ResourceRecord["review_status"],
          last_reviewed_at: draft.last_reviewed_at || null,
        },
      );
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="label" htmlFor="resource-title">
          Title
        </label>
        <input
          id="resource-title"
          className="input"
          value={draft.title}
          onChange={(event) => update("title", event.target.value)}
          maxLength={200}
          disabled={saving}
        />
      </div>

      <div>
        <label className="label" htmlFor="resource-description">
          Description
        </label>
        <textarea
          id="resource-description"
          className="input min-h-[80px]"
          value={draft.description}
          onChange={(event) => update("description", event.target.value)}
          maxLength={1000}
          disabled={saving}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="resource-category">
            Category
          </label>
          <select
            id="resource-category"
            className="input"
            value={draft.category}
            onChange={(event) => update("category", event.target.value)}
            disabled={saving}
          >
            {RESOURCE_CATEGORIES.map((category) => (
              <option key={category.value} value={category.value}>
                {category.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="resource-state">
            State
          </label>
          <select
            id="resource-state"
            className="input"
            value={draft.state_code}
            onChange={(event) => update("state_code", event.target.value)}
            disabled={saving}
          >
            <option value="">Unassigned</option>
            <option value="IN">Indiana</option>
            <option value="OH">Ohio</option>
            <option value="KY">Kentucky</option>
          </select>
        </div>

        <div>
          <label className="label" htmlFor="resource-type">
            Document type
          </label>
          <select
            id="resource-type"
            className="input"
            value={draft.document_type}
            onChange={(event) => update("document_type", event.target.value)}
            disabled={saving}
          >
            {DOCUMENT_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="resource-review">
            Review status
          </label>
          <select
            id="resource-review"
            className="input"
            value={draft.review_status}
            onChange={(event) => update("review_status", event.target.value)}
            disabled={saving}
          >
            <option value="verified">Verified</option>
            <option value="needs_review">Needs review</option>
          </select>
        </div>

        <div>
          <label className="label" htmlFor="resource-reviewed-at">
            Last reviewed
          </label>
          <input
            id="resource-reviewed-at"
            type="date"
            className="input"
            value={draft.last_reviewed_at}
            onChange={(event) => update("last_reviewed_at", event.target.value)}
            disabled={saving}
          />
        </div>
      </div>

      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm font-medium text-red-600">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-3">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="button" className="btn-primary" onClick={save} disabled={saving || draft.title.trim().length === 0}>
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}
