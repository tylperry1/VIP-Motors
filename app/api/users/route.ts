import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { query } from "@/lib/db";
import { hashPassword, validatePasswordStrength } from "@/lib/password";

export async function POST(request: Request) {
  return apiHandler(async () => {
    await requireAdmin();
    const body = await readJson(request);

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const role = body.role === "admin" ? "admin" : "user";

    const fields: Record<string, string> = {};
    if (!name) fields.name = "Name is required.";
    else if (name.length > 120) fields.name = "Name must be 120 characters or fewer.";
    if (!email) fields.email = "Email is required.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = "Enter a valid email address.";
    const passwordProblem = validatePasswordStrength(password);
    if (passwordProblem) fields.password = passwordProblem;

    if (Object.keys(fields).length > 0) {
      throw new ApiError(400, "Please correct the highlighted fields.", fields);
    }

    const existing = await query<{ id: string }>("SELECT id FROM users WHERE lower(email) = $1 LIMIT 1", [email]);
    if (existing.length > 0) throw new ApiError(409, "A user with that email already exists.");

    const passwordHash = await hashPassword(password);
    const inserted = await query<{ id: string }>(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [name, email, passwordHash, role],
    );

    return Response.json({ id: inserted[0].id }, { status: 201 });
  });
}
