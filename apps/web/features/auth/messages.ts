import { ApiRequestError } from '@/lib/api';
import { errorMessage } from '@/lib/error-message';
import { UnknownCampusError } from './mutations';

export const WEAK_PASSWORD_MESSAGE =
  'This password is too easy to guess. Leave out your name and university, and try a few random words.';

export function isApiError(error: unknown, code: string): boolean {
  return error instanceof ApiRequestError && error.code === code;
}

export function sendCodeMessage(error: unknown): string {
  if (error instanceof UnknownCampusError) {
    return 'Pulse is not at this university yet. Check the part after the @.';
  }
  if (error instanceof ApiRequestError && error.status === 503) {
    return 'We could not send the code. Try again in a moment.';
  }
  return errorMessage(error);
}

export function wrongCodeMessage(error: unknown): string {
  // The API gives one answer for wrong, expired and used, so a guesser learns nothing
  if (error instanceof ApiRequestError && error.status === 400) {
    return 'That code is wrong or too old. Check the email, or send a new code.';
  }
  return errorMessage(error);
}

export function signInMessage(error: unknown): string {
  // One answer here too: saying which of the two is wrong would tell who has an account
  if (isApiError(error, 'INVALID_CREDENTIALS')) return 'Wrong email or password.';
  return errorMessage(error);
}

export function authenticatorCodeMessage(error: unknown, code: string): string {
  const fromApp = /^\d{6}$/.test(code);
  if (isApiError(error, 'WRONG_CODE')) {
    return fromApp
      ? 'That code is wrong or already used. Try the next one your app shows.'
      : 'That recovery code is wrong or already used.';
  }
  // Recovery codes are counted apart, so they still work when the app's tries are used up
  if (fromApp && error instanceof ApiRequestError && error.status === 429) {
    return `${errorMessage(error)} Or use a recovery code.`;
  }
  return errorMessage(error);
}
