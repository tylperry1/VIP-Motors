import { del, get, head, put } from "@vercel/blob";

const TOKEN = process.env.BLOB_READ_WRITE_TOKEN;

function tokenOption() {
  if (!TOKEN) throw new Error("BLOB_READ_WRITE_TOKEN is not configured.");
  return { token: TOKEN };
}

function isMissingBlob(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: number; code?: string };
  return candidate.status === 404 || candidate.code === "not_found";
}

export async function deleteStoredDocument(pathname: string): Promise<void> {
  try {
    await del(pathname, tokenOption());
  } catch (error) {
    // Retrying a multi-file delete must not fail on files removed before the
    // first attempt stopped.
    if (isMissingBlob(error)) return;
    throw error;
  }
}

export async function deleteStoredDocuments(pathnames: string[]): Promise<string[]> {
  const failed: string[] = [];
  for (const pathname of pathnames) {
    try {
      await deleteStoredDocument(pathname);
    } catch {
      failed.push(pathname);
    }
  }
  return failed;
}

export async function statStoredDocument(pathname: string) {
  return head(pathname, tokenOption());
}

export async function readStoredDocument(pathname: string) {
  return get(pathname, { access: "private", useCache: false, ...tokenOption() });
}

/** Stores a private object. Returns the stored pathname. */
export async function putStoredDocument(
  pathname: string,
  body: Blob | ArrayBuffer | Buffer,
  contentType: string,
): Promise<{ pathname: string }> {
  const blob = await put(pathname, body as Parameters<typeof put>[1], {
    access: "private",
    contentType,
    addRandomSuffix: true,
    token: TOKEN,
  });
  if (!TOKEN) throw new Error("BLOB_READ_WRITE_TOKEN is not configured.");
  return { pathname: blob.pathname };
}

export { sanitizeFilename } from "./document-paths";
