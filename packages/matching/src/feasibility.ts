import { bestOrder, MAX_STOPS, type Distance, type Leg } from '@pulse/geo';
import type { MatchContext, TripRequest } from './types.js';

// One rider's stop on a shared route
export interface Stop {
  readonly requestId: string;
  // Distance between the gate and their home if they rode alone
  readonly soloMetres: number;
  // Distance they actually sit in the shared vehicle
  readonly rideMetres: number;
}

// The shortest route for a group. Stops are in driving order: drop-offs when leaving campus,
// pick-ups when going to campus.
export interface GroupRoute {
  readonly stops: readonly Stop[];
  readonly metres: number;
  // Total solo distance minus the shared route: what pooling saves
  readonly savedMetres: number;
}

// Can these riders share one vehicle? Returns the route they would take, or null if they can't.
//
// Every rule has to hold. The cheap checks run first; the detour check runs last because it plans
// the route, which means trying every stop order.
// Cost: O(g²) for the checks plus O(g!) for the route, with at most 6 riders.
export function feasibleRoute(
  members: readonly TripRequest[],
  ctx: MatchContext,
): GroupRoute | null {
  // No vehicle seats more than bestOrder can plan for
  if (members.length === 0 || members.length > MAX_STOPS) return null;

  const rulesHold =
    eachRequestAndRiderOnce(members) &&
    allSameDirection(members) &&
    sharedModeHasSeats(members, ctx.params.modeSeats) &&
    windowsOverlapEnough(members, ctx.params.minOverlapMs) &&
    genderPreferencesMet(members) &&
    nobodyBlocked(members, ctx.isBlocked);
  if (!rulesHold) return null;

  const route = groupRoute(members, ctx);
  return detoursWithinLimits(members, route) ? route : null;
}

// The same check as `feasibleRoute`, when only yes or no matters. Same cost.
export function isFeasible(members: readonly TripRequest[], ctx: MatchContext): boolean {
  return feasibleRoute(members, ctx) !== null;
}

// Plans the shortest route for a group and works out what each rider gets from it.
//
// Leaving campus, the vehicle starts at the gate and drops riders off one by one. Going to campus
// is the same trip backwards: it picks riders up and ends at the gate. So instead of a second
// search, we flip every road distance (A→B becomes B→A), plan the trip as if it left the gate,
// and reverse the stop list at the end.
//
// All members must travel in the same direction.
// Cost: O(g!), trying every stop order, with at most 6 riders.
export function groupRoute(members: readonly TripRequest[], ctx: MatchContext): GroupRoute {
  const toCampus = members[0]?.direction === 'to_campus';
  const roads = rememberLegs(toCampus ? flipped(ctx.dist) : ctx.dist);

  // Sorting first means the same riders always get the same route, whatever order they came in
  const riders = [...members].sort(byId);
  const best = bestOrder(
    ctx.gateCell,
    riders.map((rider) => rider.homeCell),
    roads,
  );
  const ridersInDrivingOrder = best.order.flatMap((position) => riders[position] ?? []);

  const stops: Stop[] = [];
  let distanceSoFar = 0;
  let previousCell = ctx.gateCell;
  for (const rider of ridersInDrivingOrder) {
    distanceSoFar += roads.between(previousCell, rider.homeCell).metres;
    previousCell = rider.homeCell;
    stops.push({
      requestId: rider.id,
      soloMetres: roads.between(ctx.gateCell, rider.homeCell).metres,
      rideMetres: distanceSoFar,
    });
  }

  const soloTotal = stops.reduce((sum, stop) => sum + stop.soloMetres, 0);
  return {
    stops: toCampus ? stops.reverse() : stops,
    metres: best.metres,
    savedMetres: soloTotal - best.metres,
  };
}

