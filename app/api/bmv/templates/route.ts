import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin, requireUser } from "@/lib/auth";
import {
  createBmvTemplate,
  listBmvTemplates,
  validateBmvTemplateInput,
} from "@/lib/bmv-documents";
import { requireAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(async () => {
    await requireAccess("bmv:view");
    await requireUser();
    const url = new URL(request.url);
    const activeParam = url.searchParams.get("active");
    const active = activeParam === "true" ? true : activeParam === "false" ? false : null;
    const templates = await listBmvTemplates({
      state: url.searchParams.get("state") ?? "",
      active,
      includeArchived: ["1", "true"].includes(url.searchParams.get("includeArchived") ?? ""),
    });
    return Response.json({ templates });
  });
}

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAccess("bmv:manage");
    const user = await requireAdmin();
    const body = await readJson(request);
    const result = validateBmvTemplateInput(body);
    if (!result.ok) throw new ApiError(400, "Please correct the highlighted fields.", result.errors);
    const template = await createBmvTemplate(result.values, user);
    return Response.json({ template }, { status: 201 });
  });
}
