import { createTransport } from 'nodemailer';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * What each app sets for itself: a person waits for an emailed code, nobody waits for a job. The
 * timeouts (ms) make a mail server that stops answering fail the send.
 */
export interface SmtpSettings {
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
  // The whole send, counting the wait for a free pool connection, which no other timeout covers
  sendTimeout?: number;
  // Keeps a few connections open and shares them between sends
  pool?: true;
}

export interface SmtpSender {
  send: (message: EmailMessage) => Promise<void>;
  close: () => void;
}

/** Sends plain-text email through one SMTP server (Mailpit in dev). */
export function createSmtpSender(url: string, from: string, settings: SmtpSettings): SmtpSender {
  const { sendTimeout, ...connection } = settings;
  const transport = createTransport(transportOptions(url, connection));
  return {
    send: async ({ to, subject, text }) => {
      const signal = sendTimeout === undefined ? undefined : AbortSignal.timeout(sendTimeout);
      await transport.sendMail({ from, to, subject, text, signal });
    },
    close: () => transport.close(),
  };
}

/**
 * One options object: with a URL string first, nodemailer reads a second argument as message
 * defaults and the timeouts would be ignored. Plain smtp:// to another machine must upgrade to TLS
 * or fail; nodemailer otherwise sends the login and the emailed code in clear text when the server's
 * STARTTLS offer is missing (or stripped on the way). Mailpit on this machine has no TLS.
 */
export function transportOptions(url: string, settings: Omit<SmtpSettings, 'sendTimeout'>) {
  const { protocol, hostname, search } = new URL(url);
  // nodemailer lets these override the options below: ?requireTLS=false would turn TLS off
  if (search !== '') throw new Error('SMTP_URL must not have options after a "?"');
  const local = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
  const requireTLS = protocol === 'smtp:' && !local;
  return { url, requireTLS, ...settings };
}

/**
 * A short label for logs and last_error, and whether a retry can help. 5xx replies are final
 * (a rejected address, say); network errors, timeouts, 4xx and a refused login (fixed in config,
 * then the retry works) are worth another try.
 */
export function smtpFailure(error: unknown): { label: string; permanent: boolean } {
  const fields = typeof error === 'object' && error !== null ? error : {};
  const reply = 'responseCode' in fields ? fields.responseCode : undefined;
  const code = 'code' in fields ? fields.code : undefined;
  if (typeof reply === 'number') {
    const permanent = reply >= 500 && reply < 600 && code !== 'EAUTH';
    return { label: `SMTP ${reply}`, permanent };
  }
  const label = typeof code === 'string' && /^E[A-Z]{2,20}$/.test(code) ? code : 'send failed';
  return { label: `SMTP ${label}`, permanent: false };
}

/**
 * True when the server said this mailbox does not exist (a 5xx answer to RCPT TO). The mail server
 * itself is fine, and so is our sender address: a refused MAIL FROM is a setup mistake, not this.
 */
export function recipientRefused(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { command, responseCode } = error as { command?: unknown; responseCode?: unknown };
  return command === 'RCPT TO' && typeof responseCode === 'number' && responseCode >= 500;
}
