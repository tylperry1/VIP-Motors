import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createTitleTransaction, listTitleTransactions } from "@/lib/titles";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    await requireUser();
    const { id } = await params;
    const transactions = await listTitleTransactions(id);
    return Response.json({ transactions });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const user = await requireUser();
    const { id } = await params;
    const body = await readJson(request);
    const transaction = await createTitleTransaction(id, body, user.id);
    return Response.json({ transaction }, { status: 201 });
  });
}
