import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { del, get, head, put } from "@vercel/blob";

function tokenValue(): string | undefined {
  return process.env.BLOB_READ_WRITE_TOKEN;
}

function tokenOption() {
  const token = tokenValue();
  if (!token) throw new Error("BLOB_READ_WRITE_TOKEN is not configured.");
  return { token };
}

function localRoot(): string | null {
  const dir = process.env.LOCAL_FILE_STORAGE_DIR?.trim();
  if (!dir) return null;
  return path.resolve(dir);
}

function localPath(root: string, pathname: string): string {
  const resolved = path.resolve(root, pathname.replace(/^\/+/, ""));
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error("Invalid storage path.");
  }
  return resolved;
}

function isMissingBlob(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: number; code?: string };
  return candidate.status === 404 || candidate.code === "not_found";
}

export async function deleteStoredDocument(pathname: string): Promise<void> {
  if (!tokenValue() && localRoot()) {
    const file = localPath(localRoot() as string, pathname);
    try {
      await fs.unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    return;
  }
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
  if (!tokenValue() && localRoot()) {
    const file = localPath(localRoot() as string, pathname);
    const stat = await fs.stat(file);
    return { pathname, size: stat.size, uploadedAt: stat.mtime };
  }
  return head(pathname, tokenOption());
}

type StoredFileResponse = {
  statusCode: number;
  stream: ReadableStream<Uint8Array>;
  blob: { size: number };
};

export async function readStoredDocument(pathname: string): Promise<StoredFileResponse> {
  if (!tokenValue() && localRoot()) {
    const file = localPath(localRoot() as string, pathname);
    const stat = await fs.stat(file);
    const nodeStream = Readable.toWeb(Readable.from(await fs.readFile(file))) as ReadableStream<Uint8Array>;
    return { statusCode: 200, stream: nodeStream, blob: { size: stat.size } };
  }
  const blob = await get(pathname, { access: "private", useCache: false, ...tokenOption() });
  return blob as unknown as StoredFileResponse;
}

/** Stores a private object. Returns the stored pathname. */
export async function putStoredDocument(
  pathname: string,
  body: Blob | ArrayBuffer | Buffer,
  contentType: string,
): Promise<{ pathname: string }> {
  if (!tokenValue() && localRoot()) {
    const root = localRoot() as string;
    const parsed = path.parse(pathname);
    const uniquePath = path.posix.join(
      path.posix.dirname(pathname),
      `${parsed.name}-${randomUUID().slice(0, 8)}${parsed.ext}`,
    );
    const file = localPath(root, uniquePath);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body as ArrayBuffer);
    await fs.writeFile(file, buffer);
    return { pathname: uniquePath };
  }
  const token = tokenValue();
  if (!token) throw new Error("BLOB_READ_WRITE_TOKEN is not configured.");
  const blob = await put(pathname, body as Parameters<typeof put>[1], {
    access: "private",
    contentType,
    addRandomSuffix: true,
    token,
  });
  return { pathname: blob.pathname };
}

export { sanitizeFilename } from "./document-paths";
