/**
 * Small dependency-free PDF generator for VIP Motors reports.
 * Uses PDF standard Type 1 fonts (Helvetica / Helvetica-Bold) and top-down
 * layout coordinates, with automatic page breaks and a branded header.
 */

type RGB = [number, number, number];

export type TextOptions = {
  size?: number;
  bold?: boolean;
  color?: RGB;
  align?: "left" | "right" | "center";
  maxWidth?: number;
};

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 38;

const BLACK: RGB = [0.06, 0.06, 0.06];
const GOLD: RGB = [0.7, 0.55, 0.25];
const MUTED: RGB = [0.38, 0.38, 0.38];
const WHITE: RGB = [1, 1, 1];
const LINE: RGB = [0.84, 0.84, 0.84];
const LIGHT: RGB = [0.96, 0.95, 0.92];

function pdfText(value: string): string {
  return value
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

function fit(text: string, size: number, bold: boolean, maxWidth: number): string {
  if (!maxWidth || approxWidth(text, size, bold) <= maxWidth) return text;
  const maxChars = Math.max(1, Math.floor(maxWidth / (size * (bold ? 0.56 : 0.5))) - 1);
  return maxChars <= 1 ? text.slice(0, 1) : `${text.slice(0, maxChars - 3)}...`;
}

export class PdfDoc {
  private pages: string[][] = [];
  private current: string[] = [];
  top = 0;
  readonly pageWidth = PAGE_WIDTH;
  readonly pageHeight = PAGE_HEIGHT;
  readonly margin = MARGIN;
  private pageNumber = 0;

  constructor(
    private readonly headerTitle = "WEEKLY WORK SUMMARY",
    private readonly footerLabel = "weekly report",
  ) {
    this.newPage(false);
  }

  newPage(withHeader = true) {
    if (this.current.length > 0) this.pages.push(this.current);
    this.current = [];
    this.pageNumber += 1;
    if (withHeader) {
      this.fillRect(0, 0, PAGE_WIDTH, 58, BLACK);
      this.fillRect(0, 58, PAGE_WIDTH, 3, GOLD);
      this.drawText("VIP MOTORS", MARGIN, 36, { size: 16, bold: true, color: WHITE });
      this.drawText("TITLE TRACKER", MARGIN + 118, 36, { size: 9, bold: true, color: GOLD });
      this.drawText(this.headerTitle, PAGE_WIDTH - MARGIN, 35, {
        size: 9,
        bold: true,
        color: WHITE,
        align: "right",
      });
      this.top = 78;
    } else {
      this.top = MARGIN;
    }
  }

  ensureSpace(height: number) {
    if (this.top + height > PAGE_HEIGHT - 46) {
      this.newPage(true);
    }
  }

  private pdfY(top: number): number {
    return PAGE_HEIGHT - top;
  }

  fillRect(x: number, top: number, width: number, height: number, color: RGB = BLACK) {
    this.current.push(
      `${color[0]} ${color[1]} ${color[2]} rg ${x.toFixed(2)} ${(PAGE_HEIGHT - top - height).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f`,
    );
  }

  strokeRect(x: number, top: number, width: number, height: number, color: RGB = LINE) {
    this.current.push(
      `${color[0]} ${color[1]} ${color[2]} RG 0.5 w ${x.toFixed(2)} ${(PAGE_HEIGHT - top - height).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re S`,
    );
  }

  line(x1: number, top1: number, x2: number, top2: number, color: RGB = LINE, width = 0.5) {
    this.current.push(
      `${color[0]} ${color[1]} ${color[2]} RG ${width} w ${x1.toFixed(2)} ${(PAGE_HEIGHT - top1).toFixed(2)} m ${x2.toFixed(2)} ${(PAGE_HEIGHT - top2).toFixed(2)} l S`,
    );
  }

  drawText(text: string, x: number, top: number, options: TextOptions = {}) {
    const size = options.size ?? 9;
    const bold = options.bold ?? false;
    const color = options.color ?? BLACK;
    let value = pdfText(text);
    if (options.maxWidth) value = fit(value, size, bold, options.maxWidth);
    let drawX = x;
    if (options.align === "right") {
      drawX = x - approxWidth(value, size, bold);
    } else if (options.align === "center") {
      drawX = x - approxWidth(value, size, bold) / 2;
    }
    this.current.push(
      `BT /${bold ? "F2" : "F1"} ${size} Tf ${color[0]} ${color[1]} ${color[2]} rg 1 0 0 1 ${drawX.toFixed(2)} ${this.pdfY(top).toFixed(2)} Tm (${value}) Tj ET`,
    );
  }

  /** Wraps text to width. Returns the next top position after the block. */
  wrapText(
    text: string,
    x: number,
    top: number,
    maxWidth: number,
    options: { size?: number; bold?: boolean; color?: RGB; lineHeight?: number } = {},
  ): number {
    const size = options.size ?? 8.5;
    const bold = options.bold ?? false;
    const lineHeight = options.lineHeight ?? size + 3;
    const maxChars = Math.max(8, Math.floor(maxWidth / (size * (bold ? 0.56 : 0.5))));
    const paragraphs = String(text ?? "").split(/\r?\n/);
    let cursor = top;
    for (const paragraph of paragraphs) {
      const words = paragraph.split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        cursor += lineHeight;
        continue;
      }
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (candidate.length > maxChars && line) {
          this.drawText(line, x, cursor, { size, bold, color: options.color });
          cursor += lineHeight;
          line = word;
        } else {
          line = candidate;
        }
      }
      if (line) {
        this.drawText(line, x, cursor, { size, bold, color: options.color });
        cursor += lineHeight;
      }
    }
    return cursor;
  }

  sectionTitle(title: string) {
    this.ensureSpace(28);
    this.top += 8;
    this.drawText(title.toUpperCase(), MARGIN, this.top, { size: 11, bold: true, color: BLACK });
    this.line(MARGIN, this.top + 5, PAGE_WIDTH - MARGIN, this.top + 5, GOLD, 1.2);
    this.top += 18;
  }

  finalize(): Buffer {
    if (this.current.length > 0) {
      this.pages.push(this.current);
      this.current = [];
    }
    const total = this.pages.length;
    this.pages.forEach((page, index) => {
      page.push(
        `${LINE[0]} ${LINE[1]} ${LINE[2]} RG 0.5 w ${MARGIN} ${(PAGE_HEIGHT - 736).toFixed(2)} m ${PAGE_WIDTH - MARGIN} ${(PAGE_HEIGHT - 736).toFixed(2)} l S`,
      );
      const footer = `VIP Motors - Confidential ${this.footerLabel} - Page ${index + 1} of ${total}`;
      page.push(
        `BT /F1 7.5 Tf ${MUTED[0]} ${MUTED[1]} ${MUTED[2]} rg 1 0 0 1 ${MARGIN} ${(PAGE_HEIGHT - 750).toFixed(2)} Tm (${pdfText(footer)}) Tj ET`,
      );
    });

    const pageIds = this.pages.map((_, index) => 5 + index * 2);
    const contentIds = this.pages.map((_, index) => 6 + index * 2);
    const objects: string[] = [];
    objects.push("<< /Type /Catalog /Pages 2 0 R >>");
    objects.push(
      `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${this.pages.length} >>`,
    );
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    this.pages.forEach((commands, index) => {
      const stream = commands.join("\n");
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentIds[index]} 0 R >>`,
      );
      objects.push(
        `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
      );
    });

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

export const PDF_COLORS = { BLACK, GOLD, MUTED, WHITE, LINE, LIGHT };
