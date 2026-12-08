// Sending email (#20) through Resend's HTTPS API (Railway blocks SMTP on our plan). Mail comes from mail.runpbe.com,
// verified in Resend. Without RESEND_API_KEY (local dev) or under tests, the email is printed to the server log
// instead of sent, so the flows still work and tests can read it.

const FROM = 'PBE Events <no-reply@mail.runpbe.com>';
const RESEND_URL = 'https://api.resend.com/emails';
const ATTEMPTS = 3;

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  // The same key within 24 hours sends only once, so a retry can't send the email twice.
  idempotencyKey: string;
}

// The site's address for links in emails: APP_URL if set, else the Railway domain, else the request's own origin
// (local dev). Never the request's Host header in a deployed environment, which a client could set.
export function appUrl(req: Request) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;

  return new URL(req.url).origin;
}

// Escapes text for the HTML part.
export function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// Sends the email, retrying network errors, 429s and 5xx responses. Throws if it couldn't be sent.
export async function sendEmail(email: Email): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey || process.env.NODE_ENV === 'test') {
    console.log(`Email to ${email.to} (not sent: no RESEND_API_KEY): ${email.subject}\n${email.text}`);
    return;
  }

  for (let attempt = 1; ; attempt++) {
    let retryAfterMs = 500 * 2 ** attempt;

    try {
      const res = await fetch(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': email.idempotencyKey
        },
        body: JSON.stringify({ from: FROM, to: [email.to], subject: email.subject, text: email.text, html: email.html })
      });

      if (res.ok) {
        const { id } = (await res.json()) as { id: string };
        console.log(`Email ${id} sent: ${email.subject}`);
        return;
      }

      const body = await res.text();

      if (res.status !== 429 && res.status < 500) {
        throw new Error(`Resend refused the email (${res.status}): ${body}`, { cause: 'refused' });
      }

      retryAfterMs = Math.min(Number(res.headers.get('retry-after')) * 1000 || retryAfterMs, 5000);

      if (attempt >= ATTEMPTS) throw new Error(`Resend failed ${ATTEMPTS} times (${res.status}): ${body}`);
    } catch (error) {
      if ((error as Error).cause === 'refused' || attempt >= ATTEMPTS) throw error;
    }

    await Bun.sleep(retryAfterMs);
  }
}
