# 12 · Roadmap: build order

There is no deadline. Work is ordered by **dependency and risk**: a slice starts once everything it
needs is merged, and it is done when its tests prove it. The goal is a robust app, so nothing is
cut to save time. Features move to Future only on their merits (AI: ADR 0013).

## 1. Waves

Each wave ends with something that works end to end; later waves only add.

| Wave                     | Contents                                                                                                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · Core journey         | Backbone, auth, campus, catalog, routine, requests, matching, crews, trips, chat, deploy, web for all of it                                                          |
| 2 · Trust and money      | Notifications + push, safety (SOS, safe arrival), reliability, fairness, standby, habits, Autopilot, ledger, settlement, disputes, admin panel, PWA, two-factor auth |
| 3 · Scale and hardening  | Simulator + replay + shadow matching, fault injection, real road distances, HMM map matching, shuttles + operator, waitlists, savings, ICS, export and deletion      |
| Future (not planned yet) | Request model, LightGBM forecast, onboarding agent (ADR 0013)                                                                                                        |

The core path, each step waiting on the one before:

```mermaid
flowchart TB
  G["Geo helpers<br/>S78"] --> M1["Matching 1: pairs<br/>S34"]
  M1 --> M2["Matching 2: crews<br/>S39"]
  G --> RG["Road distances<br/>S33"]
  RQ["Requests<br/>S42"] --> MC["Matcher consumer<br/>S44"]
  WS["Web shell S40<br/>+ mailer S80"] --> DP["Deploy to staging<br/>S54"]
  DP --> MC
  M2 --> MC
  RG --> MC
  MC --> TR["Trip lifecycle<br/>S45"]
  TR --> RT["Realtime chat<br/>and location S46"]
```

Each wave ends in a **release gate**. Features reach staging as they merge; production waits
for the gate. The checklist for each gate is written by the devops-sre agent and signed off by
Ashfak ([company handbook](../company/README.md) §5).

| Release | After wave | Exit checks                                                                                    |
| ------- | ---------- | ---------------------------------------------------------------------------------------------- |
| Alpha   | 1          | Core journey works on staging; Postman and e2e green against staging; one rollback rehearsed   |
| Beta    | 2          | Backups with a tested restore; alerts and runbook; admin 2FA; pilot with real AIUB users       |
| 1.0     | 3          | Simulator and fault-injection green; load target met; whole-system security review; production |

## 2. Slices by stage

A **slice** = one branch, one PR with under ~400 changed lines of non-test code, with tests (the
workflow: `/slice` → `/verify` → `/review` → PR). "Dep." lists slices that must be merged first.
Stages group slices by what they depend on; they are not time boxes.

### Stage 1 · backbone and identity (done)

