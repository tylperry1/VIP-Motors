/**
 * VIP Motors one-page landscape deal jacket PDF.
 *
 * Designed for standard US Letter paper (8.5 x 11 in) in landscape
 * orientation: exactly one 11 x 8.5 in (792 x 612 pt) page with 0.42 in
 * margins, a white background, grayscale-friendly rules and text, and the
 * existing vehicle QR code in the bottom-right area.
 *
 * Field keys, section order, checklist logic, review logic, notes and the
 * QR URL all come from the existing deal-jacket data model. This file only
 * controls print layout.
 */
import type { DealJacketChecklistStatus, DealJacketData } from "./deal-jacket-shared";
import { DEAL_JACKET_REVIEW_ITEMS } from "./deal-jacket-shared";
import { buildVehicleQrMatrix, type VehicleQrMatrix } from "./vehicle-qr";

type RGB = [number, number, number];

// US Letter landscape: 11 x 8.5 inches = 792 x 612 PDF points.
const W = 792;
const H = 612;

// Safe printer margin: ~0.42 in. All content stays inside this boundary.
const M = 30;

const CONTENT_W = W - M * 2;
const COL_GAP = 14;
const COL_W = (CONTENT_W - COL_GAP) / 2;
const LEFT_X = M;
const RIGHT_X = M + COL_W + COL_GAP;

const BODY_TOP = 67;
const SECTION_HEADER_H = 12;
const ROW_H = 22;
const SECTION_GAP = 4.5;
const CHECKLIST_ROW_H = 15.5;
const REVIEW_HEADER_H = 11;
const REVIEW_ROW_H = 22;

const NOTES_SECTION_TOP = 382;
const NOTES_TOP = NOTES_SECTION_TOP + SECTION_HEADER_H;
const NOTES_BOTTOM = 558;
const NOTES_BOX_H = NOTES_BOTTOM - NOTES_TOP;

const QR_SIZE = 128;
const QR_GAP = 14;
const QR_BLOCK_H = QR_SIZE + 11;

const FOOTER_LINE_Y = 571;
const FOOTER_BASELINE = 580;

const BLACK: RGB = [0.06, 0.06, 0.06];
const MUTED: RGB = [0.36, 0.36, 0.36];
const LINE: RGB = [0.72, 0.72, 0.72];
const WHITE: RGB = [1, 1, 1];
const QR_BLACK: RGB = [0, 0, 0];

