import { ApiError, apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { ReceiptScanError, scanReceiptFile } from "@/lib/receipt-scan";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Reads a receipt image/PDF and returns suggested expense fields for review. Never saves an expense. */
export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("expenses:create", "You do not have permission to scan receipts.");
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "Expected a file upload form.");
    }
    const file = form.get("file");
    if (!file || typeof file === "string") throw new ApiError(400, "Choose a receipt file to scan.");
    const buffer = Buffer.from(await file.arrayBuffer());
    try {
      const result = await scanReceiptFile({ name: file.name, mimeType: file.type, buffer });
      return Response.json(result);
    } catch (error) {
      if (error instanceof ReceiptScanError) {
        throw new ApiError(error.status, error.message);
      }
      console.error("[receipt-scan] failed", error);
      throw new ApiError(500, "The receipt could not be scanned. Enter the expense manually or try another file.");
    }
  }, { request, module: "expenses" });
}
