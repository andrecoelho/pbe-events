// Email confirmation codes for signing up (#20): one per address, stored hashed.
import { sql } from 'bun';
import { randomInt } from 'node:crypto';
import { hashToken } from '@/server/utils/tokens';

export const SIGNUP_CODE_MINUTES = 15;
export const SIGNUP_CODE_ATTEMPTS = 5;

const key = (email: string) => email.trim().toLowerCase();

// A new 6-digit code for the address; an earlier one stops working.
export async function createSignupCode(email: string) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');

  // Codes nobody used: clear out old ones now and then.
  await sql`DELETE FROM signup_codes WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '1 day'`;
  await sql`
    INSERT INTO signup_codes (email, code_hash, expires_at)
    VALUES (${key(email)}, ${hashToken(code)}, CURRENT_TIMESTAMP + make_interval(mins => ${SIGNUP_CODE_MINUTES}))
    ON CONFLICT (email) DO UPDATE SET
      code_hash = EXCLUDED.code_hash, attempts = 0, created_at = CURRENT_TIMESTAMP, expires_at = EXCLUDED.expires_at
  `;

  return code;
}

export type SignupCodeCheck = 'ok' | 'wrong' | 'expired' | 'too-many';

// Checks the code for the address. A right one is used up; a wrong one counts as a try, and the last wrong try
// removes the code.
export async function useSignupCode(email: string, code: string): Promise<SignupCodeCheck> {
  return await sql.begin(async (tx) => {
    const rows: { code_hash: string; attempts: number; expired: boolean }[] = await tx`
      SELECT code_hash, attempts, expires_at <= CURRENT_TIMESTAMP AS expired
      FROM signup_codes WHERE email = ${key(email)} FOR UPDATE
    `;
    const row = rows[0];

    if (!row || row.expired) {
      if (row) await tx`DELETE FROM signup_codes WHERE email = ${key(email)}`;
      return 'expired';
    }

    if (row.code_hash === hashToken(code.replace(/\s/g, ''))) {
      await tx`DELETE FROM signup_codes WHERE email = ${key(email)}`;
      return 'ok';
    }

    if (row.attempts + 1 >= SIGNUP_CODE_ATTEMPTS) {
      await tx`DELETE FROM signup_codes WHERE email = ${key(email)}`;
      return 'too-many';
    }

    await tx`UPDATE signup_codes SET attempts = attempts + 1 WHERE email = ${key(email)}`;
    return 'wrong';
  });
}
