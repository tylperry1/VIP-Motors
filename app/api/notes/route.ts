import { apiHandler, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { addRecordNote, validateRecordNote } from "@/lib/record-notes";

export async function POST(request: Request) {
  return apiHandler(async () => {
    const user = await requireUser();
    const body = await readJson(request);
    const result = validateRecordNote(body);
    if (!result.ok) {
      return Response.json(
        { error: "Please correct the highlighted fields.", fields: result.errors },
        { status: 400 },
      );
    }

    const note = await addRecordNote(
      result.values.record_type,
      result.values.record_id,
      result.values.body,
      user.id,
    );
    return Response.json({ note }, { status: 201 });
  });
}
