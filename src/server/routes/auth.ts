import { json, limiter, rateLimit } from '@/server/http/middleware';
import { badRequest, forbidden, route, serviceUnavailable, unauthorized } from '@/server/http/route';
import { passwordResetEmail, signupCodeEmail } from '@/server/accountEmails';
import { appUrl, sendEmail } from '@/server/email';
import { createResetToken, resetPasswordWithToken } from '@/server/services/adminUsers';
import { createSignupCode, SIGNUP_CODE_MINUTES, useSignupCode } from '@/server/services/signupCodes';
import { createSession, deleteSession, endUserSessions, sessionClient } from '@/server/session';
import {
  checkAvatar,
  createUser,
  getEnabledUserByEmail,
  getLoginByEmail,
  isEmailTaken,
  saveAvatarFile
} from '@/server/services/users';
import type { Routes } from '@/server/types';
import { httpOnlyCookie } from '@/server/utils/cookies';
import { apiData } from '@/server/utils/responses';
import { z } from 'zod';

const PasswordReset = z.object({
  token: z.string().min(1, 'This reset link is incomplete. Open the whole link you were sent.'),
  password: z.string().min(8, 'The new password must be at least 8 characters.')
});

const EmailBody = z.object({
  email: z.string().trim().min(1, 'Enter your email.').pipe(z.email('Enter a valid email address.'))
});

// How long an emailed reset link works (an admin's works for RESET_LINK_HOURS).
const EMAILED_RESET_LINK_HOURS = 1;

function sessionCookie(value: string, extra = '') {
  return httpOnlyCookie('sessionId', value, extra);
}

// Sign-in attempts per account, whatever address they come from, so a password can't be guessed by spreading attempts
// over many addresses (#77). The per-address limit stays loose because organizers and judges at one venue often share
// its Wi-Fi address.
const loginAttemptsPerEmail = limiter({ limit: 10, windowMs: 15 * 60_000 });

// Emails sent to one address, whoever asks, so the form can't be used to flood someone's inbox (#20).
const resetEmailsPerEmail = limiter({ limit: 3, windowMs: 60 * 60_000 });
const signupCodesPerEmail = limiter({ limit: 5, windowMs: 60 * 60_000 });

export const authRoutes: Routes = {
  '/api/login': {
    POST: route(rateLimit({ limit: 20, windowMs: 60_000 }), async ({ req, server }) => {
      const { email, password } = (await req.json().catch(() => ({}))) as { email?: unknown; password?: unknown };

      // One message for every failure, so it doesn't reveal which emails have accounts.
      const invalid = () =>
        unauthorized(
          'That email and password don’t match an account. Check the email for typos and that Caps Lock is off.'
        );

      if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
        throw invalid();
      }

      loginAttemptsPerEmail(email.trim().toLowerCase());

      const user = await getLoginByEmail(email);

      if (!user || !(await Bun.password.verify(password, user.password))) {
        throw invalid();
      }

      // Only said once the password is right, so it doesn't reveal which accounts exist.
      if (user.disabled_at) {
        throw forbidden('This account is disabled. Ask an administrator if you need it back.');
      }

      return apiData({}, { 'Set-Cookie': sessionCookie(await createSession(user.id, sessionClient(req, server))) });
    })
  },

  // Sets a new password with a one-time link from an admin (#58), and signs the account out everywhere.
  '/api/password-reset': {
    POST: route(rateLimit({ limit: 10, windowMs: 60_000 }), json(PasswordReset), async ({ body }) => {
      const userId = await resetPasswordWithToken(body.token, body.password);

      if (!userId) {
        throw badRequest(
          'This reset link has expired or was already used. Ask for a new one with “Forgot password?” on the login page.'
        );
      }

      await endUserSessions(userId);

      return {};
    })
  },

  // Emails a reset link to the account using the email, if there is one (#20). Answers the same either way, and
  // sends in the background so the timing doesn't tell either.
  '/api/password-reset/request': {
    POST: route(rateLimit({ limit: 10, windowMs: 60 * 60_000 }), json(EmailBody), async ({ req, body }) => {
      resetEmailsPerEmail(body.email.toLowerCase());

      const user = await getEnabledUserByEmail(body.email);

      if (user) {
        const token = await createResetToken(user.id, user.id, EMAILED_RESET_LINK_HOURS);
        const link = `${appUrl(req)}/reset-password/${token}`;

        sendEmail(passwordResetEmail(user.email, link, EMAILED_RESET_LINK_HOURS, token)).catch((error) =>
          console.error('The password reset email could not be sent', error)
        );
      }

      return {};
    })
  },

  '/api/logout': {
    POST: route(async ({ req }) => {
      await deleteSession(req);

      return apiData({}, { 'Set-Cookie': sessionCookie('', ' Max-Age=0') });
    })
  },

  // Emails a code that confirms the address before the account is created (#20).
  '/api/signup/code': {
    POST: route(rateLimit({ limit: 10, windowMs: 60 * 60_000 }), json(EmailBody), async ({ body }) => {
      signupCodesPerEmail(body.email.toLowerCase());

      if (await isEmailTaken(body.email)) {
        throw badRequest('Email is already in use');
      }

      const code = await createSignupCode(body.email);

      try {
        await sendEmail(signupCodeEmail(body.email, code, SIGNUP_CODE_MINUTES));
      } catch (error) {
        console.error('The signup code email could not be sent', error);
        throw serviceUnavailable('The email with your code couldn’t be sent. Try again in a minute.');
      }

      return {};
    })
  },

  // Multipart form: email, firstName, lastName, password, the emailed code (#20) and an optional avatar. Signs the new
  // account in (#73).
  '/api/signup': {
    POST: route(rateLimit({ limit: 10, windowMs: 60 * 60_000 }), async ({ req, server }) => {
      const form = await req.formData();
      const text = (name: string) => {
        const value = form.get(name);
        return typeof value === 'string' ? value : '';
      };
      const email = text('email');
      const firstName = text('firstName');
      const lastName = text('lastName');
      const password = text('password');
      const code = text('code');
      const avatar = form.get('avatar');

      if (!email || !firstName || !lastName || !password) {
        throw badRequest('All fields are required');
      }

      if (password.length < 8) {
        throw badRequest('Password must be at least 8 characters');
      }

      if (await isEmailTaken(email)) {
        throw badRequest('Email is already in use');
      }

      if (!code) {
        throw badRequest('Enter the code we emailed you.');
      }

      const check = await useSignupCode(email, code);

      if (check === 'wrong') {
        throw badRequest('That code isn’t right. Check the email we sent and try again.');
      }

      if (check === 'too-many') {
        throw badRequest('Too many wrong codes. Send a new code and try again.');
      }

      if (check === 'expired') {
        throw badRequest('This code has expired. Send a new code and try again.');
      }

      const id = Bun.randomUUIDv7();
      let avatarUrl: string | null = null;

      if (avatar instanceof File && avatar.size > 0) {
        checkAvatar(avatar);
        avatarUrl = await saveAvatarFile(id, avatar);
      }

      await createUser({ id, email, firstName, lastName, password, avatarUrl });

      return apiData({}, { 'Set-Cookie': sessionCookie(await createSession(id, sessionClient(req, server))) });
    })
  }
};
