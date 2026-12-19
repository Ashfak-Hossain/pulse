import { createServer, type AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createSmtpSender, recipientRefused, smtpFailure, transportOptions } from '../src/smtp.js';

describe('smtpFailure', () => {
  it.each([
    [{ responseCode: 550, response: '550 <ada@example.test> rejected' }, 'SMTP 550', true],
    [{ responseCode: 421 }, 'SMTP 421', false],
    // A wrong login is fixed in config; the job should still be waiting when it is
    [{ responseCode: 535, code: 'EAUTH' }, 'SMTP 535', false],
    [
      { code: 'ECONNECTION', message: 'connect ECONNREFUSED 127.0.0.1:1025' },
      'SMTP ECONNECTION',
      false,
    ],
    [{ code: 'ETIMEDOUT' }, 'SMTP ETIMEDOUT', false],
    [{ code: 'ada@example.test' }, 'SMTP send failed', false],
    [new Error('boom'), 'SMTP send failed', false],
    ['text', 'SMTP send failed', false],
  ])('labels %o as %s (permanent: %s)', (error, label, permanent) => {
    expect(smtpFailure(error)).toEqual({ label, permanent });
  });
});

describe('transportOptions', () => {
  // Without requireTLS, nodemailer sends everything in clear text if the STARTTLS offer is stripped
  it.each([
    ['smtp://pulse:secret@smtp.example.com:587', true],
    ['smtp://smtp.example.com:25', true],
    ['smtps://pulse:secret@smtp.example.com:465', false],
    ['smtp://pulse:secret@127.0.0.1:1025', false],
    ['smtp://pulse:secret@localhost:1025', false],
    ['smtp://127.0.0.1:1025', false],
  ])('%s → requireTLS %s', (url, requireTLS) => {
    const settings = { connectionTimeout: 1, greetingTimeout: 2, socketTimeout: 3 };
    expect(transportOptions(url, settings)).toEqual({ url, requireTLS, ...settings });
  });

  it('refuses options in the URL, which would override ours', () => {
    const settings = { connectionTimeout: 1, greetingTimeout: 2, socketTimeout: 3 };
    expect(() => transportOptions('smtp://mail.test:25?requireTLS=false', settings)).toThrow(
      /must not have options/,
    );
  });
});

describe('createSmtpSender', () => {
  // The pool has 5 connections, so the last sends wait in its queue, where no step timeout runs
  it('ends every send at sendTimeout when the mail server hangs', async () => {
    const server = createServer((socket) => socket.on('error', () => undefined));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const sender = createSmtpSender(`smtp://127.0.0.1:${port}`, 'noreply@pulse.test', {
      connectionTimeout: 3000,
      greetingTimeout: 3000,
      socketTimeout: 3000,
      sendTimeout: 200,
      pool: true,
    });
    const message = { to: 'student@pulse.test', subject: 'Hi', text: 'Hi' };
    const started = performance.now();
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () => sender.send(message)),
    );
    expect(performance.now() - started).toBeLessThan(2000);
    expect(
      results.map((result) => result.status === 'rejected' && smtpFailure(result.reason).label),
    ).toEqual(Array(12).fill('SMTP EABORT'));
    sender.close();
    server.close();
  });
});

describe('recipientRefused', () => {
  // A real SMTP exchange, so the test holds nodemailer to the fields the function reads
  it.each([
    ['RCPT TO', 550, true],
    ['RCPT TO', 450, false],
    ['MAIL FROM', 550, false],
  ])('%s answered with %i → %s', async (refusedCommand, reply, expected) => {
    const server = createServer((socket) => {
      socket.write('220 ready\r\n');
      socket.on('error', () => undefined);
      socket.on('data', (data) => {
        const refused = data.toString().toUpperCase().startsWith(refusedCommand);
        socket.write(refused ? `${reply} refused\r\n` : '250 ok\r\n');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const sender = createSmtpSender(`smtp://127.0.0.1:${port}`, 'noreply@pulse.test', {
      connectionTimeout: 2000,
      greetingTimeout: 2000,
      socketTimeout: 2000,
    });
    const error: unknown = await sender
      .send({ to: 'nobody@pulse.test', subject: 'Hi', text: 'Hi' })
      .catch((reason: unknown) => reason);
    expect(smtpFailure(error).label).toBe(`SMTP ${reply}`);
    expect(recipientRefused(error)).toBe(expected);
    sender.close();
    server.close();
  });
});
