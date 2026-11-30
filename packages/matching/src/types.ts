import type { Cell, Distance } from '@pulse/geo';

export type Direction = 'to_campus' | 'from_campus';

export type Gender = 'female' | 'male' | 'unspecified';

// One open trip request, joined with the rider's gender by the shell
export interface TripRequest {
  readonly id: string;
  readonly userId: string;
  readonly direction: Direction;
  // The non-campus end, H3 resolution 8
  readonly homeCell: Cell;
  // When the rider can leave, epoch milliseconds
  readonly windowStart: number;
  readonly windowEnd: number;
  // Modes the rider accepts; a group needs one that every member accepts
  readonly modes: readonly string[];
  readonly gender: Gender;
  readonly genderPref: 'any' | 'same_gender';
  // Extra distance in the vehicle the rider accepts, as a percentage of riding alone
  readonly maxDetourPct: number;
}

export interface MatchParams {
  // Rings searched around a home: 3 rings is about 2.5 km at resolution 8
  readonly ringK: number;
  // The shortest shared time window that still counts
  readonly minOverlapMs: number;
  // Passenger seats per shared mode. A mode missing here never carries a group.
  readonly modeSeats: Readonly<Record<string, number>>;
}

export const DEFAULT_PARAMS: MatchParams = {
  ringK: 3,
  minOverlapMs: 5 * 60_000,
  modeSeats: { rickshaw: 2, cng: 3, ride_hail_car: 4 },
};

// Everything a batch needs besides the requests
export interface MatchContext {
  readonly gateCell: Cell;
  readonly dist: Distance;
  readonly isBlocked: (userA: string, userB: string) => boolean;
  readonly params: MatchParams;
}
