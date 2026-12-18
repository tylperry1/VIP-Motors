/**
 * VIP Motors centralized email template registry.
 * Every application email uses one of these templates through lib/email/service.
 */

export type EmailCategory =
  | "account_security"
  | "title_operations"
  | "employee_communications"
  | "system_administration";

export type EmailField = "subject" | "heading" | "intro" | "action_label" | "security_note";

export type EmailDetail = { label: string; value: string };

export type EmailTemplateDefinition = {
  key: string;
  name: string;
  category: EmailCategory;
  description: string;
  subject: string;
  heading: string;
  intro: string;
  actionLabel: string;
  securityNote: string;
  /** Placeholders allowed in editable wording. Invalid placeholders are rejected. */
  placeholders: string[];
  /** Fields administrators cannot edit because they carry required instructions or actions. */
  lockedFields: EmailField[];
  sampleValues: Record<string, string>;
  sampleDetails: EmailDetail[];
};

export const EMAIL_CATEGORIES: Array<{ key: EmailCategory; label: string; description: string }> = [
  {
    key: "account_security",
    label: "Account & Security",
    description: "Employee account lifecycle and security notices.",
  },
  {
    key: "title_operations",
    label: "Title Operations",
    description: "Title assignments, BMV activity, deadlines and exceptions.",
  },
  {
    key: "employee_communications",
    label: "Employee Communications",
    description: "Payroll summaries, payment notices and administrative announcements.",
  },
  {
    key: "system_administration",
    label: "System Administration",
    description: "Internal health, failure and recovery alerts for administrators.",
  },
];

const COMMON = ["recipient_name", "action_url"];

function template(
  value: Omit<EmailTemplateDefinition, "lockedFields"> & { lockedFields?: EmailField[] },
): EmailTemplateDefinition {
  const securityLocked = value.securityNote.trim().length > 0;
  const actionLocked = ["employee_invitation", "password_reset"].includes(value.key);
  const locked = new Set<EmailField>(value.lockedFields ?? []);
  if (securityLocked) locked.add("security_note");
  if (actionLocked) locked.add("action_label");
  return { ...value, lockedFields: Array.from(locked) };
}

