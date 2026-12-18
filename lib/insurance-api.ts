import { query } from "./db";
import { HEALTH_SERVICES } from "./system-health";

/** Shared insurance lookup helpers kept separate to keep route modules small. */
export async function listCustodyAndStages() {
  const [stages, stateRules, employees] = await Promise.all([
    query<{ key: string; label: string; active: boolean; sort_order: number; insurance_stage: boolean }>(
      "SELECT key, label, active, sort_order, insurance_stage FROM title_workflow_stages ORDER BY sort_order ASC, label ASC",
    ),
    query<{ state_code: string; state_name: string; brand_required: boolean; document_checklist: string[]; notes: string | null; active: boolean }>(
      "SELECT state_code, state_name, brand_required, document_checklist, notes, active FROM title_state_brand_rules ORDER BY state_code",
    ),
    query<{ id: string; name: string }>("SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name) ASC LIMIT 500"),
  ]);
  return { stages, stateRules, employees };
}

export function healthServiceKeys() {
  return HEALTH_SERVICES.map((item) => item.key);
}
