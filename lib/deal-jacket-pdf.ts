/**
 * VIP Motors one-page deal jacket PDF.
 *
 * The uploaded template text supplied the exact labels, section order and
 * one-page layout. This renderer keeps the official VIP Motors structure,
 * draws the template background and lays populated values and checkbox
 * overlays inside each field boundary. It uses the project's existing
 * dependency-free Helvetica PDF approach.
 */
import type { DealJacketChecklistStatus, DealJacketData } from "./deal-jacket-shared";
import { DEAL_JACKET_REVIEW_ITEMS } from "./deal-jacket-shared";
import { buildVehicleQrMatrix, type VehicleQrMatrix } from "./vehicle-qr";

type RGB = [number, number, number];

const W = 612;
const H = 792;
const M = 24;
const CONTENT_W = W - M * 2;
const ROW_H = 26;
const SECTION_GAP = 4;
const CHECKLIST_ROW_H = 12;

const BLACK: RGB = [0.06, 0.06, 0.06];
const GOLD: RGB = [0.7, 0.55, 0.25];
const MUTED: RGB = [0.36, 0.36, 0.36];
const LIGHT: RGB = [0.955, 0.95, 0.93];
const LINE: RGB = [0.78, 0.78, 0.78];
const WHITE: RGB = [1, 1, 1];
const QR_BLACK: RGB = [0, 0, 0];

