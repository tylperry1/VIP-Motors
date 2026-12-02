import { del, get, head } from "@vercel/blob";

const TOKEN = process.env.BLOB_READ_WRITE_TOKEN;

function tokenOption() {
  if (!TOKEN) throw new Error("BLOB_READ_WRITE_TOKEN is not configured.");
  return { token: TOKEN };
}

export async function deleteStoredDocument(pathname: string): Promise<void> {
  await del(pathname, tokenOption());
}

export async function statStoredDocument(pathname: string) {
  return head(pathname, tokenOption());
}

export async function readStoredDocument(pathname: string) {
  return get(pathname, { access: "private", useCache: false, ...tokenOption() });
}

export { DOCUMENT_PREFIX, vehicleDocumentPrefix, isVehicleDocumentPath, sanitizeFilename } from "./document-paths";
