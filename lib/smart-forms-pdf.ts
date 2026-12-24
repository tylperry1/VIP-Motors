import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFRadioGroup,
  PDFRef,
  PDFString,
  PDFTextField,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import {
  formatSmartFormDate,
  type SmartFormFieldDef,
  type SmartFormOverlay,
} from "./smart-forms-shared";

export type FillSmartFormPdfInput = {
  templateBytes: Buffer;
  fieldMapping: SmartFormFieldDef[];
  values: Record<string, string | boolean>;
};

export type FillSmartFormPdfResult = {
  buffer: Buffer;
  pageCount: number;
  warnings: string[];
  filledFields: string[];
};

function fitFontSize(font: PDFFont, text: string, maxWidth: number, preferred: number, minimum = 5.5): number {
  if (!text || maxWidth <= 0) return preferred;
  let size = preferred;
  while (size > minimum && font.widthOfTextAtSize(text, size) > maxWidth) {
    size = Math.max(minimum, size - 0.25);
  }
  return Number(size.toFixed(2));
}

function fitOverlayText(font: PDFFont, text: string, maxWidth: number, preferred: number, minimum = 5.5): { text: string; size: number } {
  if (!text || maxWidth <= 0) return { text, size: preferred };
  let size = Math.min(preferred, 11);
  while (size > minimum && font.widthOfTextAtSize(text, size) > maxWidth) {
    size = Math.max(minimum, size - 0.25);
  }
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return { text, size: Number(size.toFixed(2)) };
  let output = text;
  while (output.length > 1 && font.widthOfTextAtSize(`${output}...`, size) > maxWidth) {
    output = output.slice(0, -1);
  }
  return { text: `${output.trimEnd()}...`, size: Number(size.toFixed(2)) };
}

/**
 * Removes stale FreeText annotations and repairs templates whose page /Annots
 * array is malformed. The provided Indiana PDF has its real AcroForm widgets in
 * /Fields, while /Annots points at tagged-PDF structure elements. pdf-lib can
 * fill the fields but cannot flatten them until the widget references are
 * attached to the page. Ohio's file has real widgets plus stale FreeText
 * annotations left by a previous editor.
 */
function collectObjectRefs(value: unknown, found: Map<string, PDFRef>, seen = new Set<unknown>()): void {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (value instanceof PDFRef) {
    found.set(value.toString(), value);
    return;
  }
  if (value instanceof PDFArray) {
    for (let i = 0; i < value.size(); i += 1) collectObjectRefs(value.get(i), found, seen);
    return;
  }
  if (value instanceof PDFDict) {
    for (const [, entry] of value.entries()) collectObjectRefs(entry, found, seen);
  }
}

