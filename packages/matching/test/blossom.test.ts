import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { maxWeightMatching, type WeightedEdge } from '../src/index.js';
import { bestTotalWeight } from './support.js';

// Graphs on up to 10 vertices. Small weights give many ties, which is where blossoms form and open
// up again; large ones look like real savings in metres.
const randomGraphArb = fc
  .record({ vertexCount: fc.integer({ min: 2, max: 10 }), maxWeight: fc.constantFrom(4, 12, 5000) })
  .chain(({ vertexCount, maxWeight }) => {
    const allPairs = Array.from({ length: vertexCount }, (_, a) =>
      Array.from({ length: vertexCount - a - 1 }, (_, i) => [a, a + 1 + i] as const),
    ).flat();

    return fc.record({
      vertexCount: fc.constant(vertexCount),
      edges: fc
        .shuffledSubarray(allPairs)
        .chain((pairs) =>
          fc.tuple(
            ...pairs.map(([a, b]) =>
              fc.integer({ min: 1, max: maxWeight }).map((weight): WeightedEdge => [a, b, weight]),
            ),
          ),
        ),
    });
  });

// A heavy 5-cycle with lighter edges hanging off it. Blossoms here often open in the middle of a
// search and are entered again at another vertex, which random graphs almost never do.
const cycleWithTailsArb = fc
  .record({
    cycle: fc.array(fc.integer({ min: 42, max: 52 }), { minLength: 5, maxLength: 5 }),
    tails: fc.array(
      fc.record({
        onCycle: fc.nat(4),
        weight: fc.integer({ min: 20, max: 40 }),
        other: fc.nat(9),
        otherWeight: fc.integer({ min: 3, max: 40 }),
      }),
      { minLength: 5, maxLength: 5 },
    ),
  })
  .map(({ cycle, tails }) => {
    const weights = new Map<string, WeightedEdge>();
    const add = (a: number, b: number, weight: number) => {
      const [low, high] = a < b ? [a, b] : [b, a];
      if (low !== high) weights.set(`${low}-${high}`, [low, high, weight]);
    };
    cycle.forEach((weight, i) => add(i, (i + 1) % 5, weight));
    tails.forEach(({ onCycle, weight, other, otherWeight }, i) => {
      add(onCycle, 5 + i, weight);
      add(other, 5 + i, otherWeight);
    });
    return { vertexCount: 10, edges: [...weights.values()] };
  });

describe('maxWeightMatching', () => {
  it.each<{ name: string; vertexCount: number; edges: WeightedEdge[]; expected: number[][] }>([
    { name: 'nothing to match', vertexCount: 3, edges: [], expected: [] },
    { name: 'one edge', vertexCount: 2, edges: [[1, 0, 5]], expected: [[0, 1]] },
    {
      name: 'a triangle: only its heaviest edge',
      vertexCount: 3,
      edges: [
        [0, 1, 5],
        [1, 2, 7],
        [0, 2, 6],
      ],
      expected: [[1, 2]],
    },
    {
      name: 'one heavy edge over two light ones',
      vertexCount: 4,
      edges: [
        [0, 1, 5],
        [1, 2, 11],
        [2, 3, 5],
      ],
      expected: [[1, 2]],
    },
    {
      name: 'two edges over the heaviest one, which greedy would take',
      vertexCount: 4,
      edges: [
        [0, 1, 6],
        [1, 2, 10],
        [2, 3, 6],
      ],
      expected: [
        [0, 1],
        [2, 3],
      ],
    },
    {
      name: 'a 5-cycle with a tail, which has to shrink into a blossom',
      vertexCount: 6,
      edges: [
        [0, 1, 8],
        [1, 2, 8],
        [2, 3, 8],
        [3, 4, 8],
        [4, 0, 8],
        [2, 5, 7],
      ],
      expected: [
        [0, 1],
        [2, 5],
        [3, 4],
      ],
    },
  ])('matches $name', ({ vertexCount, edges, expected }) => {
    expect(maxWeightMatching(vertexCount, edges)).toEqual(expected);
  });

  it('refuses weights that are not whole numbers', () => {
    expect(() => maxWeightMatching(2, [[0, 1, 1.5]])).toThrow(RangeError);
  });

  it('is a valid matching with the same total as the brute-force search', () => {
    fc.assert(
      fc.property(fc.oneof(randomGraphArb, cycleWithTailsArb), ({ vertexCount, edges }) => {
        const weights = new Map(edges.map(([a, b, weight]) => [`${a}-${b}`, weight]));
        const matching = maxWeightMatching(vertexCount, edges);

        const used = matching.flat();
        expect(new Set(used).size).toBe(used.length);

        // NaN if the matching invents an edge, so the comparison fails
        const total = matching.reduce((sum, [a, b]) => sum + (weights.get(`${a}-${b}`) ?? NaN), 0);
        expect(total).toBe(bestTotalWeight(vertexCount, edges));
      }),
      { numRuns: 3000 },
    );
  });
});