function pdfText(value: string): string {
  return String(value ?? "")
    .replace(/\u2018\u2019/g, "'")
    .replace(/\u201C\u201D/g, '"')
    .replace(/\u2014/g, "\x97") // WinAnsi em dash
    .replace(/\u2013/g, "\x96") // WinAnsi en dash
    .replace(/\u2022/g, "\x95")
    .replace(/\u00B7/g, "\xB7")
    .replace(/[^\x20-\x7E\x95-\x97\xB7]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function charWidthUnits(ch: string, bold: boolean): number {
  if (ch === " ") return 0.278;
  if (ch >= "A" && ch <= "Z") return bold ? 0.72 : 0.68;
  if (ch >= "a" && ch <= "z") return bold ? 0.58 : 0.52;
  if (ch >= "0" && ch <= "9") return 0.56;
  return 0.36;
}

// Conservative text width measurement using Helvetica-like character classes.
// It prevents right-aligned or fitted text from crossing field or page margins.
function approxWidth(text: string, size: number, bold: boolean): number {
  let units = 0;
  for (const ch of text) units += charWidthUnits(ch, bold);
  return units * size;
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
    const minSize = options.minSize ?? 5.2;
    let size = options.size;
    let value = source;
    if (approxWidth(value, size, bold) > maxWidth) {
      if (maxWidth >= approxWidth("...", size, bold) + 1) {
        let keep = source.length;
        while (keep > 1 && approxWidth(`${source.slice(0, keep)}...`, size, bold) > maxWidth) keep -= 1;
        value = `${source.slice(0, Math.max(1, keep))}...`;
      }
      while (size > minSize && approxWidth(value, size, bold) > maxWidth) {
        size = Math.max(minSize, size - 0.25);
      }
      if (approxWidth(value, size, bold) > maxWidth) {
        let keep = value.length;
        while (keep > 1 && approxWidth(`${value.slice(0, keep)}...`, size, bold) > maxWidth) keep -= 1;
        value = `${value.slice(0, Math.max(1, keep))}...`;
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
        if (approxWidth(candidate, options.size, false) > maxWidth && line) {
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
        while (line.length > 1 && approxWidth(`${line}...`, options.size, false) > maxWidth) line = line.slice(0, -1);
        line = `${line}...`;
      }
      this.fittedText(line, x, top + i * options.lineHeight, maxWidth, {
        size: options.size,
        color: options.color ?? BLACK,
      });
    }
  }

  qrCode(x: number, top: number, size: number, matrix: VehicleQrMatrix, quietModules = 4) {
    // White background extends through the full quiet zone so no border,
    // fill or nearby text can reduce contrast or the scanning margin.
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
    this.rect(x, top, size, size, WHITE, BLACK, 0.65);
    if (mark === "checked") {
      // X = Present.
      this.line(x + 1.2, top + 1.2, x + size - 1.2, top + size - 1.2, BLACK, 1.0);
      this.line(x + size - 1.2, top + 1.2, x + 1.2, top + size - 1.2, BLACK, 1.0);
    } else if (mark === "na") {
      // Horizontal dash = Not Applicable (same line style used by prior QA).
      this.line(x + 1.2, top + size / 2, x + size - 1.2, top + size / 2, MUTED, 0.8);
    } else if (mark === "review") {
      this.fittedText("?", x + size / 2, top + size - 1.4, size, {
        size: size * 0.85,
        bold: true,
        color: MUTED,
        align: "center",
        minSize: 4,
      });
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
type ColumnSection = { title: string; rows: Row[] };

const TRANSACTION_SECTION: ColumnSection = {
  title: "TRANSACTION IDENTIFICATION",
  rows: [
    [
      { key: "dealNumber", label: "DEAL NO.", fraction: 0.36 },
      { key: "stockNumber", label: "STOCK NO.", fraction: 0.2 },
      { key: "dealershipLocation", label: "DEALERSHIP / LOCATION", fraction: 0.44 },
    ],
    [
      { key: "datePurchased", label: "DATE PURCHASED", fraction: 0.21 },
      { key: "dateSold", label: "DATE SOLD", fraction: 0.16 },
      { key: "dealType", label: "DEAL TYPE", fraction: 0.34 },
      { key: "salesperson", label: "SALESPERSON", fraction: 0.29 },
    ],
  ],
};

const VEHICLE_SECTION: ColumnSection = {
  title: "VEHICLE & ACQUISITION",
  rows: [
    [
      { key: "year", label: "YEAR", fraction: 0.1 },
      { key: "make", label: "MAKE", fraction: 0.14 },
      { key: "model", label: "MODEL", fraction: 0.46 },
      { key: "color", label: "COLOR", fraction: 0.3 },
    ],
    [
      { key: "vin", label: "VIN", fraction: 0.42 },
      { key: "odometer", label: "ODOMETER", fraction: 0.18 },
      { key: "modelNumber", label: "MODEL NO.", fraction: 0.2 },
      { key: "motorNumber", label: "MOTOR NO.", fraction: 0.2 },
    ],
    [
      { key: "keyNumberFob", label: "KEY NO. / FOB", fraction: 0.36 },
      { key: "titleNumber", label: "TITLE NO.", fraction: 0.34 },
      { key: "licenseNumber", label: "LICENSE NO.", fraction: 0.3 },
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
};

const BUYER_SECTION: ColumnSection = {
  title: "BUYER INFORMATION",
  rows: [
    [
      { key: "buyerFullName", label: "SOLD TO / BUYER FULL NAME", fraction: 0.68 },
      { key: "coBuyer", label: "CO-BUYER", fraction: 0.32 },
    ],
    [{ key: "buyerAddress", label: "ADDRESS", fraction: 1 }],
    [
      { key: "buyerCity", label: "CITY", fraction: 0.24 },
      { key: "buyerState", label: "STATE", fraction: 0.1 },
      { key: "buyerZip", label: "ZIP", fraction: 0.12 },
      { key: "county", label: "COUNTY", fraction: 0.2 },
      { key: "dateOfBirth", label: "DATE OF BIRTH (IF REQUIRED)", fraction: 0.34 },
    ],
    [
      { key: "buyerEmail", label: "EMAIL", fraction: 0.64 },
      { key: "coBuyerPhone", label: "CO-BUYER PHONE", fraction: 0.36 },
    ],
    [
      { key: "residencePhone", label: "PHONE (RESIDENCE)", fraction: 0.5 },
      { key: "businessMobilePhone", label: "PHONE (BUSINESS/MOBILE)", fraction: 0.5 },
    ],
  ],
};

const SALE_SECTION: ColumnSection = {
  title: "SALE & PAYMENT DETAILS",
  rows: [
    [
      { key: "invoiceNumber", label: "INVOICE NO.", fraction: 0.23 },
      { key: "internalRoNumber", label: "INTERNAL R.O. NO.", fraction: 0.25 },
      { key: "salePrice", label: "SALE PRICE", fraction: 0.24 },
      { key: "tradeAllowance", label: "TRADE ALLOWANCE", fraction: 0.28 },
    ],
    [
      { key: "downPayment", label: "DOWN PAYMENT", fraction: 0.25 },
      { key: "amountFinanced", label: "AMOUNT FINANCED", fraction: 0.28 },
      { key: "taxCollected", label: "TAX COLLECTED", fraction: 0.22 },
      { key: "otherFees", label: "OTHER FEES", fraction: 0.25 },
    ],
    [
      { key: "paymentMethod", label: "PAYMENT METHOD", fraction: 0.5 },
      { key: "receiptReferenceNumber", label: "RECEIPT / REF. NO.", fraction: 0.5 },
    ],
  ],
};

const TITLE_SECTION: ColumnSection = {
  title: "TITLE PROCESSING & FINAL FILE REVIEW",
  rows: [
    [
      { key: "stateSubmitted", label: "STATE SUBMITTED", fraction: 0.24 },
      { key: "submissionDate", label: "SUBMISSION DATE", fraction: 0.24 },
      { key: "submittedBy", label: "SUBMITTED BY", fraction: 0.24 },
      { key: "submissionMethod", label: "SUBMISSION METHOD", fraction: 0.28 },
    ],
    [
      { key: "bmvClerkReceiptNumber", label: "BMV / CLERK RECEIPT NO.", fraction: 0.4 },
      { key: "receiptDate", label: "RECEIPT DATE", fraction: 0.28 },
      { key: "expectedReturn", label: "EXPECTED RETURN", fraction: 0.32 },
    ],
    [
      { key: "titleReceived", label: "TITLE RECEIVED", fraction: 0.36 },
      { key: "deliveredMailed", label: "DELIVERED / MAILED", fraction: 0.32 },
      { key: "mailTrackingNumber", label: "MAIL / TRACKING NO.", fraction: 0.32 },
    ],
  ],
};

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

  // White page background, no bleed and no decorative fills.
  c.rect(0, 0, W, H, WHITE);

  // Header inside the safe top margin.
  c.fittedText("VIP MOTORS", M, 46, 125, { size: 17, bold: true, color: BLACK, minSize: 15 });
  c.fittedText("COMPLETE DEAL JACKET", M + 128, 43, 240, { size: 9.5, bold: true, color: BLACK, minSize: 8 });
  c.fittedText("CUSTOMER - VEHICLE - DOCUMENTS - TITLE DEAL FILE", M + 128, 53, 330, {
    size: 7,
    color: MUTED,
    minSize: 6,
  });
  c.fittedText("CONFIDENTIAL DEAL RECORD", W - M, 43, 220, {
    size: 7.2,
    bold: true,
    color: BLACK,
    align: "right",
    minSize: 6,
  });
  c.fittedText("US LETTER - LANDSCAPE - ONE PAGE", W - M, 53, 220, {
    size: 6.5,
    color: MUTED,
    align: "right",
    minSize: 5.4,
  });
  c.line(M, 59.5, W - M, 59.5, BLACK, 1.0);

  const drawSectionHeader = (title: string, x: number, width: number, y: number, rightNote = "") => {
    const noteWidth = rightNote ? width * 0.67 : 0;
    c.fittedText(title, x, y + 8.2, rightNote ? width * 0.31 : width, {
      size: 8,
      bold: true,
      color: BLACK,
      minSize: 6.4,
    });
    if (rightNote) {
      c.fittedText(rightNote, x + width, y + 8.2, noteWidth, {
        size: 6.0,
        color: MUTED,
        align: "right",
        minSize: 5.0,
      });
    }
    c.line(x, y + 11.2, x + width, y + 11.2, BLACK, 0.7);
    return y + SECTION_HEADER_H;
  };

  const drawRows = (rows: Row[], x: number, width: number, y: number) => {
    for (const row of rows) {
      let cellX = x;
      for (const cell of row) {
        const cellWidth = width * cell.fraction;
        c.rect(cellX, y, cellWidth, ROW_H, undefined, LINE, 0.45);
        c.fittedText(cell.label, cellX + 3.5, y + 7.8, cellWidth - 7, {
          size: 6.5,
          color: MUTED,
          minSize: 5.2,
        });
        const value = data.fields[cell.key] ?? "";
        if (value) {
          c.fittedText(value, cellX + 3.5, y + 18.2, cellWidth - 7, {
            size: 8.4,
            bold: cell.key === "vin" || cell.key === "dealNumber",
            minSize: 6.0,
          });
        }
        cellX += cellWidth;
      }
      y += ROW_H;
    }
    return y;
  };

  // Top band, left column: transaction, vehicle and buyer information.
  let leftY = BODY_TOP;
  leftY = drawSectionHeader(TRANSACTION_SECTION.title, LEFT_X, COL_W, leftY);
  leftY = drawRows(TRANSACTION_SECTION.rows, LEFT_X, COL_W, leftY);
  leftY += SECTION_GAP;

  leftY = drawSectionHeader(VEHICLE_SECTION.title, LEFT_X, COL_W, leftY);
  leftY = drawRows(VEHICLE_SECTION.rows, LEFT_X, COL_W, leftY);
  leftY += SECTION_GAP;

  leftY = drawSectionHeader(
    BUYER_SECTION.title,
    LEFT_X,
    COL_W,
    leftY,
    data.buyerInfoRestricted ? "BUYER DETAILS HIDDEN BY USER PERMISSIONS" : "",
  );
  leftY = drawRows(BUYER_SECTION.rows, LEFT_X, COL_W, leftY);

  // Top band, right column: sale/payment, title processing, final review and checklist.
  let rightY = BODY_TOP;
  rightY = drawSectionHeader(SALE_SECTION.title, RIGHT_X, COL_W, rightY);
  rightY = drawRows(SALE_SECTION.rows, RIGHT_X, COL_W, rightY);
  rightY += SECTION_GAP;

  rightY = drawSectionHeader(TITLE_SECTION.title, RIGHT_X, COL_W, rightY);
  rightY = drawRows(TITLE_SECTION.rows, RIGHT_X, COL_W, rightY);
  rightY += SECTION_GAP;

  // Final file review checkboxes.
  c.fittedText("FINAL FILE REVIEW", RIGHT_X, rightY + 7.8, COL_W, { size: 7.2, bold: true, color: BLACK, minSize: 6 });
  c.line(RIGHT_X, rightY + 10.5, RIGHT_X + COL_W, rightY + 10.5, LINE, 0.45);
  rightY += REVIEW_HEADER_H;
  c.rect(RIGHT_X, rightY, COL_W, REVIEW_ROW_H, undefined, LINE, 0.45);
  const reviewFractions = [0.3, 0.37, 0.33];
  let reviewWidth = 0;
  DEAL_JACKET_REVIEW_ITEMS.forEach((item, index) => {
    const cellWidth = COL_W * (reviewFractions[index] ?? 1 / DEAL_JACKET_REVIEW_ITEMS.length);
    const cellX = RIGHT_X + reviewWidth;
    if (index > 0) c.line(cellX, rightY, cellX, rightY + REVIEW_ROW_H, LINE, 0.4);
    c.checkbox(cellX + 5, rightY + 6, 10, data.review[item.key] ? "checked" : "blank");
    c.fittedText(item.label, cellX + 19, rightY + 13.8, cellWidth - 23, {
      size: 7.0,
      bold: true,
      minSize: 5.4,
    });
    reviewWidth += cellWidth;
  });
  rightY += REVIEW_ROW_H + SECTION_GAP;

  // Document checklist: two compact columns with hand-markable checkboxes.
  rightY = drawSectionHeader(
    "DOCUMENT CHECKLIST",
    RIGHT_X,
    COL_W,
    rightY,
    "X = Present  |  Blank = Missing  |  ? = Needs Review  |  — = Not Applicable",
  );
  const checklistRows = Math.ceil(data.checklist.length / 2);
  const checklistColumnW = COL_W / 2;
  for (let index = 0; index < checklistRows; index += 1) {
    for (let column = 0; column < 2; column += 1) {
      const item = data.checklist[index + column * checklistRows];
      if (!item) continue;
      const cellX = RIGHT_X + column * checklistColumnW;
      const rowTop = rightY + index * CHECKLIST_ROW_H;
      c.rect(cellX, rowTop, checklistColumnW, CHECKLIST_ROW_H, undefined, LINE, 0.4);
      c.checkbox(cellX + 4.5, rowTop + 3, 9.5, checklistMark(item.status));
      c.fittedText(item.label, cellX + 17.5, rowTop + 10.6, checklistColumnW - 21, {
        size: 6.9,
        minSize: 5.5,
      });
    }
  }

  // Bottom band: wide handwritten notes area on the left, QR at bottom-right.
  const qrRequested = Boolean(options.qrUrl && data.vehicleId);
  const qrReserve = qrRequested ? QR_SIZE + QR_GAP : 0;
  const notesWidth = CONTENT_W - qrReserve;

  drawSectionHeader("NOTES / EXCEPTIONS / FOLLOW-UP", M, CONTENT_W, NOTES_SECTION_TOP);
  c.rect(M, NOTES_TOP, notesWidth, NOTES_BOX_H, WHITE, LINE, 0.5);
  const notesText = data.notes || "No notes, exceptions or follow-up recorded.";
  const maxLines = Math.max(1, Math.floor((NOTES_BOX_H - 10) / 9));
  c.wrappedText(notesText, M + 5, NOTES_TOP + 12, notesWidth - 10, maxLines, {
    size: 7.6,
    lineHeight: 9,
    color: data.notes ? BLACK : MUTED,
  });

  if (qrRequested && options.qrUrl) {
    const matrix = buildVehicleQrMatrix(options.qrUrl);
    const qrX = W - M - QR_SIZE;
    const qrTop = NOTES_BOTTOM - QR_BLOCK_H;
    c.qrCode(qrX, qrTop, QR_SIZE, matrix);
    c.fittedText("SCAN TO VIEW VEHICLE", qrX + QR_SIZE / 2, qrTop + QR_SIZE + 9, QR_SIZE, {
      size: 6.8,
      bold: true,
      color: BLACK,
      align: "center",
      minSize: 5.6,
    });
  }

  // Footer inside the bottom safe margin.
  c.line(M, FOOTER_LINE_Y, W - M, FOOTER_LINE_Y, LINE, 0.5);
  c.fittedText("VIP MOTORS - CONFIDENTIAL DEAL RECORD - ONE PAGE", M, FOOTER_BASELINE, 360, {
    size: 6.8,
    bold: true,
    color: MUTED,
    minSize: 5.5,
  });
  c.fittedText(
    `Generated ${new Date().toISOString().slice(0, 10)}${data.dealNumber ? ` - Deal ${data.dealNumber}` : ""}`,
    W - M,
    FOOTER_BASELINE,
    300,
    { size: 6.5, color: MUTED, align: "right", minSize: 5.2 },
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
