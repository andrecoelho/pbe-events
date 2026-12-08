// Lists accounts whose email is almost certainly wrong (#20): its domain can't receive mail, or it looks like a typo
// of a common provider ("gmial.com"). Reads only; sends nothing. Accounts with a confirmed email are skipped.
// Usage: bun scripts/check-emails.ts   (POSTGRES_URL; for staging: scripts/with-staging-db.sh bun scripts/check-emails.ts)
import { suggestEmail } from '@/frontend/login/emailTypo';
import { canReceiveMail } from '@/server/mailDomain';
import { sql } from 'bun';

const users: { email: string; first_name: string; last_name: string; created_at: Date }[] = await sql`
  SELECT email, first_name, last_name, created_at FROM users
  WHERE email_verified_at IS NULL AND disabled_at IS NULL
  ORDER BY email
`;

// One lookup per domain.
const domains = new Map<string, Promise<boolean>>();
const receives = (email: string) => {
  const domain = email.split('@').pop()!.toLowerCase();

  if (!domains.has(domain)) domains.set(domain, canReceiveMail(email));

  return domains.get(domain)!;
};

const problems: string[] = [];

for (const user of users) {
  const suggestion = suggestEmail(user.email);
  const reason = !(await receives(user.email))
    ? 'its domain can’t receive mail'
    : suggestion
      ? `looks like a typo of ${suggestion}`
      : null;

  if (reason) {
    const joined = new Date(user.created_at).toISOString().slice(0, 10);

    problems.push(`${user.email} (${user.first_name} ${user.last_name}, joined ${joined}): ${reason}`);
  }
}

console.log(`${users.length} accounts with an unconfirmed email; ${problems.length} almost certainly wrong.`);

for (const line of problems) console.log(`- ${line}`);

process.exit(0);
