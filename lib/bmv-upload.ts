import { ApiError } from "./api";
import type { BmvUploadFile } from "./bmv-documents";

export async function readBmvFormData(request: Request): Promise<{ form: FormData; file: BmvUploadFile }> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ApiError(400, "Expected a file upload form.");
  }
  const file = form.get("file");
  if (!file || typeof file === "string") {
    throw new ApiError(400, "Choose a file to upload.");
  }
  const data = Buffer.from(await file.arrayBuffer());
  return {
    form,
    file: {
      filename: file.name,
      mimeType: file.type,
      data,
      size: data.length,
    },
  };
}

export async function readBmvUpload(request: Request): Promise<BmvUploadFile> {
  const { file } = await readBmvFormData(request);
  return file;
}

export function parseBmvTemplateIds(form: FormData): string[] {
  const raw = form.getAll("template_ids").filter((value): value is string => typeof value === "string");
  if (raw.length === 1 && raw[0].trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(raw[0]);
      if (Array.isArray(parsed)) return parsed.filter((value): value is string => typeof value === "string");
    } catch {
      // Fall through to the plain list.
    }
  }
  return raw.flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
}

export function parseBmvBoolean(value: FormDataEntryValue | null, fallback = true): boolean {
  if (value === null) return fallback;
  if (typeof value !== "string") return fallback;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  return fallback;
}
