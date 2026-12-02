import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { del, get, put } from "@vercel/blob";
import { sanitizeFilename } from "./document-paths";

/** Every dealership form, procedure and checklist file lives under this prefix. */
export const RESOURCE_PREFIX = "vip-motors/resources";

const LOCAL_DIR = process.env.RESOURCE_LOCAL_DIR ?? path.join(process.cwd(), ".resource-store");

export function hasBlobStorage(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

export function resourceStoragePath(resourceId: string, filename: string): string {
  return `${RESOURCE_PREFIX}/${resourceId}/${sanitizeFilename(filename)}`;
}

/** New uploads get their own folder so a replacement never overwrites the previous file. */
export function newResourceUploadPath(filename: string): string {
  return `${RESOURCE_PREFIX}/${randomUUID()}/${sanitizeFilename(filename)}`;
}

export function isResourcePath(pathname: string): boolean {
  return pathname.startsWith(`${RESOURCE_PREFIX}/`) && !pathname.includes("..");
}

function localFile(pathname: string): string {
  const resolved = path.resolve(LOCAL_DIR, pathname);
  const root = path.resolve(LOCAL_DIR);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error("Invalid resource path.");
  }
  return resolved;
}

function blobToken(): string {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error("BLOB_READ_WRITE_TOKEN is not configured.");
  return token;
}

export async function saveResourceObject(
  pathname: string,
  data: Buffer | Uint8Array,
  contentType: string,
): Promise<{ size: number }> {
  if (!isResourcePath(pathname)) throw new Error("Invalid resource path.");
  if (hasBlobStorage()) {
    const bytes = Buffer.from(data);
    await put(pathname, bytes, {
      access: "private",
      token: blobToken(),
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return { size: bytes.byteLength };
  }

  // Local development has no Blob token; keep files on disk so previews and
  // downloads are exercised for real instead of returning placeholders.
  const target = localFile(pathname);
  await mkdir(path.dirname(target), { recursive: true });
  const bytes = Buffer.from(data);
  await writeFile(target, bytes);
  return { size: bytes.byteLength };
}

export type StoredObject = {
  stream: ReadableStream<Uint8Array>;
  size: number;
  contentType: string | null;
};

export async function openResourceObject(pathname: string): Promise<StoredObject | null> {
  if (!isResourcePath(pathname)) return null;

  if (hasBlobStorage()) {
    const blob = await get(pathname, { access: "private", useCache: false, token: blobToken() }).catch(
      () => null,
    );
    if (!blob || blob.statusCode !== 200) return null;
    return {
      stream: blob.stream,
      size: blob.blob.size,
      contentType: blob.blob.contentType ?? null,
    };
  }

  const target = localFile(pathname);
  const info = await stat(target).catch(() => null);
  if (!info || !info.isFile()) return null;
  const bytes = await readFile(target);
  return {
    stream: new Blob([new Uint8Array(bytes)]).stream(),
    size: info.size,
    contentType: null,
  };
}

export async function deleteResourceObject(pathname: string): Promise<void> {
  if (!isResourcePath(pathname)) return;
  if (hasBlobStorage()) {
    await del(pathname, { token: blobToken() }).catch(() => undefined);
    return;
  }
  await rm(localFile(pathname), { force: true }).catch(() => undefined);
}