function sanitizeFormAnnotations(pdf: PDFDocument, form: ReturnType<PDFDocument["getForm"]>): void {
  const pages = pdf.getPages();
  if (pages.length === 0) return;
  const staleAnnotationRefs = new Map<string, PDFRef>();
  const widgetRefs = new Map<string, PDFObject>();
  for (const field of form.getFields()) {
    for (const widget of field.acroField.getWidgets()) {
      const ref = pdf.context.getObjectRef(widget.dict);
      if (ref) widgetRefs.set(ref.toString(), ref);
    }
  }
  const placed = new Set<string>();
  const keptPerPage: PDFObject[][] = pages.map(() => []);
  pages.forEach((page, pageIndex) => {
    const annots = page.node.Annots();
    if (!annots) return;
    for (let index = 0; index < annots.size(); index += 1) {
      const ref = annots.get(index);
      const key = ref.toString();
      if (widgetRefs.has(key) && !placed.has(key)) {
        keptPerPage[pageIndex].push(widgetRefs.get(key) as PDFObject);
        placed.add(key);
        continue;
      }
      const object = pdf.context.lookup(ref) as { get?: (name: PDFName) => unknown } | undefined;
      const subtype = String(object?.get?.(PDFName.of("Subtype")) ?? "");
      // Permanently remove stale FreeText annotations (old names, addresses,
      // permit numbers) from the saved PDF, not only from the page display list.
      if (subtype.includes("FreeText") && ref instanceof PDFRef) staleAnnotationRefs.set(key, ref);
    }
  });
  // Attach widgets by their /P page reference, then fall back to page 1 for
  // single-page templates that omitted the page link.
  for (const [key, ref] of widgetRefs) {
    if (placed.has(key)) continue;
    const object = pdf.context.lookup(ref) as { get?: (name: PDFName) => unknown } | undefined;
    const pageRef = String(object?.get?.(PDFName.of("P")) ?? "");
    const pageIndex = pages.findIndex((page) => page.ref.toString() === pageRef);
    const target = pageIndex >= 0 ? pageIndex : 0;
    keptPerPage[target].push(ref);
    placed.add(key);
  }
  pages.forEach((page, pageIndex) => {
    const nextAnnots = pdf.context.obj([]) as PDFArray;
    for (const ref of keptPerPage[pageIndex]) nextAnnots.push(ref as never);
    page.node.set(PDFName.of("Annots"), nextAnnots);
  });
  for (const ref of staleAnnotationRefs.values()) {
    try {
      pdf.context.delete(ref);
    } catch {
      // If an annotation is shared, removing it from the page list is enough.
    }
  }

  // Some official templates carry orphaned duplicate widgets from earlier
  // software edits (the Indiana PDF has an old widget set with old names,
  // phone numbers and emails). They are no longer on the page, but pdf-lib
  // still serializes their indirect objects. Blank those values and delete
  // their old appearance streams so old sample data cannot be recovered.
  const activeApRefs = new Map<string, PDFRef>();
  for (const field of form.getFields()) {
    try {
      collectObjectRefs(field.acroField.dict.get(PDFName.of("AP")), activeApRefs);
    } catch {
      // Ignore.
    }
  }
  const orphanApRefs = new Map<string, PDFRef>();
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    if (String(object.get(PDFName.of("Subtype")) ?? "") !== "/Widget") continue;
    if (widgetRefs.has(ref.toString())) continue;
    try {
      collectObjectRefs(object.get(PDFName.of("AP")), orphanApRefs);
      object.set(PDFName.of("V"), PDFString.of(""));
      object.delete(PDFName.of("DV"));
      object.delete(PDFName.of("RV"));
      object.delete(PDFName.of("AP"));
    } catch {
      // Ignore malformed orphan widgets.
    }
  }
  for (const [key, ref] of orphanApRefs) {
    if (activeApRefs.has(key) || widgetRefs.has(key)) continue;
    try {
      pdf.context.delete(ref);
    } catch {
      // Ignore shared streams.
    }
  }
}

function drawOverlay(
  page: PDFPage,
  font: PDFFont,
  text: string,
  overlay: SmartFormOverlay,
  preferredSize: number,
): void {
  const fitted = fitOverlayText(font, text, overlay.width, overlay.fontSize ?? preferredSize);
  let x = overlay.x;
  if (overlay.align === "right") x = overlay.x + overlay.width - font.widthOfTextAtSize(fitted.text, fitted.size);
  else if (overlay.align === "center") x = overlay.x + Math.max(0, (overlay.width - font.widthOfTextAtSize(fitted.text, fitted.size)) / 2);
  page.drawText(fitted.text, {
    x,
    y: overlay.y,
    size: fitted.size,
    font,
    color: rgb(0.04, 0.04, 0.04),
    maxWidth: overlay.width,
  });
}

