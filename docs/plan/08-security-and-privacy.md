# 08 · Security and privacy

A timetable plus a home location tells someone when and where a person travels every week. So
privacy is a design rule, not a feature. No other user ever sees someone's routine, exact home or
reliability score.

## 1. Authentication

| Item                 | Design                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in              | Campus email and password (ADR 0015). Only domains in `campus.email_domains` are accepted; never portal passwords. A 6-digit emailed code confirms the address when the account is created, or when a forgotten password is replaced.                                                                                                                                                                                                                                                                                                                                                              |
| Passwords            | 10–128 characters, `zxcvbn-ts` score 3 of 4 or more, with the email, names and campus as easy guesses. Stored as Argon2id (19 MiB, 2 passes, 1 lane) in `user_password`; never in a log, event or response.                                                                                                                                                                                                                                                                                                                                                                                        |
| Failed sign-in       | One 400 for unknown email, wrong password, no password and suspended, after the same work (a dummy hash when there is none), so neither text nor time tells who has an account.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Password reset       | Code by email, then one transaction: new hash, every session ended, one new session. Without an account the answer is the same and the email says there is none, so neither text nor time tells.                                                                                                                                                                                                                                                                                                                                                                                                   |
| Code storage         | `HMAC-SHA256(code, OTP_PEPPER)`; expires in 10 min; 5 wrong attempts lock it; constant-time compare; works only for the purpose it was sent for, and only with the `requestId` that the asking browser got.                                                                                                                                                                                                                                                                                                                                                                                        |
| Code limits          | Requests per hour: 5 for one email from one IP, 10 per email, 60 per IP. Tries: 5 per code, 120/hour/IP. Responses identical for unknown domains (no account probing).                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Password limits      | Wrong tries: 10 per 15 min for one email from one IP, 100/hour/email, 300/hour/IP (a campus shares one). Choosing a password (register, reset): 300/hour/IP. An IPv6 /64 network counts as one IP. No lasting lock.                                                                                                                                                                                                                                                                                                                                                                                |
| Known browser        | After register, sign-in or reset with a password, the signed cookie `pulse_browser` marks the browser for that email. The server refuses it after 180 days. The browser then has its own limits instead of the shared ones: 10 wrong passwords per 15 min, 30 new passwords and 5 codes an hour. All known browsers of one email together: 100 wrong passwords, 100 new passwords and 10 codes an hour; over that, a known browser counts as any other. The cookie signs nobody in and does not show the address, though someone holding it can test a guess. A password reset does not cancel it. |
| Authenticator app    | The second step after the password, and after a password reset (ADR 0016). Required for campus and platform admins: without it every admin route answers 403. TOTP (RFC 6238): 6 digits, 30 s, one step early or late accepted, each code once. Every change needs the password. The first setup also needs a code from the account's mailbox; replacing it or turning it off needs a code from the app or a recovery code.                                                                                                                                                                        |
| Authenticator data   | Secret encrypted with AES-256-GCM under `AUTHENTICATOR_KEY`, bound to the user id. 10 recovery codes of 60 random bits, stored as keyed hashes, each works once. None of it, nor the challenge, is ever in a log, event or audit row.                                                                                                                                                                                                                                                                                                                                                              |
| Authenticator limits | Per user: 5 codes from the app per 15 min and 30 a day, so a guesser finds one about once in 11,000 days. Recovery codes are counted apart, 5 per 15 min, so the way back in stays open. Only someone with the right password gets that far, and after a password reset the old one no longer does. The password asked again while signed in: 10 per 15 min for each device.                                                                                                                                                                                                                       |
| Lost phone           | A recovery code. Without those: `pnpm authenticator:reset` on the server removes it, ends every session and writes an audit row. Whoever runs it first makes sure that the person asking is the owner.                                                                                                                                                                                                                                                                                                                                                                                             |
| Bot check            | Cloudflare Turnstile on `/auth/otp/request`, behind flag `auth.turnstile`, from S54 (fallback: stricter IP limits).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Access token         | JWT HS256, 15 min, claims `sub, campusId, role, sid, kid`. In cookie `pulse_at`. Checked on every request; `sid` must not be revoked (cached 60 s in Redis).                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Refresh token        | 256-bit random, stored as SHA-256. Rotated on every use. Reuse of a rotated token → revoke the whole family (likely theft) and sign out.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Cookies              | `httpOnly; Secure; SameSite=Lax` (access), `SameSite=Strict; Path=/api/auth` (refresh). Same origin via the proxy, so no CORS for the browser.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| CSRF                 | SameSite plus an `Origin` header check on every non-GET request.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Suspension           | Suspending a user revokes all sessions in the same transaction; the access token dies within 15 min (or at once via the `sid` check).                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## 2. Authorisation: three walls

