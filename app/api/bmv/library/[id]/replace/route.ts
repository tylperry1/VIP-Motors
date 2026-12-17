import { apiHandler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { replaceBmvLibraryFormFile } from "@/lib/bmv-documents";
import { readBmvUpload } from "@/lib/bmv-upload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const file = await readBmvUpload(request);
    const form = await replaceBmvLibraryFormFile(id, file, user);
    return Response.json({ form }, { status: 201 });
  });
}
