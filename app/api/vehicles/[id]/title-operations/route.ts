import { ApiError, apiHandler, readJson } from "@/lib/api";
import { canViewAllEarnings, canViewTitleCompensation, requireAccess } from "@/lib/access";
import { accessLocationScope } from "@/lib/location-filter";
import { isUuid, text } from "@/lib/validation";
import {
  acknowledgeTitleMovement,
  createTitleException,
  fileTitle,
  getTitleOperationsBundle,
  overrideDocumentRequirement,
  overrideNextAction,
  receiveTitle,
  recordTitleMovement,
  recordTitleReturn,
  resolveTitleException,
  resolveTitleLocation,
  updateSubmissionProof,
  updateTitleOperations,
  verifyTitleLocation,
} from "@/lib/title-operations";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:view", "You do not have permission to view title operations.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    const allowTitleComp = canViewTitleCompensation(access);
    const bundle = await getTitleOperationsBundle(id, accessLocationScope(access), {
      maskCompensation: !allowTitleComp || !canViewAllEarnings(access, "earnings"),
      ...(allowTitleComp ? { viewerId: user.id } : {}),
    });
    return Response.json(bundle);
  });
}

export async function PATCH(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:edit", "You do not have permission to update title operations.");
    const { id } = await params;
    const body = await readJson(request);
    const scope = accessLocationScope(access);
    await updateTitleOperations(id, user, body, scope);
    const allowTitleComp = canViewTitleCompensation(access);
    const bundle = await getTitleOperationsBundle(id, scope, {
      maskCompensation: !allowTitleComp || !canViewAllEarnings(access, "earnings"),
      ...(allowTitleComp ? { viewerId: user.id } : {}),
    });
    return Response.json({ ok: true, bundle });
  });
}

export async function POST(request: Request, { params }: Params) {
  return apiHandler(async () => {
    const { user, access } = await requireAccess("titles:edit", "You do not have permission to update title operations.");
    const { id } = await params;
    if (!isUuid(id)) throw new ApiError(404, "Vehicle not found.");
    const scope = accessLocationScope(access);
    const allowTitleComp = canViewTitleCompensation(access);
    const maskCompensation = !allowTitleComp || !canViewAllEarnings(access, "earnings");
    const loadBundle = () =>
      getTitleOperationsBundle(id, scope, { maskCompensation, ...(allowTitleComp ? { viewerId: user.id } : {}) });
    const body = await readJson(request);
    const action = text(body.action);
    if (action === "follow_up") {
      await updateTitleOperations(id, user, { ...body, log_follow_up: true }, scope);
      return Response.json({ ok: true, bundle: await loadBundle() });
    }
    if (action === "movement") {
      const movement = await recordTitleMovement(id, user, body, scope);
      return Response.json({ ok: true, movement, bundle: await loadBundle() }, { status: 201 });
    }
    if (action === "receive_title") {
      await receiveTitle(id, user, body, scope);
      return Response.json({ ok: true, bundle: await loadBundle() });
    }
    if (action === "record_title_return") {
      await recordTitleReturn(id, user, body, scope);
      return Response.json({ ok: true, bundle: await loadBundle() });
    }
    if (action === "file_title") {
      await fileTitle(id, user, body, scope);
      return Response.json({ ok: true, bundle: await loadBundle() });
    }
    if (action === "acknowledge_movement") {
      const movement = await acknowledgeTitleMovement(id, text(body.movement_id), user, body, scope);
      return Response.json({ ok: true, movement, bundle: await loadBundle() });
    }
    if (action === "verify_location") {
      await verifyTitleLocation(id, user, body, scope);
      return Response.json({ ok: true, bundle: await loadBundle() });
    }
    if (action === "resolve_location") {
      await resolveTitleLocation(id, user, body, scope);
      return Response.json({ ok: true, bundle: await loadBundle() });
    }
    if (action === "exception") {
      const exception = await createTitleException(id, user, body, scope);
      return Response.json({ ok: true, exception, bundle: await loadBundle() }, { status: 201 });
    }
    if (action === "resolve_exception") {
      const exception = await resolveTitleException(id, text(body.exception_id), user, body, scope);
      return Response.json({ ok: true, exception, bundle: await loadBundle() });
    }
    if (action === "override_document") {
      await overrideDocumentRequirement(id, user, body, scope);
      return Response.json({ ok: true, bundle: await loadBundle() });
    }
    if (action === "override_next_action") {
      const bundle = await overrideNextAction(id, user, body, scope);
      return Response.json({ ok: true, bundle: await loadBundle(), next_action: bundle.next_action });
    }
    if (action === "submission_proof") {
      await updateSubmissionProof(id, user, body, scope);
      return Response.json({ ok: true, bundle: await loadBundle() });
    }
    throw new ApiError(400, "Choose a valid title operation action.");
  });
}
