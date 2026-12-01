# 0014 — Event enums may gain values; consumers deploy first

Status: proposed
Date: 2026-11-30

Extends ADR 0005 (the add-only rule); 0005 stays accepted as it is.

## Context

S82 adds the `platform_admin` role. `ProfileChanged.role` is an enum, and the add-only test of
ADR 0005 compared an enum as a whole, so adding a value counted as "retyped" and failed. Adding a
value is safe in one direction: every event already in Kafka still has one of the old values, so
a new reader reads all of them (backward compatible). It is not safe in the other: a consumer
built before the change parses an event with the new value as invalid, and the notifier loop logs
and skips such a record for good. On the compacted `profiles` topic that would lose the user's
latest snapshot for that consumer. Tolerant reading (unknown fields dropped) does not cover this:
the field is known, its value is not.

## Decision

An event enum may gain values in place, within the same event version. The add-only test checks
that every value of the baseline enum is still there and reports `enum value X removed`
otherwise; removing a value, or turning an enum into something else, stays breaking. Only a bare
`enum` is treated this way: a nullable enum (`anyOf`) is still compared as a whole, which is
strict but safe.

Because new values are not forward compatible, the order of a release is fixed: every consumer
that parses the enum ships before (or with) the first producer that writes the new value. Today
all producers and consumers are in this repository and deploy together, and nothing consumes
`profiles` yet, so S82 needs no special order.

## Alternatives

| Option                                   | Why not                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `ProfileChanged` v2 for one new value    | A second schema, baseline and consumer branch for every enum value ever added.                 |
| Plain `string` instead of enums          | Readers lose the check that a value is one they understand; typos pass silently.               |
| Readers map unknown values to a fallback | Right for some fields, but it hides a wrong deploy order; decide per consumer when one exists. |

## Consequences

- `packages/events/test/support/compat.ts` allows an enum superset and still fails a removal; its
  tests cover both and an enum turned into a plain string.
- A release that adds an enum value deploys consumers first. When a consumer of `profiles` (or any
  topic with a growing enum) appears, it decides whether an unknown value is skipped, mapped to a
  fallback, or dead-lettered, and says so in its own slice.
- If a non-TypeScript reader or Karapace arrives (ADR 0005), this is the `BACKWARD` rule for enums:
  register with `BACKWARD_TRANSITIVE`, which allows added enum symbols.