```mermaid
flowchart TB
  REQ["Request"] --> G1["Wall 1: RolesGuard<br/>does my role fit the route?"]
  G1 --> G2["Wall 2: service check<br/>am I in this trip or crew?"]
  G2 --> G3["Wall 3: PostgreSQL RLS<br/>only my campus's rows exist"]
  G3 --> DATA[("Rows")]
```

Role matrix (✔ = allowed, ◐ = own or member only):

| Capability                        | rider           | operator | campus_admin            | platform_admin |
| --------------------------------- | --------------- | -------- | ----------------------- | -------------- |
| Own profile, preferences, routine | ✔               | ✔        | ✔                       | ✔              |
| Requests, trips, chat, wallet     | ◐               | ◐        | ◐                       | ◐              |
| Co-rider card                     | ◐ (shared crew) | ◐        | ✔                       | ✔              |
| Operator console                  |                 | ✔ (own)  |                         |                |
| Catalog, calendar, zones, gates   |                 |          | ✔ (campus)              | ✔              |
| Reports, moderation, SOS console  |                 |          | ✔                       | ✔              |
| Flags                             |                 |          | ✔ campus                | ✔ global       |
| Models, campuses, appoint admins  |                 |          |                         | ✔              |
| See emails of users               |                 |          | ✔                       | ✔              |
| See exact SOS location            | crew            |          | ✔                       | ✔              |
| See anyone's routine or home cell | never           | never    | never (aggregates only) | never          |

## 3. What other people can see

| Data                                     | Who sees it                                                                                   |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| First name, photo, department, home zone | Crew-mates, only after a crew forms                                                           |
| Last name, email, phone                  | Nobody else (admins see email for support)                                                    |
| Home                                     | Stored only as an H3 r8 cell (~0.7 km²). The exact pin is discarded on save.                  |
| Routine                                  | Only the user. Matching uses it; the "why this crew" text says "you share a class", not which |
| Reliability score                        | Only the user and the matcher                                                                 |
| Live location                            | Crew only, during the trip, Redis only, deleted when the trip ends                            |
| Gender                                   | Self-declared; used only for gender-preference matching; never displayed to others            |
| Ratings                                  | Nobody sees individual ratings                                                                |
| Demand                                   | Operators see Laplace-noised counts; counts < 3 hidden                                        |
| Grades                                   | Never leave the device (rule 9)                                                               |

## 4. Input, uploads and output

- Every input through `.strict()` Zod schemas from `@pulse/contracts`; unknown fields rejected.
- Only parameterised queries (Drizzle); no string-built SQL. `sql` template tags only with bound values.
- Uploads: type by magic bytes (`file-type`), size limits per purpose, random storage keys, never
  served from a public path, parsed by a worker. PDFs and spreadsheets are parsed with libraries
  in a job with a time limit; the API never parses them.
- Output: helmet headers (exists), `X-Content-Type-Options: nosniff` on downloads; error bodies
  never contain stack traces or SQL (the strict error schema enforces it).
- Wrap errors with `new Error('…', { cause })`; never copy `e.message` into a response or log line
  (Drizzle messages contain query values).

## 5. AI and outside services

| Rule                                                            | How it is enforced                                                                                                                           |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Only public timetable files go to the Gemini free tier (rule 8) | `ai-gateway` takes `sensitivity: 'public'` tasks only for remote providers; `personal` is a type error and a runtime refusal; tests for both |
| Typed requests never leave Pulse                                | The request model runs in-process with `onnxruntime-node`                                                                                    |
| Model output never runs as code                                 | The agent returns JSON validated against a JSON Schema, interpreted by our adapter                                                           |
| Every AI feature has a flag and a fallback (rule 10)            | Flags in `feature_flag`; tests run with each flag off                                                                                        |
| Training sentences only with consent, scrubbed                  | `request_text_sample` has no user id; phone/email patterns removed before saving                                                             |

