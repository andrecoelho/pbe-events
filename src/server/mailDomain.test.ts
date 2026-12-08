import { describe, expect, test } from 'bun:test';
import { canReceiveMail } from '@/server/mailDomain';

const fail = (code: string) => async () => {
  throw Object.assign(new Error(code), { code });
};
const mx = (exchange: string) => async () => [{ exchange, priority: 10 }];

describe('canReceiveMail', () => {
  test('a domain with mail servers can', async () => {
    expect(await canReceiveMail('a@gmail.com', mx('gmail-smtp-in.l.google.com'))).toBe(true);
  });

  test('an unknown domain, or one without mail records, cannot', async () => {
    expect(await canReceiveMail('a@gmail.con', fail('ENOTFOUND'))).toBe(false);
    expect(await canReceiveMail('a@site.com', fail('ENODATA'))).toBe(false);
  });

  test('a domain that says it takes no mail cannot', async () => {
    expect(await canReceiveMail('a@nomail.com', mx(''))).toBe(false);
  });

  test('a failed lookup gives the benefit of the doubt', async () => {
    expect(await canReceiveMail('a@gmail.com', fail('ETIMEOUT'))).toBe(true);
  });

  test('test domains skip the lookup; .invalid and domains without a dot never receive', async () => {
    const never = async () => {
      throw new Error('looked up');
    };

    expect(await canReceiveMail('a@example.com', never)).toBe(true);
    expect(await canReceiveMail('a@school.test', never)).toBe(true);
    expect(await canReceiveMail('a@typo.invalid', never)).toBe(false);
    expect(await canReceiveMail('a@localhostx', never)).toBe(false);
  });
});
