import { inject } from 'vitest';

export interface MailpitMessage {
  ID: string;
  Subject: string;
  To: { Address: string }[];
}

/** Every email Mailpit holds with exactly this subject. */
export async function emailsWithSubject(subject: string): Promise<MailpitMessage[]> {
  const { messages } = await get<{ messages: MailpitMessage[] }>('/messages?limit=1000');
  return messages.filter((message) => message.Subject === subject);
}

/** The plain text of the newest email to this address, or undefined when there is none. */
export async function latestTextTo(address: string): Promise<string | undefined> {
  // Mailpit lists the newest first
  const { messages } = await get<{ messages: MailpitMessage[] }>('/messages?limit=1000');
  const newest = messages.find((message) => message.To.some((to) => to.Address === address));
  return newest && (await get<{ Text: string }>(`/message/${newest.ID}`)).Text;
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${inject('mailpitApi')}${path}`);
  if (!response.ok) throw new Error(`Mailpit answered ${response.status}`);
  return (await response.json()) as T;
}
