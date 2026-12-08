// Whether an email's domain can receive mail at all (#20), so a typo such as "gmail.con" is caught before a code is
// sent to it. Only the domain is checked: a mistake before the @ still needs the emailed code to show.
import { resolveMx } from 'node:dns/promises';

type MxResolver = (domain: string) => Promise<{ exchange: string; priority: number }[]>;

// Domains reserved for documentation and tests (RFC 2606, RFC 6761), which the tests and local data use. They're
// accepted without a lookup, except .invalid, which never receives mail.
const RESERVED = /(^|\.)(example\.(com|net|org)|test|localhost|example)$/;

export async function canReceiveMail(email: string, resolve: MxResolver = resolveMx): Promise<boolean> {
  const domain = email.trim().split('@').pop()?.toLowerCase().replace(/\.$/, '') ?? '';

  if (!domain || !domain.includes('.') || /(^|\.)invalid$/.test(domain)) return false;
  if (RESERVED.test(domain)) return true;

  try {
    // A "null MX" (exchange ".", shown as "") says the domain takes no mail.
    return (await resolve(domain)).some((record) => record.exchange !== '' && record.exchange !== '.');
  } catch (error) {
    // No such domain, or no mail records for it. Anything else (a timeout, no network) gives the benefit of the doubt.
    const code = (error as { code?: string }).code;

    return code !== 'ENOTFOUND' && code !== 'ENODATA';
  }
}
