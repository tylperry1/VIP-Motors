import type { EmailDetail, EmailTemplateDefinition } from "./templates";

export const EMAIL_SENDER = {
  name: "VIP Motors",
  email: "tysales26@gmail.com",
} as const;

export type EmailTemplateContent = {
  subject: string;
  heading: string;
  intro: string;
  action_label: string;
  security_note: string;
};

export type EmailRenderData = {
  recipientName?: string | null;
  actionUrl?: string | null;
  details?: EmailDetail[];
  values?: Record<string, unknown>;
};

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export function interpolateText(text: string, values: Record<string, unknown>): string {
  return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (_match, key: string) => stringifyValue(values[key]));
}

function htmlText(text: string, values: Record<string, unknown>): string {
  return escapeHtml(interpolateText(text, values)).replace(/\r?\n/g, "<br />");
}

function plainBlock(text: string, values: Record<string, unknown>): string {
  return interpolateText(text, values).trim();
}

export function sampleDataForTemplate(
  definition: EmailTemplateDefinition,
  origin: string,
): Required<Pick<EmailRenderData, "recipientName" | "actionUrl" | "details" | "values">> {
  const values: Record<string, unknown> = {
    ...definition.sampleValues,
    action_url: `${origin}/dashboard`,
  };
  return {
    recipientName: definition.sampleValues.recipient_name || "VIP Motors Employee",
    actionUrl: `${origin}/dashboard`,
    details: definition.sampleDetails,
    values,
  };
}

/**
 * Master HTML layout for every VIP Motors email.
 * Table-based with inline CSS, a responsive media query and Outlook-friendly markup.
 */
