// Codes that confirm an email (#20), at signup and when confirming or changing an account's email: one per address,
// stored hashed. Any right code proves the address reaches whoever typed it.
import { sql } from 'bun';
import { randomInt } from 'node:crypto';
import { hashToken } from '@/server/utils/tokens';

export const EMAIL_CODE_MINUTES = 15;
export const EMAIL_CODE_ATTEMPTS = 5;

const key = (email: string) => email.trim().toLowerCase();

// A new 6-digit code for the address, and when it was made; an earlier one stops working.
export async function createEmailCode(email: string) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');

  // Codes nobody used: clear out old ones now and then.
  await sql`DELETE FROM email_codes WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '1 day'`;
  const rows: { created_at: Date }[] = await sql`
    INSERT INTO email_codes (email, code_hash, expires_at)
    VALUES (${key(email)}, ${hashToken(code)}, CURRENT_TIMESTAMP + make_interval(mins => ${EMAIL_CODE_MINUTES}))
    ON CONFLICT (email) DO UPDATE SET
      code_hash = EXCLUDED.code_hash, attempts = 0, created_at = CURRENT_TIMESTAMP, expires_at = EXCLUDED.expires_at
    RETURNING created_at
  `;

  return { code, sentAt: new Date(rows[0]!.created_at) };
}

// When the address's code that still works was sent, if there is one: the forms reopen it instead of sending another.
export async function activeEmailCodeSentAt(email: string): Promise<Date | null> {
  const rows: { created_at: Date }[] = await sql`
    SELECT created_at FROM email_codes WHERE email = ${key(email)} AND expires_at > CURRENT_TIMESTAMP
  `;

  return rows[0]?.created_at ?? null;
}

export type EmailCodeCheck = 'ok' | 'wrong' | 'expired' | 'too-many';

// Checks the code for the address. A right one is used up; a wrong one counts as a try, and the last wrong try
// removes the code.
export async function useEmailCode(email: string, code: string): Promise<EmailCodeCheck> {
  return await sql.begin(async (tx) => {
    const rows: { code_hash: string; attempts: number; expired: boolean }[] = await tx`
      SELECT code_hash, attempts, expires_at <= CURRENT_TIMESTAMP AS expired
      FROM email_codes WHERE email = ${key(email)} FOR UPDATE
    `;
    const row = rows[0];

    if (!row || row.expired) {
      if (row) await tx`DELETE FROM email_codes WHERE email = ${key(email)}`;
      return 'expired';
    }

    if (row.code_hash === hashToken(code.replace(/\s/g, ''))) {
      await tx`DELETE FROM email_codes WHERE email = ${key(email)}`;
      return 'ok';
    }

    if (row.attempts + 1 >= EMAIL_CODE_ATTEMPTS) {
      await tx`DELETE FROM email_codes WHERE email = ${key(email)}`;
      return 'too-many';
    }

    await tx`UPDATE email_codes SET attempts = attempts + 1 WHERE email = ${key(email)}`;
    return 'wrong';
  });
}
