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
