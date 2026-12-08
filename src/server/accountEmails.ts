// The account emails (#20): the signup code and the password reset link. Plain text plus a simple HTML part; no
// user-written text goes into them.
import { escapeHtml, type Email } from '@/server/email';

const html = (paragraphs: string[]) =>
  `<div style="font-family: system-ui, sans-serif; font-size: 16px; line-height: 1.5; color: #1f2937">${paragraphs
    .map((p) => `<p>${p}</p>`)
    .join('')}</div>`;

export function signupCodeEmail(to: string, code: string, minutes: number): Email {
  return {
    to,
    subject: `${code} is your PBE Events code`,
    text: [
      `Your code to create a PBE Events account: ${code}`,
      `Type it in the signup form. It works for ${minutes} minutes.`,
      'If you didn’t try to create an account, you can ignore this email.'
    ].join('\n\n'),
    html: html([
      'Your code to create a PBE Events account:',
      `<strong style="font-size: 28px; letter-spacing: 4px">${code}</strong>`,
      `Type it in the signup form. It works for ${minutes} minutes.`,
      'If you didn’t try to create an account, you can ignore this email.'
    ]),
    idempotencyKey: `signup-code/${to.toLowerCase()}/${code}`
  };
}

export function passwordResetEmail(to: string, link: string, hours: number, token: string): Email {
  const duration = hours === 1 ? '1 hour' : `${hours} hours`;

  return {
    to,
    subject: 'Reset your PBE Events password',
    text: [
      'Someone asked to reset the password of the PBE Events account for this email. To choose a new password, open:',
      link,
      `The link works once, for ${duration}, and signs you out on your other devices.`,
      'If you didn’t ask for this, you can ignore this email; your password stays the same.'
    ].join('\n\n'),
    html: html([
      'Someone asked to reset the password of the PBE Events account for this email.',
      `<a href="${escapeHtml(link)}" style="display: inline-block; padding: 10px 18px; background: #1d4ed8; color: #ffffff; border-radius: 6px; text-decoration: none">Choose a new password</a>`,
      `Or open this link: ${escapeHtml(link)}`,
      `The link works once, for ${duration}, and signs you out on your other devices.`,
      'If you didn’t ask for this, you can ignore this email; your password stays the same.'
    ]),
    idempotencyKey: `password-reset/${token.slice(0, 16)}`
  };
}
