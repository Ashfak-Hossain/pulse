import { ApiRequestError } from './api';

/** What to tell the user about a failed request, when the screen has nothing more exact to say. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 0) return 'No connection. Check your internet and try again.';
    if (error.status === 401) return 'You have been signed out. Sign in again.';
    if (error.status === 429) return `Too many tries. Try again in ${wait(error.retryAfterSec)}.`;
  }
  return 'Something went wrong on our side. Try again in a moment.';
}

function wait(seconds = 60): string {
  if (seconds <= 60) return 'a minute';
  // Not from 60 minutes on: 61 would read as 2 hours
  if (seconds <= 90 * 60) return `${Math.ceil(seconds / 60)} minutes`;
  return `${Math.ceil(seconds / 3600)} hours`;
}
