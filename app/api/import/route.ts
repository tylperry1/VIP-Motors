import { ApiError, apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { WorkbookReadError, importWorkbook } from "@/lib/excel-import";
import { canOverrideDuplicate } from "@/lib/roles";

export const runtime = "nodejs";
export const maxDuration = 60;

// Vercel caps serverless request bodies at 4.5 MB, so keep the workbook under 4 MB.
const MAX_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    if (!canOverrideDuplicate(user.role)) {
      throw new ApiError(403, "Only managers and administrators can import a workbook.");
    }

    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
      throw new ApiError(400, "Choose an .xlsx workbook to import.");
    }
    if (!/\.(xlsx|xlsm)$/i.test(file.name)) {
      throw new ApiError(400, "Only .xlsx and .xlsm workbooks are supported.");
    }
    if (file.size > MAX_BYTES) {
      throw new ApiError(400, "The workbook is larger than 4 MB.");
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    let result: Awaited<ReturnType<typeof importWorkbook>>;
    try {
      result = await importWorkbook(buffer, file.name.slice(0, 200), user.id);
    } catch (error) {
      if (error instanceof WorkbookReadError) {
        throw new ApiError(400, "This workbook could not be read. Confirm it is a valid Excel file and try again.");
      }
      throw error;
    }

    return Response.json({ batchId: result.batchId, summary: result.summary }, { status: 201 });
  });
}
