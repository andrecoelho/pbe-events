import { emailChangedEmail } from '@/server/accountEmails';
import { sendEmail } from '@/server/email';
import { checkEmailCode, EmailBody, EmailCodeRequest, sendEmailCode } from '@/server/emailCodeFlow';
import { auth, json, limiter, rateLimit } from '@/server/http/middleware';
import { badRequest, notFound, route } from '@/server/http/route';
import {
  changePassword,
  checkAvatar,
  deleteUser,
  findUserByEmail,
  isEmailTaken,
  removeAvatar,
  setAvatar,
  setVerifiedEmail,
  updateProfile
} from '@/server/services/users';
import type { Routes } from '@/server/types';
import { apiData } from '@/server/utils/responses';
import { z } from 'zod';

// Empty strings count as "leave unchanged", as before.
const optionalText = z
  .string()
  .optional()
  .transform((value) => value || undefined);
// The email changes only with a code (#20): /api/users/me/email.
const Profile = z.object({ firstName: optionalText, lastName: optionalText });
const EmailConfirmation = EmailBody.extend({ code: z.string() });

// Code requests per account, on top of each address's own limit.
const emailCodesPerUser = limiter({ limit: 10, windowMs: 60 * 60_000 });

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const passwordsRequired = 'Current password and new password are required';
const PasswordChange = z.object({
  currentPassword: z.string({ error: passwordsRequired }).min(1, passwordsRequired),
  newPassword: z
    .string({ error: passwordsRequired })
    .min(1, passwordsRequired)
    .min(8, 'New password must be at least 8 characters')
});

// Attempts to change a password, per account.
const passwordChangesPerUser = limiter({ limit: 10, windowMs: 15 * 60_000 });

export const userRoutes: Routes = {
  // Look a user up by email, to share an event with them.
  '/api/users': {
    GET: route(auth(), async ({ req }) => {
      const email = new URL(req.url).searchParams.get('email');

      if (!email) {
        throw badRequest('Email parameter required');
      }

      const user = await findUserByEmail(email);

      if (!user) {
        throw notFound('User not found');
      }

      return { user };
    })
  },

  '/api/users/me': {
    // Deletes the account and every event the user owns.
    DELETE: route(auth(), async ({ user }) => {
      await deleteUser(user.id);

      return apiData({}, { 'Set-Cookie': `sessionId=; HttpOnly; Secure; Path=/; Max-Age=0` });
    }),

    PATCH: route(auth(), json(Profile), async ({ user, body }) => {
      if (!body.firstName && !body.lastName) {
        throw badRequest('At least one field is required');
      }

      await updateProfile(user.id, body);

      return {};
    })
  },

  // Emails a code to confirm the account's email, or the new email it should change to (#20).
  '/api/users/me/email/code': {
    POST: route(
      rateLimit({ limit: 20, windowMs: 60 * 60_000 }),
      auth(),
      json(EmailCodeRequest),
      async ({ user, body }) => {
        if (!sameEmail(body.email, user.email) && (await isEmailTaken(body.email, user.id))) {
          throw badRequest('Email is already in use');
        }

        if (body.resend || !sameEmail(body.email, user.email)) emailCodesPerUser(user.id);

        return await sendEmailCode(body.email, 'confirm', body.resend ?? false);
      }
    )
  },

  // Confirms the account's email with its code, changing it first when it's a new one. Tells the old address of a
  // change.
  '/api/users/me/email': {
    POST: route(auth(), json(EmailConfirmation), async ({ user, body }) => {
      const changed = body.email !== user.email;

      if (changed && !sameEmail(body.email, user.email) && (await isEmailTaken(body.email, user.id))) {
        throw badRequest('Email is already in use');
      }

      await checkEmailCode(body.email, body.code);

      const previous = await setVerifiedEmail(user.id, body.email);

      if (previous && !sameEmail(previous, body.email)) {
        sendEmail(emailChangedEmail(previous, body.email)).catch((error) =>
          console.error('The email-changed notice could not be sent', error)
        );
      }

      return { email: body.email };
    })
  },

  '/api/users/me/password': {
    PATCH: route(auth(), json(PasswordChange), async ({ user, body }) => {
      // Checking the current password is a way to guess it, so it's limited like signing in (#77).
      passwordChangesPerUser(user.id);

      if (!(await changePassword(user.id, body.currentPassword, body.newPassword))) {
        throw badRequest('Current password is incorrect');
      }

      return {};
    })
  },

  // Multipart form with an `avatar` image.
  '/api/users/me/avatar': {
    POST: route(auth(), async ({ user, req }) => {
      const file = (await req.formData()).get('avatar');

      if (!file || !(file instanceof File)) {
        throw badRequest('Avatar file is required');
      }

      checkAvatar(file);

      return { avatarUrl: await setAvatar(user.id, file) };
    }),

    DELETE: route(auth(), async ({ user }) => {
      await removeAvatar(user.id);
      return {};
    })
  }
};
