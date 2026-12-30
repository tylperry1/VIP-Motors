import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { isPdfBuffer, recognizeTitleFiles, TITLE_SCAN_LIMITS, TitleScanError } from "@/lib/title-scan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/tiff", "image/bmp"]);
const HEIC_TYPES = new Set(["image/heic", "image/heif"]);

function normalizedMime(file: File): string {
  const type = (file.type || "").toLowerCase();
  if (type === "image/jpg" || type === "image/pjpeg") return "image/jpeg";
  if (!type || type === "application/octet-stream") {
    const lower = (file.name || "").toLowerCase();
    if (lower.endsWith(".pdf")) return "application/pdf";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".tif") || lower.endsWith(".tiff")) return "image/tiff";
    if (lower.endsWith(".bmp")) return "image/bmp";
    if (lower.endsWith(".heic") || lower.endsWith(".heif")) return "image/heic";
  }
  return type;
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("titles:edit", "You do not have permission to scan titles.");
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Upload title images or PDFs using multipart form data.");
    }
    const entries = [...form.getAll("files"), ...form.getAll("file")].filter((entry): entry is File => typeof entry !== "string");
    const unique = entries.filter((file, index) => entries.indexOf(file) === index);
    if (unique.length === 0) throw new ApiError(400, "Choose at least one title image or PDF to scan.");
    if (unique.length > TITLE_SCAN_LIMITS.maxFiles) {
      throw new ApiError(400, `Upload no more than ${TITLE_SCAN_LIMITS.maxFiles} title files at a time.`);
    }

    const files: Array<{ name: string; mimeType: string; buffer: Buffer }> = [];
    let total = 0;
    for (const file of unique) {
      const fileName = (file.name || "title-scan").slice(0, 160);
      const mimeType = normalizedMime(file);
      const isPdf = mimeType === "application/pdf" || /\.pdf$/i.test(fileName);
      if (isPdf) {
        const buffer = Buffer.from(await file.arrayBuffer());
        if (!isPdfBuffer(buffer)) {
          throw new ApiError(400, `${fileName} is not a valid PDF file. Upload a PDF, JPG, PNG, WebP, TIFF or BMP file.`);
        }
        if (file.size <= 0) throw new ApiError(400, `${fileName} is empty.`);
        if (file.size > TITLE_SCAN_LIMITS.maxPdfBytes) {
          throw new ApiError(413, `${fileName} is too large. Use a PDF up to 25 MB.`);
        }
        total += file.size;
        if (total > TITLE_SCAN_LIMITS.maxTotalBytes) {
          throw new ApiError(413, "The uploaded title files are too large in total. Use up to 50 MB in one scan.");
        }
        files.push({ name: fileName, mimeType: "application/pdf", buffer });
        continue;
      }
      if (HEIC_TYPES.has(mimeType) || /\.(heic|heif)$/i.test(fileName)) {
        throw new ApiError(
          400,
          `${fileName} is a HEIC image. The title scan OCR pipeline does not read HEIC. Upload a JPG, PNG, PDF, WebP, TIFF or BMP file.`,
        );
      }
      if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
        throw new ApiError(
          400,
          `${fileName} is not a supported file type. Use PDF, JPEG, PNG, WebP, TIFF or BMP.`,
        );
      }
      if (file.size <= 0) throw new ApiError(400, `${fileName} is empty.`);
      if (file.size > TITLE_SCAN_LIMITS.maxImageBytes) {
        throw new ApiError(413, `${fileName} is too large. Use an image up to 15 MB.`);
      }
      total += file.size;
      if (total > TITLE_SCAN_LIMITS.maxTotalBytes) {
        throw new ApiError(413, "The uploaded title files are too large in total. Use up to 50 MB in one scan.");
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      files.push({ name: fileName, mimeType, buffer });
    }

    try {
      const result = await recognizeTitleFiles(files);
      return Response.json({
        ok: true,
        fields: result.fields,
        images: result.images,
        titles: result.titles,
        pages: result.pages,
        page_count: result.page_count,
        file_count: result.file_count,
        pdf_count: result.pdf_count,
        warnings: result.warnings,
        notice: "OCR and PDF text fields are suggested data, not verified legal information. Review, correct and confirm every field before saving.",
      });
    } catch (error) {
      if (error instanceof TitleScanError) {
        throw new ApiError(error.status, error.message, undefined, { code: error.code });
      }
      console.error("Title scan OCR failed", error);
      throw new ApiError(503, "The OCR service could not read these files. Retake clear photos, check the PDF, or enter the title information manually.");
    }
  });
}
