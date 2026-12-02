import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { ApiError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ALLOWED_DOCUMENT_TYPES, DOCUMENT_CATEGORY_VALUES, MAX_DOCUMENT_BYTES } from "@/lib/constants";
import { isDocumentPath, type DocumentOwnerType } from "@/lib/document-paths";
import { getVehicle } from "@/lib/vehicles";
import { getExpense } from "@/lib/expenses";
import { getSubmission } from "@/lib/titles-out";
import { isUuid, validateCategory } from "@/lib/validation";

function resolveOwnerType(value: unknown): DocumentOwnerType {
  if (value === "expense" || value === "submission") return value;
  return "vehicle";
}

/**
 * Issues short-lived client tokens so browsers can upload straight to the
 * private Blob store. Files never pass through a public URL, and metadata is
 * written later by the authenticated confirm endpoint.
 */
export async function POST(request: Request): Promise<Response> {
  const body = (await request.json()) as HandleUploadBody;

  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const user = await requireUser();

        let payload: {
          ownerType?: string;
          ownerId?: string;
          vehicleId?: string;
          expenseId?: string;
          submissionId?: string;
          category?: string;
        };
        try {
          payload = JSON.parse(clientPayload ?? "{}");
        } catch {
          throw new ApiError(400, "Invalid upload request.");
        }

        const type = resolveOwnerType(payload.ownerType);
        const ownerId =
          type === "expense"
            ? payload.ownerId ?? payload.expenseId ?? ""
            : type === "submission"
              ? payload.ownerId ?? payload.submissionId ?? ""
              : payload.ownerId ?? payload.vehicleId ?? "";

        if (!isUuid(ownerId)) {
          throw new ApiError(400, "Select a record before uploading.");
        }

        if (type === "vehicle") {
          const vehicle = await getVehicle(ownerId);
          if (!vehicle) throw new ApiError(404, "Vehicle not found.");
        } else if (type === "expense") {
          const expense = await getExpense(ownerId);
          if (!expense) throw new ApiError(404, "Expense not found.");
        } else {
          const submission = await getSubmission(ownerId);
          if (!submission) throw new ApiError(404, "Title submission not found.");
        }

        if (!isDocumentPath(type, ownerId, pathname)) {
          throw new ApiError(400, "Invalid upload destination.");
        }

        const category = validateCategory(payload.category, DOCUMENT_CATEGORY_VALUES);
        if (!category) throw new ApiError(400, "Select a document category.");

        return {
          allowedContentTypes: [...ALLOWED_DOCUMENT_TYPES],
          maximumSizeInBytes: MAX_DOCUMENT_BYTES,
          access: "private",
          addRandomSuffix: true,
          tokenPayload: JSON.stringify({ ownerType: type, ownerId, category, userId: user.id }),
        };
      },
      // Metadata is recorded by /api/documents/confirm under the user's session.
      onUploadCompleted: async () => {},
    });

    return Response.json(jsonResponse);
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error("[documents] upload token error", error);
    return Response.json({ error: "Upload could not be authorized." }, { status: 400 });
  }
}
