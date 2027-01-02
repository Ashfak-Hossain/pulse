import { maxWeightMatching, type WeightedEdge } from './blossom.js';
import { candidatePairs } from './candidates.js';
import { byId, feasibleRoute, type GroupRoute } from './feasibility.js';
import type { MatchContext, TripRequest } from './types.js';

// Riders who share one vehicle, and the route it drives
export interface PlannedGroup {
  readonly members: readonly TripRequest[];
  readonly route: GroupRoute;
}

// Splits the open requests into the pairs that together save the most road distance.
//
// Every pair of near neighbours that may ride together and saves something becomes an edge,
// weighted by the metres it saves. The matching then picks the best edges, with every rider in at
// most one. Requests in no pair are simply missing from the result.
//
// The same requests give the same pairs, whatever order they come in.
// Cost: the candidate search, one two-stop route per candidate, and O(n³) for the matching.
export function planPairs(requests: readonly TripRequest[], ctx: MatchContext): PlannedGroup[] {
  const sorted = [...requests].sort(byId);
  const edges: WeightedEdge[] = [];
  const groups = new Map<string, PlannedGroup>();

  for (const [i, j] of candidatePairs(sorted, ctx.params)) {
    const members = [i, j].flatMap((index) => sorted[index] ?? []);
    const route = feasibleRoute(members, ctx);
    if (!route || route.savedMetres <= 0) continue;
    edges.push([i, j, route.savedMetres]);
    groups.set(`${i} ${j}`, { members, route });
  }

  return maxWeightMatching(sorted.length, edges).flatMap(([i, j]) => groups.get(`${i} ${j}`) ?? []);
}