function pdfText(value: string): string {
  return String(value ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2022/g, "-")
    .replace(/\u00B7/g, "-")
    .replace(/[^\x20-\x7E]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function approxWidth(text: string, size: number, bold: boolean): number {
  return text.length * size * (bold ? 0.56 : 0.5);
}

class Canvas {
  private commands: string[] = [];

  rect(x: number, top: number, width: number, height: number, fill?: RGB, stroke?: RGB, lineWidth = 0.5) {
    if (fill) {
      this.commands.push(
        `${fill[0]} ${fill[1]} ${fill[2]} rg ${x.toFixed(2)} ${(H - top - height).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f`,
      );
    }
    if (stroke) {
      this.commands.push(
        `${stroke[0]} ${stroke[1]} ${stroke[2]} RG ${lineWidth} w ${x.toFixed(2)} ${(H - top - height).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re S`,
      );
    }
  }

  line(x1: number, top1: number, x2: number, top2: number, color: RGB = LINE, width = 0.5) {
    this.commands.push(
      `${color[0]} ${color[1]} ${color[2]} RG ${width} w ${x1.toFixed(2)} ${(H - top1).toFixed(2)} m ${x2.toFixed(2)} ${(H - top2).toFixed(2)} l S`,
    );
  }

  fittedText(
    text: string,
    x: number,
    top: number,
    maxWidth: number,
    options: { size: number; bold?: boolean; color?: RGB; minSize?: number; align?: "left" | "right" | "center" },
  ) {
    const source = pdfText(text);
    if (!source) return;
    const bold = options.bold ?? false;
    const minSize = options.minSize ?? 4.8;
    let size = options.size;
    let value = source;
    const charWidth = bold ? 0.56 : 0.5;
    if (approxWidth(value, size, bold) > maxWidth) {
      const maxChars = Math.max(1, Math.floor(maxWidth / (charWidth * size)));
      if (maxChars > 1) {
        value = `${source.slice(0, Math.max(1, maxChars - 2))}...`;
      }
      while (size > minSize && approxWidth(value, size, bold) > maxWidth) {
        size = Math.max(minSize, size - 0.3);
      }
    }
    const color = options.color ?? BLACK;
    let drawX = x;
    if (options.align === "right") drawX = x - approxWidth(value, size, bold);
    else if (options.align === "center") drawX = x - approxWidth(value, size, bold) / 2;
    this.commands.push(
      `BT /${bold ? "F2" : "F1"} ${size.toFixed(2)} Tf ${color[0]} ${color[1]} ${color[2]} rg 1 0 0 1 ${drawX.toFixed(2)} ${(H - top).toFixed(2)} Tm (${value}) Tj ET`,
    );
  }

  wrappedText(
    text: string,
    x: number,
    top: number,
    maxWidth: number,
    maxLines: number,
    options: { size: number; lineHeight: number; color?: RGB },
  ) {
    const source = pdfText(text);
    if (!source.trim()) return;
    const maxChars = Math.max(10, Math.floor(maxWidth / (options.size * 0.5)));
    const lines: string[] = [];
    for (const paragraph of source.split(/\r?\n/)) {
      const words = paragraph.split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        if (lines.length < maxLines) lines.push("");
        continue;
      }
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (candidate.length > maxChars && line) {
          lines.push(line);
          line = word;
        } else {
          line = candidate;
        }
      }
      if (line) lines.push(line);
    }
    let clipped = false;
    if (lines.length > maxLines) {
      clipped = true;
      lines.length = maxLines;
    }
    for (let i = 0; i < lines.length; i += 1) {
      let line = lines[i];
      if (clipped && i === lines.length - 1) {
        line = `${line.slice(0, Math.max(1, maxChars - 3))}...`;
      }
      this.fittedText(line, x, top + i * options.lineHeight, maxWidth, {
        size: options.size,
        color: options.color ?? BLACK,
      });
    }
  }

  qrCode(x: number, top: number, size: number, matrix: VehicleQrMatrix, quietModules = 4) {
    // White background extends through the full quiet zone so no border, gradient or
    // nearby text can reduce the contrast or scanning margin.
    this.rect(x, top, size, size, WHITE);
    const totalModules = matrix.size + quietModules * 2;
    const cell = size / totalModules;
    const offset = quietModules * cell;
    for (let row = 0; row < matrix.size; row += 1) {
      let start = -1;
      for (let column = 0; column <= matrix.size; column += 1) {
        const dark = column < matrix.size && matrix.data[row * matrix.size + column] === 1;
        if (dark && start < 0) start = column;
        if (start >= 0 && !dark) {
          const overlap = 0.03;
          this.rect(
            x + offset + start * cell,
            top + offset + row * cell,
            (column - start) * cell + overlap,
            cell + overlap,
            QR_BLACK,
          );
          start = -1;
        }
      }
    }
  }

  checkbox(x: number, top: number, size: number, mark: "checked" | "blank" | "review" | "na") {
    this.rect(x, top, size, size, WHITE, BLACK, 0.6);
    if (mark === "checked") {
      this.line(x + 1.1, top + size / 2, x + size * 0.42, top + size - 1.2, BLACK, 0.9);
      this.line(x + size * 0.42, top + size - 1.2, x + size - 1, top + 1.1, BLACK, 0.9);
    } else if (mark === "na") {
      this.line(x + 1.2, top + size / 2, x + size - 1.2, top + size / 2, MUTED, 0.8);
    } else if (mark === "review") {
      this.fittedText("?", x + size / 2, top + size - 1.2, size, { size: size * 0.9, bold: true, color: MUTED, align: "center", minSize: 4 });
    }
  }

  finalize(): Buffer {
    const stream = this.commands.join("\n");
    const objects: string[] = [];
    objects.push("<< /Type /Catalog /Pages 2 0 R >>");
    objects.push("<< /Type /Pages /Kids [5 0 R] /Count 1 >>");
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);

    let output = "%PDF-1.4\n";
    const offsets: number[] = [0];
    objects.forEach((body, index) => {
      offsets.push(Buffer.byteLength(output, "latin1"));
      output += `${index + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xrefOffset = Buffer.byteLength(output, "latin1");
    output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i += 1) {
      output += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    return Buffer.from(output, "latin1");
  }
}

type FieldCell = { key: string; label: string; fraction: number };
type Row = FieldCell[];

const SECTION_ROWS: Array<{ title: string; rows: Row[] }> = [
  {
    title: "TRANSACTION IDENTIFICATION",
    rows: [
      [
        { key: "dealNumber", label: "DEAL NO.", fraction: 0.18 },
        { key: "stockNumber", label: "STOCK NO.", fraction: 0.14 },
        { key: "dealershipLocation", label: "DEALERSHIP / LOCATION", fraction: 0.3 },
        { key: "datePurchased", label: "DATE PURCHASED", fraction: 0.19 },
        { key: "dateSold", label: "DATE SOLD", fraction: 0.19 },
      ],
      [
        { key: "salesperson", label: "SALESPERSON", fraction: 0.5 },
        { key: "dealType", label: "DEAL TYPE", fraction: 0.5 },
      ],
    ],
  },
  {
    title: "VEHICLE & ACQUISITION",
    rows: [
      [
        { key: "year", label: "YEAR", fraction: 0.1 },
        { key: "make", label: "MAKE", fraction: 0.16 },
        { key: "model", label: "MODEL", fraction: 0.22 },
        { key: "vin", label: "VIN", fraction: 0.34 },
        { key: "color", label: "COLOR", fraction: 0.18 },
      ],
      [
        { key: "odometer", label: "ODOMETER", fraction: 0.15 },
        { key: "modelNumber", label: "MODEL NO.", fraction: 0.15 },
        { key: "motorNumber", label: "MOTOR NO.", fraction: 0.15 },
        { key: "keyNumberFob", label: "KEY NO. / FOB", fraction: 0.17 },
        { key: "titleNumber", label: "TITLE NO.", fraction: 0.19 },
        { key: "licenseNumber", label: "LICENSE NO.", fraction: 0.19 },
      ],
      [
        { key: "purchasedFromTradeIn", label: "PURCHASED FROM / TRADE-IN", fraction: 0.5 },
        { key: "sellerAddress", label: "SELLER ADDRESS", fraction: 0.5 },
      ],
      [
        { key: "sellerCity", label: "CITY", fraction: 0.24 },
        { key: "sellerState", label: "STATE", fraction: 0.1 },
        { key: "sellerZip", label: "ZIP", fraction: 0.14 },
        { key: "acquisitionDate", label: "ACQUISITION DATE", fraction: 0.22 },
        { key: "vehicleLocation", label: "VEHICLE LOCATION", fraction: 0.3 },
      ],
    ],
  },
  {
    title: "BUYER INFORMATION",
    rows: [
      [
        { key: "buyerFullName", label: "SOLD TO / BUYER FULL NAME", fraction: 0.48 },
        { key: "coBuyer", label: "CO-BUYER", fraction: 0.34 },
        { key: "coBuyerPhone", label: "CO-BUYER PHONE", fraction: 0.18 },
      ],
      [
        { key: "buyerAddress", label: "ADDRESS", fraction: 0.6 },
        { key: "buyerEmail", label: "EMAIL", fraction: 0.4 },
      ],
      [
        { key: "buyerCity", label: "CITY", fraction: 0.24 },
        { key: "buyerState", label: "STATE", fraction: 0.1 },
        { key: "buyerZip", label: "ZIP", fraction: 0.14 },
        { key: "county", label: "COUNTY", fraction: 0.22 },
        { key: "dateOfBirth", label: "DATE OF BIRTH (IF REQUIRED)", fraction: 0.3 },
      ],
      [
        { key: "residencePhone", label: "PHONE (RESIDENCE)", fraction: 0.5 },
        { key: "businessMobilePhone", label: "PHONE (BUSINESS/MOBILE)", fraction: 0.5 },
      ],
    ],
  },
  {
    title: "SALE & PAYMENT DETAILS",
    rows: [
      [
        { key: "invoiceNumber", label: "INVOICE NO.", fraction: 0.16 },
        { key: "internalRoNumber", label: "INTERNAL R.O. NO.", fraction: 0.17 },
        { key: "salePrice", label: "SALE PRICE", fraction: 0.17 },
        { key: "tradeAllowance", label: "TRADE ALLOWANCE", fraction: 0.17 },
        { key: "downPayment", label: "DOWN PAYMENT", fraction: 0.17 },
        { key: "amountFinanced", label: "AMOUNT FINANCED", fraction: 0.16 },
      ],
      [
        { key: "taxCollected", label: "TAX COLLECTED", fraction: 0.17 },
        { key: "titleFee", label: "TITLE FEE", fraction: 0.16 },
        { key: "otherFees", label: "OTHER FEES", fraction: 0.17 },
        { key: "paymentMethod", label: "PAYMENT METHOD", fraction: 0.25 },
        { key: "receiptReferenceNumber", label: "RECEIPT / REF. NO.", fraction: 0.25 },
      ],
    ],
  },
  {
    title: "TITLE PROCESSING & FINAL FILE REVIEW",
    rows: [
      [
        { key: "stateSubmitted", label: "STATE SUBMITTED", fraction: 0.16 },
        { key: "submissionDate", label: "SUBMISSION DATE", fraction: 0.16 },
        { key: "submittedBy", label: "SUBMITTED BY", fraction: 0.2 },
        { key: "submissionMethod", label: "SUBMISSION METHOD", fraction: 0.22 },
        { key: "bmvClerkReceiptNumber", label: "BMV / CLERK RECEIPT NO.", fraction: 0.26 },
      ],
      [
        { key: "receiptDate", label: "RECEIPT DATE", fraction: 0.16 },
        { key: "expectedReturn", label: "EXPECTED RETURN", fraction: 0.16 },
        { key: "titleReceived", label: "TITLE RECEIVED", fraction: 0.2 },
        { key: "deliveredMailed", label: "DELIVERED / MAILED", fraction: 0.22 },
        { key: "mailTrackingNumber", label: "MAIL / TRACKING NO.", fraction: 0.26 },
      ],
    ],
  },
];

function checklistMark(status: DealJacketChecklistStatus): "checked" | "blank" | "review" | "na" {
  if (status === "present") return "checked";
  if (status === "needs_review") return "review";
  if (status === "not_applicable") return "na";
  return "blank";
}

export type DealJacketPdfOptions = {
  qrUrl?: string | null;
};

export function renderDealJacketPdf(data: DealJacketData, options: DealJacketPdfOptions = {}): Buffer {
  const c = new Canvas();

  // Header and background template.
  c.rect(0, 0, W, 36, BLACK);
  c.rect(0, 36, W, 2.5, GOLD);
  c.fittedText("VIP MOTORS", M, 24, 150, { size: 16, bold: true, color: WHITE, minSize: 10 });
  c.fittedText("COMPLETE DEAL JACKET", M + 126, 17, 250, { size: 8.5, bold: true, color: GOLD, minSize: 6 });
  c.fittedText("CUSTOMER - VEHICLE - DOCUMENTS - TITLE DEAL FILE", M + 126, 28, 290, { size: 5.6, color: WHITE, minSize: 4.8 });
  c.fittedText("CONFIDENTIAL DEAL RECORD", W - M, 23, 160, { size: 6.4, bold: true, color: WHITE, align: "right", minSize: 4.8 });

  let y = 48;

  const drawSectionHeader = (title: string, rightNote = "") => {
    c.rect(M, y, CONTENT_W, 11, LIGHT);
    c.rect(M, y, 2.4, 11, GOLD);
    c.fittedText(title, M + 6, y + 8, CONTENT_W - 12, { size: 7.2, bold: true, color: BLACK, minSize: 5.2 });
    if (rightNote) {
      c.fittedText(rightNote, W - M - 4, y + 8, 210, { size: 5.1, color: MUTED, align: "right", minSize: 4.2 });
    }
    y += 11;
  };

  const drawRows = (rows: Row[]) => {
    for (const row of rows) {
      let x = M;
      for (const cell of row) {
        const width = CONTENT_W * cell.fraction;
        c.rect(x, y, width, ROW_H, undefined, LINE, 0.45);
        c.fittedText(cell.label, x + 3.2, y + 6.8, width - 6, { size: 5.1, color: MUTED, minSize: 3.9 });
        const value = data.fields[cell.key] ?? "";
        if (value) {
          c.fittedText(value, x + 3.2, y + 18.5, width - 6, { size: 7.4, bold: cell.key === "vin" || cell.key === "dealNumber", minSize: 4.8 });
        }
        x += width;
      }
      y += ROW_H;
    }
  };

  // 1. Transaction identification.
  drawSectionHeader(SECTION_ROWS[0].title);
  drawRows(SECTION_ROWS[0].rows);
  y += SECTION_GAP;

  // 2. Vehicle & acquisition.
  drawSectionHeader(SECTION_ROWS[1].title);
  drawRows(SECTION_ROWS[1].rows);
  y += SECTION_GAP;

  // 3. Buyer information.
  drawSectionHeader(SECTION_ROWS[2].title);
  drawRows(SECTION_ROWS[2].rows);
  if (data.buyerInfoRestricted) {
    c.fittedText("BUYER DETAILS HIDDEN BY USER PERMISSIONS", M + 4, y - 4, CONTENT_W - 8, { size: 5.2, bold: true, color: MUTED, minSize: 4.2 });
  }
  y += SECTION_GAP;

  // 4. Sale & payment details.
  drawSectionHeader(SECTION_ROWS[3].title);
  drawRows(SECTION_ROWS[3].rows);
  y += SECTION_GAP;

  // 5. Document checklist (two columns, six rows).
  drawSectionHeader("DOCUMENT CHECKLIST", "X = Present  |  Blank = Missing  |  ? = Needs Review  |  - = N/A");
  const checklistRows = Math.ceil(data.checklist.length / 2);
  const columnWidth = CONTENT_W / 2;
  for (let index = 0; index < checklistRows; index += 1) {
    for (let column = 0; column < 2; column += 1) {
      const item = data.checklist[index + column * checklistRows];
      if (!item) continue;
      const x = M + column * columnWidth;
      const rowTop = y + index * CHECKLIST_ROW_H;
      c.rect(x, rowTop, columnWidth, CHECKLIST_ROW_H, undefined, LINE, 0.35);
      c.checkbox(x + 4, rowTop + 3, 6.2, checklistMark(item.status));
      c.fittedText(item.label, x + 14, rowTop + 8.4, columnWidth - 18, { size: 6.3, minSize: 4.6 });
    }
  }
  y += checklistRows * CHECKLIST_ROW_H + SECTION_GAP;

  // 6. Title processing & final file review.
  drawSectionHeader(SECTION_ROWS[4].title);
  drawRows(SECTION_ROWS[4].rows);
  const reviewRowHeight = 20;
  c.rect(M, y, CONTENT_W, reviewRowHeight, undefined, LINE, 0.45);
  const reviewWidth = CONTENT_W / DEAL_JACKET_REVIEW_ITEMS.length;
  DEAL_JACKET_REVIEW_ITEMS.forEach((item, index) => {
    const x = M + index * reviewWidth;
    if (index > 0) c.line(x, y, x, y + reviewRowHeight, LINE, 0.4);
    c.checkbox(x + 5, y + 6.5, 7, data.review[item.key] ? "checked" : "blank");
    c.fittedText(item.label, x + 16, y + 12.3, reviewWidth - 20, { size: 6.5, bold: true, minSize: 4.8 });
  });
  y += reviewRowHeight + SECTION_GAP;

  // 7. Notes / exceptions / follow-up, with the shared vehicle QR in its own
  // open column on the right so it never covers notes, title or branding.
  drawSectionHeader("NOTES / EXCEPTIONS / FOLLOW-UP");
  const footerTop = 768;
  const notesHeight = Math.max(36, footerTop - y - 2);
  const qrRequested = Boolean(options.qrUrl && data.vehicleId);
  const qrSize = 132;
  const qrColumnGap = 12;
  const qrColumnWidth = qrRequested ? qrSize : 0;
  const notesWidth = CONTENT_W - (qrRequested ? qrColumnWidth + qrColumnGap : 0);
  c.rect(M, y, notesWidth, notesHeight, WHITE, LINE, 0.45);
  const notesText = data.notes || "No notes, exceptions or follow-up recorded.";
  const maxLines = Math.max(1, Math.floor((notesHeight - 8) / 8.8));
  c.wrappedText(notesText, M + 4, y + 11, notesWidth - 8, maxLines, {
    size: 7.1,
    lineHeight: 8.8,
    color: data.notes ? BLACK : MUTED,
  });
  if (qrRequested && options.qrUrl) {
    const matrix = buildVehicleQrMatrix(options.qrUrl);
    const qrX = W - M - qrSize;
    const blockHeight = qrSize + 12;
    const qrTop = y + Math.max(3, (notesHeight - blockHeight) / 2);
    c.qrCode(qrX, qrTop, qrSize, matrix);
    c.fittedText("SCAN TO VIEW VEHICLE", qrX + qrSize / 2, qrTop + qrSize + 8.5, qrSize, {
      size: 6.4,
      bold: true,
      color: BLACK,
      align: "center",
      minSize: 5.2,
    });
  }

  // Footer.
  c.line(M, 771, W - M, 771, LINE, 0.5);
  c.fittedText("VIP MOTORS - CONFIDENTIAL DEAL RECORD - ONE PAGE", M, 780, 280, { size: 6.8, bold: true, color: MUTED, minSize: 5 });
  c.fittedText(
    `Generated ${new Date().toISOString().slice(0, 10)}${data.dealNumber ? ` - Deal ${data.dealNumber}` : ""}`,
    W - M,
    780,
    220,
    { size: 6.2, color: MUTED, align: "right", minSize: 4.8 },
  );

  return c.finalize();
}

export function renderDealJacketTemplateBackgroundPdf(): Buffer {
  return renderDealJacketPdf({
    vehicleId: "",
    dealId: null,
    dealNumber: null,
    vehicleLabel: "",
    vin: "",
    dealer: null,
    fields: {},
    review: {},
    checklist: [],
    notes: "",
    missingFields: [],
    buyerInfoRestricted: false,
    generatedAt: new Date().toISOString(),
  });
}
