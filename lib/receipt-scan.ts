import { createWorker, type Worker } from "tesseract.js";
import sharp from "sharp";
import { EXPENSE_CATEGORIES } from "./constants";

export class ReceiptScanError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = "receipt_scan_error") {
    super(message);
    this.name = "ReceiptScanError";
    this.status = status;
    this.code = code;
  }
}

export type ReceiptScanFields = {
  vendor: string | null;
  date: string | null;
  amount: string | null;
  category: string;
  description: string;
};

export type ReceiptScanResult = {
  fields: ReceiptScanFields;
  confidence: number;
  raw_text: string;
  page_count: number;
  source_kind: "text" | "ocr";
  warnings: string[];
};

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PDF_PAGES = 8;

type PDFiumLibraryType = import("@hyzyla/pdfium").PDFiumLibrary;
let pdfiumPromise: Promise<PDFiumLibraryType> | null = null;

async function getPdfium(): Promise<PDFiumLibraryType> {
  if (!pdfiumPromise) {
    pdfiumPromise = import("@hyzyla/pdfium")
      .then((mod) => mod.PDFiumLibrary.init())
      .catch((error) => {
        pdfiumPromise = null;
        throw error;
      });
  }
  return pdfiumPromise;
}

function isPdf(name: string, mimeType: string, buffer: Buffer): boolean {
  if (mimeType === "application/pdf" || /\.pdf$/i.test(name)) return true;
  return buffer.subarray(0, 1024).toString("latin1").includes("%PDF-");
}

async function ocrImage(buffer: Buffer, worker: Worker): Promise<{ text: string; confidence: number }> {
  let prepared: Buffer = buffer;
  try {
    prepared = await sharp(buffer).rotate().resize({ width: 1800, withoutEnlargement: true }).grayscale().normalize().png().toBuffer();
  } catch {
    // Let OCR try the original bytes when image preprocessing fails.
    prepared = buffer;
  }
  const result = await worker.recognize(prepared);
  return {
    text: String(result.data.text ?? ""),
    confidence: Math.round(Number(result.data.confidence ?? 0)),
  };
}

async function readPdfPages(buffer: Buffer, worker: Worker): Promise<{
  pages: Array<{ text: string; confidence: number; source: "text" | "ocr" }>;
}> {
  const library = await getPdfium();
  let document: import("@hyzyla/pdfium").PDFiumDocument;
  try {
    document = await library.loadDocument(new Uint8Array(buffer));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/password/i.test(message)) {
      throw new ReceiptScanError(422, "This PDF is password protected. Remove the password and upload it again.", "pdf_password_protected");
    }
    throw new ReceiptScanError(422, "This PDF could not be read. Save it again as a standard PDF and retry.", "pdf_corrupted");
  }
  try {
    const count = document.getPageCount();
    if (count <= 0) throw new ReceiptScanError(422, "This PDF has no pages.", "pdf_empty");
    if (count > MAX_PDF_PAGES) {
      throw new ReceiptScanError(413, `This PDF has ${count} pages. Receipt scan supports up to ${MAX_PDF_PAGES} pages.`, "pdf_too_many_pages");
    }
    const pages: Array<{ text: string; confidence: number; source: "text" | "ocr" }> = [];
    for (let i = 0; i < count; i += 1) {
      const page = document.getPage(i);
      try {
        const selectable = page.getText().replace(/\r/g, "").trim();
        if (selectable.replace(/\s+/g, "").length >= 24) {
          pages.push({ text: selectable, confidence: 100, source: "text" });
          continue;
        }
        const size = page.getOriginalSize();
        const scale = Math.max(0.75, Math.min(2.2, 1800 / Math.max(1, size.originalWidth)));
        const rendered = await page.render({
          scale,
          render: async (options) =>
            sharp(Buffer.from(options.data), {
              raw: { width: options.width, height: options.height, channels: 4 },
            })
              .removeAlpha()
              .grayscale()
              .normalize()
              .png()
              .toBuffer(),
        });
        const recognized = await worker.recognize(Buffer.from(rendered.data));
        pages.push({
          text: String(recognized.data.text ?? ""),
          confidence: Math.round(Number(recognized.data.confidence ?? 0)),
          source: "ocr",
        });
      } finally {
        page.close();
      }
    }
    return { pages };
  } finally {
    document.destroy();
  }
}

