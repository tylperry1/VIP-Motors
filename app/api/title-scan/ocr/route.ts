import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { recognizeTitleImages } from "@/lib/title-scan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/tiff", "image/bmp"]);
const MAX_FILES = 6;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_TOTAL_BYTES = 45 * 1024 * 1024;

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("titles:edit", "You do not have permission to scan titles.");
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Upload title images using multipart form data.");
    }
    const entries = [...form.getAll("files"), ...form.getAll("file")].filter((entry): entry is File => typeof entry !== "string");
    const unique = entries.filter((file, index) => entries.indexOf(file) === index);
    if (unique.length === 0) throw new ApiError(400, "Choose at least one title image to scan.");
    if (unique.length > MAX_FILES) throw new ApiError(400, `Upload no more than ${MAX_FILES} title images at a time.`);

    const files: Array<{ name: string; mimeType: string; buffer: Buffer }> = [];
    let total = 0;
    for (const file of unique) {
      const mimeType = (file.type || "").toLowerCase();
      if (!ALLOWED_TYPES.has(mimeType)) {
        throw new ApiError(400, `${file.name || "Image"} is not a supported image. Use JPEG, PNG, WebP, TIFF or BMP.`);
      }
      if (file.size <= 0) throw new ApiError(400, `${file.name || "Image"} is empty.`);
      if (file.size > MAX_FILE_BYTES) throw new ApiError(413, `${file.name || "Image"} is too large. Use an image up to 15 MB.`);
      total += file.size;
      if (total > MAX_TOTAL_BYTES) throw new ApiError(413, "The uploaded title images are too large in total.");
      const buffer = Buffer.from(await file.arrayBuffer());
      files.push({
        name: (file.name || "title-scan").slice(0, 160),
        mimeType,
        buffer,
      });
    }

    try {
      const result = await recognizeTitleImages(files);
      return Response.json({
        ok: true,
        fields: result.fields,
        images: result.images,
        notice: "OCR fields are suggested data, not verified legal information. Review and correct every field before saving.",
      });
    } catch (error) {
      console.error("Title scan OCR failed", error);
      throw new ApiError(503, "The OCR service could not read these images. Retake clear photos or enter the title information manually.");
    }
  });
}
