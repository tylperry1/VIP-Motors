/*
 * Central email template catalogue and safe renderer.
 * Custom templates may change presentation only. Mandatory security language
 * is appended by the renderer and cannot be removed through template settings.
 */

export type EmailPreferenceKey =
  | "title_assignments"
  | "follow_up_reminders"
  | "deadline_reminders"
  | "weekly_earnings_summary"
  | "announcements";

export type EmailTemplateDefinition = {
  type: string;
  label: string;
  group: "Authentication" | "Title Operations" | "Employee Operations";
  critical: boolean;
  preference: EmailPreferenceKey | null;
  defaultSubject: string;
  defaultHeading: string;
  defaultBody: string;
  requiredVariables: string[];
  sampleVariables: Record<string, string>;
};

const AUTH_SECURITY_NOTICE =
  "Security notice: VIP Motors will never ask you for your password by email. If you did not expect this message, contact your VIP Motors administrator and do not use any link you do not trust.";

export const EMAIL_TEMPLATES: EmailTemplateDefinition[] = [
  {
    type: "password_reset", label: "Password Reset", group: "Authentication", critical: true, preference: null,
    defaultSubject: "Reset your VIP Motors password",
    defaultHeading: "Reset your password",
    defaultBody: "Hello {{name}},\n\nA password reset was requested for your VIP Motors account. Use the single-use link below. It expires in {{expires_in}}.\n\nThis link can be used once.",
    requiredVariables: ["name", "action_url", "expires_in"],
    sampleVariables: { name: "Sample Employee", action_url: "https://vipmotors.example.com/reset-password?token=PREVIEW", expires_in: "60 minutes" },
  },
  {
    type: "employee_invitation", label: "Employee Invitation", group: "Authentication", critical: true, preference: null,
    defaultSubject: "You are invited to VIP Motors",
    defaultHeading: "Welcome to VIP Motors",
    defaultBody: "Hello {{name}},\n\nAn account has been created for you. Use the single-use link below to set your own password. It expires in {{expires_in}}.",
    requiredVariables: ["name", "action_url", "expires_in"],
    sampleVariables: { name: "Sample Employee", action_url: "https://vipmotors.example.com/reset-password?token=PREVIEW", expires_in: "72 hours" },
  },
  {
    type: "account_activation", label: "Account Activation", group: "Authentication", critical: true, preference: null,
    defaultSubject: "Your VIP Motors account is active",
    defaultHeading: "Account activated",
    defaultBody: "Hello {{name}},\n\nYour VIP Motors account is active. You can sign in at {{action_url}}.",
    requiredVariables: ["name", "action_url"],
    sampleVariables: { name: "Sample Employee", action_url: "https://vipmotors.example.com/login" },
  },
  {
    type: "password_changed", label: "Password Changed", group: "Authentication", critical: true, preference: null,
    defaultSubject: "Your VIP Motors password was changed",
    defaultHeading: "Password changed",
    defaultBody: "Hello {{name}},\n\nThe password for your VIP Motors account was changed on {{changed_at}}. All previous sessions were signed out.\n\nIf you did not make this change, contact your VIP Motors administrator immediately.",
    requiredVariables: ["name", "changed_at"],
    sampleVariables: { name: "Sample Employee", changed_at: "January 1, 2026 at 9:00 AM" },
  },
  {
    type: "email_changed", label: "Email Address Changed", group: "Authentication", critical: true, preference: null,
    defaultSubject: "Your VIP Motors email address was changed",
    defaultHeading: "Email address changed",
    defaultBody: "Hello {{name}},\n\nThe email address on your VIP Motors account was changed to {{new_email}}. If you did not make this change, contact your administrator immediately.",
    requiredVariables: ["name", "new_email"],
    sampleVariables: { name: "Sample Employee", new_email: "sample@example.com" },
  },
  {
    type: "account_deactivated", label: "Account Deactivated", group: "Authentication", critical: true, preference: null,
    defaultSubject: "Your VIP Motors account was deactivated",
    defaultHeading: "Account deactivated",
    defaultBody: "Hello {{name}},\n\nYour VIP Motors account has been deactivated. Contact your administrator if you have questions.",
    requiredVariables: ["name"],
    sampleVariables: { name: "Sample Employee" },
  },
  {
    type: "security_alert", label: "Security Alert", group: "Authentication", critical: true, preference: null,
    defaultSubject: "VIP Motors security alert",
    defaultHeading: "Security alert",
    defaultBody: "Hello {{name}},\n\n{{message}}",
    requiredVariables: ["name", "message"],
    sampleVariables: { name: "Sample Employee", message: "A new sign-in to your account was recorded." },
  },
  {
    type: "title_assigned", label: "Title Assigned", group: "Title Operations", critical: false, preference: "title_assignments",
    defaultSubject: "Title assigned: {{vehicle}}",
    defaultHeading: "A title was assigned to you",
    defaultBody: "Hello {{name}},\n\n{{vehicle}} (VIN {{vin}}) is now assigned to you.\nCurrent status: {{status}}\nNext action: {{next_action}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "vehicle", "vin", "status", "next_action", "action_url"],
    sampleVariables: { name: "Sample Employee", vehicle: "2022 Honda Civic", vin: "••••1234", status: "Title Received", next_action: "Review documents", action_url: "https://vipmotors.example.com/vehicles" },
  },
  {
    type: "title_assignment_changed", label: "Title Reassigned", group: "Title Operations", critical: false, preference: "title_assignments",
    defaultSubject: "Title assignment changed: {{vehicle}}",
    defaultHeading: "Title assignment changed",
    defaultBody: "Hello {{name}},\n\n{{vehicle}} (VIN {{vin}}) has a new assigned employee: {{assigned_employee}}.\nCurrent status: {{status}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "vehicle", "vin", "assigned_employee", "status", "action_url"],
    sampleVariables: { name: "Sample Employee", vehicle: "2022 Honda Civic", vin: "••••1234", assigned_employee: "Sample Employee", status: "Title Received", action_url: "https://vipmotors.example.com/vehicles" },
  },
  {
    type: "follow_up_reminder", label: "Follow-up Reminder", group: "Title Operations", critical: false, preference: "follow_up_reminders",
    defaultSubject: "Follow-up due: {{vehicle}}",
    defaultHeading: "Follow-up reminder",
    defaultBody: "Hello {{name}},\n\nFollow up on {{vehicle}} (VIN {{vin}}).\nNext action: {{next_action}}\nFollow-up date: {{follow_up_date}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "vehicle", "vin", "next_action", "follow_up_date", "action_url"],
    sampleVariables: { name: "Sample Employee", vehicle: "2022 Honda Civic", vin: "••••1234", next_action: "Call lienholder", follow_up_date: "01/15/2026", action_url: "https://vipmotors.example.com/vehicles" },
  },
  {
    type: "bmv_rejection", label: "BMV Rejection", group: "Title Operations", critical: false, preference: "title_assignments",
    defaultSubject: "BMV rejection: {{vehicle}}",
    defaultHeading: "BMV submission rejected",
    defaultBody: "Hello {{name}},\n\nThe BMV rejected the submission for {{vehicle}} (VIN {{vin}}).\nReason: {{reason}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "vehicle", "vin", "reason", "action_url"],
    sampleVariables: { name: "Sample Employee", vehicle: "2022 Honda Civic", vin: "••••1234", reason: "Missing signature", action_url: "https://vipmotors.example.com/vehicles" },
  },
  {
    type: "bmv_submission_recorded", label: "BMV Submission Recorded", group: "Title Operations", critical: false, preference: "title_assignments",
    defaultSubject: "BMV submission recorded: {{vehicle}}",
    defaultHeading: "BMV submission recorded",
    defaultBody: "Hello {{name}},\n\nA BMV submission was recorded for {{vehicle}} (VIN {{vin}}).\nBMV location: {{bmv_location}}\nSubmission date: {{submission_date}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "vehicle", "vin", "bmv_location", "submission_date", "action_url"],
    sampleVariables: { name: "Sample Employee", vehicle: "2022 Honda Civic", vin: "••••1234", bmv_location: "Indiana BMV", submission_date: "01/15/2026", action_url: "https://vipmotors.example.com/vehicles" },
  },
  {
    type: "missing_document", label: "Missing Document", group: "Title Operations", critical: false, preference: "title_assignments",
    defaultSubject: "Missing document: {{vehicle}}",
    defaultHeading: "Document needed",
    defaultBody: "Hello {{name}},\n\nA document is needed for {{vehicle}} (VIN {{vin}}).\nDocument: {{document}}\nDetails: {{description}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "vehicle", "vin", "document", "description", "action_url"],
    sampleVariables: { name: "Sample Employee", vehicle: "2022 Honda Civic", vin: "••••1234", document: "Original title", description: "Customer has not provided the original title.", action_url: "https://vipmotors.example.com/vehicles" },
  },
  {
    type: "title_deadline_reminder", label: "Title Deadline Reminder", group: "Title Operations", critical: false, preference: "deadline_reminders",
    defaultSubject: "Customer title target due: {{vehicle}}",
    defaultHeading: "Customer title target reminder",
    defaultBody: "Hello {{name}},\n\n{{vehicle}} (VIN {{vin}}) has a customer title target of {{deadline_date}} ({{days_remaining}}).\nCurrent priority: {{priority}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "vehicle", "vin", "deadline_date", "days_remaining", "priority", "action_url"],
    sampleVariables: { name: "Sample Employee", vehicle: "2022 Honda Civic", vin: "••••1234", deadline_date: "01/20/2026", days_remaining: "3 days left", priority: "Due Soon", action_url: "https://vipmotors.example.com/title-deadlines" },
  },
  {
    type: "title_returned", label: "Title Returned", group: "Title Operations", critical: false, preference: "title_assignments",
    defaultSubject: "Title returned: {{vehicle}}",
    defaultHeading: "Title returned",
    defaultBody: "Hello {{name}},\n\n{{vehicle}} (VIN {{vin}}) was recorded as returned.\nStatus: {{status}}\nNext action: {{next_action}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "vehicle", "vin", "status", "next_action", "action_url"],
    sampleVariables: { name: "Sample Employee", vehicle: "2022 Honda Civic", vin: "••••1234", status: "Returned to Dealership", next_action: "File title", action_url: "https://vipmotors.example.com/vehicles" },
  },
  {
    type: "outstanding_exception", label: "Outstanding Exception", group: "Title Operations", critical: false, preference: "title_assignments",
    defaultSubject: "Open exception: {{vehicle}}",
    defaultHeading: "Outstanding title exception",
    defaultBody: "Hello {{name}},\n\nAn exception is open for {{vehicle}} (VIN {{vin}}).\nIssue: {{description}}\nPriority: {{priority}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "vehicle", "vin", "description", "priority", "action_url"],
    sampleVariables: { name: "Sample Employee", vehicle: "2022 Honda Civic", vin: "••••1234", description: "Missing original title", priority: "High", action_url: "https://vipmotors.example.com/vehicles" },
  },
  {
    type: "weekly_earnings_summary", label: "Weekly Earnings Summary", group: "Employee Operations", critical: false, preference: "weekly_earnings_summary",
    defaultSubject: "Weekly earnings summary: {{week_start}} – {{week_end}}",
    defaultHeading: "Your weekly earnings summary",
    defaultBody: "Hello {{name}},\n\nWeek: {{week_start}} – {{week_end}}\nExpected earnings: {{expected}}\nPayments received: {{received}}\nOutstanding balance: {{outstanding}}\n\nOpen Earnings & Pay: {{action_url}}",
    requiredVariables: ["name", "week_start", "week_end", "expected", "received", "outstanding", "action_url"],
    sampleVariables: { name: "Sample Employee", week_start: "01/05/2026", week_end: "01/11/2026", expected: "$125.00", received: "$100.00", outstanding: "$25.00", action_url: "https://vipmotors.example.com/earnings" },
  },
  {
    type: "payment_recorded", label: "Payment Recorded", group: "Employee Operations", critical: false, preference: "announcements",
    defaultSubject: "Payment recorded: {{amount}}",
    defaultHeading: "Payment recorded",
    defaultBody: "Hello {{name}},\n\nA payment of {{amount}} was recorded for you on {{payment_date}}.\nReference: {{reference}}\n\nOpen Earnings & Pay: {{action_url}}",
    requiredVariables: ["name", "amount", "payment_date", "reference", "action_url"],
    sampleVariables: { name: "Sample Employee", amount: "$100.00", payment_date: "01/15/2026", reference: "PAY-000001", action_url: "https://vipmotors.example.com/earnings" },
  },
  {
    type: "administrative_announcement", label: "Administrative Announcement", group: "Employee Operations", critical: false, preference: "announcements",
    defaultSubject: "{{title}}",
    defaultHeading: "{{title}}",
    defaultBody: "Hello {{name}},\n\n{{message}}\n\nOpen VIP Motors: {{action_url}}",
    requiredVariables: ["name", "title", "message", "action_url"],
    sampleVariables: { name: "Sample Employee", title: "Office schedule update", message: "Office opens at 9:00 AM tomorrow.", action_url: "https://vipmotors.example.com/dashboard" },
  },
  {
    type: "expense_review_required", label: "Expense Review Required", group: "Employee Operations", critical: false, preference: "announcements",
    defaultSubject: "Expense review needed: {{employee}} · {{amount}}",
    defaultHeading: "Expense ready for review",
    defaultBody: "Hello {{name}},\n\n{{employee}} submitted an expense for review.\nDescription: {{description}}\nAmount: {{amount}}\nDealership: {{dealership}}\nReceipt: {{receipt_status}}\n\nReview: {{action_url}}",
    requiredVariables: ["name", "employee", "description", "amount", "dealership", "receipt_status", "action_url"],
    sampleVariables: { name: "Sample Admin", employee: "Sample Employee", description: "Parts purchase", amount: "$125.00", dealership: "QA Motors", receipt_status: "1 receipt attached", action_url: "https://vipmotors.example.com/expenses" },
  },
  {
    type: "repossession_review_required", label: "Repossession Review Required", group: "Title Operations", critical: false, preference: "title_assignments",
    defaultSubject: "Repossession review requested: {{vehicle}}",
    defaultHeading: "Repossession review assigned to you",
    defaultBody: "Hello {{name}},\n\nA charge-off requires repossession review.\nCustomer: {{customer}}\nVehicle: {{vehicle}} (VIN {{vin}})\nCharge-off: {{charge_off}}\nAmount: {{amount}}\nDealership: {{dealership}}\nNext action: {{next_action}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "customer", "vehicle", "vin", "charge_off", "amount", "dealership", "next_action", "action_url"],
    sampleVariables: { name: "Sample Title Processor", customer: "Sample Customer", vehicle: "2021 Ford F-150", vin: "••••1234", charge_off: "CHG-000001", amount: "$4,200.00", dealership: "QA Motors", next_action: "Review the charge-off and wait for administrator approval.", action_url: "https://vipmotors.example.com/customers" },
  },
  {
    type: "repossession_approval_required", label: "Repossession Approval Required", group: "Title Operations", critical: false, preference: "title_assignments",
    defaultSubject: "Repossession approval needed: {{vehicle}}",
    defaultHeading: "Repossession approval requested",
    defaultBody: "Hello {{name}},\n\nA charge-off requests repossession approval.\nCustomer: {{customer}}\nVehicle: {{vehicle}} (VIN {{vin}})\nCharge-off: {{charge_off}}\nAmount: {{amount}}\nDealership: {{dealership}}\nAssigned reviewer: {{assigned_employee}}\n\nReview and approve: {{action_url}}",
    requiredVariables: ["name", "customer", "vehicle", "vin", "charge_off", "amount", "dealership", "assigned_employee", "action_url"],
    sampleVariables: { name: "Sample Admin", customer: "Sample Customer", vehicle: "2021 Ford F-150", vin: "••••1234", charge_off: "CHG-000001", amount: "$4,200.00", dealership: "QA Motors", assigned_employee: "Sample Title Processor", action_url: "https://vipmotors.example.com/customers" },
  },
  {
    type: "charge_off_status_updated", label: "Charge-off Status Updated", group: "Employee Operations", critical: false, preference: "announcements",
    defaultSubject: "Charge-off {{charge_off}} updated: {{status}}",
    defaultHeading: "Charge-off status updated",
    defaultBody: "Hello {{name}},\n\nCharge-off {{charge_off}} for {{customer}} ({{vehicle}}) is now: {{status}}.\nUpdate: {{update}}\nDealership: {{dealership}}\n\nOpen: {{action_url}}",
    requiredVariables: ["name", "charge_off", "customer", "vehicle", "status", "update", "dealership", "action_url"],
    sampleVariables: { name: "Sample Office", charge_off: "CHG-000001", customer: "Sample Customer", vehicle: "2021 Ford F-150", status: "Repossession Approved", update: "Administrator approved repossession review.", dealership: "QA Motors", action_url: "https://vipmotors.example.com/customers" },
  },
  {
    type: "provider_test_email", label: "Provider Test Email", group: "Employee Operations", critical: false, preference: null,
    defaultSubject: "VIP Motors email configuration test",
    defaultHeading: "Email configuration test",
    defaultBody: "Hello {{name}},\n\nThis is a test message from VIP Motors. The email provider accepted this request on {{tested_at}}.\n\nIf you received this message, the Brevo connection and sender configuration are working.\n\nRequested by: {{requested_by}}\n\nOpen VIP Motors: {{action_url}}",
    requiredVariables: ["name", "tested_at", "requested_by", "action_url"],
    sampleVariables: { name: "Email test recipient", tested_at: "January 1, 2026 at 9:00 AM", requested_by: "Master Admin", action_url: "https://vipmotors.example.com/dashboard" },
  },
];

