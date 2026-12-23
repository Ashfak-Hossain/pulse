import { ApiRequestError } from '@/lib/api';
import { errorMessage } from '@/lib/error-message';
import { UnknownCampusError } from './mutations';

export function sendCodeMessage(error: unknown): string {
  if (error instanceof UnknownCampusError) {
    return 'Pulse is not at this university yet. Check the part after the @.';
  }
  if (error instanceof ApiRequestError && error.status === 503) {
    return 'We could not send the code. Try again in a moment.';
  }
  return errorMessage(error);
}

export function verifyCodeMessage(error: unknown): string {
  // The API gives one answer for wrong, expired and used, so a guesser learns nothing
  if (error instanceof ApiRequestError && error.status === 400) {
    return 'That code is wrong or too old. Check the email, or send a new code.';
  }
  return errorMessage(error);
}
