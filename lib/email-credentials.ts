import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Authenticated encryption for email provider credentials.
 *
 * The AES-256-GCM key is derived with HKDF from a server-side secret. Prefer
 * EMAIL_CREDENTIALS_KEY when a dedicated key is configured; otherwise derive a
 * separate key from the existing AUTH_SECRET. The key is never stored in the
 * database and never sent to the browser.
 */

const KEY_INFO = "email-provider-credentials-v1";
const KEY_SALT = "vip-motors";
const AAD = Buffer.from("vip-motors:email-provider:brevo:v1", "utf8");

function encryptionKey(): Buffer {
  const dedicated = (process.env.EMAIL_CREDENTIALS_KEY ?? "").trim();
  const source = dedicated || (process.env.AUTH_SECRET ?? "").trim();
  if (source.length < 32) {
    throw new Error("A server-side credential encryption secret of at least 32 characters is required.");
  }
  return Buffer.from(hkdfSync("sha256", Buffer.from(source, "utf8"), Buffer.from(KEY_SALT, "utf8"), Buffer.from(KEY_INFO, "utf8"), 32));
}

export function credentialsEncryptionAvailable(): boolean {
  try {
    encryptionKey();
    return true;
  } catch {
    return false;
  }
}

export function encryptProviderCredential(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(AAD);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), encrypted.toString("base64url")].join(".");
}

export function decryptProviderCredential(payload: string): string {
  const [version, ivPart, tagPart, dataPart] = payload.split(".");
  if (version !== "v1" || !ivPart || !tagPart || !dataPart) {
    throw new Error("Unsupported credential format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivPart, "base64url"));
  decipher.setAAD(AAD);
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]).toString("utf8");
}

export function maskProviderCredential(secret: string): string {
  const suffix = secret.length >= 4 ? secret.slice(-4) : "";
  return `${"•".repeat(12)}${suffix}`;
}
