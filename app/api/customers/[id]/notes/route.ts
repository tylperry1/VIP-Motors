import { ApiError, apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  addCustomerNote,
  getCustomer,
  getCustomerNotes,
  validateCustomerNote,
} from "@/lib/customers";
import { isUuid } from "@/lib/validation";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    const notes = await getCustomerNotes(id);
    return Response.json({ notes });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
    const customer = await getCustomer(id);
    if (!customer) throw new ApiError(404, "Customer not found.");

    const body = await readJson(request);
    const result = validateCustomerNote(body);
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }

    const note = await addCustomerNote(id, result.values, user.id);
    return Response.json({ note }, { status: 201 });
  });
}