const TEMPLATE_MAP = new Map(EMAIL_TEMPLATES.map((template) => [template.type, template]));

export type EmailTemplateOverride = {
  email_type: string;
  subject: string | null;
  heading: string | null;
  body: string | null;
  logo_url: string | null;
  footer_text: string | null;
  reply_to: string | null;
  support_contact: string | null;
  version: number;
  updated_by_name?: string | null;
  updated_at?: string;
};

export function emailTemplateDefinition(type: string): EmailTemplateDefinition | undefined {
  return TEMPLATE_MAP.get(type);
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function interpolate(raw: string, variables: Record<string, unknown>): string {
  return raw.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    const value = variables[key];
    return value === undefined || value === null ? "" : String(value);
  });
}

function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
  } catch {
    // Ignore invalid URL.
  }
  return null;
}

function textToHtmlParagraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p style="margin:0 0 14px;line-height:1.6;color:#1e293b;">${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export type RenderEmailResult = { subject: string; html: string; text: string; templateVersion: number };

export function renderEmailTemplate(
  type: string,
  variables: Record<string, unknown>,
  override?: EmailTemplateOverride | null,
): RenderEmailResult {
  const def = TEMPLATE_MAP.get(type);
  if (!def) throw new Error(`Unknown email template type: ${type}`);
  const subjectTemplate = override?.subject?.trim() || def.defaultSubject;
  const headingTemplate = override?.heading?.trim() || def.defaultHeading;
  const bodyTemplate = override?.body?.trim() || def.defaultBody;
  const footer = override?.footer_text?.trim() || "VIP Motors · Title Management · Internal use only";
  const support = override?.support_contact?.trim() || "";
  const logoUrl = safeHttpUrl(override?.logo_url);
  const replyTo = override?.reply_to?.trim() || null;

  const subject = interpolate(subjectTemplate, variables).replace(/[\r\n]+/g, " ").trim();
  const heading = interpolate(headingTemplate, variables).trim();
  const bodyText = interpolate(bodyTemplate, variables);
  const mandatory = def.critical ? `\n\n${AUTH_SECURITY_NOTICE}` : "";
  const fullText = `${bodyText}${mandatory}\n\n${footer}${support ? `\nSupport: ${support}` : ""}`;
  const logo = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" alt="VIP Motors" height="36" style="height:36px;max-width:180px;display:block;margin-bottom:16px;">`
    : `<p style="margin:0 0 16px;font-size:13px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#b28f45;">VIP MOTORS</p>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f3ee;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:600px;margin:0 auto;padding:24px 12px;">
    <div style="background:#ffffff;border:1px solid #e2dfd6;border-radius:12px;overflow:hidden;">
      <div style="padding:22px 24px 8px;">${logo}<h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:#0f172a;">${escapeHtml(heading)}</h1></div>
      <div style="padding:0 24px 8px;font-size:15px;">${textToHtmlParagraphs(bodyText)}</div>
      ${def.critical ? `<div style="margin:0 24px 18px;padding:12px 14px;border-radius:8px;background:#f8f6f1;border:1px solid #e2dfd6;font-size:12px;line-height:1.5;color:#475569;">${escapeHtml(AUTH_SECURITY_NOTICE)}</div>` : ""}
      <div style="padding:16px 24px;background:#0f172a;color:#cbd5e1;font-size:12px;line-height:1.5;">
        <p style="margin:0;">${escapeHtml(footer)}</p>
        ${support ? `<p style="margin:4px 0 0;">Support: ${escapeHtml(support)}</p>` : ""}
      </div>
    </div>
  </div>
</body></html>`;

  return { subject, html, text: `${heading}\n\n${fullText}`, templateVersion: Math.max(1, Number(override?.version ?? 1)) };
}