export const EMAIL_TEMPLATES: EmailTemplateDefinition[] = [
  /* ---------------------------------------------------------- Account & security */
  template({
    key: "employee_invitation",
    name: "Employee Invitation",
    category: "account_security",
    description: "Sent when a new employee account is created or an invitation is resent.",
    subject: "Your VIP Motors employee account is ready",
    heading: "Welcome to VIP Motors",
    intro:
      "An employee account has been created for you at VIP Motors. Use the button below to accept your invitation and create your password.",
    actionLabel: "Accept Invitation",
    securityNote:
      "This invitation expires on {{expires_at}} and can be used once. If you need assistance, contact your dealership administrator.",
    placeholders: [...COMMON, "expires_at"],
    sampleValues: { recipient_name: "Tommy Sheikh", expires_at: "Monday, December 21, 2026 at 4:30 PM UTC" },
    sampleDetails: [],
  }),
  template({
    key: "password_reset",
    name: "Password Reset",
    category: "account_security",
    description: "Sent when a password reset link is generated for an employee account.",
    subject: "Reset your VIP Motors password",
    heading: "Password Reset Request",
    intro:
      "We received a request to reset the password for your VIP Motors account. Use the button below to choose a new password.",
    actionLabel: "Reset Password",
    securityNote:
      "This link expires on {{expires_at}} and can be used once. If you did not request a password reset, you can ignore this email and your password will not change. For assistance, contact your dealership administrator.",
    placeholders: [...COMMON, "expires_at"],
    sampleValues: { recipient_name: "Tommy Sheikh", expires_at: "Today at 5:30 PM UTC" },
    sampleDetails: [],
  }),
  template({
    key: "account_activated",
    name: "Account Activated",
    category: "account_security",
    description: "Sent when an employee accepts an invitation or an administrator reactivates the account.",
    subject: "Your VIP Motors account is active",
    heading: "Account Activated",
    intro:
      "Your VIP Motors employee account is active. You can now sign in to access the internal management system.",
    actionLabel: "Sign In",
    securityNote:
      "If you did not expect this change, contact your dealership administrator immediately.",
    placeholders: [...COMMON, "activated_at"],
    sampleValues: { recipient_name: "Tommy Sheikh", activated_at: "December 18, 2026 at 10:15 AM UTC" },
    sampleDetails: [{ label: "Activation date", value: "December 18, 2026 at 10:15 AM UTC" }],
  }),
  template({
    key: "password_changed",
    name: "Password Changed",
    category: "account_security",
    description: "Sent after an employee sets or resets their password.",
    subject: "Your VIP Motors password was changed",
    heading: "Password Changed",
    intro: "The password for your VIP Motors account was changed successfully on {{changed_at}}.",
    actionLabel: "Sign In",
    securityNote:
      "If you did not make this change, contact your dealership administrator immediately. Your previous sessions have been signed out.",
    placeholders: [...COMMON, "changed_at"],
    sampleValues: { recipient_name: "Tommy Sheikh", changed_at: "December 18, 2026 at 10:15 AM UTC" },
    sampleDetails: [],
  }),
  template({
    key: "email_address_changed",
    name: "Email Address Changed",
    category: "account_security",
    description: "Sent when the email address on an employee account is changed.",
    subject: "Your VIP Motors email address was changed",
    heading: "Email Address Changed",
    intro:
      "The email address for your VIP Motors account was changed from {{previous_email}} to {{new_email}} on {{changed_at}}.",
    actionLabel: "Sign In",
    securityNote:
      "If you did not request this change, contact your dealership administrator immediately.",
    placeholders: [...COMMON, "previous_email", "new_email", "changed_at"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      previous_email: "old.address@example.com",
      new_email: "new.address@example.com",
      changed_at: "December 18, 2026 at 10:15 AM UTC",
    },
    sampleDetails: [],
  }),
  template({
    key: "account_deactivated",
    name: "Account Deactivated",
    category: "account_security",
    description: "Sent when an employee account is deactivated.",
    subject: "Your VIP Motors account has been deactivated",
    heading: "Account Deactivated",
    intro:
      "Your VIP Motors employee account was deactivated on {{deactivated_at}}. You cannot sign in while the account is inactive.",
    actionLabel: "",
    securityNote:
      "If you believe this was done in error or you need access restored, contact your dealership administrator. Existing sessions have been ended.",
    placeholders: ["recipient_name", "deactivated_at"],
    sampleValues: { recipient_name: "Tommy Sheikh", deactivated_at: "December 18, 2026 at 10:15 AM UTC" },
    sampleDetails: [{ label: "Deactivation date", value: "December 18, 2026 at 10:15 AM UTC" }],
  }),
  template({
    key: "security_alert",
    name: "Security Alert",
    category: "account_security",
    description: "Sent for notable account security events that need the employee's attention.",
    subject: "VIP Motors security alert for your account",
    heading: "Security Alert",
    intro: "A security event was recorded for your VIP Motors account: {{alert_summary}}.",
    actionLabel: "Review Account",
    securityNote:
      "This event was detected on {{detected_at}}. If you do not recognize this activity, contact your dealership administrator immediately.",
    placeholders: [...COMMON, "alert_summary", "detected_at"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      alert_summary: "two-factor authentication settings were updated",
      detected_at: "December 18, 2026 at 10:15 AM UTC",
    },
    sampleDetails: [{ label: "Detected", value: "December 18, 2026 at 10:15 AM UTC" }],
  }),

  /* ---------------------------------------------------------- Title operations */
  template({
    key: "title_assignment",
    name: "New Title Assignment",
    category: "title_operations",
    description: "Sent when a title transaction is assigned to an employee.",
    subject: "New title assignment: {{year}} {{make}} {{model}}",
    heading: "New Title Assignment",
    intro: "A title transaction has been assigned to you. Review the vehicle details and complete the next required action.",
    actionLabel: "Open Title Transaction",
    securityNote:
      "This notification contains internal dealership information. Open the transaction in the VIP Motors system to review documents and record updates.",
    placeholders: [...COMMON, "year", "make", "model", "vin", "assigned_employee_name", "assigned_by_name", "assigned_at", "next_action"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      year: "2024",
      make: "Toyota",
      model: "Camry",
      vin: "4T1B11HK5RU000000",
      assigned_employee_name: "Tommy Sheikh",
      assigned_by_name: "Jordan Lee",
      assigned_at: "December 18, 2026 at 10:15 AM UTC",
      next_action: "Verify the title documents and prepare the BMV submission.",
    },
    sampleDetails: [
      { label: "Vehicle", value: "2024 Toyota Camry" },
      { label: "VIN", value: "4T1B11HK5RU000000" },
      { label: "Assigned employee", value: "Tommy Sheikh" },
      { label: "Assigned by", value: "Jordan Lee" },
      { label: "Assignment date", value: "December 18, 2026 at 10:15 AM UTC" },
      { label: "Next required action", value: "Verify the title documents and prepare the BMV submission." },
    ],
  }),
  template({
    key: "title_reassignment",
    name: "Title Reassignment",
    category: "title_operations",
    description: "Sent when a title transaction is reassigned to a different employee.",
    subject: "Title reassignment: {{year}} {{make}} {{model}}",
    heading: "Title Reassignment",
    intro: "A title transaction has been reassigned to you. Review the details and continue the next required action.",
    actionLabel: "Open Title Transaction",
    securityNote:
      "This notification contains internal dealership information. Open the transaction in the VIP Motors system to review documents and record updates.",
    placeholders: [
      ...COMMON, "year", "make", "model", "vin", "assigned_employee_name",
      "previous_assignee_name", "assigned_by_name", "assigned_at", "next_action",
    ],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      year: "2024",
      make: "Toyota",
      model: "Camry",
      vin: "4T1B11HK5RU000000",
      assigned_employee_name: "Tommy Sheikh",
      previous_assignee_name: "Alex Morgan",
      assigned_by_name: "Jordan Lee",
      assigned_at: "December 18, 2026 at 10:15 AM UTC",
      next_action: "Review the prior notes and contact the BMV location.",
    },
    sampleDetails: [
      { label: "Vehicle", value: "2024 Toyota Camry" },
      { label: "VIN", value: "4T1B11HK5RU000000" },
      { label: "New assigned employee", value: "Tommy Sheikh" },
      { label: "Previous assigned employee", value: "Alex Morgan" },
      { label: "Reassigned by", value: "Jordan Lee" },
      { label: "Reassignment date", value: "December 18, 2026 at 10:15 AM UTC" },
      { label: "Next required action", value: "Review the prior notes and contact the BMV location." },
    ],
  }),
  template({
    key: "bmv_submission_recorded",
    name: "BMV Submission Recorded",
    category: "title_operations",
    description: "Sent when a BMV title submission is recorded.",
    subject: "BMV submission recorded: {{year}} {{make}} {{model}}",
    heading: "BMV Submission Recorded",
    intro: "A BMV submission has been recorded for the title transaction below.",
    actionLabel: "Open Title Transaction",
    securityNote:
      "Open the transaction in the VIP Motors system to review the submission record and monitor the BMV response.",
    placeholders: [...COMMON, "year", "make", "model", "vin", "submission_type", "submitted_at", "recorded_by_name", "next_action"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      year: "2024",
      make: "Toyota",
      model: "Camry",
      vin: "4T1B11HK5RU000000",
      submission_type: "Original title application",
      submitted_at: "December 18, 2026",
      recorded_by_name: "Jordan Lee",
      next_action: "Monitor the BMV response and follow up if no update is received.",
    },
    sampleDetails: [
      { label: "Vehicle", value: "2024 Toyota Camry" },
      { label: "VIN", value: "4T1B11HK5RU000000" },
      { label: "Submission type", value: "Original title application" },
      { label: "Submitted on", value: "December 18, 2026" },
      { label: "Recorded by", value: "Jordan Lee" },
      { label: "Next required action", value: "Monitor the BMV response and follow up if no update is received." },
    ],
  }),
  template({
    key: "bmv_rejection",
    name: "BMV Rejection",
    category: "title_operations",
    description: "Sent when the BMV rejects a title submission.",
    subject: "BMV rejection recorded: {{year}} {{make}} {{model}}",
    heading: "BMV Submission Rejected",
    intro:
      "The BMV rejected a submission for the title transaction below. Review the recorded reason and complete the required correction.",
    actionLabel: "Open Title Transaction",
    securityNote:
      "Correct the submission in the VIP Motors system and retain the correction record with the transaction.",
    placeholders: [...COMMON, "year", "make", "model", "vin", "rejection_reason", "required_correction", "rejected_at"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      year: "2024",
      make: "Toyota",
      model: "Camry",
      vin: "4T1B11HK5RU000000",
      rejection_reason: "The odometer reading does not match the supporting document.",
      required_correction: "Verify the odometer reading and submit a corrected title application.",
      rejected_at: "December 18, 2026",
    },
    sampleDetails: [
      { label: "Vehicle", value: "2024 Toyota Camry" },
      { label: "VIN", value: "4T1B11HK5RU000000" },
      { label: "Rejection reason", value: "The odometer reading does not match the supporting document." },
      { label: "Required correction", value: "Verify the odometer reading and submit a corrected title application." },
      { label: "Recorded on", value: "December 18, 2026" },
    ],
  }),
  template({
    key: "missing_documents",
    name: "Missing Documents",
    category: "title_operations",
    description: "Sent when required title documents are missing from a transaction.",
    subject: "Missing title documents: {{year}} {{make}} {{model}}",
    heading: "Missing Title Documents",
    intro: "The title transaction below is missing required documents. Please obtain the listed items to continue processing.",
    actionLabel: "Open Title Transaction",
    securityNote:
      "Open the transaction in the VIP Motors system to review the document checklist and upload the missing items.",
    placeholders: [...COMMON, "year", "make", "model", "vin", "missing_documents", "due_date", "next_action"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      year: "2024",
      make: "Toyota",
      model: "Camry",
      vin: "4T1B11HK5RU000000",
      missing_documents: "Signed title application, odometer disclosure",
      due_date: "December 22, 2026",
      next_action: "Obtain the missing documents and upload them to the transaction.",
    },
    sampleDetails: [
      { label: "Vehicle", value: "2024 Toyota Camry" },
      { label: "VIN", value: "4T1B11HK5RU000000" },
      { label: "Missing documents", value: "Signed title application, odometer disclosure" },
      { label: "Due date", value: "December 22, 2026" },
      { label: "Next required action", value: "Obtain the missing documents and upload them to the transaction." },
    ],
  }),
  template({
    key: "upcoming_deadline",
    name: "Upcoming Deadline",
    category: "title_operations",
    description: "Sent when a title deadline is approaching.",
    subject: "Upcoming title deadline: {{year}} {{make}} {{model}}",
    heading: "Upcoming Title Deadline",
    intro: "A title deadline for the transaction below is approaching. Please review the status and take action before the deadline.",
    actionLabel: "Open Title Transaction",
    securityNote:
      "Deadlines are tracked in the VIP Motors system. Open the transaction to review requirements and record progress.",
    placeholders: [...COMMON, "year", "make", "model", "vin", "deadline_date", "days_remaining", "title_status", "next_action"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      year: "2024",
      make: "Toyota",
      model: "Camry",
      vin: "4T1B11HK5RU000000",
      deadline_date: "December 22, 2026",
      days_remaining: "4 days",
      title_status: "Waiting on documents",
      next_action: "Confirm receipt of the outstanding documents.",
    },
    sampleDetails: [
      { label: "Vehicle", value: "2024 Toyota Camry" },
      { label: "VIN", value: "4T1B11HK5RU000000" },
      { label: "Deadline", value: "December 22, 2026" },
      { label: "Days remaining", value: "4 days" },
      { label: "Current status", value: "Waiting on documents" },
      { label: "Next required action", value: "Confirm receipt of the outstanding documents." },
    ],
  }),
  template({
    key: "overdue_follow_up",
    name: "Overdue Title Follow-up",
    category: "title_operations",
    description: "Sent when a title transaction is past its deadline and needs follow-up.",
    subject: "Overdue title follow-up: {{year}} {{make}} {{model}}",
    heading: "Overdue Title Follow-up",
    intro: "The title transaction below is past its deadline and requires follow-up. Review the transaction and record the next step.",
    actionLabel: "Open Title Transaction",
    securityNote:
      "Open the transaction in the VIP Motors system to review the history, add follow-up notes and update the status.",
    placeholders: [...COMMON, "year", "make", "model", "vin", "deadline_date", "days_overdue", "title_status", "next_action"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      year: "2024",
      make: "Toyota",
      model: "Camry",
      vin: "4T1B11HK5RU000000",
      deadline_date: "December 15, 2026",
      days_overdue: "3 days",
      title_status: "Waiting on BMV",
      next_action: "Contact the BMV location and document the response.",
    },
    sampleDetails: [
      { label: "Vehicle", value: "2024 Toyota Camry" },
      { label: "VIN", value: "4T1B11HK5RU000000" },
      { label: "Deadline", value: "December 15, 2026" },
      { label: "Days overdue", value: "3 days" },
      { label: "Current status", value: "Waiting on BMV" },
      { label: "Next required action", value: "Contact the BMV location and document the response." },
    ],
  }),
  template({
    key: "title_returned",
    name: "Title Returned",
    category: "title_operations",
    description: "Sent when a title is returned to the dealership.",
    subject: "Title returned: {{year}} {{make}} {{model}}",
    heading: "Title Returned",
    intro: "The title for the vehicle below has been returned. Review the record and complete the next required action.",
    actionLabel: "Open Title Transaction",
    securityNote:
      "Open the transaction in the VIP Motors system to record the title location and any remaining follow-up.",
    placeholders: [...COMMON, "year", "make", "model", "vin", "returned_at", "received_by_name", "next_action"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      year: "2024",
      make: "Toyota",
      model: "Camry",
      vin: "4T1B11HK5RU000000",
      returned_at: "December 18, 2026",
      received_by_name: "Jordan Lee",
      next_action: "File the title and notify the sales office.",
    },
    sampleDetails: [
      { label: "Vehicle", value: "2024 Toyota Camry" },
      { label: "VIN", value: "4T1B11HK5RU000000" },
      { label: "Returned on", value: "December 18, 2026" },
      { label: "Received by", value: "Jordan Lee" },
      { label: "Next required action", value: "File the title and notify the sales office." },
    ],
  }),
  template({
    key: "processing_exception",
    name: "Processing Exception",
    category: "title_operations",
    description: "Sent when a title processing exception is opened.",
    subject: "Title processing exception: {{year}} {{make}} {{model}}",
    heading: "Title Processing Exception",
    intro: "A processing exception has been recorded for the title transaction below. Review the details and resolve the issue.",
    actionLabel: "Open Title Transaction",
    securityNote:
      "Open the transaction in the VIP Motors system to review the exception history, add notes and record the resolution.",
    placeholders: [...COMMON, "year", "make", "model", "vin", "exception_type", "priority", "exception_description", "opened_at", "next_action"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      year: "2024",
      make: "Toyota",
      model: "Camry",
      vin: "4T1B11HK5RU000000",
      exception_type: "Missing document",
      priority: "High",
      exception_description: "The lien release was not included with the title packet.",
      opened_at: "December 18, 2026",
      next_action: "Contact the lienholder and request the release.",
    },
    sampleDetails: [
      { label: "Vehicle", value: "2024 Toyota Camry" },
      { label: "VIN", value: "4T1B11HK5RU000000" },
      { label: "Exception type", value: "Missing document" },
      { label: "Priority", value: "High" },
      { label: "Description", value: "The lien release was not included with the title packet." },
      { label: "Opened on", value: "December 18, 2026" },
      { label: "Next required action", value: "Contact the lienholder and request the release." },
    ],
  }),

  /* ---------------------------------------------------------- Employee communications */
  template({
    key: "weekly_earnings_summary",
    name: "Weekly Earnings Summary",
    category: "employee_communications",
    description: "Sent to an employee with their own weekly earnings and payment summary.",
    subject: "Weekly earnings summary: {{period_start}} – {{period_end}}",
    heading: "Weekly Earnings Summary",
    intro: "Below is your earnings summary for the payroll period {{period_start}} through {{period_end}}.",
    actionLabel: "View Earnings",
    securityNote:
      "Earned compensation is the amount you earned during this period. Payments received is the amount paid to you. Outstanding balance is the difference between the two. This summary is private to you; other employees cannot view it.",
    placeholders: [...COMMON, "period_start", "period_end", "total_earnings", "payments_received", "outstanding_balance"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      period_start: "December 7, 2026",
      period_end: "December 13, 2026",
      total_earnings: "$1,250.00",
      payments_received: "$900.00",
      outstanding_balance: "$350.00",
    },
    sampleDetails: [
      { label: "Payroll period", value: "December 7, 2026 – December 13, 2026" },
      { label: "Total earnings", value: "$1,250.00" },
      { label: "Payments received", value: "$900.00" },
      { label: "Outstanding balance", value: "$350.00" },
    ],
  }),
  template({
    key: "employee_payment_recorded",
    name: "Employee Payment Recorded",
    category: "employee_communications",
    description: "Sent when a payment is recorded for an employee.",
    subject: "Payment recorded: {{payment_amount}}",
    heading: "Payment Recorded",
    intro: "A payment has been recorded for your VIP Motors earnings on {{payment_date}}.",
    actionLabel: "View Earnings",
    securityNote:
      "This notice is private to you. Sign in to the VIP Motors system to review your earnings and payment history.",
    placeholders: [...COMMON, "payment_amount", "payment_date", "payment_method", "reference_number", "outstanding_balance"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      payment_amount: "$900.00",
      payment_date: "December 18, 2026",
      payment_method: "Direct deposit",
      reference_number: "PAY-2048",
      outstanding_balance: "$350.00",
    },
    sampleDetails: [
      { label: "Payment amount", value: "$900.00" },
      { label: "Payment date", value: "December 18, 2026" },
      { label: "Payment method", value: "Direct deposit" },
      { label: "Reference", value: "PAY-2048" },
      { label: "Outstanding balance", value: "$350.00" },
    ],
  }),
  template({
    key: "administrative_announcement",
    name: "Administrative Announcement",
    category: "employee_communications",
    description: "Sent to employees for internal dealership administrative announcements.",
    subject: "VIP Motors announcement: {{announcement_title}}",
    heading: "{{announcement_title}}",
    intro: "{{announcement_message}}",
    actionLabel: "Open VIP Motors",
    securityNote:
      "This is an internal administrative announcement from VIP Motors. If you have questions, contact your dealership administrator.",
    placeholders: [...COMMON, "announcement_title", "announcement_message"],
    sampleValues: {
      recipient_name: "Tommy Sheikh",
      announcement_title: "Updated time clock procedure",
      announcement_message:
        "Starting Monday, December 21, all employees must record breaks in the time clock before leaving for the day.",
    },
    sampleDetails: [],
  }),

  /* ---------------------------------------------------------- System administration */
  template({
    key: "system_health_alert",
    name: "System Health Alert",
    category: "system_administration",
    description: "Internal alert for a system health issue that may affect operations.",
    subject: "System health alert: {{system_name}}",
    heading: "System Health Alert",
    intro: "A system health issue was detected for {{system_name}}. Review the operational impact and recovery status below.",
    actionLabel: "Open Administration",
    securityNote:
      "This alert does not include credentials, secrets or infrastructure details. Review system status and recovery steps in the administration area.",
    placeholders: [...COMMON, "system_name", "operational_impact", "detected_at", "recovery_status"],
    sampleValues: {
      recipient_name: "VIP Motors Administrator",
      system_name: "Application services",
      operational_impact: "Employee sign-in may be delayed for some users.",
      detected_at: "December 18, 2026 at 10:15 AM UTC",
      recovery_status: "Monitoring. Service is recovering.",
    },
    sampleDetails: [
      { label: "Affected system", value: "Application services" },
      { label: "Operational impact", value: "Employee sign-in may be delayed for some users." },
      { label: "Detected at", value: "December 18, 2026 at 10:15 AM UTC" },
      { label: "Recovery status", value: "Monitoring. Service is recovering." },
    ],
  }),
  template({
    key: "database_connection_failure",
    name: "Database Connection Failure",
    category: "system_administration",
    description: "Internal alert for a database connectivity failure.",
    subject: "Database connection failure detected",
    heading: "Database Connection Failure",
    intro: "The VIP Motors application could not connect to the database. Some or all operations may be unavailable.",
    actionLabel: "Open Administration",
    securityNote:
      "This alert does not include credentials, connection details or infrastructure information. Follow the approved recovery procedure and confirm the connection before resuming operations.",
    placeholders: [...COMMON, "operational_impact", "detected_at", "recovery_status"],
    sampleValues: {
      recipient_name: "VIP Motors Administrator",
      operational_impact: "Users may be unable to sign in or load business records.",
      detected_at: "December 18, 2026 at 10:15 AM UTC",
      recovery_status: "Connection retry in progress.",
    },
    sampleDetails: [
      { label: "Affected system", value: "Database" },
      { label: "Operational impact", value: "Users may be unable to sign in or load business records." },
      { label: "Detected at", value: "December 18, 2026 at 10:15 AM UTC" },
      { label: "Recovery status", value: "Connection retry in progress." },
    ],
  }),
  template({
    key: "email_delivery_failure",
    name: "Email Delivery Failure",
    category: "system_administration",
    description: "Internal alert when a Brevo email delivery attempt fails.",
    subject: "Email delivery failure detected",
    heading: "Email Delivery Failure",
    intro: "An email delivery attempt through Brevo did not complete successfully. Review the failure status and check the related system notice.",
    actionLabel: "Open Email Administration",
    securityNote:
      "This alert does not include message links, tokens or credentials. Do not forward secure links. Use the administration area to review delivery status and resend when appropriate.",
    placeholders: [...COMMON, "template_name", "failure_reason", "detected_at", "recovery_status"],
    sampleValues: {
      recipient_name: "VIP Motors Administrator",
      template_name: "Password Reset",
      failure_reason: "The email provider rejected the delivery request.",
      detected_at: "December 18, 2026 at 10:15 AM UTC",
      recovery_status: "Awaiting administrator review.",
    },
    sampleDetails: [
      { label: "Affected system", value: "Email delivery (Brevo)" },
      { label: "Template", value: "Password Reset" },
      { label: "Failure reason", value: "The email provider rejected the delivery request." },
      { label: "Detected at", value: "December 18, 2026 at 10:15 AM UTC" },
      { label: "Recovery status", value: "Awaiting administrator review." },
    ],
  }),
  template({
    key: "document_storage_failure",
    name: "Document Storage Failure",
    category: "system_administration",
    description: "Internal alert for a document storage failure.",
    subject: "Document storage failure detected",
    heading: "Document Storage Failure",
    intro: "A document storage operation could not be completed. Document uploads or downloads may be affected.",
    actionLabel: "Open Administration",
    securityNote:
      "This alert does not include storage keys, credentials or private file links. Review document availability in the administration area before retrying the operation.",
    placeholders: [...COMMON, "operational_impact", "detected_at", "recovery_status"],
    sampleValues: {
      recipient_name: "VIP Motors Administrator",
      operational_impact: "Employees may be unable to upload or download title documents.",
      detected_at: "December 18, 2026 at 10:15 AM UTC",
      recovery_status: "Storage health check in progress.",
    },
    sampleDetails: [
      { label: "Affected system", value: "Document storage" },
      { label: "Operational impact", value: "Employees may be unable to upload or download title documents." },
      { label: "Detected at", value: "December 18, 2026 at 10:15 AM UTC" },
      { label: "Recovery status", value: "Storage health check in progress." },
    ],
  }),
  template({
    key: "backup_failure",
    name: "Backup Failure",
    category: "system_administration",
    description: "Internal alert when the database backup does not complete.",
    subject: "Database backup failure detected",
    heading: "Backup Failure",
    intro: "A scheduled database backup did not complete successfully. Review the backup status and arrange a new backup.",
    actionLabel: "Open Administration",
    securityNote:
      "This alert does not include backup locations, credentials or infrastructure details. Confirm a successful backup before treating the issue as resolved.",
    placeholders: [...COMMON, "operational_impact", "detected_at", "recovery_status"],
    sampleValues: {
      recipient_name: "VIP Motors Administrator",
      operational_impact: "The latest recovery point may be older than expected.",
      detected_at: "December 18, 2026 at 10:15 AM UTC",
      recovery_status: "Retry has not started.",
    },
    sampleDetails: [
      { label: "Affected system", value: "Database backup" },
      { label: "Operational impact", value: "The latest recovery point may be older than expected." },
      { label: "Detected at", value: "December 18, 2026 at 10:15 AM UTC" },
      { label: "Recovery status", value: "Retry has not started." },
    ],
  }),
  template({
    key: "system_recovery_notification",
    name: "System Recovery Notification",
    category: "system_administration",
    description: "Internal notice when a system issue has been resolved.",
    subject: "System recovered: {{system_name}}",
    heading: "System Recovered",
    intro: "The system issue affecting {{system_name}} has been resolved. Normal operations can continue.",
    actionLabel: "Open Administration",
    securityNote:
      "Review recent activity in the administration area to confirm that records and background processes completed correctly.",
    placeholders: [...COMMON, "system_name", "detected_at", "recovered_at", "recovery_status"],
    sampleValues: {
      recipient_name: "VIP Motors Administrator",
      system_name: "Application services",
      detected_at: "December 18, 2026 at 10:15 AM UTC",
      recovered_at: "December 18, 2026 at 10:42 AM UTC",
      recovery_status: "Resolved. Normal operations restored.",
    },
    sampleDetails: [
      { label: "Affected system", value: "Application services" },
      { label: "Detected at", value: "December 18, 2026 at 10:15 AM UTC" },
      { label: "Recovered at", value: "December 18, 2026 at 10:42 AM UTC" },
      { label: "Recovery status", value: "Resolved. Normal operations restored." },
    ],
  }),
];

export const EMAIL_TEMPLATE_MAP: Record<string, EmailTemplateDefinition> = Object.fromEntries(
  EMAIL_TEMPLATES.map((item) => [item.key, item]),
);

export type EmailTemplateKey = (typeof EMAIL_TEMPLATES)[number]["key"];

export function isEmailTemplateKey(value: string): value is EmailTemplateKey {
  return value in EMAIL_TEMPLATE_MAP;
}

export const EMAIL_PLACEHOLDER_RE = /\{\{\s*([a-z0-9_]+)\s*\}\}/g;

export function extractPlaceholders(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(EMAIL_PLACEHOLDER_RE)) found.add(match[1]);
  return Array.from(found);
}
