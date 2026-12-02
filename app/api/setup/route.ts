import { ApiError, apiHandler, checkRateLimit, clientKey, jsonError, readJson } from "@/lib/api";
import { createSession } from "@/lib/auth";
import { query } from "@/lib/db";
import { hashPassword, validatePasswordStrength } from "@/lib/password";

export async function POST(request: Request) {
  return apiHandler(async () => {
    checkRateLimit(clientKey(request, "setup"), 5, 60 * 60 * 1000);

    const body = await readJson(request);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";

    const [{ count }] = await query<{ count: number }>("SELECT COUNT(*)::int AS count FROM users");
    if (count > 0) {
      throw new ApiError(403, "Setup has already been completed. Please sign in.");
    }

    const fields: Record<string, string> = {};
    if (!name) fields.name = "Name is required.";
    else if (name.length > 120) fields.name = "Name must be 120 characters or fewer.";
    if (!email) fields.email = "Email is required.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = "Enter a valid email address.";
    const passwordProblem = validatePasswordStrength(password);
    if (passwordProblem) fields.password = passwordProblem;

    if (Object.keys(fields).length > 0) {
      return Response.json({ error: "Please correct the highlighted fields.", fields }, { status: 400 });
    }

    const passwordHash = await hashPassword(password);

    const inserted = await query<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'admin')
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [name, email, passwordHash],
    );

    const user = inserted[0];
    if (!user) return jsonError(409, "An account with that email already exists.");

    await createSession(user.id);
    return Response.json({ ok: true });
  });
}
