// The account emails (#20): the signup code and the password reset link. Plain text plus a simple HTML part; no
// user-written text goes into them.
import { escapeHtml, type Email } from '@/server/email';

const APP_NAME = 'Run PBE';

// A heading with the app's name, the paragraphs, and a small footer.
const html = (paragraphs: string[], footer: string) =>
  `<div style="font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; font-size: 16px; line-height: 1.5; color: #1f2937; max-width: 520px">` +
  `<p style="font-size: 20px; font-weight: 700; margin: 0 0 16px">${APP_NAME}</p>` +
  paragraphs.map((p) => `<p style="margin: 0 0 16px">${p}</p>`).join('') +
  `<p style="font-size: 13px; color: #4b5563; border-top: 1px solid #e5e7eb; padding-top: 12px; margin-top: 24px">${footer}</p>` +
  `</div>`;

// A code that confirms the address: to create an account, or to confirm or change an account's email.
export function codeEmail(to: string, code: string, minutes: number, purpose: 'signup' | 'confirm'): Email {
  const intro =
    purpose === 'signup'
      ? `Your code to create your ${APP_NAME} account:`
      : `Your code to confirm this email for your ${APP_NAME} account:`;
  const where = purpose === 'signup' ? 'the signup form' : APP_NAME;
  const footer =
    purpose === 'signup'
      ? 'If you didn’t try to create an account, you can ignore this email; no account is made without the code.'
      : 'If you didn’t ask for this, you can ignore this email; nothing changes without the code.';

  return {
    to,
    subject: `${code} is your ${APP_NAME} code`,
    text: [intro, code, `Type it in ${where}. It works for ${minutes} minutes.`, footer].join('\n\n'),
    html: html(
      [
        intro,
        `<span style="display: inline-block; font-size: 32px; font-weight: 700; letter-spacing: 6px; padding: 8px 16px; background: #f3f4f6; border-radius: 8px">${code}</span>`,
        `Type it in ${where}. It works for ${minutes} minutes.`
      ],
      footer
    ),
    idempotencyKey: `email-code/${to.toLowerCase()}/${code}`
  };
}

// Tells the old address that the account's email changed, in case it wasn't its owner who changed it.
export function emailChangedEmail(to: string, newEmail: string): Email {
  const footer = 'If you made this change, there’s nothing to do.';
  // A reset link would now go to the new address, so the way back is an administrator.
  const warning = `If you didn’t, someone else may have changed it: ask a ${APP_NAME} administrator for help right away.`;

  return {
    to,
    subject: `Your ${APP_NAME} email was changed`,
    text: [
      `The email of your ${APP_NAME} account was changed to ${newEmail}. Emails about the account now go there.`,
      warning,
      footer
    ].join('\n\n'),
    html: html(
      [
        `The email of your ${APP_NAME} account was changed to <strong>${escapeHtml(newEmail)}</strong>. Emails about the account now go there.`,
        warning
      ],
      footer
    ),
    idempotencyKey: `email-changed/${to.toLowerCase()}/${newEmail.toLowerCase()}/${Date.now()}`
  };
}

export function passwordResetEmail(to: string, link: string, hours: number, token: string): Email {
  const duration = hours === 1 ? '1 hour' : `${hours} hours`;
  const footer = 'If you didn’t ask for this, you can ignore this email; your password stays the same.';

  return {
    to,
    subject: `Reset your ${APP_NAME} password`,
    text: [
      `Someone asked to reset the password of your ${APP_NAME} account. To choose a new password, open this link:`,
      link,
      `It works once, for ${duration}, and signs you out on your other devices.`,
      footer
    ].join('\n\n'),
    html: html(
      [
        `Someone asked to reset the password of your ${APP_NAME} account.`,
        `<a href="${escapeHtml(link)}" style="display: inline-block; padding: 12px 20px; background: #1d4ed8; color: #ffffff; font-weight: 600; border-radius: 8px; text-decoration: none">Choose a new password</a>`,
        `The link works once, for ${duration}, and signs you out on your other devices.`,
        `<span style="font-size: 14px; color: #4b5563">Button not working? Copy this link into your browser:<br><a href="${escapeHtml(link)}" style="color: #1d4ed8; word-break: break-all">${escapeHtml(link)}</a></span>`
      ],
      footer
    ),
    idempotencyKey: `password-reset/${token.slice(0, 16)}`
  };
}