export function renderEmailTemplate(
  definition: EmailTemplateDefinition,
  content: EmailTemplateContent,
  data: EmailRenderData,
  origin: string,
): RenderedEmail {
  const values: Record<string, unknown> = {
    ...data.values,
    recipient_name: data.recipientName ?? data.values?.recipient_name ?? "",
    action_url: data.actionUrl ?? data.values?.action_url ?? "",
  };

  const subject = interpolateText(content.subject, values).trim();
  const heading = interpolateText(content.heading, values).trim();
  const introHtml = htmlText(content.intro, values);
  const introText = plainBlock(content.intro, values);
  const actionLabel = interpolateText(content.action_label, values).trim();
  const securityNoteHtml = content.security_note ? htmlText(content.security_note, values) : "";
  const securityNoteText = content.security_note ? plainBlock(content.security_note, values) : "";
  const actionUrl = (data.actionUrl ?? "").trim();
  const recipientName = (data.recipientName ?? "").trim();
  const greeting = recipientName ? `Dear ${recipientName},` : "Hello,";
  const details = (data.details ?? []).filter((item) => item && item.label && item.value !== "");

  const logoSrc = `${origin.replace(/\/$/, "")}/vip-motors-logo.png`;
  const font = "Arial, Helvetica, sans-serif";
  const gold = "#b28f45";
  const navy = "#101010";
  const textColor = "#1f1d1a";
  const muted = "#625d55";
  const border = "#e8e2d7";
  const softGold = "#faf6ec";
  const background = "#f5f3ee";

  const detailsHtml =
    details.length > 0
      ? `
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 4px;border-collapse:collapse;background:#ffffff;border:1px solid ${border};border-radius:8px;">
            ${details
              .map(
                (item, index) => `
            <tr>
              <td style="padding:11px 14px;border-bottom:${index === details.length - 1 ? "0" : `1px solid ${border}`};font-family:${font};font-size:12px;line-height:18px;color:${muted};width:38%;vertical-align:top;">${escapeHtml(item.label)}</td>
              <td style="padding:11px 14px;border-bottom:${index === details.length - 1 ? "0" : `1px solid ${border}`};font-family:${font};font-size:13px;line-height:19px;color:${textColor};font-weight:bold;vertical-align:top;word-break:break-word;">${htmlText(item.value, values)}</td>
            </tr>`,
              )
              .join("")}
          </table>`
      : "";

  const buttonHtml =
    actionLabel && actionUrl
      ? `
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 6px;">
            <tr>
              <td align="left" bgcolor="${gold}" style="border-radius:6px;">
                <a href="${escapeHtml(actionUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 28px;font-family:${font};font-size:14px;line-height:18px;font-weight:bold;color:${navy};text-decoration:none;border-radius:6px;border:1px solid ${gold};">${escapeHtml(actionLabel)}</a>
              </td>
            </tr>
          </table>
          <p style="margin:8px 0 0;font-family:${font};font-size:12px;line-height:18px;color:${muted};">
            If the button does not work, copy this address into your browser:<br />
            <a href="${escapeHtml(actionUrl)}" target="_blank" rel="noopener noreferrer" style="color:#6f5220;word-break:break-all;">${escapeHtml(actionUrl)}</a>
          </p>`
      : "";

  const securityHtml = securityNoteHtml
    ? `
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0;border-collapse:separate;">
            <tr>
              <td style="padding:14px 16px;background:${softGold};border-left:4px solid ${gold};border-radius:4px;font-family:${font};font-size:12px;line-height:19px;color:#4c473e;">
                ${securityNoteHtml}
              </td>
            </tr>
          </table>`
    : "";

  const preheader = escapeHtml([heading, introText].filter(Boolean).join(" — ").slice(0, 180));

  const html = `<!DOCTYPE html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="x-apple-disable-message-reformatting" />
  <meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no" />
  <title>${escapeHtml(subject)}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
  <style>
    html, body { margin:0 !important; padding:0 !important; width:100% !important; background:${background}; }
    body { -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
    table, td { mso-table-lspace:0pt !important; mso-table-rspace:0pt !important; }
    img { border:0; line-height:100%; outline:none; text-decoration:none; -ms-interpolation-mode:bicubic; }
    a { color:#6f5220; }
    @media only screen and (max-width: 620px) {
      .email-container { width:100% !important; max-width:100% !important; }
      .email-content { padding:24px 20px !important; }
      .email-header { padding:20px 20px !important; }
      .email-footer { padding:20px 20px !important; }
      .email-heading { font-size:22px !important; line-height:28px !important; }
      .email-button a { display:block !important; text-align:center !important; padding:15px 18px !important; }
      .email-button { width:100% !important; }
      .email-logo { width:132px !important; height:auto !important; }
      .email-mobile-hide { display:none !important; }
      .email-detail-label, .email-detail-value { display:block !important; width:100% !important; padding-bottom:4px !important; border-bottom:0 !important; }
      .email-detail-value { padding-top:0 !important; padding-bottom:12px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:${background};">
  <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${background}" style="background:${background};border-collapse:collapse;">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" class="email-container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;border-collapse:collapse;background:#ffffff;border:1px solid ${border};border-radius:10px;overflow:hidden;">
          <tr>
            <td class="email-header" bgcolor="${navy}" style="padding:22px 32px;background:${navy};border-bottom:4px solid ${gold};">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <img class="email-logo" src="${escapeHtml(logoSrc)}" width="150" height="73" alt="VIP Motors" style="display:block;width:150px;height:73px;border:0;" />
                  </td>
                  <td align="right" valign="middle" class="email-mobile-hide" style="font-family:${font};font-size:10px;line-height:15px;letter-spacing:1.6px;text-transform:uppercase;color:#d8bf8d;text-align:right;">
                    Internal Business<br />Communication
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="email-content" style="padding:32px 32px 26px;background:#ffffff;font-family:${font};font-size:14px;line-height:22px;color:${textColor};">
              <p style="margin:0 0 18px;font-family:${font};font-size:14px;line-height:22px;color:${textColor};">${escapeHtml(greeting)}</p>
              <h1 class="email-heading" style="margin:0 0 14px;font-family:${font};font-size:24px;line-height:31px;font-weight:bold;color:${navy};letter-spacing:-0.2px;">${escapeHtml(heading)}</h1>
              <p style="margin:0 0 14px;font-family:${font};font-size:14px;line-height:22px;color:${textColor};">${introHtml}</p>
              ${detailsHtml}
              ${buttonHtml}
              ${securityHtml}
              <p style="margin:28px 0 0;font-family:${font};font-size:14px;line-height:22px;color:${textColor};">
                Sincerely,<br />
                <strong style="color:${navy};">VIP Motors Administration Team</strong>
              </p>
            </td>
          </tr>
          <tr>
            <td class="email-footer" align="center" style="padding:22px 32px;background:${background};border-top:1px solid ${border};font-family:${font};font-size:11px;line-height:18px;color:${muted};text-align:center;">
              <p style="margin:0 0 2px;font-family:${font};font-size:12px;line-height:18px;font-weight:bold;color:${navy};">VIP Motors</p>
              <p style="margin:0 0 10px;font-family:${font};font-size:11px;line-height:17px;color:${muted};">Internal Business Communication</p>
              <p style="margin:0 0 8px;font-family:${font};font-size:11px;line-height:17px;color:${muted};">This message was generated by the VIP Motors internal management system.</p>
              <p style="margin:0;font-family:${font};font-size:11px;line-height:17px;color:${muted};">For assistance, contact your dealership administrator.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines: string[] = [
    "VIP MOTORS",
    "Internal Business Communication",
    "",
    greeting,
    "",
    heading,
    "",
    introText,
  ];
  if (details.length > 0) {
    textLines.push("");
    for (const item of details) {
      textLines.push(`${item.label}: ${interpolateText(item.value, values)}`);
    }
  }
  if (actionLabel && actionUrl) {
    textLines.push("", `${actionLabel}: ${actionUrl}`);
  }
  if (securityNoteText) {
    textLines.push("", securityNoteText);
  }
  textLines.push(
    "",
    "Sincerely,",
    "VIP Motors Administration Team",
    "",
    "---",
    "VIP Motors",
    "Internal Business Communication",
    "",
    "This message was generated by the VIP Motors internal management system.",
    "",
    "For assistance, contact your dealership administrator.",
  );

  return { subject, html, text: textLines.join("\n") };
}
