/** All customer documents live under this prefix inside the private store. */
export const DOCUMENT_PREFIX = "vip-motors/documents";

export function vehicleDocumentPrefix(vehicleId: string): string {
  return `${DOCUMENT_PREFIX}/${vehicleId}/`;
}

export function isVehicleDocumentPath(vehicleId: string, pathname: string): boolean {
  return pathname.startsWith(vehicleDocumentPrefix(vehicleId)) && !pathname.includes("..");
}

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "document";
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "");
  return (cleaned || "document").slice(0, 120);
}

export function displayFilename(name: string): string {
  const trimmed = name.split(/[\\/]/).pop() ?? name;
  return trimmed.slice(0, 200) || "document";
}