| ID   | Slice                                                                                                                                         | Owner | Wave | Dep. |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---- | ---- |
| S12  | `@pulse/events`: envelope, topics, `CampusCreated` (PR #20)                                                                                   | A     | 1    |      |
| S10b | `apps/worker`: outbox relay to Kafka (`pulse_relay` role, advisory lock, `seq` order); add `topic`/`key` columns to `outbox_event`            | A     | 1    | S12  |
| S13  | `POST /admin/campuses`: campus + outbox row in one transaction (padmin guard comes with S29)                                                  | A     | 1    | S12  |
| S11  | Compose `queue` + `@pulse/jobs`: exchange, quorum queues, retry tiers, `jobs.dead`                                                            | A     | 1    |      |
| S24  | `GET /campuses/lookup?email=` (done, PR #26)                                                                                                  | M3    | 1    |      |
| S24b | Lookup moves to `POST /campuses/lookup {email}`: emails stay out of URLs and logs (see [04](04-api.md))                                       | M3    | 1    | S24  |
| S28  | Auth 1: `app_user`, `email_otp`, `POST /auth/otp/request` + `/verify`, rate limits; code sent via an `OtpMailer` port (logs in dev until S80) | A     | 1    |      |
| S29  | Auth 2: `session`, JWT cookies, refresh rotation + reuse detection, `AuthGuard`, `@Roles`, Origin check, `/auth/sessions`                     | A     | 1    | S28  |
| S30  | Catalog tables `term`, `section`, `section_meeting` (+ RLS) under `course`, and `GET /terms`, `/sections`                                     | M2    | 1    | S27  |
| S31  | `@pulse/catalog-adapters`: AIUB offered-course XLSX adapter; synthetic fixture in CI, real report tested locally (git-ignored)                | M3    | 1    |      |

The first tasks S24–S27 are merged (PRs #26–#30): lookup and distance by M3 (distance later
removed: the app computes it), fare split preview and the `course` table by M2. S35, S36 and S38
waited for S29.

### Stage 2 · events to email, users, campus admin

| ID  | Slice                                                                                                            | Owner | Wave | Dep.          |
| --- | ---------------------------------------------------------------------------------------------------------------- | ----- | ---- | ------------- |
| S14 | Idempotent `CampusCreated` consumer → `notify.email` job                                                         | A     | 1    | S10b, S11     |
| S15 | Email job worker → Mailpit; ack after success; retries                                                           | A     | 1    | S11           |
| S16 | End-to-end test: create campus → Kafka → consumer → job → one email, even with a duplicate event                 | A     | 1    | S14, S15      |
| S17 | First demo: Postman demo folder; each member explains a part they did not build                                  | all   | 1    | S16           |
| S32 | `@pulse/geo`: H3 helpers, distance port, `bestOrder`, `bestMeetingPoint` + oracles (built as S78, PR #71)        | A     | 1    |               |
| S35 | Users: profile, preferences (pin → H3 cell), vehicles, trusted contacts, `ProfileChanged`                        | M2    | 1    | S29           |
| S36 | Campus admin: gates, zones, meeting points, terms + activate (`TermActivated`); audit log table                  | M2    | 1    | S29           |
| S37 | Files port + `POST /files`; catalog import job (`import.timetable`), review, apply (`CatalogImported`)           | M3    | 1    | S11, S30, S31 |
| S38 | Routine: `/me/routine/resolve`, `PUT /me/routine`, `/me/week`, faculty teaching, staff blocks (`RoutineChanged`) | M3    | 1    | S30           |

**First demo** (Postman, done): sign in with a code → create a campus → event → email job →
catalog → search sections → preferences.

### Stage 3 · matching, mail and the web shell

| ID  | Slice                                                                                                                                                           | Owner | Wave | Dep.          |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---- | ------------- |
| S33 | `services/roadgraph` (C++17): OSM extract → Dijkstra per cell → `cell_distance` CSV + seed loader                                                               | A     | 1    | S32           |
| S34 | `@pulse/matching` 1: candidates (H3 + sweep line), feasibility, blossom pairs + brute-force oracle                                                              | A     | 1    | S32           |
| S39 | `@pulse/matching` 2: set-partition DP, Clarke–Wright + LNS, `planBatch`, explanations, booker                                                                   | A     | 1    | S34           |
| S79 | API fixes before the web app: refresh cookie path behind `/api`, trust proxy, no-store, `GET /admin/terms`, PATCH preferences                                   | A     | 1    | S29           |
| S80 | Real OTP mailer: sign-in codes sent by email (Mailpit in dev)                                                                                                   | A     | 1    | S15, S28      |
| S40 | Web shell: Next.js app, Tailwind, shadcn in `packages/ui`, API client, sign-in                                                                                  | M2    | 1    | S29, S35      |
| S83 | Web: landing page with the campus list, `/register`; onboarding follows in its own slice                                                                        | A     | 1    | S40, S80      |
| S84 | Passwords in the API: `user_password`, `POST /auth/register`, `/auth/sign-in`, limits (ADR 0015)                                                                | A     | 1    | S83           |
| S85 | Forgot password (API); web: passwords on `/register` and `/sign-in`, `/forgot-password`; code sign-in removed; nobody can block someone else's sign-in or reset | A     | 1    | S84           |
| S86 | Caching: Redis helper for slow reads, cache tags for public data, TanStack Query rules, `ETag`; measured before and after                                       | A     | 1    | S85           |
| S41 | Calendar: admin events, class change reports + confirmations, `Class*` events                                                                                   | M2    | 1    | S30           |
| S42 | Requests: `POST /requests` (go now, planned once), cancel, go-solo, `TripRequested` (feature F001)                                                              | M3    | 1    | S35           |
| S54 | Staging: Dockerfiles, `compose.prod.yaml`, Caddy, topics/migrate one-shots, release workflow, runbook; first staging deploy                                     | A     | 1    | S40, S80, S86 |

Hosting is decided before S54 ([11](11-quality-and-ops.md) §4.4). S54 comes this early on purpose: every
later slice is then proven on a real deploy, not only on a laptop. Each wave's later services (worker
consumers, realtime) are added to the staging deploy by the slice that introduces them.

### Stage 4 · crews, trips, first full journey

| ID  | Slice                                                                                                                   | Owner | Wave | Dep.           |
| --- | ----------------------------------------------------------------------------------------------------------------------- | ----- | ---- | -------------- |
| S44 | Matcher consumer: dirty campuses, 30 s batches, crews/trips/participants, `match_batch`, `TripProposed`                 | A     | 1    | S39, S42, S10b |
| S45 | Trip lifecycle: confirm/decline/leave/late/board/start/arrive, scheduler (`next_action_at`), transitions log            | A     | 1    | S44            |
| S46 | Realtime: Socket.IO gateway + Redis adapter, fanout consumer (emitter), chat (`message`), live location (after ADR D18) | A     | 1    | S45            |
| S47 | Ledger 1: `shapleyShares`, `fareShares`, fare claims + votes, journal/postings with the deferred zero-sum trigger       | M2    | 2    | S45            |
| S48 | Web: settings (profile, preferences, vehicles, contacts, sessions)                                                      | M2    | 1    | S40            |
| S49 | Web: routine import (pdf.js in a worker, privacy test) + week view + class change report                                | M3    | 1    | S38, S40, S41  |
| S50 | Web: home, go now (outlook stub), plan, map request form (pickup pin, gate, now or a time; ADR 0013)                    | M3    | 1    | S42, S40       |
| S55 | Web: crew card + trip screen (chat, MapLibre map, start/arrive)                                                         | M3    | 1    | S45, S46       |

**Checkpoint before the pilot**: on staging, a scripted AIUB day runs end to end: catalog
imported, routines saved, requests made, crews formed, confirmed, ridden, arrived, fare entered.
Real users join only once it passes.

### Stage 5 · trust and money

| ID  | Slice                                                                                                                                                                                            | Owner | Wave | Dep.          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- | ---- | ------------- |
| S51 | Notifications: notifier consumer, budget, quiet hours, Web Push (VAPID), in-app, email fallback; `UserRegistered`: decide its topic (`profiles` is compacted) and users who registered before it | A     | 2    | S15, S45      |
| S52 | Safety: SOS, safety checks, safe-arrival deadlines, escalation, `sim_sms`, admin SOS console API                                                                                                 | A     | 2    | S45, S51      |
| S53 | Projectors: habits, reliability, fairness; standby backfill; no-shows; Autopilot generation job + baseline wait-or-go                                                                            | A     | 2    | S45           |
| S81 | Two-factor sign-in: authenticator app (TOTP) after the password, required for admins, recovery codes                                                                                             | A     | 2    | S85           |
| S57 | Ledger 2: weekly `ledger.settle` (`minTransfers`), simulated bKash pay, disputes + admin resolve                                                                                                 | M2    | 2    | S47           |
| S58 | Web: fare entry/confirm/dispute, wallet, crew ledger, settle                                                                                                                                     | M2    | 2    | S47, S57      |
| S59 | Web admin 1: catalog review, calendar, zones/gates/meeting-points map editor, reports, SOS, SMS inbox                                                                                            | M2    | 2    | S36, S37, S52 |
| S60 | Web: notification centre, push opt-in, PWA (Serwist, manifest, install)                                                                                                                          | M3    | 2    | S51           |
| S61 | Autopilot + recurring plans: API (moved from S42), screens, suggestion confirm/skip                                                                                                              | M3    | 2    | S53           |
| S62 | Safety centre: ratings, reports, blocks (backend + web), moderation actions                                                                                                                      | M3    | 2    | S45           |
| S72 | Playwright e2e of the main journeys + axe accessibility in CI                                                                                                                                    | M3    | 2    | S55           |

### Stage 6 · scale and hardening

| ID  | Slice                                                                                                                                         | Owner | Wave | Dep.     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---- | -------- |
| S65 | `apps/simulator` + replay + `matcher-shadow` + playground/compare API                                                                         | A     | 3    | S44      |
| S66 | GPS: Kalman + HMM map matching + deviation/long-stop in `location-monitor`                                                                    | A     | 3    | S46, S52 |
| S67 | Fault-injection suite (Toxiproxy, killed consumers), replay determinism, 3,000-user benchmark (nightly)                                       | A     | 3    | S44, S65 |
| S68 | Shuttle backend: operators, vehicles, routes/stops, runs, bookings, seat assignment (min-cost flow), check-in, payouts, demand snapshots (DP) | M2    | 3    | S36      |
| S69 | Web: operator console + rider shuttle screens + boarding pass                                                                                 | M2    | 3    | S68      |
| S70 | Web admin 2: playground, analytics, flags, models, audit, users; platform campuses                                                            | M2    | 3    | S65      |
| S71 | Waitlists, savings card, calendar feed (ICS)                                                                                                  | M3    | 3    | S42      |
| S73 | Data export and account deletion                                                                                                              | M3    | 3    | S35      |

### Finish

| ID  | Slice                                                                       | Owner |
| --- | --------------------------------------------------------------------------- | ----- |
| S74 | Pilot report + survey analysis; final report; demo script; viva preparation | all   |

## 3. Out of scope, and why

| Slice | What                              | Why                                                       |
| ----- | --------------------------------- | --------------------------------------------------------- |
| S43   | English + Banglish request parser | Requests use a map form (ADR 0013)                        |
| S56   | Request model                     | AI moved to Future (ADR 0013); objective O3 is not met    |
| S63   | LightGBM departure forecast       | AI moved to Future; the habit blend (S53) gives estimates |
| S64   | Onboarding agent                  | AI moved to Future; the hand-written AIUB adapter stays   |
| S20   | NestJS Devtools                   | Paid tool                                                 |

Never traded away: tests, the outbox and idempotency rules, RLS, the money invariants, the privacy
rules.

## 4. Research track (runs alongside)

| What                                                                                             | When                        | Owner |
| ------------------------------------------------------------------------------------------------ | --------------------------- | ----- |
| Survey of ≥ 50 AIUB students (Google Form: commute mode, cost, times, interest, safety concerns) | Before the pilot            | M3    |
| ≥ 20 volunteer grade reports tested **in the browser only** (we record pass/fail, never files)   | Before S49 ships            | M3    |
| Pilot with ≥ 30 users on staging; daily check-in; feedback form at the end                       | After the checkpoint passes | all   |

## 5. How we work

- Pick the next slice whose dependencies are merged; one slice per branch and PR.
- Async stand-up: done, next, blocked.
- Walkthroughs: the owner of a slice explains it to someone who did not build it.
- After a merge, demo it on a simulated day and update `docs/plan/` if the design changed.
