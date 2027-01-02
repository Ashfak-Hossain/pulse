import fc from 'fast-check';
import { makeDistance, toCell, type Point } from '@pulse/geo';
import { DEFAULT_PARAMS, type MatchContext, type TripRequest } from '../src/index.js';

export const AIUB: Point = { lat: 23.8223, lng: 90.4277 };
export const GATE = toCell(AIUB);
export const MINUTE = 60_000;

// A home `northKm` north and `eastKm` east of the campus (1° of latitude ≈ 111 km)
export function homeAt(northKm: number, eastKm = 0): string {
  return toCell({ lat: AIUB.lat + northKm / 111, lng: AIUB.lng + eastKm / 102 });
}

// A request that fits with any other default request; tests override what they check
export function request(id: string, overrides: Partial<TripRequest> = {}): TripRequest {
  return {
    id,
    userId: `user-${id}`,
    direction: 'from_campus',
    homeCell: homeAt(2),
    windowStart: 0,
    windowEnd: 30 * MINUTE,
    modes: ['cng'],
    gender: 'female',
    genderPref: 'any',
    maxDetourPct: 30,
    ...overrides,
  };
}

// Straight-line road estimates around the gate, nobody blocked
export function context(overrides: Partial<MatchContext> = {}): MatchContext {
  return {
    gateCell: GATE,
    dist: makeDistance(new Map()),
    isBlocked: () => false,
    params: DEFAULT_PARAMS,
    ...overrides,
  };
}

// Requests within about 4 km of campus over a 4-hour morning, with distinct ids and users
export const requestsArb = (maxLength: number) =>
  fc
    .array(
      fc.record({
        direction: fc.constantFrom('to_campus' as const, 'from_campus' as const),
        northKm: fc.double({ min: -4, max: 4, noNaN: true }),
        eastKm: fc.double({ min: -4, max: 4, noNaN: true }),
        startSlot: fc.integer({ min: 0, max: 48 }),
        widthMin: fc.integer({ min: 0, max: 120 }),
        modes: fc.subarray(['rickshaw', 'cng', 'ride_hail_car', 'own_car'], { minLength: 1 }),
        gender: fc.constantFrom('female' as const, 'male' as const, 'unspecified' as const),
        genderPref: fc.constantFrom('any' as const, 'same_gender' as const),
        maxDetourPct: fc.integer({ min: 0, max: 60 }),
      }),
      { maxLength },
    )
    .map((rows) =>
      rows.map(({ northKm, eastKm, startSlot, widthMin, ...rest }, at) =>
        request(`r${String(at).padStart(3, '0')}`, {
          ...rest,
          homeCell: homeAt(northKm, eastKm),
          windowStart: startSlot * 5 * MINUTE,
          windowEnd: (startSlot * 5 + widthMin) * MINUTE,
        }),
      ),
    );

// The oracle for matchings: the best total weight over every possible matching. The highest vertex
// of a set either stays alone or takes one of its neighbours in the set; try all of them. A set of
// vertices is a bitmask, and best[set] remembers its answer, so keep the graphs small.
export function bestTotalWeight(
  vertexCount: number,
  edges: ReadonlyArray<readonly [number, number, number]>,
): number {
  const neighbours = Array.from({ length: vertexCount }, (): Array<[number, number]> => []);
  for (const [a, b, weight] of edges) {
    neighbours[Math.max(a, b)]?.push([1 << Math.min(a, b), weight]);
  }

  const best = [0];
  for (let set = 1; set < 1 << vertexCount; set++) {
    const highest = 31 - Math.clz32(set);
    const others = set ^ (1 << highest);
    let total = best[others] ?? NaN;
    for (const [bit, weight] of neighbours[highest] ?? []) {
      if (others & bit) total = Math.max(total, weight + (best[others ^ bit] ?? NaN));
    }
    best.push(total);
  }
  return best.at(-1) ?? NaN;
}