function parseDateValue(value: string): string | null {
  const cleaned = value.replace(/,/g, " ").replace(/\s+/g, " ").trim();
  let match = cleaned.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (match) {
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${match[1]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  match = cleaned.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (match) {
    const month = Number(match[1]);
    const day = Number(match[2]);
    let year = match[3].length === 2 ? `20${match[3]}` : match[3];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  match = cleaned.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (match) {
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const month = months.findIndex((item) => match![1].toLowerCase().startsWith(item)) + 1;
    if (month > 0) return `${match[3]}-${String(month).padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  }
  return null;
}

function parseMoney(raw: string): string | null {
  const cleaned = raw.replace(/[^0-9.,-]/g, "").replace(/,/g, "");
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0 || num > 99_999_999) return null;
  return num.toFixed(2);
}

function guessCategory(text: string): string {
  const lower = text.toLowerCase();
  if (/\b(fuel|gasoline|gas station|diesel|shell|speedway|bp|marathon)\b/.test(lower)) return "gas";
  if (/\b(parking|garage|meter)\b/.test(lower)) return "parking";
  if (/\b(hotel|motel|airline|flight|trip|rental car)\b/.test(lower)) return "travel";
  if (/\b(bmv|bureau of motor vehicles|title fee|title transfer|registration)\b/.test(lower)) {
    if (/\bregistration\b/.test(lower)) return "registration";
    if (/\btitle\b/.test(lower)) return "title_fees";
    return "bmv_fees";
  }
  if (/\b(parts|repair|service|maintenance|tire|oil change|auto supply|supplies)\b/.test(lower)) return "supplies";
  return EXPENSE_CATEGORIES.values.includes("other") ? "other" : "supplies";
}

function parseReceiptText(rawText: string): ReceiptScanFields {
  const text = rawText.replace(/\r/g, "");
  const lines = text.split(/\n+/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);

  let vendor: string | null = null;
  for (const line of lines) {
    const match = line.match(/^(?:vendor|merchant|store|seller|supplier|business|from)\s*[:#-]\s*(.+)$/i);
    if (match && match[1].trim()) {
      vendor = match[1].trim().slice(0, 120);
      break;
    }
  }
  if (!vendor) {
    for (const line of lines.slice(0, 10)) {
      if (line.length < 3 || line.length > 80) continue;
      if (/^(receipt|invoice|sales receipt|thank you|welcome|date|total|cash|card|change|subtotal|tax)\b/i.test(line)) continue;
      if (!/[A-Za-z]{3,}/.test(line)) continue;
      if (/^\d/.test(line) && /[\/$]/.test(line)) continue;
      vendor = line.replace(/^receipt\s+(from|for)\s+/i, "").trim().slice(0, 120);
      break;
    }
  }

  let date: string | null = null;
  for (const line of lines) {
    const match = line.match(/\b(?:date|dated|transaction date)\s*[:#-]?\s*(.+)$/i);
    if (match) {
      date = parseDateValue(match[1]);
      if (date) break;
    }
  }
  if (!date) {
    for (const line of lines) {
      const parsed = parseDateValue(line);
      if (parsed) {
        date = parsed;
        break;
      }
    }
  }

  let amount: string | null = null;
  for (const line of lines) {
    if (!/\b(grand\s+total|total\s+due|amount\s+due|balance\s+due|total\s+amount|total)\b/i.test(line)) continue;
    if (/\bsubtotal\b/i.test(line)) continue;
    const match = line.match(/(?:grand\s+total|total\s+due|amount\s+due|balance\s+due|total\s+amount|total)\s*[:#-]?\s*\$?\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (match) {
      amount = parseMoney(match[1]);
      if (amount) break;
    }
  }
  if (!amount) {
    let largest = 0;
    for (const line of lines) {
      if (!/\$|usd|amount|total|paid/i.test(line)) continue;
      for (const match of line.matchAll(/\$?\s*(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})/g)) {
        const value = Number(match[1].replace(/,/g, ""));
        if (Number.isFinite(value) && value > largest) largest = value;
      }
    }
    if (largest > 0) amount = largest.toFixed(2);
  }

  const category = guessCategory(text);
  const description = vendor ? `${vendor} receipt` : date ? `Receipt ${date}` : "Receipt";
  return { vendor, date, amount, category, description };
}

/** Reads a receipt image or PDF with selectable text or OCR and extracts suggested expense fields. */
export async function scanReceiptFile(file: { name: string; mimeType: string; buffer: Buffer }): Promise<ReceiptScanResult> {
  const mime = (file.mimeType || "").toLowerCase();
  const pdf = isPdf(file.name, mime, file.buffer);
  if (mime === "image/heic" || mime === "image/heif" || /\.(heic|heif)$/i.test(file.name)) {
    throw new ReceiptScanError(400, "HEIC images are not supported for receipt scan. Upload a JPG, PNG or PDF file.", "heic_unsupported");
  }
  const allowedImage =
    ["image/jpeg", "image/png", "image/webp", "image/tiff", "image/bmp"].includes(mime) ||
    /\.(jpe?g|png|webp|tiff?|bmp)$/i.test(file.name);
  if (!pdf && !allowedImage) {
    throw new ReceiptScanError(400, "Unsupported receipt file type. Use PDF, JPG, PNG, WebP, TIFF or BMP.", "unsupported_type");
  }
  if (file.buffer.length <= 0) throw new ReceiptScanError(400, "The file is empty.", "empty_file");
  if (pdf && file.buffer.length > MAX_PDF_BYTES) throw new ReceiptScanError(413, "PDF receipts must be 25 MB or smaller.", "file_too_large");
  if (!pdf && file.buffer.length > MAX_IMAGE_BYTES) throw new ReceiptScanError(413, "Image receipts must be 15 MB or smaller.", "file_too_large");

  let worker: Worker | null = null;
  try {
    worker = await createWorker("eng", 1, { cachePath: process.env.TESSERACT_CACHE_PATH || "/tmp/vip-tess-cache" });
    let pages: Array<{ text: string; confidence: number; source: "text" | "ocr" }>;
    if (pdf) {
      pages = (await readPdfPages(file.buffer, worker)).pages;
    } else {
      const recognized = await ocrImage(file.buffer, worker);
      pages = [{ ...recognized, source: "ocr" }];
    }
    const raw_text = pages.map((page) => page.text).join("\n\n").trim().slice(0, 20000);
    if (!raw_text) {
      throw new ReceiptScanError(422, "No readable text was found on this receipt. Retake a clearer photo or enter the expense manually.", "no_text");
    }
    const confidence = pages.length > 0 ? Math.round(pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length) : 0;
    const fields = parseReceiptText(raw_text);
    const warnings: string[] = [];
    if (confidence < 70) warnings.push(`Low OCR confidence (${confidence}%). Check every extracted value against the receipt.`);
    if (!fields.vendor) warnings.push("Vendor was not found. Enter it manually.");
    if (!fields.date) warnings.push("Receipt date was not found. Enter it manually.");
    if (!fields.amount) warnings.push("Total amount was not found. Enter it manually.");
    return {
      fields,
      confidence,
      raw_text,
      page_count: pages.length,
      source_kind: pages.every((page) => page.source === "text") ? "text" : "ocr",
      warnings,
    };
  } finally {
    if (worker) await worker.terminate();
  }
}
