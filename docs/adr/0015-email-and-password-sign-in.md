# 0015 — Sign in with email and password

Status: accepted
Date: 2026-12-24

## Context

Until now a student signed in with a 6-digit code sent to their campus email, every time. That
needs no password, but each sign-in waits for an email, and nobody signs in while the mail server
is slow or down. Students also expect the usual form: an email and a password.

A password brings duties a code did not have: storing it safely, refusing easy ones, slowing down
guessing, and a way back in when it is forgotten.

## Decision

Students sign in with an email and a password. The emailed code stays, but only to prove an
address: once when creating an account, and again to reset a forgotten password.

- **The account exists only after the right code.** The user, the password and the first session
  are written in one transaction, so nobody can prepare an account for someone else's address.
- **Hashing:** Argon2id with OWASP's settings (19 MiB, 2 passes, 1 lane) through the `argon2`
  package, outside any database transaction. The settings are part of each hash, so they can be
  raised later: the next right password replaces the old hash.
- **Strength:** 10 to 128 characters and a `zxcvbn-ts` score of at least 3 of 4, counting the
  person's own name, email and campus as easy guesses. No "one capital, one symbol" rule: it
  accepts `Password@123` and refuses good long passwords, and NIST advises against it.
- **One answer for every failed sign-in**, after the same work: with no account, the password is
  checked against a dummy hash. Tries are limited per email and per IP. No lock is permanent, or
  anyone could shut a student out for good.
- **Sessions do not change:** the cookies, the rotating refresh token and the device list stay.

A code has a purpose (`email_otp.purpose`), so a code sent for one thing cannot do another.

## Alternatives

| Option                                    | Why not                                                                                                                    |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Keep the emailed code                     | Safe and already built, but every sign-in depends on the mail server and takes longer than a password manager.             |
| Better Auth or Passport                   | Our sessions, campus scope and row-level security already work. Better Auth brings its own tables; Passport adds a layer.  |
| `crypto.argon2` built into Node           | No package to install, but only the raw hash: salt, stored format, checking and "is this hash old?" would be our own code. |
| bcrypt                                    | Uses little memory, so graphics cards guess faster, and it ignores everything after 72 bytes.                              |
| Leaked-password check (Have I Been Pwned) | Finds real leaks, which a strength meter cannot, but needs an outside service at sign-up. Can be added later.              |
| Password columns on `app_user`            | Every query that reads a user could then return the hash. A separate table makes that a deliberate act.                    |

## Consequences

- `user_password` holds one row per user, with campus row-level security. The database accepts
  only text shaped like an Argon2id hash, and the app may replace a hash but not delete one.
- `argon2` is native code. It ships ready-made binaries for macOS (Apple silicon), Linux and
  Windows, so its install script stays blocked in `pnpm-workspace.yaml`.
- One sign-in uses about 20 ms of processor time and 19 MiB for that moment. The limits keep a
  flood of tries from using it all.
- A strong-looking password that has already leaked elsewhere is accepted. So are some built from
  the person's own name, such as `Nusrat@Jahan1`: the score drops, but not always below 3.
- Limits must not let a stranger who knows an email keep its owner out. So a code is tried only with
  the `requestId` that the asking browser got, and a browser that signed in before gets limits of its
  own through a signed cookie. A browser that never signed in can still be blocked, for as long as
  someone with several IPs, or on the same network, keeps trying. The cookie ends after 180 days; a
  reset does not cancel it: a copied one gives no access, but can use up that one browser's limits.
- A password can be reused or phished, which a code could not in the same way. This makes the
  authenticator app (S81) more important, first of all for admins.
- Signing in with a code alone is gone (S85). An account without a password, made before that or by
  appointing an admin, sets its first one with "Forgot password".
- The web page checks a new password with the same rule as the API, from
  `@pulse/contracts/password-strength`. Its word lists are about 850 KB, so the page loads them
  only when someone starts choosing a password, and works without them.
