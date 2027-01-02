import type {
  AuthenticatorProofBody,
  AuthenticatorSetup,
  AuthenticatorSetupBody,
  OtpRequestAccepted,
  RecoveryCodes,
  TurnOnAuthenticatorBody,
} from '@pulse/contracts';
import { emailedCode, type EmailedCode } from '@/features/auth/mutations';
import { api } from '@/lib/api';

/** The API sends it to the account's own address. `email` is only to show where to look. */
export async function emailSetupCode(email: string): Promise<EmailedCode> {
  return emailedCode(
    email,
    await api<OtpRequestAccepted>('POST', '/auth/authenticator/email-code'),
  );
}

/** A new secret for the app. Nothing changes until turnOn. */
export const startSetup = (body: AuthenticatorSetupBody) =>
  api<AuthenticatorSetup>('POST', '/auth/authenticator/setup', body);

export const turnOn = (body: TurnOnAuthenticatorBody) =>
  api<RecoveryCodes>('POST', '/auth/authenticator', body);

export const replaceRecoveryCodes = (body: AuthenticatorProofBody) =>
  api<RecoveryCodes>('POST', '/auth/authenticator/recovery-codes', body);

export const turnOff = (body: AuthenticatorProofBody) =>
  api<void>('POST', '/auth/authenticator/turn-off', body);
