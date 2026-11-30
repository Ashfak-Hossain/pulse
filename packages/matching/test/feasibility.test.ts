import fc from 'fast-check';
import type { Distance } from '@pulse/geo';
import { describe, expect, it } from 'vitest';
import { blockChecker, groupRoute, isFeasible } from '../src/index.js';
import { context, homeAt, MINUTE, request } from './support.js';

// 2–3 riders who agree on direction, mode and gender, so most groups reach the route and detour
// checks; paired with the same riders shuffled
const groupAndShuffledArb = fc
  .record({
    direction: fc.constantFrom('to_campus' as const, 'from_campus' as const),
    riders: fc.array(
      fc.record({
        northKm: fc.double({ min: -1.5, max: 1.5, noNaN: true }),
        eastKm: fc.double({ min: -1.5, max: 1.5, noNaN: true }),
        startSlot: fc.integer({ min: 0, max: 4 }),
        widthMin: fc.integer({ min: 10, max: 60 }),
        maxDetourPct: fc.integer({ min: 0, max: 60 }),
      }),
      { minLength: 2, maxLength: 3 },
    ),
  })
  .map(({ direction, riders }) =>
    riders.map(({ northKm, eastKm, startSlot, widthMin, maxDetourPct }, at) =>
      request(`r${at}`, {
        direction,
        homeCell: homeAt(northKm, eastKm),
        windowStart: startSlot * 5 * MINUTE,
        windowEnd: (startSlot * 5 + widthMin) * MINUTE,
        maxDetourPct,
      }),
    ),
  )
  .chain((group) =>
    fc.tuple(fc.constant(group), fc.shuffledSubarray(group, { minLength: group.length })),
  );

// One-way road metres between named cells, written "from>to"
function tableDistance(metres: Record<string, number>): Distance {
  return {
    between: (from, to) => ({
      metres: from === to ? 0 : (metres[`${from}>${to}`] ?? Infinity),
      seconds: 0,
    }),
    misses: () => 0,
  };
}

// From campus: b sits 300 m past a, so dropping a first costs b 100 m (8.3%) extra
const fromGate = tableDistance({
  'g>a': 1000,
  'g>b': 1200,
  'a>b': 300,
  'b>a': 300,
});

const near = request('a', { homeCell: 'a', userId: 'user-a' });
const past = request('b', { homeCell: 'b', userId: 'user-b' });

describe('isFeasible', () => {
  it('accepts two riders from the same cell with everything in common', () => {
    expect(isFeasible([request('a'), request('b')], context())).toBe(true);
  });

  it('needs a shared mode with a seat for everyone', () => {
    const rickshaw = { modes: ['rickshaw'] };
    const three = [request('a', rickshaw), request('b', rickshaw), request('c', rickshaw)];

    expect(isFeasible(three.slice(0, 2), context())).toBe(true);
    expect(isFeasible(three, context())).toBe(false);
    expect(isFeasible([request('a'), request('b', rickshaw)], context())).toBe(false);
    // Own cars need a driver: no seats until S39
    const ownCar = { modes: ['own_car'] };
    expect(isFeasible([request('a', ownCar), request('b', ownCar)], context())).toBe(false);
  });

  it('needs at least five shared minutes', () => {
    const at = (start: number) =>
      request('b', { windowStart: start * MINUTE, windowEnd: 60 * MINUTE });

    expect(isFeasible([request('a'), at(25)], context())).toBe(true);
    expect(isFeasible([request('a'), at(26)], context())).toBe(false);
  });

  it("keeps everyone's extra distance within their own limit", () => {
    const ctx = context({ gateCell: 'g', dist: fromGate });

    expect(isFeasible([near, { ...past, maxDetourPct: 10 }], ctx)).toBe(true);
    expect(isFeasible([near, { ...past, maxDetourPct: 5 }], ctx)).toBe(false);
  });

  it('honours same-gender requests, and unspecified never counts as a match', () => {
    const same = { genderPref: 'same_gender' as const };
    const female = request('a', same);

    expect(isFeasible([female, request('b', { gender: 'female' })], context())).toBe(true);
    expect(isFeasible([female, request('b', { gender: 'male' })], context())).toBe(false);
    const unspecified = { ...same, gender: 'unspecified' as const };
    expect(isFeasible([request('a', unspecified), request('b', unspecified)], context())).toBe(
      false,
    );
    expect(isFeasible([request('a'), request('b', { gender: 'male' })], context())).toBe(true);
  });

  it('never groups people where either one blocked the other', () => {
    const ctx = context({ isBlocked: blockChecker([['user-b', 'user-a']]) });

    expect(isFeasible([request('a'), request('b')], ctx)).toBe(false);
    expect(isFeasible([request('a'), request('c')], ctx)).toBe(true);
  });

  it('never repeats a request or a rider, and never mixes directions', () => {
    const a = request('a');

    expect(isFeasible([a, a], context())).toBe(false);
    expect(isFeasible([a, request('b', { userId: a.userId })], context())).toBe(false);
    expect(isFeasible([a, request('b', { direction: 'to_campus' })], context())).toBe(false);
  });

  it('gives the same answer for any member order', () => {
    fc.assert(
      fc.property(groupAndShuffledArb, ([group, shuffled]) => {
        const ctx = context();
        expect(isFeasible(shuffled, ctx)).toBe(isFeasible(group, ctx));
      }),
    );
  });
});

describe('groupRoute', () => {
  it('drops the nearer rider first from campus and reports the saving', () => {
    const route = groupRoute([past, near], context({ gateCell: 'g', dist: fromGate }));

    expect(route).toEqual({
      stops: [
        { requestId: 'a', soloMetres: 1000, rideMetres: 1000 },
        { requestId: 'b', soloMetres: 1200, rideMetres: 1300 },
      ],
      metres: 1300,
      savedMetres: 900,
    });
  });

  it('drives to campus on the reverse legs and lists stops in pick-up order', () => {
    // Legs out of the gate are absurd on purpose: a route to campus must never use them
    const toGate = tableDistance({
      'a>g': 1000,
      'b>g': 2000,
      'b>a': 300,
      'a>b': 5000,
      'g>a': 9000,
      'g>b': 9000,
    });
    const inbound = { direction: 'to_campus' as const };

    const route = groupRoute(
      [
        { ...near, ...inbound },
        { ...past, ...inbound },
      ],
      context({ gateCell: 'g', dist: toGate }),
    );

    expect(route).toEqual({
      stops: [
        { requestId: 'b', soloMetres: 2000, rideMetres: 1300 },
        { requestId: 'a', soloMetres: 1000, rideMetres: 1000 },
      ],
      metres: 1300,
      savedMetres: 1700,
    });
  });

  it('does not depend on member order, and its numbers add up', () => {
    fc.assert(
      fc.property(groupAndShuffledArb, ([group, shuffled]) => {
        const ctx = context();
        const route = groupRoute(group, ctx);
        expect(groupRoute(shuffled, ctx)).toEqual(route);

        const soloTotal = route.stops.reduce((sum, stop) => sum + stop.soloMetres, 0);
        expect(route.savedMetres).toBe(soloTotal - route.metres);
        // The rider dropped last (from campus) or picked up first (to campus) rides the whole route
        const longest = group[0]?.direction === 'to_campus' ? route.stops[0] : route.stops.at(-1);
        expect(longest?.rideMetres).toBe(route.metres);
      }),
    );
  });
});
