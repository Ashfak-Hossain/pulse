import fc from 'fast-check';
import { cellsWithin } from '@pulse/geo';
import { describe, expect, it } from 'vitest';
import { candidatePairs, DEFAULT_PARAMS, type TripRequest } from '../src/index.js';
import { homeAt, MINUTE, request, requestsArb } from './support.js';

// The oracle: check every pair against the definition
function bruteForce(requests: readonly TripRequest[]): Array<[number, number]> {
  const { ringK, minOverlapMs } = DEFAULT_PARAMS;
  const pairs: Array<[number, number]> = [];

  requests.forEach((a, i) => {
    requests.forEach((b, j) => {
      if (j <= i || a.direction !== b.direction) return;
      if (!cellsWithin(a.homeCell, ringK).includes(b.homeCell)) return;
      const overlap = Math.min(a.windowEnd, b.windowEnd) - Math.max(a.windowStart, b.windowStart);
      if (overlap >= minOverlapMs) pairs.push([i, j]);
    });
  });

  return pairs;
}

describe('candidatePairs', () => {
  it('pairs neighbours whose windows overlap, and nobody else', () => {
    const requests = [
      request('near', { homeCell: homeAt(2) }),
      request('next door', { homeCell: homeAt(2.3) }),
      request('far away', { homeCell: homeAt(-6) }),
      request('other way', { homeCell: homeAt(2), direction: 'to_campus' }),
      request('later', { homeCell: homeAt(2), windowStart: 26 * MINUTE, windowEnd: 60 * MINUTE }),
    ];

    // `later` shares only 4 minutes with the first two, one short of the minimum
    expect(candidatePairs(requests, DEFAULT_PARAMS)).toEqual([[0, 1]]);
  });

  it('matches the brute-force check on random mornings', () => {
    fc.assert(
      fc.property(requestsArb(40), (requests) => {
        expect(candidatePairs(requests, DEFAULT_PARAMS)).toEqual(bruteForce(requests));
      }),
    );
  });
});
