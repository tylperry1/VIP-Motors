import { apiHandler } from "@/lib/api";
import { requireAccess } from "@/lib/access";
import { assertAttachmentParentAccess, listVehicleDocumentLibrary } from "@/lib/attachments";
import { categoryLabelOf, matchesDocumentFilter, type DocumentFilterKey } from "@/lib/document-categories";
import { isUuid } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const FILTER_KEYS: DocumentFilterKey[] = [
  "all",
  "original_title",
  "bmv_forms",
  "title_applications",
  "reassignment_forms",
  "receipts",
  "supporting_documents",
  "customer_documents",
  "transaction_documents",
  "deal_jackets",
  "other",
];

export async function GET(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { access } = await requireAccess("documents:view");
    const { id } = await params;
    if (!isUuid(id)) return Response.json({ documents: [], current_original_title: null, original_title_history: [], latest_document: null, total_current: 0, attention: [] });
    await assertAttachmentParentAccess("vehicle", id, access);
    const library = await listVehicleDocumentLibrary(id);
    const url = new URL(request.url);
    const filterParam = (url.searchParams.get("filter") ?? "all") as DocumentFilterKey;
    const filter = FILTER_KEYS.includes(filterParam) ? filterParam : "all";
    const search = (url.searchParams.get("search") ?? "").trim().toLowerCase();
    const sort = url.searchParams.get("sort") ?? "newest";
    let documents = library.documents.filter((doc) => matchesDocumentFilter(doc, filter));
    if (search) {
      documents = documents.filter((doc) => {
        const txIds = [doc.entity_type === "title_transaction" ? doc.entity_id : "", ...doc.linked_transactions.map((link) => link.title_transaction_id)].join(" ");
        return [doc.original_filename, categoryLabelOf(doc), doc.uploaded_by_name ?? "", doc.created_at, txIds]
          .join(" ")
          .toLowerCase()
          .includes(search);
      });
    }
    documents = [...documents].sort((a, b) => {
      if (sort === "oldest") return Date.parse(a.created_at) - Date.parse(b.created_at);
      if (sort === "name") return a.original_filename.localeCompare(b.original_filename);
      if (sort === "category") return categoryLabelOf(a).localeCompare(categoryLabelOf(b)) || Date.parse(b.created_at) - Date.parse(a.created_at);
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
    return Response.json({ ...library, documents, applied_filter: filter });
  }, { request, module: "documents" });
}
