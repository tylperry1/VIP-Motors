"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "./Badge";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import {
  SMART_FORM_FIELD_STATUS_LABELS,
  SMART_FORM_FIELD_STATUS_TONES,
  formatSmartFormDate,
  smartFormFieldIsMissing,
  smartFormFieldStatus,
  type SmartFormCategory,
  type SmartFormFieldStatus,
  type SmartFormMissingField,
  type SmartFormPreparedField,
  type SmartFormPrepareResponse,
  type SmartFormTemplateSummary,
} from "@/lib/smart-forms-shared";

type VehicleOption = {
  id: string;
  label: string;
  vin: string;
  year: number;
  make: string;
  model: string;
  dealership_location: string | null;
};

type CategoryOption = { value: SmartFormCategory; label: string };
type StateOption = { code: string; name: string };

export function SmartFormGenerator({
  vehicleId: fixedVehicleId = null,
  transactionId: fixedTransactionId = null,
  workflowId: fixedWorkflowId = null,
  initialState = null,
  initialTemplateId = null,
  triggerLabel = "Generate Form",
  triggerClassName = "btn-secondary btn-sm",
  canGenerate = false,
  defaultOpen = false,
  hideTrigger = false,
  onSaved,
}: {
  vehicleId?: string | null;
  transactionId?: string | null;
  workflowId?: string | null;
  initialState?: string | null;
  initialTemplateId?: string | null;
  triggerLabel?: string;
  triggerClassName?: string;
  canGenerate?: boolean;
  defaultOpen?: boolean;
  hideTrigger?: boolean;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [templates, setTemplates] = useState<SmartFormTemplateSummary[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [metaStates, setMetaStates] = useState<StateOption[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);

  const [vehicleId, setVehicleId] = useState(fixedVehicleId ?? "");
  const [vehicleSearch, setVehicleSearch] = useState("");
  const [vehicleOptions, setVehicleOptions] = useState<VehicleOption[]>([]);
  const [vehicleSearching, setVehicleSearching] = useState(false);

  const [stateCode, setStateCode] = useState((initialState ?? "").toUpperCase());
  const [templateId, setTemplateId] = useState(initialTemplateId ?? "");
  const [transactionId, setTransactionId] = useState(fixedTransactionId ?? "");
  const [workflowId, setWorkflowId] = useState(fixedWorkflowId ?? "");

  const [prepared, setPrepared] = useState<SmartFormPrepareResponse | null>(null);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  // Latest saved value from the source record for each field. Kept separate
  // from the current form value so AUTO / MANUAL / OVERRIDE / MISSING stay
  // accurate while the user types.
  const [sourceValues, setSourceValues] = useState<Record<string, string | null>>({});
  const [overridden, setOverridden] = useState<Set<string>>(new Set());
  const [recordLoadingKey, setRecordLoadingKey] = useState<string | null>(null);
  const prepareSeqRef = useRef(0);
  const [preparing, setPreparing] = useState(false);
  const [prepError, setPrepError] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [serverMissing, setServerMissing] = useState<SmartFormMissingField[] | null>(null);
  const [serverIssues, setServerIssues] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [savedAttachment, setSavedAttachment] = useState<{ id: string; filename: string; duplicate: boolean } | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    prepareSeqRef.current += 1;
    setVehicleId(fixedVehicleId ?? "");
    setPrepared(null);
    setValues({});
    setSourceValues({});
    setOverridden(new Set());
    setRecordLoadingKey(null);
  }, [fixedVehicleId]);
  useEffect(() => {
    setTransactionId(fixedTransactionId ?? "");
  }, [fixedTransactionId]);
  useEffect(() => {
    setWorkflowId(fixedWorkflowId ?? "");
  }, [fixedWorkflowId]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setTemplatesLoading(true);
    fetch("/api/forms/templates", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as {
          templates?: SmartFormTemplateSummary[];
          categories?: CategoryOption[];
          states?: StateOption[];
          error?: string;
        };
        if (!active) return;
        if (!response.ok) {
          setError(data.error ?? "Unable to load form templates.");
          return;
        }
        setTemplates(data.templates ?? []);
        setCategories(data.categories ?? []);
        setMetaStates(data.states ?? []);
      })
      .catch(() => {
        if (active) setError("Network error while loading form templates.");
      })
      .finally(() => {
        if (active) setTemplatesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  // Vehicle record entry points pass a fixed vehicle id. Load its label so the
  // modal identifies the selected vehicle before a state and form are chosen.
  useEffect(() => {
    if (!open || !fixedVehicleId || prepared) return;
    let active = true;
    fetch(`/api/vehicles/${fixedVehicleId}`, { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as {
          vehicle?: { id: string; vin: string; year: number; make: string; model: string; dealership_location?: string | null };
        };
        if (!active || !response.ok || !data.vehicle) return;
        const vehicle = data.vehicle;
        setVehicleOptions((previous) => previous.some((option) => option.id === vehicle.id)
          ? previous
          : [...previous, {
              id: vehicle.id,
              label: `${vehicle.year ?? ""} ${vehicle.make ?? ""} ${vehicle.model ?? ""}`.trim(),
              vin: vehicle.vin,
              year: Number(vehicle.year),
              make: vehicle.make,
              model: vehicle.model,
              dealership_location: vehicle.dealership_location ?? null,
            }]);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [open, fixedVehicleId, prepared]);

  // Central Form Center vehicle search. The vehicle record entry points already
  // pass a fixed vehicle id and do not show this search box.
  useEffect(() => {
    if (!open || fixedVehicleId) return;
    let active = true;
    setVehicleSearching(true);
    const timer = window.setTimeout(() => {
      fetch(`/api/forms/vehicles?search=${encodeURIComponent(vehicleSearch.trim())}`, { cache: "no-store" })
        .then(async (response) => {
          const data = (await response.json().catch(() => ({}))) as { vehicles?: VehicleOption[]; error?: string };
          if (!active) return;
          if (!response.ok) {
            setError(data.error ?? "Unable to search vehicles.");
            return;
          }
          setVehicleOptions(data.vehicles ?? []);
        })
        .catch(() => {
          if (active) setError("Network error while searching vehicles.");
        })
        .finally(() => {
          if (active) setVehicleSearching(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, fixedVehicleId, vehicleSearch]);

  const stateOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const state of metaStates.length > 0 ? metaStates : [{ code: "IN", name: "Indiana" }, { code: "OH", name: "Ohio" }, { code: "KY", name: "Kentucky" }]) {
      map.set(state.code, state.name);
    }
    for (const template of templates) {
      if (!map.has(template.state_code)) map.set(template.state_code, template.state_name ?? template.state_code);
    }
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [metaStates, templates]);

  const availableStates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const template of templates) counts.set(template.state_code, (counts.get(template.state_code) ?? 0) + 1);
    return stateOptions.filter((state) => (counts.get(state.code) ?? 0) > 0).map((state) => ({ ...state, count: counts.get(state.code) ?? 0 }));
  }, [stateOptions, templates]);

  const stateTemplates = useMemo(() => {
    const list = templates.filter((template) => !stateCode || template.state_code === stateCode);
    return list.sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || a.name.localeCompare(b.name));
  }, [templates, stateCode]);

  const selectedTemplate = useMemo(
    () => templates.find((template) => template.id === templateId) ?? null,
    [templates, templateId],
  );

  const resetPreview = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
  }, []);

  const clearPreparedState = useCallback(() => {
    prepareSeqRef.current += 1;
    setPrepared(null);
    setValues({});
    setSourceValues({});
    setOverridden(new Set());
    setRecordLoadingKey(null);
    setServerMissing(null);
    setServerIssues([]);
    resetPreview();
  }, [resetPreview]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  const prepare = useCallback(async () => {
    const seq = ++prepareSeqRef.current;
    if (!open || !vehicleId || !templateId) {
      setPrepared(null);
      setValues({});
      setSourceValues({});
      setOverridden(new Set());
      setPreparing(false);
      return;
    }
    setPreparing(true);
    setRecordLoadingKey(null);
    setPrepError(null);
    setError(null);
    setNotice(null);
    setServerMissing(null);
    setServerIssues([]);
    setSavedAttachment(null);
    try {
      const query = new URLSearchParams({ vehicleId, templateId });
      if (transactionId) query.set("transactionId", transactionId);
      if (workflowId) query.set("workflowId", workflowId);
      const response = await fetch(`/api/forms/prepare?${query.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as SmartFormPrepareResponse & { error?: string };
      if (seq !== prepareSeqRef.current) return;
      if (!response.ok) {
        setPrepared(null);
        setValues({});
        setSourceValues({});
        setPrepError(data.error ?? "Unable to prepare this form.");
        return;
      }
      resetPreview();
      setPrepared(data);
      setValues(Object.fromEntries(data.fields.map((field) => [field.key, field.value])));
      setSourceValues(Object.fromEntries(data.fields.map((field) => [field.key, field.source_value ?? null])));
      setOverridden(new Set());
      if (!transactionId && data.transactions.length === 0) setTransactionId("");
      if (!workflowId && data.workflows.length === 0) setWorkflowId("");
    } catch {
      if (seq !== prepareSeqRef.current) return;
      setPrepared(null);
      setValues({});
      setSourceValues({});
      setPrepError("Network error while loading form data.");
    } finally {
      if (seq === prepareSeqRef.current) setPreparing(false);
    }
  }, [open, vehicleId, templateId, transactionId, workflowId, resetPreview]);

  useEffect(() => {
    if (!open) return;
    if (!vehicleId || !templateId) {
      setPrepared(null);
      return;
    }
    void prepare();
  }, [open, vehicleId, templateId, transactionId, workflowId, prepare]);

  const missingNow = useMemo<SmartFormMissingField[]>(() => {
    if (!prepared) return [];
    const mapping = prepared.version.field_mapping;
    const missing: SmartFormMissingField[] = [];
    for (const field of mapping) {
      if (!field.required) continue;
      const value = values[field.key];
      if (smartFormFieldIsMissing(field, value)) {
        missing.push({
          key: field.key,
          label: field.label,
          reason: field.type === "checkbox" || field.type === "confirm" ? "confirmation_required" : "missing",
        });
        continue;
      }
      if (field.type === "date" && String(value ?? "").trim() && !formatSmartFormDate(value, field.dateFormat ?? "mmddyyyy")) {
        missing.push({ key: field.key, label: field.label, reason: "missing" });
      }
    }
    return missing;
  }, [prepared, values]);

  const issuesNow = serverIssues.length > 0 ? serverIssues : prepared?.issues ?? [];
  const missingToShow = serverMissing && serverMissing.length > 0 ? serverMissing : missingNow;
  const blocked = !prepared || missingNow.length > 0 || issuesNow.length > 0;
  const fieldSource = useCallback((field: SmartFormPreparedField): string | null => {
    if (Object.prototype.hasOwnProperty.call(sourceValues, field.key)) {
      return sourceValues[field.key] ?? null;
    }
    return field.source_value ?? null;
  }, [sourceValues]);
  const fieldHasSource = useCallback((field: SmartFormPreparedField): boolean => {
    const source = fieldSource(field);
    return Boolean(source && String(source).trim());
  }, [fieldSource]);
  const fieldStatus = useCallback((field: SmartFormPreparedField): SmartFormFieldStatus => {
    if (field.type === "checkbox" || field.type === "confirm") {
      return smartFormFieldStatus(null, values[field.key] ?? field.value);
    }
    return smartFormFieldStatus(fieldSource(field), values[field.key] ?? field.value);
  }, [fieldSource, values]);
  const fieldStatusNote = useCallback((field: SmartFormPreparedField): string => {
    const status = fieldStatus(field);
    if (fieldHasSource(field)) {
      return status === "auto" ? "saved record value" : "current value differs from the saved record value";
    }
    return status === "manual" ? "no saved record value; current value entered manually" : "no saved record value";
  }, [fieldStatus, fieldHasSource]);

  const autoFields = useMemo(
    () => prepared?.fields.filter((field) => field.type !== "checkbox" && field.type !== "confirm" && fieldHasSource(field)) ?? [],
    [prepared, fieldHasSource],
  );
  const manualFields = useMemo(
    () => prepared?.fields.filter((field) => field.type !== "checkbox" && field.type !== "confirm" && !fieldHasSource(field)) ?? [],
    [prepared, fieldHasSource],
  );
  const autoPopulatedCount = useMemo(
    () => prepared?.fields.filter((field) => fieldStatus(field) === "auto").length ?? 0,
    [prepared, fieldStatus],
  );
  const confirmFields = useMemo(
    () => prepared?.fields.filter((field) => field.type === "checkbox" || field.type === "confirm") ?? [],
    [prepared],
  );

  function closeModal() {
    clearPreparedState();
    setOpen(false);
    setError(null);
    setNotice(null);
    setPrepError(null);
  }

  function chooseState(nextState: string) {
    setStateCode(nextState);
    setError(null);
    setServerMissing(null);
    setServerIssues([]);
    if (templateId && selectedTemplate?.state_code !== nextState) {
      const first = templates.find((template) => template.state_code === nextState);
      setTemplateId(first?.id ?? "");
      clearPreparedState();
    }
  }

  function chooseTemplate(nextId: string) {
    const changed = nextId !== templateId;
    setTemplateId(nextId);
    const found = templates.find((template) => template.id === nextId);
    if (found) setStateCode(found.state_code);
    setError(null);
    // Re-selecting the current form must not cancel its in-flight load.
    if (changed) clearPreparedState();
  }

  function chooseVehicle(nextId: string) {
    // A title transaction or BMV workflow belongs to one vehicle. Clear both
    // before loading the next vehicle so a stale link cannot be sent with it.
    setVehicleId(nextId);
    setTransactionId("");
    setWorkflowId("");
    setVehicleSearch("");
    setError(null);
    setNotice(null);
    setPrepError(null);
    clearPreparedState();
  }

  function setFieldValue(field: SmartFormPreparedField, nextValue: string | boolean) {
    setValues((previous) => ({ ...previous, [field.key]: nextValue }));
    setError(null);
    setNotice(null);
    setServerMissing(null);
    setServerIssues([]);
  }

  async function useRecordValue(field: SmartFormPreparedField) {
    if (!vehicleId || !templateId) return;
    const seq = prepareSeqRef.current;
    setRecordLoadingKey(field.key);
    setError(null);
    setNotice(null);
    setServerMissing(null);
    setServerIssues([]);
    try {
      const query = new URLSearchParams({ vehicleId, templateId });
      if (transactionId) query.set("transactionId", transactionId);
      if (workflowId) query.set("workflowId", workflowId);
      const response = await fetch(`/api/forms/prepare?${query.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as SmartFormPrepareResponse & { error?: string };
      if (seq !== prepareSeqRef.current) return;
      if (!response.ok) {
        setError(data.error ?? "Unable to read the latest record value.");
        return;
      }
      const freshField = data.fields.find((item) => item.key === field.key);
      const freshSource = freshField?.source_value ?? null;
      if (freshSource && String(freshSource).trim()) {
        const nextValue = String(freshSource).trim();
        setSourceValues((previous) => ({ ...previous, [field.key]: nextValue }));
        setValues((previous) => ({ ...previous, [field.key]: nextValue }));
        setOverridden((previous) => {
          const next = new Set(previous);
          next.delete(field.key);
          return next;
        });
        setNotice(`${field.label} restored from the saved record value.`);
      } else {
        setSourceValues((previous) => ({ ...previous, [field.key]: null }));
        const kept = String(values[field.key] ?? "").trim() !== "";
        setNotice(`No saved value is available for ${field.label} in the current record.${kept ? " Your current value was kept." : ""}`);
      }
    } catch {
      if (seq === prepareSeqRef.current) setError("Network error while reading the latest record value.");
    } finally {
      if (seq === prepareSeqRef.current) setRecordLoadingKey(null);
    }
  }

  function toggleOverride(field: SmartFormPreparedField) {
    if (overridden.has(field.key)) {
      void useRecordValue(field);
      return;
    }
    setOverridden((previous) => {
      const next = new Set(previous);
      next.add(field.key);
      return next;
    });
  }

  function requestBody() {
    return {
      vehicleId,
      templateId,
      transactionId: transactionId || null,
      workflowId: workflowId || null,
      values,
    };
  }

  async function fetchGeneratedPdf(forceValidation = true): Promise<{ blob: Blob; filename: string } | null> {
    if (forceValidation && blocked) {
      setError("Complete the required fields and confirmations before generating this form.");
      return null;
    }
    setGenerating(true);
    setError(null);
    setServerMissing(null);
    setServerIssues([]);
    try {
      const response = await fetch("/api/forms/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody()),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          missing_fields?: SmartFormMissingField[];
          issues?: string[];
        };
        setError(data.error ?? "Unable to generate the PDF.");
        setServerMissing(data.missing_fields ?? null);
        setServerIssues(data.issues ?? []);
        return null;
      }
      const blob = await response.blob();
      const filename = prepared?.file_name ?? "State_Form.pdf";
      return { blob, filename };
    } catch {
      setError("Network error while generating the PDF.");
      return null;
    } finally {
      setGenerating(false);
    }
  }

  async function handlePreview() {
    setNotice(null);
    setSavedAttachment(null);
    const result = await fetchGeneratedPdf();
    if (!result) return;
    resetPreview();
    const url = URL.createObjectURL(result.blob);
    previewUrlRef.current = url;
    setPreviewUrl(url);
    setNotice("PDF preview generated from the official form layout.");
  }

  async function handleDownload() {
    setNotice(null);
    const result = await fetchGeneratedPdf();
    if (!result) return;
    const url = URL.createObjectURL(result.blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = result.filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`Downloaded ${result.filename}.`);
  }

  async function handlePrint() {
    setNotice(null);
    const result = await fetchGeneratedPdf();
    if (!result) return;
    const url = URL.createObjectURL(result.blob);
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.src = url;
    iframe.onload = () => {
      window.setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      }, 350);
    };
    document.body.appendChild(iframe);
    window.setTimeout(() => {
      iframe.remove();
      URL.revokeObjectURL(url);
    }, 60000);
    setNotice("Opened the print dialog for the one-page PDF.");
  }

  async function handleSave() {
    if (!canGenerate) {
      setError("Your role can generate forms but cannot save documents to the vehicle.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    setServerMissing(null);
    setServerIssues([]);
    try {
      const response = await fetch("/api/forms/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody()),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        missing_fields?: SmartFormMissingField[];
        issues?: string[];
        duplicate?: boolean;
        generation?: { file_name?: string; title_transaction_id?: string | null; bmv_workflow_id?: string | null };
        attachment?: { id: string; original_filename: string };
      };
      if (!response.ok) {
        setError(data.error ?? "Unable to save the form to vehicle documents.");
        setServerMissing(data.missing_fields ?? null);
        setServerIssues(data.issues ?? []);
        return;
      }
      if (data.attachment) {
        setSavedAttachment({ id: data.attachment.id, filename: data.attachment.original_filename, duplicate: Boolean(data.duplicate) });
      }
      setNotice(
        data.duplicate
          ? "This exact form was already saved. The existing document was reused and linked; no duplicate file copy was created."
          : data.generation?.title_transaction_id
            ? "Saved to Vehicle Documents and linked to the title transaction."
            : data.generation?.bmv_workflow_id
              ? "Saved to Vehicle Documents and associated with the BMV workflow."
              : "Saved to Vehicle Documents.",
      );
      router.refresh();
      onSaved?.();
    } catch {
      setError("Network error while saving the form.");
    } finally {
      setSaving(false);
    }
  }

  const status = !prepared ? null : missingToShow.length === 0 && issuesNow.length === 0 ? "complete" : "incomplete";

  return (
    <>
      {!hideTrigger ? (
        <button type="button" className={triggerClassName} onClick={() => setOpen(true)} data-smart-form-trigger={triggerLabel}>
          {triggerLabel}
        </button>
      ) : null}

      {open ? (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/50 p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="Smart State Forms Generator" data-smart-form-dialog>
          <div className="mx-auto my-2 w-full max-w-5xl overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-brand-700">VIP Motors · Smart State Forms</p>
                <h2 className="break-words text-lg font-bold tracking-tight text-slate-900">Generate State Form</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Official form layout · record data auto-populates · you confirm inspection details, certifications and signatures.
                </p>
              </div>
              <button type="button" className="icon-button shrink-0" onClick={closeModal} aria-label="Close form generator">
                <span aria-hidden="true" className="text-lg leading-none">×</span>
              </button>
            </div>

            <div className="max-h-[calc(100vh-7rem)] space-y-4 overflow-y-auto px-3 py-4 sm:px-5">
              {error ? (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-smart-form-error>
                  <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{error}</span>
                </div>
              ) : null}
              {prepError ? (
                <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-smart-form-prep-error>
                  <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{prepError}</span>
                </div>
              ) : null}
              {notice ? (
                <div role="status" className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800" data-smart-form-notice>
                  <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{notice}</span>
                </div>
              ) : null}

              <section className="card p-3 sm:p-4" aria-label="Vehicle and form selection">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="min-w-0 md:col-span-3">
                    <span className="label">Step 1 · Vehicle</span>
                    {fixedVehicleId ? (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700" data-smart-form-vehicle>
                        {prepared ? (
                          <>
                            <span className="font-semibold text-slate-900">{prepared.vehicle.label}</span>
                            <span className="block break-all font-mono text-xs text-slate-500">VIN {prepared.vehicle.vin}</span>
                          </>
                        ) : (() => {
                          const fixedOption = vehicleOptions.find((option) => option.id === fixedVehicleId);
                          return fixedOption ? (
                            <>
                              <span className="font-semibold text-slate-900">{fixedOption.label}</span>
                              <span className="block break-all font-mono text-xs text-slate-500">VIN {fixedOption.vin}</span>
                            </>
                          ) : (
                            <span>Loading selected vehicle…</span>
                          );
                        })()}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {prepared ? (
                          <div className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-900" data-smart-form-vehicle>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold">{prepared.vehicle.label}</span>
                              <button type="button" className="text-xs font-semibold text-brand-700 underline" onClick={() => chooseVehicle("")}>
                                Change vehicle
                              </button>
                            </div>
                            <span className="block break-all font-mono text-xs text-slate-600">VIN {prepared.vehicle.vin}</span>
                          </div>
                        ) : (
                          <>
                            <label htmlFor="smart-form-vehicle-search" className="sr-only">Search vehicles</label>
                            <input
                              id="smart-form-vehicle-search"
                              type="search"
                              className="input"
                              placeholder="Search by VIN, year, make, model or deal number…"
                              value={vehicleSearch}
                              onChange={(event) => setVehicleSearch(event.target.value)}
                              autoComplete="off"
                            />
                            {vehicleSearching ? <p className="text-xs text-slate-500">Searching vehicles…</p> : null}
                            {vehicleOptions.length > 0 ? (
                              <ul className="max-h-44 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200" data-smart-form-vehicle-options>
                                {vehicleOptions.map((option) => (
                                  <li key={option.id}>
                                    <button
                                      type="button"
                                      className="flex min-h-[44px] w-full flex-col items-start px-3 py-2 text-left text-xs hover:bg-slate-50"
                                      onClick={() => chooseVehicle(option.id)}
                                      data-smart-form-vehicle-option={option.id}
                                    >
                                      <span className="font-semibold text-slate-800">{option.year} {option.make} {option.model}</span>
                                      <span className="break-all font-mono text-[11px] text-slate-500">{option.vin}{option.dealership_location ? ` · ${option.dealership_location}` : ""}</span>
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            ) : vehicleSearch.trim() && !vehicleSearching ? (
                              <p className="text-xs text-slate-500">No vehicles match that search in your assigned locations.</p>
                            ) : (
                              <p className="text-xs text-slate-500">Search for the vehicle first. Only vehicles in your assigned locations are shown.</p>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="min-w-0">
                    <label htmlFor="smart-form-state" className="label">Step 2 · State</label>
                    <select
                      id="smart-form-state"
                      className="input"
                      value={stateCode}
                      onChange={(event) => chooseState(event.target.value)}
                      disabled={templatesLoading}
                    >
                      <option value="">Select state…</option>
                      {availableStates.map((state) => (
                        <option key={state.code} value={state.code}>{state.name} ({state.count} form{state.count === 1 ? "" : "s"})</option>
                      ))}
                    </select>
                  </div>

                  <div className="min-w-0 md:col-span-2">
                    <label htmlFor="smart-form-template" className="label">Step 3 · Form</label>
                    <select
                      id="smart-form-template"
                      className="input"
                      value={templateId}
                      onChange={(event) => chooseTemplate(event.target.value)}
                      disabled={templatesLoading || stateTemplates.length === 0}
                    >
                      <option value="">
                        {templatesLoading ? "Loading forms…" : stateTemplates.length === 0 ? "No active forms for this state" : "Select form…"}
                      </option>
                      {stateTemplates.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.form_number} · {template.name} ({categories.find((item) => item.value === template.category)?.label ?? template.category_label ?? template.category})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedTemplate ? (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                    <Badge tone="blue">{selectedTemplate.state_code}</Badge>
                    <span>Form {selectedTemplate.form_number}</span>
                    <span>·</span>
                    <span>{selectedTemplate.category_label ?? categories.find((item) => item.value === selectedTemplate.category)?.label}</span>
                    <span>·</span>
                    <span>Template revision: {selectedTemplate.current_version?.revision || "Not recorded"}</span>
                    {selectedTemplate.current_version?.effective_date ? <><span>·</span><span>Effective {selectedTemplate.current_version.effective_date}</span></> : null}
                  </div>
                ) : null}

                {prepared && prepared.transactions.length + prepared.workflows.length > 0 ? (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {prepared.transactions.length > 0 ? (
                      <div className="min-w-0">
                        <label htmlFor="smart-form-transaction" className="label">Link to title transaction (optional)</label>
                        <select id="smart-form-transaction" className="input" value={transactionId} onChange={(event) => { clearPreparedState(); setTransactionId(event.target.value); }}>
                          <option value="">Do not link a title transaction</option>
                          {prepared.transactions.map((transaction) => (
                            <option key={transaction.id} value={transaction.id}>{transaction.label}</option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                    {prepared.workflows.length > 0 ? (
                      <div className="min-w-0">
                        <label htmlFor="smart-form-workflow" className="label">Associate with BMV workflow (optional)</label>
                        <select id="smart-form-workflow" className="input" value={workflowId} onChange={(event) => { clearPreparedState(); setWorkflowId(event.target.value); }}>
                          <option value="">No BMV workflow</option>
                          {prepared.workflows.map((workflow) => (
                            <option key={workflow.id} value={workflow.id}>{workflow.label}</option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {preparing ? (
                <div className="card p-5 text-sm text-slate-500" role="status">Loading vehicle, owner, dealership and employee data…</div>
              ) : null}

              {prepared ? (
                <>
                  <section className="card p-3 sm:p-4" aria-label="Populated record summary" data-smart-form-summary>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900">Step 4 · Record data loaded</h3>
                      {status === "complete" ? (
                        <Badge tone="green">Complete</Badge>
                      ) : (
                        <Badge tone="yellow">Missing information / confirmations</Badge>
                      )}
                    </div>
                    <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-2.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Vehicle</dt>
                        <dd className="mt-0.5 break-words font-medium text-slate-800">{prepared.vehicle.label}</dd>
                        <dd className="break-all font-mono text-[11px] text-slate-500">{prepared.vehicle.vin}</dd>
                        <dd className="break-words text-[11px] text-slate-500">{[prepared.vehicle.body_style, prepared.vehicle.exterior_color].filter(Boolean).join(" · ") || "Body type and color not recorded"}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Owner / customer</dt>
                        {prepared.customer ? (
                          <>
                            <dd className="mt-0.5 break-words font-medium text-slate-800">{prepared.customer.name}</dd>
                            <dd className="break-words text-[11px] text-slate-500">
                              {[prepared.customer.address, prepared.customer.city, prepared.customer.state, prepared.customer.zip].filter(Boolean).join(", ") || "No address recorded"}
                            </dd>
                            {prepared.customer.phone || prepared.customer.email ? (
                              <dd className="break-words text-[11px] text-slate-500">{[prepared.customer.phone, prepared.customer.email].filter(Boolean).join(" · ")}</dd>
                            ) : null}
                          </>
                        ) : (
                          <dd className="mt-0.5 text-slate-600">
                            {prepared.customer_info_restricted ? "Hidden by your role — enter owner fields manually." : "No customer linked — enter owner fields manually."}
                          </dd>
                        )}
                      </div>
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Selected dealership location</dt>
                        <dd className="mt-0.5 break-words font-medium text-slate-800">{prepared.dealership_location.name || "Not set on vehicle"}</dd>
                        {prepared.licensed_dealer ? (
                          <dd className="break-words text-[11px] text-slate-500">
                            Licensed dealer: {prepared.licensed_dealer.legal_name} · {prepared.licensed_dealer.dealer_number || "No dealer number"}<br />
                            {[prepared.licensed_dealer.street_address, prepared.licensed_dealer.city, prepared.licensed_dealer.state, prepared.licensed_dealer.zip].filter(Boolean).join(", ") || "No dealer address recorded"}
                            {prepared.licensed_dealer.phone || prepared.licensed_dealer.email ? (
                              <><br />{[prepared.licensed_dealer.phone, prepared.licensed_dealer.email].filter(Boolean).join(" · ")}</>
                            ) : null}
                          </dd>
                        ) : (
                          <dd className="text-[11px] font-medium text-amber-700">No dealer record is linked to this exact location.</dd>
                        )}
                      </div>
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Generating employee</dt>
                        <dd className="mt-0.5 break-words font-medium text-slate-800">{prepared.employee.name}</dd>
                        <dd className="break-words text-[11px] text-slate-500">
                          {prepared.employee.title || "No title recorded on profile"}
                          {prepared.employee.email ? ` · ${prepared.employee.email}` : ""}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Tenant / form</dt>
                        <dd className="mt-0.5 break-words font-medium text-slate-800">{prepared.template.state_code} Form {prepared.template.form_number}</dd>
                        <dd className="break-words text-[11px] text-slate-500">{prepared.template.name}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-slate-400">Auto-populated fields</dt>
                        <dd className="mt-0.5 font-medium text-slate-800">{autoPopulatedCount} field{autoPopulatedCount === 1 ? "" : "s"} from VIP Motors records</dd>
                        <dd className="text-[11px] text-slate-500">Inspection findings, dates, signatures and certifications are never auto-filled.</dd>
                      </div>
                    </dl>
                  </section>

                  {issuesNow.length > 0 ? (
                    <section className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert" data-smart-form-issues>
                      <p className="font-semibold">Resolve these before generating:</p>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
                        {issuesNow.map((issue) => <li key={issue}>{issue}</li>)}
                      </ul>
                    </section>
                  ) : null}

                  {missingToShow.length > 0 ? (
                    <section className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" data-smart-form-missing>
                      <p className="font-semibold">Step 5 · Missing information / confirmation required</p>
                      <ul className="mt-1 flex flex-wrap gap-1.5">
                        {missingToShow.map((item) => (
                          <li key={item.key}>
                            <Badge tone={item.reason === "confirmation_required" ? "purple" : "yellow"}>
                              {item.label}{item.reason === "confirmation_required" ? " · confirm" : ""}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-1.5 text-xs">Complete the fields marked below. Nothing is fabricated or auto-signed.</p>
                    </section>
                  ) : null}

                  {autoFields.length > 0 ? (
                    <section className="card p-3 sm:p-4" aria-label="Auto-populated fields" data-smart-form-auto-fields>
                      <h3 className="text-sm font-bold text-slate-900">Auto-populated from VIP Motors records</h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Read-only values come from the selected vehicle, customer, dealership and employee records. Use Override only to correct a value for this PDF; the source record is not changed.
                      </p>
                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {autoFields.map((field) => {
                          const isOverridden = overridden.has(field.key);
                          const status = fieldStatus(field);
                          const busy = recordLoadingKey === field.key;
                          return (
                            <div key={field.key} className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5" data-smart-form-field={field.key} data-smart-form-auto="1" data-smart-form-status={status}>
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <label htmlFor={`smart-field-${field.key}`} className="text-xs font-semibold text-slate-700">
                                  {field.label}
                                  {field.required ? <span className="ml-0.5 text-red-600">*</span> : null}
                                </label>
                                <div className="flex items-center gap-1.5">
                                  <Badge tone={SMART_FORM_FIELD_STATUS_TONES[status]}>{SMART_FORM_FIELD_STATUS_LABELS[status]}</Badge>
                                  <button type="button" className="min-h-[28px] rounded border border-slate-200 bg-white px-2 text-[11px] font-semibold text-brand-700 hover:bg-slate-50 disabled:opacity-60" onClick={() => void toggleOverride(field)} disabled={busy}>
                                    {busy ? "Checking…" : isOverridden ? "Use record value" : "Override"}
                                  </button>
                                </div>
                              </div>
                              {isOverridden ? (
                                <input
                                  id={`smart-field-${field.key}`}
                                  className="input mt-1.5"
                                  value={String(values[field.key] ?? "")}
                                  maxLength={field.max_length ?? 500}
                                  onChange={(event) => setFieldValue(field, event.target.value)}
                                />
                              ) : (
                                <p id={`smart-field-${field.key}`} className="mt-1.5 break-words rounded border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800">
                                  {String(values[field.key] ?? field.value ?? "") || <span className="text-slate-400">—</span>}
                                </p>
                              )}
                                                              <p className="mt-1 break-words text-[10px] text-slate-400">
                                Source: {field.source} · {fieldStatusNote(field)}
                              </p>
                              {field.help ? <p className="mt-0.5 text-[11px] text-slate-500">{field.help}</p> : null}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  {manualFields.length > 0 ? (
                    <section className="card p-3 sm:p-4" aria-label="Manual and missing fields" data-smart-form-manual-fields>
                      <h3 className="text-sm font-bold text-slate-900">Step 6 · Complete missing fields & inspection details</h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        These fields need a value from the record or from you. Dates use the format required by the official form.
                      </p>
                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {manualFields.map((field) => {
                          const value = String(values[field.key] ?? "");
                          const missing = field.required && smartFormFieldIsMissing({ key: field.key, label: field.label, type: field.type, required: true }, value);
                          const dateInvalid = field.type === "date" && value.trim() !== "" && !formatSmartFormDate(value, field.date_format ?? "mmddyyyy");
                          const status = fieldStatus(field);
                          const busy = recordLoadingKey === field.key;
                          return (
                            <div key={field.key} className="min-w-0" data-smart-form-field={field.key} data-smart-form-status={status}>
                              <label htmlFor={`smart-field-${field.key}`} className="label flex flex-wrap items-center gap-1.5">
                                <span>{field.label}{field.required ? <span className="ml-0.5 text-red-600">*</span> : null}</span>
                                <Badge tone={SMART_FORM_FIELD_STATUS_TONES[status]}>{SMART_FORM_FIELD_STATUS_LABELS[status]}</Badge>
                                {field.sensitive ? <Badge tone="purple">Sensitive</Badge> : null}
                              </label>
                              {field.type === "textarea" ? (
                                <textarea
                                  id={`smart-field-${field.key}`}
                                  className="input min-h-[72px]"
                                  value={value}
                                  maxLength={field.max_length ?? 500}
                                  placeholder={field.placeholder ?? ""}
                                  onChange={(event) => setFieldValue(field, event.target.value)}
                                />
                              ) : (
                                <input
                                  id={`smart-field-${field.key}`}
                                  type={field.type === "date" ? "date" : "text"}
                                  className={`input ${missing || dateInvalid ? "border-amber-400" : ""}`}
                                  value={value}
                                  maxLength={field.type === "date" ? undefined : field.max_length ?? 500}
                                  placeholder={field.placeholder ?? ""}
                                  autoComplete="off"
                                  inputMode={field.key === "owner_id" || field.key.includes("mileage") ? "text" : undefined}
                                  onChange={(event) => setFieldValue(field, event.target.value)}
                                />
                              )}
                              {dateInvalid ? <p className="mt-0.5 text-[11px] font-medium text-red-600">Enter a valid date.</p> : null}
                              {field.help ? <p className="mt-0.5 text-[11px] text-slate-500">{field.help}</p> : null}
                              {field.source ? (
                                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                                  <p className="min-w-0 break-words text-[10px] text-slate-400">
                                    Source: {field.source} · {fieldStatusNote(field)}
                                  </p>
                                  <button type="button" className="min-h-[28px] shrink-0 rounded border border-slate-200 bg-white px-2 text-[11px] font-semibold text-brand-700 hover:bg-slate-50 disabled:opacity-60" onClick={() => void useRecordValue(field)} disabled={busy}>
                                    {busy ? "Checking…" : "Use record value"}
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  {confirmFields.length > 0 ? (
                    <section className="card p-3 sm:p-4" aria-label="Inspector confirmations" data-smart-form-confirmations>
                      <h3 className="text-sm font-bold text-slate-900">Step 7 · Inspector confirmations</h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Only the authorized inspector may confirm these statements. The system never checks, signs or certifies a form automatically.
                      </p>
                      <div className="mt-3 space-y-2">
                        {confirmFields.map((field) => {
                          const checked = values[field.key] === true;
                          const missing = field.required && !checked;
                          return (
                            <label
                              key={field.key}
                              htmlFor={`smart-field-${field.key}`}
                              className={`flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs ${missing ? "border-amber-300 bg-amber-50/60" : "border-slate-200 bg-slate-50/60"}`}
                              data-smart-form-field={field.key}
                            >
                              <input
                                id={`smart-field-${field.key}`}
                                type="checkbox"
                                className="mt-0.5 h-4 w-4 shrink-0"
                                checked={checked}
                                onChange={(event) => setFieldValue(field, event.target.checked)}
                              />
                              <span className="min-w-0">
                                <span className="block font-semibold text-slate-800">
                                  {field.label}{field.required ? <span className="ml-0.5 text-red-600">*</span> : null}
                                </span>
                                {field.confirmation_text ? <span className="mt-1 block text-slate-600">{field.confirmation_text}</span> : null}
                                {field.help ? <span className="mt-1 block text-slate-500">{field.help}</span> : null}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  <section className="card p-3 sm:p-4" aria-label="Preview, print, download and save" data-smart-form-actions>
                    <h3 className="text-sm font-bold text-slate-900">Step 8 · Preview, print, download or save</h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      The PDF uses the original {prepared.template.state_code} Form {prepared.template.form_number} layout{prepared.template.state_code === "OH" ? " and the selected dealership's licensed location" : ""}. Generated files stay private and are stored once in vehicle documents.
                    </p>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                      <button type="button" className="btn-primary w-full sm:w-auto" onClick={() => void handlePreview()} disabled={generating || blocked} data-smart-form-preview>
                        {generating ? "Generating…" : "Preview PDF"}
                      </button>
                      <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => void handlePrint()} disabled={generating || blocked} data-smart-form-print>
                        Print
                      </button>
                      <button type="button" className="btn-secondary w-full sm:w-auto" onClick={() => void handleDownload()} disabled={generating || blocked} data-smart-form-download>
                        Download PDF
                      </button>
                      <button
                        type="button"
                        className="btn-primary w-full sm:w-auto"
                        onClick={() => void handleSave()}
                        disabled={saving || generating || blocked || !canGenerate}
                        title={!canGenerate ? "Your role cannot save documents to the vehicle." : blocked ? "Complete required fields and confirmations first." : undefined}
                        data-smart-form-save
                      >
                        {saving ? "Saving…" : savedAttachment ? "Save Again" : "Save to Vehicle Documents"}
                      </button>
                    </div>
                    {!canGenerate ? (
                      <p className="mt-2 text-[11px] text-slate-500">You can preview, print and download this form, but your role does not have document upload permission to save it to vehicle documents.</p>
                    ) : null}
                    {blocked ? (
                      <p className="mt-2 text-[11px] font-medium text-amber-800">
                        Complete all required fields, confirmations and location checks to enable preview, print, download and save.
                      </p>
                    ) : null}
                    {savedAttachment ? (
                      <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-900" data-smart-form-saved>
                        <p className="font-semibold">Saved document</p>
                        <a href={`/api/attachments/${savedAttachment.id}/file`} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-[36px] items-center break-all font-semibold text-brand-700 underline">
                          {savedAttachment.filename}
                        </a>
                        {savedAttachment.duplicate ? <p className="text-[11px]">Existing identical file reused — no duplicate copy created.</p> : null}
                      </div>
                    ) : null}
                  </section>

                  {previewUrl ? (
                    <section className="card overflow-hidden" aria-label="PDF preview" data-smart-form-preview-panel>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
                        <p className="text-xs font-semibold text-slate-700">PDF Preview · {prepared.version.revision || "Official template"}</p>
                        <a href={previewUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[36px] items-center text-xs font-semibold text-brand-700 hover:underline">
                          Open in new tab
                        </a>
                      </div>
                      <iframe title="Smart State Form PDF preview" src={previewUrl} className="h-[70vh] min-h-[420px] w-full bg-slate-100" data-smart-form-pdf-frame />
                    </section>
                  ) : null}
                </>
              ) : !preparing && !prepError && (!vehicleId || !templateId) ? (
                <div className="card p-5 text-sm text-slate-500">
                  Select a vehicle, state and form to load available VIP Motors data and see missing fields.
                  {templatesLoading ? " Loading forms…" : availableStates.length === 0 ? " No active smart forms are configured yet." : ""}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
