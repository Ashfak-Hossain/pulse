import { describe, expect, it } from 'vitest';
import { nextPath } from './next-path';

const search = (next: string) => `?${new URLSearchParams({ next }).toString()}`;

describe('nextPath', () => {
  it.each(['/home', '/trips/42?tab=chat#last', '/go?to=//campus'])('keeps %s', (path) => {
    expect(nextPath(search(path))).toBe(path);
  });

  it.each([
    'https://evil.test',
    '//evil.test',
    '/\\evil.test',
    '/\t/evil.test',
    '/.//evil.test',
    '/x/..//evil.test',
    '//',
    'javascript:alert(1)',
    'evil.test',
    '',
  ])('refuses %j', (path) => {
    expect(nextPath(search(path))).toBe('/home');
  });

  it('goes home without one', () => {
    expect(nextPath('')).toBe('/home');
  });
});
