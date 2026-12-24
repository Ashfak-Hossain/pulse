import { BROWSER_MARK_TTL_MS, knownBrowser, makeBrowserMark } from './caller.js';
import { deriveOtpKeys } from './otp-code.js';

const keys = deriveOtpKeys('a'.repeat(64));
const email = 'nusrat@aiub.test';
const from = (browserMark: string | undefined) => ({
  ip: '203.0.113.1',
  userAgent: undefined,
  browserMark,
});

describe('knownBrowser', () => {
  it('knows a marked browser by its own id', () => {
    const first = makeBrowserMark(keys, email);
    const second = makeBrowserMark(keys, email);
    expect(first).not.toContain('nusrat');
    expect(knownBrowser(keys, email, from(first))).toBe(first.split('.')[0]);
    expect(knownBrowser(keys, email, from(second))).not.toBe(first.split('.')[0]);
  });

  it('does not know a mark for another address, a changed one or one we did not sign', () => {
    const mark = makeBrowserMark(keys, email);
    const [id = '', madeAt = '', signed = ''] = mark.split('.');
    expect(knownBrowser(keys, 'other@aiub.test', from(mark))).toBeUndefined();
    expect(knownBrowser(deriveOtpKeys('b'.repeat(64)), email, from(mark))).toBeUndefined();
    const forgeries = [
      undefined,
      '',
      '..',
      id,
      `${id}.${madeAt}.`,
      `x${id}.${madeAt}.${signed}`,
      `${id}.${Number(madeAt) + 1}.${signed}`,
      `..${signed}`,
    ];
    for (const forged of forgeries) expect(knownBrowser(keys, email, from(forged))).toBeUndefined();
  });

  // The cookie's own age is only a wish: whoever copied it can keep it forever
  it('forgets a mark after 180 days', () => {
    vi.useFakeTimers();
    try {
      const mark = makeBrowserMark(keys, email);
      vi.advanceTimersByTime(BROWSER_MARK_TTL_MS - 1);
      expect(knownBrowser(keys, email, from(mark))).toBeDefined();
      vi.advanceTimersByTime(1);
      expect(knownBrowser(keys, email, from(mark))).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