// Builds `MatchContext.isBlocked` once per batch from the block list. A block works both ways:
// if either rider blocked the other, they never ride together.
export function blockChecker(
  blocks: Iterable<readonly [string, string]>,
): (userA: string, userB: string) => boolean {
  const blockedPairs = new Set<string>();
  for (const [a, b] of blocks) blockedPairs.add(pairKey(a, b));

  return (userA, userB) => blockedPairs.has(pairKey(userA, userB));
}

// The same request, or two requests from one rider, can't fill two seats
function eachRequestAndRiderOnce(members: readonly TripRequest[]): boolean {
  const requestIds = new Set(members.map((m) => m.id));
  const riderIds = new Set(members.map((m) => m.userId));
  return requestIds.size === members.length && riderIds.size === members.length;
}

function allSameDirection(members: readonly TripRequest[]): boolean {
  return members.every((m) => m.direction === members[0]?.direction);
}

// The group needs one mode every rider accepts, with a seat for each of them. A rickshaw seats 2,
// so three riders who only accept rickshaws can't share one.
function sharedModeHasSeats(
  members: readonly TripRequest[],
  modeSeats: Readonly<Record<string, number>>,
): boolean {
  const firstRiderModes = members[0]?.modes ?? [];

  return firstRiderModes.some((mode) => {
    const seats = modeSeats[mode] ?? 0;
    return seats >= members.length && members.every((m) => m.modes.includes(mode));
  });
}

// Everyone must be free to leave during one shared stretch, from the latest start to the earliest
// end, of at least `minOverlapMs`
function windowsOverlapEnough(members: readonly TripRequest[], minOverlapMs: number): boolean {
  const latestStart = Math.max(...members.map((m) => m.windowStart));
  const earliestEnd = Math.min(...members.map((m) => m.windowEnd));
  return earliestEnd - latestStart >= minOverlapMs;
}

// If anyone asked for same-gender riders, everyone must have the same declared gender.
// "unspecified" never counts as a match: that rider asked for someone they can be sure of.
function genderPreferencesMet(members: readonly TripRequest[]): boolean {
  const someoneAsked = members.some((m) => m.genderPref === 'same_gender');
  if (!someoneAsked) return true;

  const gender = members[0]?.gender;
  return gender !== 'unspecified' && members.every((m) => m.gender === gender);
}

function nobodyBlocked(
  members: readonly TripRequest[],
  isBlocked: MatchContext['isBlocked'],
): boolean {
  return members.every((a, i) => members.slice(i + 1).every((b) => !isBlocked(a.userId, b.userId)));
}

// Nobody may ride further than their own limit allows. With a 30% limit and a 10 km solo trip,
// the shared ride can be at most 13 km. A rider whose home is in the gate cell rides 0 m alone,
// so they allow no extra distance at all.
function detoursWithinLimits(members: readonly TripRequest[], route: GroupRoute): boolean {
  const limitPctById = new Map(members.map((m) => [m.id, m.maxDetourPct]));

  return route.stops.every((stop) => {
    const limitPct = limitPctById.get(stop.requestId) ?? 0;
    // Whole numbers on both sides, so there is no rounding at the limit
    return stop.rideMetres * 100 <= stop.soloMetres * (100 + limitPct);
  });
}

export function byId(a: TripRequest, b: TripRequest): number {
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

// Reads every road distance backwards, so a trip to campus can be planned from the gate
function flipped(roads: Distance): Distance {
  return { between: (from, to) => roads.between(to, from), misses: () => roads.misses() };
}

// bestOrder already looks up every leg. Remembering them means the stop list below reuses those
// legs instead of looking them up again, which would count a missing table entry twice.
function rememberLegs(roads: Distance): Distance {
  const legs = new Map<string, Leg>();

  return {
    between(from, to) {
      const key = `${from} ${to}`;
      const known = legs.get(key);
      if (known) return known;

      const leg = roads.between(from, to);
      legs.set(key, leg);
      return leg;
    },
    misses: () => roads.misses(),
  };
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a} ${b}` : `${b} ${a}`;
}
