import { ApiError } from "./api";
import { accessHas, requireAccessAny, type AccessContext } from "./access";
import type { SessionUser } from "./auth";
import { MAX_DOCUMENT_BYTES } from "./constants";
import { isAdminRole } from "./roles";
import type { SmartFormFileInput } from "./smart-forms";

export function canManageSmartForms(user: SessionUser, access: AccessContext): boolean {
  return Boolean(access.master || isAdminRole(user.role) || accessHas(access, "administration:manage"));
}

export async function requireSmartFormViewer(): Promise<{ user: SessionUser; access: AccessContext }> {
  return requireAccessAny(["documents:view", "vehicles:view"]);
}

export async function requireSmartFormsAdmin(): Promise<{ user: SessionUser; access: AccessContext }> {
  const result = await requireAccessAny(["documents:view", "vehicles:view"]);
  if (!canManageSmartForms(result.user, result.access)) {
    throw new ApiError(403, "Administrator access is required to manage form templates.");
  }
  return result;
}

export async function parseSmartFormUpload(request: Request): Promise<{ form: FormData; file: SmartFormFileInput }> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ApiError(400, "Expected a PDF upload form.");
  }
  const raw = form.get("file");
  if (!raw || typeof raw === "string") throw new ApiError(400, "Choose a PDF template file.");
  if (raw.size <= 0) throw new ApiError(400, "The chosen PDF file is empty.");
  if (raw.size > MAX_DOCUMENT_BYTES) throw new ApiError(400, "File exceeds the 25 MB limit.");
  const filename = raw.name || "form-template.pdf";
  if (!filename.toLowerCase().endsWith(".pdf")) {
    throw new ApiError(400, "Form templates must be PDF files.");
  }
  const buffer = Buffer.from(await raw.arrayBuffer());
  if (buffer.length <= 0) throw new ApiError(400, "The chosen PDF file is empty.");
  return { form, file: { buffer, filename, size: buffer.length } };
}
