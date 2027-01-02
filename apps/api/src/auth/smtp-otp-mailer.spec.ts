import type { EmailMessage } from '@pulse/mail';
import { SmtpOtpMailer } from './smtp-otp-mailer.js';

function recordingSender() {
  const sent: EmailMessage[] = [];
  const mailer = new SmtpOtpMailer({
    send: (message) => {
      sent.push(message);
      return Promise.resolve();
    },
    close: () => undefined,
  });
  return { mailer, sent };
}

describe('SmtpOtpMailer', () => {
  it.each([
    ['register', 'Confirm your email for Pulse', 'asked to create a Pulse account'],
    ['reset', 'Reset your Pulse password', 'asked for a new password'],
    // Here someone else really is in the account, so the email must not say to ignore it
    ['authenticator', 'Add an authenticator app to Pulse', 'someone else is in your account'],
  ] as const)('emails a %s code that says what it is for', async (purpose, subject, reason) => {
    const { mailer, sent } = recordingSender();

    await mailer.send('student@aiub.test', '012345', purpose);

    expect(sent).toHaveLength(1);
    // The exact subject: the code must never be in it
    expect(sent[0]).toMatchObject({ to: 'student@aiub.test', subject });
    expect(sent[0]?.text).toContain(reason);
    expect(sent[0]?.text).toMatch(/^012345$/m);
    expect(sent[0]?.text).toContain('within 10 minutes');
  });

  // Same subject as a real one: a locked phone must not show whether there is an account
  it('says there is no account without looking different from outside', async () => {
    const { mailer, sent } = recordingSender();
    await mailer.sendNoAccount('student@aiub.test');
    expect(sent[0]).toMatchObject({
      to: 'student@aiub.test',
      subject: 'Reset your Pulse password',
    });
    expect(sent[0]?.text).toContain('no Pulse account');
    expect(sent[0]?.text).not.toMatch(/\d{6}/);
  });

  it('closes its connections when the app shuts down', () => {
    const close = vi.fn();
    new SmtpOtpMailer({ send: () => Promise.resolve(), close }).onApplicationShutdown();
    expect(close).toHaveBeenCalledOnce();
  });
});
