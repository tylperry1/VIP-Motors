"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DownloadIcon, EyeIcon, FileIcon, PencilIcon, TrashIcon, UploadIcon, XIcon } from "./Icons";
import { MAX_DOCUMENT_BYTES } from "@/lib/constants";
import { fileKind, formatBytes, formatDate } from "@/lib/format";

export type CustomerDocumentItem = {
  id: string;
  entity_type: string;
  entity_id: string;
  original_filename: string;
  category: string;
  mime_type: string;
  file_size: number;
  uploaded_by: string | null;
  uploaded_by_name?: string | null;
  document_type?: string | null;
  version?: number | null;
  document_notes?: string | null;
  created_at: string;
  bucket: string;
  associated_deal: string | null;
  associated_vehicle: string | null;
  associated_vehicle_id: string | null;
  associated_title_transaction: string | null;
};

const UPLOAD_CATEGORIES = [
  { value: "customer_identification", label: "Customer Identification", filter: "customer_identification" },
  { value: "customer_agreement", label: "Customer Agreements", filter: "customer_agreements" },
  { value: "deal_document", label: "Deal Documents", filter: "deal_documents" },
  { value: "vehicle_document", label: "Vehicle Documents", filter: "vehicle_documents" },
  { value: "title_document", label: "Title Documents", filter: "title_documents" },
  { value: "bmv_document", label: "BMV Documents", filter: "bmv_documents" },
  { value: "receipt", label: "Receipts", filter: "receipts" },
  { value: "other", label: "Other", filter: "other" },
] as const;

const FILTERS = [
  { value: "all", label: "All" },
  ...UPLOAD_CATEGORIES.map((item) => ({ value: item.filter, label: item.label })),
];

function bucketLabel(value: string): string {
  return FILTERS.find((item) => item.value === value)?.label ?? "Other";
}

