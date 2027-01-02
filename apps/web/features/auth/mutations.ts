import {
  isAdminRole,
  type CampusLookupResult,
  type CodePurpose,
  type OtpRequestAccepted,
  type RegisterBody,
  type ResetPasswordBody,
  type SignedInOrChallenge,
  type SignInBody,
  type SignInCodeBody,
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

export type CodeRequest = { email: string; purpose: CodePurpose };
/** What the page keeps about a code that we emailed. */
export type EmailedCode = { email: string; requestId: string; minutes: number; sentAt: number };
/** One for register or reset, with what it takes to send it again. */
export type SentCode = EmailedCode & CodeRequest & { campusName: string };

export function useSendCode() {
  return useMutation({ mutationFn: sendCode });
}

/** The campus is null when Pulse is not at that university. */
export function lookUpCampus(email: string): Promise<CampusLookupResult> {
  return api<CampusLookupResult>('POST', '/campuses/lookup', { email });
}

export async function sendCode({ email, purpose }: CodeRequest): Promise<SentCode> {
  // The code request answers "accepted" for any address, so ask first: otherwise someone who typed
  // their private email waits for a code that never comes
  const { campus } = await lookUpCampus(email);
  if (!campus) throw new UnknownCampusError();

  const accepted = await api<OtpRequestAccepted>('POST', '/auth/otp/request', { email, purpose });
  return { ...emailedCode(email, accepted), purpose, campusName: campus.name };
}

export function emailedCode(
  email: string,
  { expiresInSec, requestId }: OtpRequestAccepted,
): EmailedCode {
  return { email, requestId, minutes: Math.round(expiresInSec / 60), sentAt: Date.now() };
}

export const useSignIn = () => useStartSession<SignInBody>('/auth/sign-in');
export const useSignInCode = () =>
  useStartSession<SignInCodeBody>('/auth/sign-in/authenticator', { withCode: true });
export const useRegister = () => useStartSession<RegisterBody>('/auth/register');
export const useResetPassword = () => useStartSession<ResetPasswordBody>('/auth/password/reset');

// Registering always signs the person in. For an account with an authenticator app, sign-in and reset
// answer a challenge instead, and the form shows the second step
function useStartSession<Body>(path: string, { withCode = false } = {}) {
  return useMutation({
    // Forgets the password and the challenge as soon as the form is gone, not 5 minutes later
    gcTime: 0,
    mutationFn: (body: Body) => api<SignedInOrChallenge>('POST', path, body),
    // Here, not in the form: the cookies are set, so it must run even if the form has gone
    onSuccess: (answer) => {
      if ('challenge' in answer) return;
      tellOtherTabs();
      // Signed in without a code, so this admin has no authenticator app yet. Admin pages need one
      const needsApp = !withCode && isAdminRole(answer.user.role);
      loadPage(needsApp ? '/settings/authenticator' : nextPath(window.location.search));
    },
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
