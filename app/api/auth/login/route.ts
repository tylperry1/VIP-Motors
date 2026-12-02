import { apiHandler, checkRateLimit, clientKey, jsonError, readJson, resetRateLimit } from "@/lib/api";
import { createSession } from "@/lib/auth";
import { query } from "@/lib/db";
import { verifyPassword } from "@/lib/password";

type UserRow = {
  id: string;
  password_hash: string;
  is_active: boolean;
};

export async function POST(request: Request) {
  return apiHandler(async () => {
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!email || !password) {
      return jsonError(400, "Enter your email and password.");
    }

    const key = clientKey(request, `login:${email}`);
    checkRateLimit(key, 10, 15 * 60 * 1000);

    const rows = await query<UserRow>(
      "SELECT id, password_hash, is_active FROM users WHERE lower(email) = $1 LIMIT 1",
      [email],
    );
    const user = rows[0];

    // Always run a hash comparison so timing does not reveal whether the account exists.
    const placeholder = "$2a$12$0000000000000000000000000000000000000000000000000000";
    const passwordOk = await verifyPassword(password, user?.password_hash ?? placeholder);

    if (!user || !passwordOk || !user.is_active) {
      return jsonError(401, "Invalid email or password.");
    }

    resetRateLimit(key);
    await createSession(user.id);
    return Response.json({ ok: true });
  });
}