export function CustomerDocumentsWorkspace({
  customerId,
  initialDocuments,
  vehicles,
  canUpload,
}: {
  customerId: string;
  initialDocuments: CustomerDocumentItem[];
  vehicles: Array<{ id: string; label: string; vin: string }>;
  canUpload: boolean;
}) {
  const router = useRouter();
  const [documents, setDocuments] = useState<CustomerDocumentItem[]>(initialDocuments);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [uploadCategory, setUploadCategory] = useState("customer_identification");
  const [uploadTarget, setUploadTarget] = useState("customer");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<CustomerDocumentItem | null>(null);
  const [editDescription, setEditDescription] = useState("");
  const [editCategory, setEditCategory] = useState("other");
  const [savingEdit, setSavingEdit] = useState(false);
  const [replaceId, setReplaceId] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | null>(null);

  useEffect(() => {
    setDocuments(initialDocuments);
  }, [initialDocuments]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return documents.filter((doc) => {
      if (filter !== "all" && doc.bucket !== filter) return false;
      if (!term) return true;
      return [doc.original_filename, bucketLabel(doc.bucket), doc.associated_deal, doc.associated_vehicle, doc.associated_title_transaction, doc.uploaded_by_name, doc.document_notes, doc.document_type]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [documents, filter, search]);

  async function upload(file: File | undefined) {
    if (!file) {
      setError("Choose a file to upload.");
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("File exceeds the 25 MB limit.");
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      if (uploadTarget === "customer") {
        form.set("entityType", "customer");
        form.set("entityId", customerId);
      } else {
        form.set("entityType", "vehicle");
        form.set("entityId", uploadTarget);
      }
      form.set("category", uploadCategory);
      form.set("file", file);
      const response = await fetch("/api/attachments", { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as { error?: string; attachment?: { id: string } };
      if (!response.ok) {
        setError(data.error ?? "Upload failed.");
        return;
      }
      if (uploadRef.current) uploadRef.current.value = "";
      router.refresh();
      const categoryDef = UPLOAD_CATEGORIES.find((item) => item.value === uploadCategory);
      const targetVehicle = vehicles.find((vehicle) => vehicle.id === uploadTarget) ?? null;
      if (data.attachment) {
        setDocuments((current) => [
          {
            id: data.attachment!.id,
            entity_type: uploadTarget === "customer" ? "customer" : "vehicle",
            entity_id: uploadTarget === "customer" ? customerId : uploadTarget,
            original_filename: file.name,
            category: uploadCategory,
            mime_type: file.type,
            file_size: file.size,
            uploaded_by: null,
            uploaded_by_name: "You",
            document_type: null,
            version: 1,
            document_notes: null,
            created_at: new Date().toISOString(),
            bucket: categoryDef?.filter ?? "other",
            associated_deal: null,
            associated_vehicle: targetVehicle?.label ?? null,
            associated_vehicle_id: targetVehicle?.id ?? null,
            associated_title_transaction: null,
          },
          ...current.filter((item) => item.id !== data.attachment!.id),
        ]);
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  function openEdit(doc: CustomerDocumentItem) {
    setEditing(doc);
    setEditDescription(doc.document_notes ?? "");
    const match = UPLOAD_CATEGORIES.find((item) => item.filter === doc.bucket);
    setEditCategory(match?.value ?? doc.category);
    setError(null);
  }

  async function saveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("document_notes", editDescription);
      form.set("category", editCategory);
      const response = await fetch(`/api/attachments/${editing.id}`, { method: "PATCH", body: form });
      const data = (await response.json().catch(() => ({}))) as { error?: string; attachment?: { document_notes?: string | null } };
      if (!response.ok) {
        setError(data.error ?? "Unable to update the document.");
        return;
      }
      const categoryDef = UPLOAD_CATEGORIES.find((item) => item.value === editCategory);
      setDocuments((current) =>
        current.map((doc) =>
          doc.id === editing.id
            ? { ...doc, document_notes: data.attachment?.document_notes ?? (editDescription.trim() || null), category: editCategory, bucket: categoryDef?.filter ?? doc.bucket }
            : doc,
        ),
      );
      setEditing(null);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSavingEdit(false);
    }
  }

  function chooseReplace(doc: CustomerDocumentItem) {
    replaceTargetRef.current = doc.id;
    replaceRef.current?.click();
  }

  async function replaceFile(file: File | undefined) {
    const docId = replaceTargetRef.current;
    if (!docId || !file) return;
    const current = documents.find((doc) => doc.id === docId);
    if (!current) return;
    if (!window.confirm(`Replace ${current.original_filename} with ${file.name}? The existing document record and its links stay the same.`)) return;
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("File exceeds the 25 MB limit.");
      return;
    }
    setReplaceId(docId);
    setError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("category", current.category);
      if (current.document_notes) form.set("document_notes", current.document_notes);
      const response = await fetch(`/api/attachments/${docId}`, { method: "PATCH", body: form });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to replace the file.");
        return;
      }
      setDocuments((list) =>
        list.map((doc) =>
          doc.id === docId
            ? { ...doc, original_filename: file.name, mime_type: file.type, file_size: file.size, version: (doc.version ?? 1) + 1 }
            : doc,
        ),
      );
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setReplaceId(null);
      replaceTargetRef.current = null;
      if (replaceRef.current) replaceRef.current.value = "";
    }
  }

  async function remove(doc: CustomerDocumentItem) {
    if (!window.confirm(`Delete ${doc.original_filename}? This removes the file from every linked record.`)) return;
    setError(null);
    try {
      const response = await fetch(`/api/attachments/${doc.id}`, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Delete failed.");
        return;
      }
      setDocuments((current) => current.filter((item) => item.id !== doc.id));
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    }
  }

  return (
    <section className="mt-5" aria-label="Documents" data-customer-documents-workspace>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Documents</h2>
          <p className="mt-1 text-sm text-slate-500">
            {documents.length} document{documents.length === 1 ? "" : "s"} linked to this customer, deals, vehicles, titles, BMV workflows and expenses. Each file is stored once.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/bmv-documents" className="btn-secondary btn-sm">BMV Document Center</Link>
          <Link href={`/bmv-documents/workflows/new?customerId=${customerId}`} className="btn-secondary btn-sm">Start BMV Workflow</Link>
        </div>
      </div>

      {canUpload ? (
        <div className="card mt-4 p-3 sm:p-4">
          <h3 className="text-sm font-bold text-slate-900">Upload Document</h3>
          <p className="mt-1 text-xs text-slate-500">Upload PDF, JPG, PNG, HEIC, XLSX, XLS or CSV up to 25 MB. Choose a vehicle to link the same file to that vehicle record.</p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] lg:items-end">
            <div>
              <label htmlFor="doc-upload-category" className="label">Document category</label>
              <select id="doc-upload-category" className="input" value={uploadCategory} onChange={(event) => setUploadCategory(event.target.value)}>
                {UPLOAD_CATEGORIES.map((cat) => (
                  <option key={cat.value} value={cat.value}>{cat.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="doc-upload-target" className="label">Attach to</label>
              <select id="doc-upload-target" className="input" value={uploadTarget} onChange={(event) => setUploadTarget(event.target.value)}>
                <option value="customer">Customer record</option>
                {vehicles.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>{vehicle.label} · {vehicle.vin}</option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor="doc-upload-file" className="label">File</label>
              <input ref={uploadRef} id="doc-upload-file" type="file" className="input py-2" accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv" />
            </div>
            <button type="button" className="btn-primary w-full lg:w-auto" disabled={uploading} onClick={() => void upload(uploadRef.current?.files?.[0])}>
              <UploadIcon className="h-4 w-4" /> {uploading ? "Uploading…" : "Upload"}
            </button>
          </div>
          {error ? <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
        </div>
      ) : null}

      <div className="card mt-4 p-3 sm:p-4">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Document categories">
          {FILTERS.map((item) => {
            const count = item.value === "all" ? documents.length : documents.filter((doc) => doc.bucket === item.value).length;
            const selected = filter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setFilter(item.value)}
                data-document-filter={item.value}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold ${
                  selected ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {item.label}
                <span className={selected ? "text-white/80" : "text-slate-400"}>{count}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-3">
          <label htmlFor="doc-search" className="label">Search documents</label>
          <input id="doc-search" className="input" placeholder="Name, category, deal, vehicle, title transaction, description, uploader…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
      </div>

      <input ref={replaceRef} type="file" className="sr-only" accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,.xlsx,.xls,.csv" onChange={(event) => void replaceFile(event.target.files?.[0])} aria-label="Choose replacement file" />

      {documents.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No documents are associated with this customer yet.</div>
      ) : filtered.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No documents match these filters.</div>
      ) : (
        <div className="mt-4 space-y-2" data-customer-document-list>
          {filtered.map((doc) => (
            <article key={doc.id} className="card p-3 sm:p-4" data-document-row={doc.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2">
                  <FileIcon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-slate-900">{doc.original_filename}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {bucketLabel(doc.bucket)} · {fileKind(doc.mime_type)} · {formatBytes(Number(doc.file_size))}
                      {doc.version && doc.version > 1 ? ` · v${doc.version}` : ""} · {formatDate(doc.created_at)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1">
                  <a href={`/api/attachments/${doc.id}/file`} target="_blank" rel="noopener noreferrer" className="icon-button" aria-label={`Preview ${doc.original_filename}`} title="Preview"><EyeIcon className="h-4 w-4" /></a>
                  <a href={`/api/attachments/${doc.id}/file?download=1`} className="icon-button" aria-label={`Download ${doc.original_filename}`} title="Download"><DownloadIcon className="h-4 w-4" /></a>
                  {canUpload ? (
                    <>
                      <button type="button" className="icon-button" onClick={() => openEdit(doc)} aria-label={`Edit description for ${doc.original_filename}`} title="Edit description / category"><PencilIcon className="h-4 w-4" /></button>
                      <button type="button" className="icon-button" onClick={() => chooseReplace(doc)} disabled={replaceId === doc.id} aria-label={`Replace ${doc.original_filename}`} title="Replace file"><UploadIcon className="h-4 w-4" /></button>
                      <button type="button" className="icon-button hover:text-red-600" onClick={() => void remove(doc)} aria-label={`Delete ${doc.original_filename}`} title="Delete"><TrashIcon className="h-4 w-4" /></button>
                    </>
                  ) : null}
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
                <div>
                  <dt className="font-semibold uppercase tracking-wide text-slate-400">Associated deal</dt>
                  <dd className="mt-0.5 text-slate-700">{doc.associated_deal || "—"}</dd>
                </div>
                <div>
                  <dt className="font-semibold uppercase tracking-wide text-slate-400">Associated vehicle</dt>
                  <dd className="mt-0.5 text-slate-700">
                    {doc.associated_vehicle_id ? (
                      <Link href={`/vehicles/${doc.associated_vehicle_id}`} className="font-semibold text-brand-700 hover:text-brand-600">{doc.associated_vehicle || "Vehicle"}</Link>
                    ) : doc.associated_vehicle || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold uppercase tracking-wide text-slate-400">Title transaction</dt>
                  <dd className="mt-0.5 text-slate-700">{doc.associated_title_transaction || "—"}</dd>
                </div>
                <div>
                  <dt className="font-semibold uppercase tracking-wide text-slate-400">Uploaded by</dt>
                  <dd className="mt-0.5 text-slate-700">{doc.uploaded_by_name || "—"}</dd>
                </div>
                <div className="col-span-2 sm:col-span-4">
                  <dt className="font-semibold uppercase tracking-wide text-slate-400">Description</dt>
                  <dd className="mt-0.5 whitespace-pre-wrap text-slate-700">{doc.document_notes || "No description."}</dd>
                </div>
              </dl>
              {replaceId === doc.id ? <p className="mt-2 text-xs font-medium text-brand-700">Replacing file…</p> : null}
            </article>
          ))}
        </div>
      )}

      {editing ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/50 px-3 py-6 sm:px-4 sm:py-8">
          <button type="button" aria-label="Close" className="fixed inset-0 cursor-default" onClick={() => setEditing(null)} />
          <div role="dialog" aria-modal="true" aria-label="Edit Document" className="relative my-auto w-full max-w-lg rounded-xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-5" data-edit-document-dialog>
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-bold text-slate-900">Edit Document</h3>
              <button type="button" className="icon-button" onClick={() => setEditing(null)} aria-label="Close"><XIcon className="h-4 w-4" /></button>
            </div>
            <p className="mt-1 break-words text-xs text-slate-500">{editing.original_filename}</p>
            <form onSubmit={(event) => void saveEdit(event)} className="mt-4 space-y-3">
              <div>
                <label htmlFor="doc-edit-category" className="label">Document category</label>
                <select id="doc-edit-category" className="input" value={editCategory} onChange={(event) => setEditCategory(event.target.value)}>
                  {UPLOAD_CATEGORIES.map((cat) => (
                    <option key={cat.value} value={cat.value}>{cat.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="doc-edit-description" className="label">Description</label>
                <textarea id="doc-edit-description" className="input min-h-[100px]" value={editDescription} onChange={(event) => setEditDescription(event.target.value)} maxLength={1000} placeholder="Add details about this document…" />
              </div>
              {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={() => setEditing(null)} disabled={savingEdit}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={savingEdit}>{savingEdit ? "Saving…" : "Save Changes"}</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
