import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getThemePreference, saveThemePreference } from "@/lib/appearance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Signed-in users read their own saved appearance preference. */
export async function GET() {
  return apiHandler(async () => {
    const user = await requireUser();
    return Response.json({ theme: await getThemePreference(user.id) });
  });
}

/** Signed-in users save Light, Dark or Auto for their own account. */
export async function PUT(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const theme = await saveThemePreference(user.id, (body as { theme?: unknown })?.theme);
    return Response.json({ theme });
  });
}
