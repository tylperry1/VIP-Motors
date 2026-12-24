import { query } from "@/lib/db";

export type ThemePreference = "light" | "dark" | "auto";

export function normalizeThemePreference(value: unknown): ThemePreference {
  return value === "light" || value === "dark" || value === "auto" ? value : "auto";
}

/** Reads the saved appearance preference for a user. Missing column/row falls back to Auto. */
export async function getThemePreference(userId: string): Promise<ThemePreference> {
  try {
    const rows = await query<{ theme_preference: string | null }>(
      "SELECT theme_preference FROM users WHERE id = $1 LIMIT 1",
      [userId],
    );
    return normalizeThemePreference(rows[0]?.theme_preference);
  } catch {
    // The preference column may not be migrated yet; Auto is always safe.
    return "auto";
  }
}

export async function saveThemePreference(userId: string, value: unknown): Promise<ThemePreference> {
  const preference = normalizeThemePreference(value);
  await query("UPDATE users SET theme_preference = $2 WHERE id = $1", [userId, preference]);
  return preference;
}