export async function fillSmartFormPdf(input: FillSmartFormPdfInput): Promise<FillSmartFormPdfResult> {
  const pdf = await PDFDocument.load(input.templateBytes, { updateMetadata: false });
  const pageCount = pdf.getPageCount();
  const warnings: string[] = [];
  const filledFields: string[] = [];
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const form = pdf.getForm();

  // Capture old appearance streams before clearing fields. Those streams can
  // contain stale sample values (for example a previous inspector name) even
  // after the visible field value is replaced. They are deleted from the PDF
  // object graph below so old data is not left recoverable in the file.
  const oldAppearanceRefs = new Map<string, PDFRef>();
  for (const field of form.getFields()) {
    if (!(field instanceof PDFTextField)) continue;
    try {
      const ap = field.acroField.dict.get(PDFName.of("AP"));
      collectObjectRefs(ap, oldAppearanceRefs);
    } catch {
      // Ignore appearance capture failures.
    }
  }

  // Clear every pre-existing form value. Uploaded reference PDFs may contain old
  // sample entries or a pre-checked box; none of that may leak into a new form.
  for (const field of form.getFields()) {
    try {
      if (field instanceof PDFTextField) {
        field.setText("");
      } else if (field instanceof PDFCheckBox) {
        field.uncheck();
      } else if (field instanceof PDFDropdown) {
        field.clear();
      } else if (field instanceof PDFRadioGroup) {
        field.clear();
      }
    } catch {
      // Ignore a field type that cannot be cleared.
    }
  }

  // Delete appearance streams captured before clearing, unless a field still
  // references the same stream.
  const stillUsed = new Map<string, PDFRef>();
  for (const field of form.getFields()) {
    if (!(field instanceof PDFTextField)) continue;
    try {
      collectObjectRefs(field.acroField.dict.get(PDFName.of("AP")), stillUsed);
    } catch {
      // Ignore.
    }
  }
  for (const [key, ref] of oldAppearanceRefs) {
    if (stillUsed.has(key)) continue;
    try {
      pdf.context.delete(ref);
    } catch {
      // Ignore an appearance stream that is shared elsewhere.
    }
  }

  // Strip stale FreeText annotations and attach the real form widgets to their pages.
  sanitizeFormAnnotations(pdf, form);

  const pages = pdf.getPages();
  const defaultSize = 9;
  const checksToDraw: Array<{ pageIndex: number; x: number; y: number; width: number; height: number }> = [];

  const pageIndexForWidget = (widgetDict: unknown): number => {
    const ref = pdf.context.getObjectRef(widgetDict as never)?.toString();
    if (!ref) return 0;
    for (const [index, page] of pages.entries()) {
      const annots = page.node.Annots();
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i += 1) {
        if (annots.get(i).toString() === ref) return index;
      }
    }
    return 0;
  };

  for (const field of input.fieldMapping) {
    const rawValue = input.values[field.key];
    if (field.type === "confirm") continue;

    if (field.type === "checkbox") {
      const checked = rawValue === true || rawValue === "true" || rawValue === "1" || rawValue === "on";
      const names = [field.pdfField, ...(field.pdfFields ?? [])].filter((value): value is string => Boolean(value));
      for (const name of names) {
        const pdfField = form.getFieldMaybe(name);
        if (!(pdfField instanceof PDFCheckBox)) {
          if (!pdfField) warnings.push(`Checkbox PDF field "${name}" was not found.`);
          continue;
        }
        // Always leave the PDF checkbox unchecked. After flattening, a checked
        // box is drawn as a vector tick inside the widget rectangle. This is
        // reliable for official templates whose checkbox appearance streams
        // do not survive form flattening.
        pdfField.uncheck();
        if (checked) {
          for (const widget of pdfField.acroField.getWidgets()) {
            const rect = widget.getRectangle();
            checksToDraw.push({
              pageIndex: pageIndexForWidget(widget.dict),
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
            });
          }
          filledFields.push(field.key);
        }
      }
      continue;
    }

    const stringValue = String(rawValue ?? "").trim();
    if (!stringValue) continue;

    const text = field.type === "date"
      ? formatSmartFormDate(stringValue, field.dateFormat ?? "mmddyyyy")
      : stringValue.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
    if (!text) continue;

    const pdfNames = [field.pdfField, ...(field.pdfFields ?? [])].filter((value): value is string => Boolean(value));
    for (const name of pdfNames) {
      const pdfField = form.getFieldMaybe(name);
      if (!(pdfField instanceof PDFTextField)) {
        if (!pdfField) warnings.push(`Text PDF field "${name}" was not found.`);
        continue;
      }
      pdfField.setText(text);
      const widgets = pdfField.acroField.getWidgets();
      const width = widgets[0]?.getRectangle().width ?? 0;
      const preferred = field.fontSize ?? defaultSize;
      const size = width > 0 ? fitFontSize(font, text, width - 4, preferred) : preferred;
      try {
        pdfField.setFontSize(size);
      } catch {
        // Keep default appearance size when the field rejects an explicit size.
      }
      filledFields.push(field.key);
    }

    if (field.overlay && !field.overlay.preprinted) {
      const pageIndex = Math.max(0, Math.min(pages.length - 1, (field.overlay.page ?? 1) - 1));
      drawOverlay(pages[pageIndex], font, text, field.overlay, field.fontSize ?? defaultSize);
      filledFields.push(field.key);
    }
  }

  // Flatten after filling so the completed PDF is a stable printable document.
  // Official instructions and legal language stay untouched.
  form.flatten();

  for (const check of checksToDraw) {
    const page = pages[Math.max(0, Math.min(pages.length - 1, check.pageIndex))];
    if (!page) continue;
    const { x, y, width, height } = check;
    page.drawLine({
      start: { x: x + width * 0.16, y: y + height * 0.45 },
      end: { x: x + width * 0.42, y: y + height * 0.16 },
      thickness: 0.9,
      color: rgb(0.04, 0.04, 0.04),
    });
    page.drawLine({
      start: { x: x + width * 0.42, y: y + height * 0.16 },
      end: { x: x + width * 0.86, y: y + height * 0.84 },
      thickness: 0.9,
      color: rgb(0.04, 0.04, 0.04),
    });
  }

  const buffer = Buffer.from(await pdf.save({ useObjectStreams: false }));
  return {
    buffer,
    pageCount: pdf.getPageCount(),
    warnings: [...new Set(warnings)],
    filledFields: [...new Set(filledFields)],
  };
}
