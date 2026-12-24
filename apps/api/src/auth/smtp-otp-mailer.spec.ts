import type { EmailMessage } from '@pulse/mail';
import { SmtpOtpMailer } from './smtp-otp-mailer.js';

describe('SmtpOtpMailer', () => {
  it.each([
    ['sign_in', 'Your Pulse sign-in code', 'asked to sign in to Pulse'],
    ['register', 'Confirm your email for Pulse', 'asked to create a Pulse account'],
  ] as const)('emails a %s code that says what it is for', async (purpose, subject, reason) => {
    const sent: EmailMessage[] = [];
    const mailer = new SmtpOtpMailer({
      send: (message) => {
        sent.push(message);
        return Promise.resolve();
      },
      close: () => undefined,
    });

    await mailer.send('student@aiub.test', '012345', purpose);

    expect(sent).toHaveLength(1);
    // The exact subject: the code must never be in it
    expect(sent[0]).toMatchObject({ to: 'student@aiub.test', subject });
    expect(sent[0]?.text).toContain(reason);
    expect(sent[0]?.text).toMatch(/^012345$/m);
    expect(sent[0]?.text).toContain('within 10 minutes');
  });

  it('closes its connections when the app shuts down', () => {
    const close = vi.fn();
    new SmtpOtpMailer({ send: () => Promise.resolve(), close }).onApplicationShutdown();
    expect(close).toHaveBeenCalledOnce();
  });
});
