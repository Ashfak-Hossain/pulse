import { cellsWithin } from '@pulse/geo';
import type { Direction, MatchParams, TripRequest } from './types.js';

interface Waiting {
  readonly request: TripRequest;
  readonly index: number;
}

// Finds the pairs of requests that are worth checking as a shared ride.
//
// Checking every request against every other one is slow: 3,000 requests make 4.5 million pairs,
// and almost all of them are hopeless because the two riders live far apart or leave at different
// times. So a pair is only worth checking when both riders
//   - travel in the same direction,
//   - live within `ringK` H3 cells of each other (3 rings is about 2.5 km), and
//   - can both leave during the same stretch of at least `minOverlapMs` (5 minutes).
//
// It works like a queue. Requests arrive in order of start time. Each one looks only at the
// requests still waiting in nearby cells, pairs up with the ones whose time fits, then waits in
// its own cell for later arrivals.
//
// Returns pairs of indexes into `requests`, smaller index first, sorted.
// Cost: O(n log n) for the sort, plus the nearby cells looked at and the pairs found.
export function candidatePairs(
  requests: readonly TripRequest[],
  params: MatchParams,
): Array<[number, number]> {
  const { ringK, minOverlapMs } = params;
  const waitingByBucket = new Map<string, Waiting[]>();
  const pairs: Array<[number, number]> = [];

  for (const arriving of sortByStartTime(requests)) {
    const { request } = arriving;

    // A window shorter than five minutes can never share five minutes with anyone
    if (request.windowEnd - request.windowStart < minOverlapMs) continue;

    for (const cell of cellsWithin(request.homeCell, ringK)) {
      const key = bucketKey(request.direction, cell);
      const waiting = waitingByBucket.get(key);
      if (!waiting) continue;

      // Everyone waiting started earlier, so the time two riders share runs from now until the
      // first window closes. A window that closes too soon for this request also closes too soon
      // for every later one, so it leaves the queue for good.
      const stillWaiting = waiting.filter(
        (other) => other.request.windowEnd - request.windowStart >= minOverlapMs,
      );
      waitingByBucket.set(key, stillWaiting);

      for (const other of stillWaiting) {
        pairs.push(smallerFirst(other.index, arriving.index));
      }
    }

    const ownKey = bucketKey(request.direction, request.homeCell);
    const ownBucket = waitingByBucket.get(ownKey);
    if (ownBucket) ownBucket.push(arriving);
    else waitingByBucket.set(ownKey, [arriving]);
  }

  return pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

// Earliest start first; equal starts keep their input order
function sortByStartTime(requests: readonly TripRequest[]): Waiting[] {
  return requests
    .map((request, index) => ({ request, index }))
    .sort((a, b) => a.request.windowStart - b.request.windowStart || a.index - b.index);
}

function bucketKey(direction: Direction, cell: string): string {
  return `${direction} ${cell}`;
}

function smallerFirst(a: number, b: number): [number, number] {
  return a < b ? [a, b] : [b, a];
}
