# Development plan

The full, editable plan lives in the team's shared doc. This file is the copy that
Claude Code and new teammates read.

## Ownership

| Owner    | Owns                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ashfak   | Architecture, Kafka and RabbitMQ, matching and algorithms, simulator, geo safety, GitHub pipeline                                                             |
| Member 2 | Auth and onboarding screens, profiles and preferences, admin panel, operator dashboard, wallet and ledger screens, safety centre                              |
| Member 3 | Catalog and grade-report import UI, week view, go now / plan / Autopilot screens, crew and trip screens, notifications UI, end-to-end and accessibility tests |

## Build order

No deadline: each stage starts once what it needs is merged. Slices and dependencies are in
[`docs/plan/12-roadmap.md`](plan/12-roadmap.md).

| Stage | Core (Ashfak)                                                                                        | Team                                  |
| ----- | ---------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 1     | Monorepo, CI, schema, Kafka, RabbitMQ, outbox, auth                                                  | Catalog, users, campus admin          |
| 2     | Matching, road distances                                                                             | Web shell, onboarding, import screens |
| 3     | Matcher, trip lifecycle, realtime, deploy                                                            | Ride screens, crew card, trip, chat   |
| ✔     | **Checkpoint: a simulated AIUB day runs end to end (import, request, match, confirm, ride, arrive)** |                                       |
| 4     | Notifications, safety, reliability, two-factor sign-in                                               | Wallet, ledger, safety centre, admin  |
| 5     | Simulator, replay, fault injection, GPS safety, performance and security pass                        | Shuttle, operator, e2e, accessibility |
| 6     | Pilot with real users and survey                                                                     | Pilot support, report                 |

Hosting is chosen before the first deploy (S54).

## How we work

- **Planning:** pick the next issues whose dependencies are merged on the GitHub Project board.
- **Daily async stand-up:** done, next, blocked.
- **Walkthroughs (45 min):** one owner explains one part with its ADR.
- **Demos:** after a merge, on a simulated campus day.

## Testing layers

Unit (Vitest, pytest) · property-based (fast-check) · brute-force oracles for algorithms ·
golden files for AIUB parsing ·
integration (Testcontainers: PostgreSQL, Redis, Kafka, RabbitMQ) · contract (buf, Zod) ·
end-to-end (Playwright) · fault injection (Toxiproxy, killed consumers, nightly) ·
simulator replay (nightly) · model evaluation · accessibility (axe).
