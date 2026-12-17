import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import { addBmvState, listBmvStates } from "@/lib/bmv-documents";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("bmv:view");
    await requireUser();
    const url = new URL(request.url);
    const includeInactive = ["1", "true"].includes(url.searchParams.get("includeInactive") ?? "");
    const states = await listBmvStates({ includeInactive });
    return Response.json({ states });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("bmv:manage");
    const user = await requireAdmin();
    const body = await readJson(request);
    const code = typeof body.code === "string" ? body.code : "";
    if (!code.trim()) throw new ApiError(400, "Select a state.", { code: "Select a state." });
    const state = await addBmvState(code, user);
    return Response.json({ state }, { status: 201 });
  });
}