## 6. Logging and audit

- `nestjs-pino` JSON logs with `redact` for `email`, `phone`, `code`, `token`, `authorization`,
  `cookie`, `lat`, `lng`, `body`. Request id on every line. Paths contain no personal data.
- Every admin write → `audit_log` in the same transaction.
- No PII in Kafka events (except `LocationReported`, 1-day retention).

## 7. Supply chain and CI security

CodeQL, Dependabot (weekly, grouped), GitHub secret scanning + push protection, `pnpm`
`allowBuilds` deny-by-default (exists), Trivy image scan with an SBOM (CycloneDX) on release
builds, pinned GitHub Action SHAs, least-privilege `permissions:` per workflow.

## 8. Threat model (short)

| Threat                                       | Mitigation                                                                                                                                                                                                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outsider signs up                            | Campus email domains only; emailed code; Turnstile                                                                                                                                                                                                                   |
| Guessing an emailed code                     | 5 tries per code, 10 min expiry, 10 codes an hour per email: at most 50 guesses an hour at a million codes, or 100 for someone with copied known-browser cookies. The owner gets an email for each code                                                              |
| Guessing a password                          | Strength check; Argon2id; limits per email and per IP; authenticator app, required for admins                                                                                                                                                                        |
| Blocking someone else's sign-in              | A browser that signed in before has its own limits, and wrong codes count only against the request they belong to. Left open: from several IPs, 100 wrong passwords or 10 code requests stop a **new** browser for up to an hour (Turnstile, S54, makes that harder) |
| Password reused or leaked elsewhere          | Limits slow a list of leaked passwords; the authenticator app stops the rest: admins must have one, others can. A leak check can be added later (ADR 0015)                                                                                                           |
| Code passed on by a fake sign-in page        | Left open: a code typed there works once within about a minute. Only passkeys stop that (ADR 0016)                                                                                                                                                                   |
| Leaked password used to add an authenticator | The first setup needs a code from the mailbox, and that email tells the owner that someone is in the account. Left open: someone who has the password and the mailbox; then `pnpm authenticator:reset`                                                               |
| Account prepared for someone else's email    | The account and its password exist only after the emailed code is right                                                                                                                                                                                              |
| Stolen refresh token                         | Rotation + reuse detection revokes the family                                                                                                                                                                                                                        |
| Cross-campus data leak by a buggy query      | RLS; the app role is not the owner and cannot bypass it; guard test fails if a table lacks a policy                                                                                                                                                                  |
| Stalking via the app                         | Coarse home cells; co-rider info only after matching; blocks; reports; location only during a trip                                                                                                                                                                   |
| Money manipulation                           | Append-only ledger; deferred zero-sum check; members confirm fares; disputes; idempotency keys                                                                                                                                                                       |
| Fake class change to disrupt crews           | Instructor reports apply; student reports need a second student or an admin                                                                                                                                                                                          |
| Prompt injection via a timetable file        | The model only produces JSON; the validator decides; an admin approves; no tools, no code                                                                                                                                                                            |
| Abuse of chat                                | Rate limits, report button, admin review, suspension                                                                                                                                                                                                                 |
| Exposed infrastructure                       | Only the proxy listens publicly (80/443); PostgreSQL, Redis, Kafka, RabbitMQ on a private network                                                                                                                                                                    |

## 9. Personal data rights

- **Export**: `POST /me/exports` → a job builds a JSON zip (profile, preferences, routine,
  requests, trips, messages sent, ledger lines, notifications) → a 7-day signed link by email.
- **Delete**: PII columns overwritten (`first_name = 'Deleted'`, email → `deleted+<id>@invalid`),
  vehicles, contacts, push subscriptions, preferences, password hash, authenticator deleted; sessions revoked; open requests
  cancelled; ledger rows stay (balanced books) but point to an anonymous user; `UserDeleted`
  event + compaction tombstone.
