import type {
  CampusLookupResult,
  OtpRequestAccepted,
  OtpVerifyBody,
  OtpVerifyResult,
} from '@pulse/contracts';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/error-message';
import { loadPage } from '@/lib/load-page';
import { nextPath } from '@/lib/next-path';
import { tellOtherTabs } from '@/lib/other-tabs';

/** The address belongs to no campus on Pulse. */
export class UnknownCampusError extends Error {
  override readonly name = 'UnknownCampusError';
}

export type SentCode = { email: string; requestId: string; minutes: number; sentAt: number };

export function useSendCode() {
  return useMutation({ mutationFn: sendCode });
}

/** The campus is null when Pulse is not at that university. */
export function lookUpCampus(email: string): Promise<CampusLookupResult> {
  return api<CampusLookupResult>('POST', '/campuses/lookup', { email });
}

async function sendCode(email: string): Promise<SentCode> {
  // The code request answers "accepted" for any address, so ask first: otherwise someone who typed
  // their private email waits for a code that never comes
  const { campus } = await lookUpCampus(email);
  if (!campus) throw new UnknownCampusError();

  const { expiresInSec, requestId } = await api<OtpRequestAccepted>('POST', '/auth/otp/request', {
    email,
  });
  return { email, requestId, minutes: Math.round(expiresInSec / 60), sentAt: Date.now() };
}

export type Name = { firstName: string; lastName: string };

/** Signs in with the code. A name is saved only to an account that has not finished its profile. */
export function useVerifyCode(name?: Name) {
  return useMutation({
    mutationFn: async (body: OtpVerifyBody) => {
      const { user } = await api<OtpVerifyResult>('POST', '/auth/otp/verify', body);
      // Now, not after the name: from here on the cookies are the new person's
      tellOtherTabs();
      if (!name || user.status !== 'pending_profile') return;
      // The code is used up and they are signed in, so a failure here must not stop them.
      // Onboarding asks for a name that is missing
      await api('PATCH', '/me', name, { signal: AbortSignal.timeout(5_000) }).catch(
        () => undefined,
      );
    },
    // Here, not in the form: the cookies are set, so it must run even if the form has gone
    onSuccess: () => loadPage(nextPath(window.location.search)),
  });
}

export function useSignOut() {
  return useMutation({
    // keepalive: finished even if the tab closes right after the click
    mutationFn: () => api('POST', '/auth/sign-out', undefined, { keepalive: true }),
    onSuccess: () => {
      tellOtherTabs();
      loadPage('/sign-in');
    },
    // Stays until closed: on a shared computer, someone would walk away thinking it worked
    onError: (error) =>
      toast.error('You are still signed in', {
        description: errorMessage(error),
        duration: Infinity,
        closeButton: true,
      }),
  });
}
