// Sending and checking the codes that confirm an email (#20), shared by signup and the account's email confirmation.
import { codeEmail } from '@/server/accountEmails';
import { sendEmail } from '@/server/email';
import { limiter } from '@/server/http/middleware';
import { badRequest, serviceUnavailable } from '@/server/http/route';
import { canReceiveMail } from '@/server/mailDomain';
import { activeEmailCodeSentAt, createEmailCode, EMAIL_CODE_MINUTES, useEmailCode } from '@/server/services/emailCodes';
import { z } from 'zod';

export const EmailBody = z.object({
  email: z.string().trim().min(1, 'Enter your email.').pipe(z.email('Enter a valid email address.'))
});

// Asking for a code: `resend` sends a new one even when the last one still works.
export const EmailCodeRequest = EmailBody.extend({ resend: z.boolean().optional() });

// Codes sent to one address, whoever asks, so the forms can't be used to flood someone's inbox.
const codesPerEmail = limiter({ limit: 5, windowMs: 60 * 60_000 });

export const CANT_RECEIVE_MAIL = 'That address can’t receive email. Check it for typos.';

// What the forms get back: when the code that works was sent, and whether this request sent it.
export type EmailCodeSent = { sentAt: string; sent: boolean };

// Emails a code to the address. Unless `resend`, a code that still works isn't sent again: the form reopens it.
export async function sendEmailCode(
  email: string,
  purpose: 'signup' | 'confirm',
  resend: boolean
): Promise<EmailCodeSent> {
  if (!(await canReceiveMail(email))) {
    throw badRequest(CANT_RECEIVE_MAIL);
  }

  if (!resend) {
    const sentAt = await activeEmailCodeSentAt(email);

    if (sentAt) return { sentAt: new Date(sentAt).toISOString(), sent: false };
  }

  codesPerEmail(email.trim().toLowerCase());

  const { code, sentAt } = await createEmailCode(email);

  try {
    await sendEmail(codeEmail(email, code, EMAIL_CODE_MINUTES, purpose));
  } catch (error) {
    console.error('The email with a code could not be sent', error);
    throw serviceUnavailable('The email with your code couldn’t be sent. Try again in a minute.');
  }

  return { sentAt: sentAt.toISOString(), sent: true };
}

// Throws a 400 unless the code is the address's code that works, and uses it up.
export async function checkEmailCode(email: string, code: string) {
  if (!code.trim()) {
    throw badRequest('Enter the code we emailed you.');
  }

  const check = await useEmailCode(email, code);

  if (check === 'wrong') {
    throw badRequest('That code isn’t right. Check the email we sent and try again.');
  }

  if (check === 'too-many') {
    throw badRequest('Too many wrong codes. Send a new code and try again.');
  }

  if (check === 'expired') {
    throw badRequest('This code has expired. Send a new code and try again.');
  }
}
