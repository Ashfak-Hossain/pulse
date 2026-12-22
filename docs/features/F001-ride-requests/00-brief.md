# F001 Ride requests · brief

Lane: L · Roadmap: S42 (API), S50 (web), wave 1 · Product features: F18, F19, F20 · Depends on:
S35 (done), S40 (for S50)

## Problem (2 sentences)

A student who needs to get to or from campus has no way to tell Pulse "I need a ride, now or at a
time", so the matcher has nothing to group. Ride requests are the input to the whole core loop
(request → match → crew → trip), and nothing after them can be demonstrated without them.

## Who it is for

- Riders (students, faculty, staff) who request a ride now or for later.
- The matcher (`apps/worker`), which consumes `TripRequested`.
- Indirectly, everyone in a crew: a request carries pickup, time window and preferences that
  decide who rides together.

## First guess at scope

- In: go now (F18), plan for a date and time (F19), the map request form (pickup pin or saved
  home → campus gate or meeting point → now or a time) and place list (F20, ADR 0013), cancel, go solo with booking links, list and view own requests,
  `TripRequested` and `TripRequestCancelled` through the outbox. Web: home, go now, plan, request
  form with pickup pin and gate (S50).
- Out: typed or Banglish requests (F21, cancelled by ADR 0013), Autopilot (F23, wave 2),
  match-chance forecast (F24, wave 2; S50 shows an outlook stub), waitlists (F33, wave 3), the
  matcher itself (S44).
- Gate 0 question: recurring weekly plans (in S42 on the roadmap) now or later.

## Baseline to build on

- Product: `docs/plan/01-product.md` §3 (main journey), §4.3 (F18–F20), §6 (success criteria)
- API: `docs/plan/04-api.md` §8 (`POST /requests` **I**, list, get, delete, go-solo, plans)
- Events: `docs/plan/05-events-and-jobs.md` (`TripRequested`, `TripRequestCancelled`)
- Data: `docs/plan/03-data-model.md` §7.1 `trip_request`, `recurring_plan`
- Flows: `docs/plan/07-flows-and-states.md` A4 (go now → matched → crew), B2 (`trip_request`
  states: open, matched, solo, cancelled, expired)
- Frontend: `docs/plan/10-frontend.md` (route map, components, UX rules)
- ADRs: 0005 (event envelope), 0007 (uuidv7, checked text status), 0012 (no rule parser),
  0013 (no AI before the final)
- Code: `apps/api/src/me/` (profile and home pin, S35), `apps/api/src/places/`,
  `packages/events/src/`, `packages/geo/src/cells.ts`

## Constraints

- Rules: outbox in the same transaction, idempotent `POST /requests`, campus scope with RLS,
  Zod strict contracts, no personal data in paths or logs, fake data in docs.
- Dependencies: S35 (profile, preferences) looks done (`apps/api/src/me/`, migration
  `0023_user-profile.sql`). **S40 (web shell) is not in the repo yet** (`apps/web` doesn't
  exist), so S50 can't start until S40 lands.
- Order: the matcher (S44) depends on S42, so S42 is on the core path of wave 1. There is no
  deadline; the order is by dependency and risk.

## Questions for Gate 0

1. Lane L (all roles)?
2. Recurring weekly plans in this feature, or later?
3. Include the web screens (S50) now, given S40 isn't merged yet?
