import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createDealer, listDealers, validateDealerInput } from "@/lib/dealers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireUser();
    const url = new URL(request.url);
    const dealers = await listDealers(url.searchParams.get("search") ?? "");
    return Response.json({ dealers });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateDealerInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const dealer = await createDealer(result.values, user.id);
    return Response.json({ dealer }, { status: 201 });
  });
}
