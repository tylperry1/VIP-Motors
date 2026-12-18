import { PDF_COLORS, PdfDoc } from "./pdf";
import { formatMoney } from "./format";

const M = 38;
const CONTENT_WIDTH = 612 - M * 2;
const COLORS = PDF_COLORS;

export type ReportColumn = { label: string; width: number; align?: "left" | "right" };

function drawTable(
  doc: PdfDoc,
  columns: ReportColumn[],
  rows: string[][],
  emptyMessage: string,
): void {
  const drawHeader = () => {
    doc.ensureSpace(28);
    doc.fillRect(M, doc.top, CONTENT_WIDTH, 17, COLORS.BLACK);
    let x = M + 4;
    for (const column of columns) {
      doc.drawText(column.label, x, doc.top + 12, {
        size: 7.5,
        bold: true,
        color: COLORS.WHITE,
        maxWidth: column.width - 8,
        align: column.align === "right" ? "right" : "left",
      });
      x += column.width;
    }
    doc.top += 17;
  };

  drawHeader();
  if (rows.length === 0) {
    doc.ensureSpace(18);
    doc.fillRect(M, doc.top, CONTENT_WIDTH, 18, COLORS.LIGHT);
    doc.drawText(emptyMessage, M + 4, doc.top + 12, { size: 8.5, color: COLORS.MUTED });
    doc.top += 18;
    return;
  }

  rows.forEach((row, rowIndex) => {
    if (doc.top + 16 > doc.pageHeight - 46) {
      doc.newPage(true);
      drawHeader();
    }
    if (rowIndex % 2 === 1) doc.fillRect(M, doc.top, CONTENT_WIDTH, 16, COLORS.LIGHT);
    let x = M + 4;
    columns.forEach((column, index) => {
      const value = row[index] ?? "";
      doc.drawText(value, column.align === "right" ? x + column.width - 8 : x, doc.top + 11, {
        size: 8,
        bold: rowIndex === rows.length - 1 && value.startsWith("TOTAL") ? true : false,
        color: COLORS.BLACK,
        maxWidth: column.width - 8,
      });
      x += column.width;
    });
    doc.top += 16;
  });
}

export function buildTablePdf(options: {
  headerTitle: string;
  title: string;
  subtitle?: string;
  columns: ReportColumn[];
  rows: string[][];
  summary?: string[];
  emptyMessage?: string;
  footerLabel?: string;
  sections?: Array<{ title: string; columns: ReportColumn[]; rows: string[][]; emptyMessage?: string }>;
}): Buffer {
  const doc = new PdfDoc(options.headerTitle, options.footerLabel ?? "report");
  doc.top = 84;
  doc.drawText(options.title, M, doc.top + 8, { size: 21, bold: true, color: COLORS.BLACK });
  doc.top += 28;
  if (options.subtitle) {
    doc.drawText(options.subtitle, M, doc.top + 4, { size: 10, color: COLORS.MUTED });
    doc.top += 20;
  }
  drawTable(doc, options.columns, options.rows, options.emptyMessage ?? "No records match the current filters.");
  for (const line of options.summary ?? []) {
    doc.top += 4;
    doc.top = doc.wrapText(line, M, doc.top + 8, CONTENT_WIDTH, { size: 8, color: COLORS.BLACK, lineHeight: 11 });
    doc.top += 2;
  }
  for (const section of options.sections ?? []) {
    doc.sectionTitle(section.title);
    drawTable(doc, section.columns, section.rows, section.emptyMessage ?? "No records match the current filters.");
  }
  return doc.finalize();
}

export function reportMoney(value: number | string | null | undefined): string {
  const number = Number(value ?? 0);
  return formatMoney(Number.isFinite(number) ? number : 0);
}

export function reportFilename(prefix: string, extension: "pdf" | "xlsx"): string {
  return `vip-motors-${prefix}-${new Date().toISOString().slice(0, 10)}.${extension}`;
}
