import { destroySession, getCurrentUser } from "@/lib/auth";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST() {
  const user = await getCurrentUser();
  if (user) {
    // Invalidates all signed-in cookies for this account, including a copied token.
    await query("UPDATE users SET session_version = session_version + 1 WHERE id = $1", [user.id]);
  }
  await destroySession();
  return Response.json({ ok: true });
}
