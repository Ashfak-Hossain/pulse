import fc from 'fast-check';
import { cellsWithin } from '@pulse/geo';
import { describe, expect, it } from 'vitest';
import { groupRoute, isFeasible, planPairs, type TripRequest } from '../src/index.js';
import { bestTotalWeight, context, GATE, homeAt, MINUTE, request } from './support.js';

const ctx = context();

// A busy quarter of an hour: up to 10 riders around one neighbourhood, so most of them have
// several possible partners; paired with the same riders shuffled
const crowdAndShuffledArb = fc
  .array(
    fc.record({
      direction: fc.constantFrom('to_campus' as const, 'from_campus' as const),
      northKm: fc.double({ min: 1, max: 4, noNaN: true }),
      eastKm: fc.double({ min: -1, max: 1, noNaN: true }),
      startSlot: fc.integer({ min: 0, max: 3 }),
      gender: fc.constantFrom('female' as const, 'male' as const),
      genderPref: fc.constantFrom('any' as const, 'any' as const, 'same_gender' as const),
      maxDetourPct: fc.integer({ min: 10, max: 60 }),
    }),
    { maxLength: 10 },
  )
  .map((riders) =>
    riders.map(({ northKm, eastKm, startSlot, ...rest }, at) =>
      request(`r${at}`, {
        ...rest,
        homeCell: homeAt(northKm, eastKm),
        windowStart: startSlot * 5 * MINUTE,
        windowEnd: (startSlot * 5 + 15) * MINUTE,
      }),
    ),
  )
  .chain((crowd) =>
    fc.tuple(fc.constant(crowd), fc.shuffledSubarray(crowd, { minLength: crowd.length })),
  );

// Every pair worth forming, found without candidatePairs: close enough, feasible, and saving metres
function usefulPairs(requests: readonly TripRequest[]): Array<[number, number, number]> {
  return requests.flatMap((a, i) =>
    requests.slice(i + 1).flatMap((b, offset): Array<[number, number, number]> => {
      const near = cellsWithin(a.homeCell, ctx.params.ringK).includes(b.homeCell);
      if (!near || !isFeasible([a, b], ctx)) return [];
      const { savedMetres } = groupRoute([a, b], ctx);
      return savedMetres > 0 ? [[i, i + 1 + offset, savedMetres]] : [];
    }),
  );
}

describe('planPairs', () => {
  it('pairs neighbours and leaves the odd one out alone', () => {
    const requests = [
      request('c', { homeCell: homeAt(-3) }),
      request('b', { homeCell: homeAt(3) }),
      request('a', { homeCell: homeAt(3) }),
    ];

    const plan = planPairs(requests, ctx);

    expect(plan.map(({ members }) => members.map((m) => m.id))).toEqual([['a', 'b']]);
    expect(plan[0]?.route).toEqual(groupRoute(requests.slice(1), ctx));
  });

  it('leaves riders apart when sharing saves nothing', () => {
    const atTheGate = ['a', 'b'].map((id) => request(id, { homeCell: GATE }));

    expect(isFeasible(atTheGate, ctx)).toBe(true);
    expect(planPairs(atTheGate, ctx)).toEqual([]);
  });

  it('leaves riders apart who live too far from each other, even on the same road', () => {
    const requests = [1, 4.5].map((km) => request(`${km} km`, { homeCell: homeAt(km) }));

    expect(isFeasible(requests, ctx)).toBe(true);
    expect(planPairs(requests, ctx)).toEqual([]);
  });

  it('saves as much as the best set of pairs, in any input order', () => {
    fc.assert(
      fc.property(crowdAndShuffledArb, ([requests, shuffled]) => {
        const plan = planPairs(requests, ctx);

        const matchedIds = plan.flatMap(({ members }) => members.map((m) => m.id));
        expect(new Set(matchedIds).size).toBe(matchedIds.length);
        expect(plan.every(({ members }) => isFeasible(members, ctx))).toBe(true);

        // The best total also means that no two riders left over could still save together
        const saved = plan.reduce((sum, { route }) => sum + route.savedMetres, 0);
        expect(saved).toBe(bestTotalWeight(requests.length, usefulPairs(requests)));

        expect(planPairs(shuffled, ctx)).toEqual(plan);
      }),
      { numRuns: 300 },
    );
  });
});
