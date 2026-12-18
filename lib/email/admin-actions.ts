import { sendDeadlineReminderEmails, sendMissingDocumentReminders, sendWeeklyEarningsSummaryEmails } from "./jobs";

/** Manual administration triggers use the same library emails as the scheduled jobs. */
export async function sendAdminEmailAction(action: string): Promise<Record<string, unknown>> {
  if (action === "deadline-reminders") return sendDeadlineReminderEmails({ daysAhead: 3 });
  if (action === "missing-documents") return sendMissingDocumentReminders();
  if (action === "weekly-summaries") return sendWeeklyEarningsSummaryEmails();
  throw new Error("Unknown email action.");
}
