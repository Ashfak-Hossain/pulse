import type { EmailMessage } from '@pulse/mail';
import { SmtpOtpMailer } from './smtp-otp-mailer.js';

describe('SmtpOtpMailer', () => {
  it('emails the code and its expiry, and keeps the code out of the subject', async () => {
    const sent: EmailMessage[] = [];
    const mailer = new SmtpOtpMailer({
      send: (message) => {
        sent.push(message);
        return Promise.resolve();
      },
      close: () => undefined,
    });

    await mailer.send('student@aiub.test', '012345');

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'student@aiub.test', subject: 'Your Pulse sign-in code' });
    expect(sent[0]?.text).toMatch(/^012345$/m);
    expect(sent[0]?.text).toContain('within 10 minutes');
  });

  it('closes its connections when the app shuts down', () => {
    const close = vi.fn();
    new SmtpOtpMailer({ send: () => Promise.resolve(), close }).onApplicationShutdown();
    expect(close).toHaveBeenCalledOnce();
  });
});
