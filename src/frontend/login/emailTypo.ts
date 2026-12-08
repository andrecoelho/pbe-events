// Common email domains, for catching typos at signup (#75): "gmial.com" → "gmail.com". Real domains that sit close to
// another one (mail.com, ymail.com, live.com…) are listed so they're never "corrected".
const DOMAINS = [
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'rocketmail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'mail.com',
  'gmx.com',
  'proton.me',
  'protonmail.com',
  'comcast.net',
  'verizon.net',
  'att.net',
  'sbcglobal.net',
  'bellsouth.net',
  'cox.net',
  'charter.net',
  'earthlink.net',
  'hotmail.co.uk',
  'yahoo.co.uk',
  'btinternet.com',
  'yahoo.ca',
  'hotmail.ca',
  'yahoo.com.br',
  'hotmail.com.br',
  'bol.com.br',
  'uol.com.br'
];

const KNOWN = new Set(DOMAINS);

// Edits between two strings, a swap of neighbouring letters counting as one (optimal string alignment).
function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);

  for (let j = 1; j <= b.length; j++) d[0]![j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);

      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, d[i - 2]![j - 2]! + 1);
      }

      d[i]![j] = best;
    }
  }

  return d[a.length]![b.length]!;
}

// The same provider in another country (hotmail.fr and hotmail.ca, yahoo.com.mx and yahoo.com.br): not a typo.
function countryVariant(domain: string, candidate: string) {
  const name = (d: string) => d.slice(0, d.indexOf('.'));
  const tld = (d: string) => d.slice(d.lastIndexOf('.') + 1);

  return (
    name(domain) === name(candidate) &&
    tld(domain).length === 2 &&
    tld(candidate).length === 2 &&
    tld(domain) !== tld(candidate)
  );
}

// The address with its domain corrected, when the domain is one or two typos away from a common one; otherwise null.
export function suggestEmail(email: string): string | null {
  const at = email.lastIndexOf('@');

  if (at < 1) return null;

  const user = email.slice(0, at);
  const domain = email
    .slice(at + 1)
    .trim()
    .toLowerCase();

  if (!domain || KNOWN.has(domain)) return null;

  // Two edits only for longer domains, so short ones aren't pulled toward a different provider.
  const allowed = domain.length >= 8 ? 2 : 1;
  let best: string | null = null;
  let bestDistance = Infinity;

  for (const candidate of DOMAINS) {
    if (countryVariant(domain, candidate)) continue;

    const d = distance(domain, candidate);

    if (d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }

  return best && bestDistance <= allowed ? `${user}@${best}` : null;
}
