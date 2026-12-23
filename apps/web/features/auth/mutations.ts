import type {
  CampusLookupResult,
  OtpRequestAccepted,
  OtpVerifyBody,
  OtpVerifyResult,
} from '@pulse/contracts';
import { useMutation } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { loadPage } from '@/lib/load-page';
import { nextPath } from '@/lib/next-path';

/** The address belongs to no campus on Pulse. */
export class UnknownCampusError extends Error {
  override readonly name = 'UnknownCampusError';
}

export type SentCode = { email: string; minutes: number; sentAt: number };

export function useSendCode() {
  return useMutation({ mutationFn: sendCode });
}

async function sendCode(email: string): Promise<SentCode> {
  // The code request answers "accepted" for any address, so ask first: otherwise someone who typed
  // their private email waits for a code that never comes
  const { campus } = await api<CampusLookupResult>('POST', '/campuses/lookup', { email });
  if (!campus) throw new UnknownCampusError();

  const { expiresInSec } = await api<OtpRequestAccepted>('POST', '/auth/otp/request', { email });
  return { email, minutes: Math.round(expiresInSec / 60), sentAt: Date.now() };
}

export function useVerifyCode() {
  return useMutation({
    mutationFn: (body: OtpVerifyBody) => api<OtpVerifyResult>('POST', '/auth/otp/verify', body),
    // Here, not in the form: the cookies are set, so it must run even if the form has gone
    onSuccess: () => loadPage(nextPath(window.location.search)),
  });
}
