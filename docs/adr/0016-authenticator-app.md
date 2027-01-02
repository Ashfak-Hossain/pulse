# 0016 — Authenticator app as the second step

Status: proposed
Date: 2027-01-02

## Context

Since ADR 0015 a password opens an account, and a password can be reused, guessed or typed into a fake
page. For a student that exposes their trips and contacts. For an admin it exposes the setup of a
whole campus.

## Decision

After the right password, Pulse can also ask for the 6-digit code of an authenticator app (TOTP,
RFC 6238). Campus and platform admins must use one; for everyone else it is a choice.

- **Admins without one can sign in, but every admin route answers 403** until they set it up. They
  need to be signed in to do that. The session remembers whether it was started with a code
  (`auth_session.second_factor`), and the guard reads that, not only whether an authenticator exists.
- **The first setup needs the password and a code from the account's mailbox.** With a leaked password alone,
  someone could add their own app, and then even a password reset would not let the owner back in. The
  email also warns the owner. Replacing or turning it off needs a code from the app instead.
- **A password reset asks for the code too.** Otherwise a stolen mailbox would be enough.
- **The secret is encrypted, not hashed**, because the API needs it to compute the code: AES-256-GCM
  with `AUTHENTICATOR_KEY`, a key that is not in the database. The user id is bound in, so a secret copied
  to another row does not open.
- **A code works once.** The row keeps the 30-second step of the last one, and only a later step counts.
- **Ten recovery codes**, each used once, for a lost phone. They are random enough (60 bits) that a
  fast keyed hash protects them.
- **Nothing half-finished is stored.** Between two requests the browser holds an encrypted token with an
  end: 10 minutes for the setup, 5 for the second step of a sign-in.
- **Who lost the phone and the recovery codes** is helped by someone with access to the server:
  `pnpm authenticator:reset`.

The codes are checked with the `otpauth` package.

## Alternatives

| Option                                 | Why not                                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A code by email as the second step     | The mailbox can already reset the password, so it would be the same step twice.                              |
| A code by SMS                          | Costs money per message, and a phone number can be taken over at the operator.                               |
| Passkeys                               | Safer, a fake page gets nothing. But more work, and losing the device needs the same way back. Can be added. |
| Refuse the sign-in of an admin without | Then they could never set one up, except through a second kind of half-open session.                         |
| Our own code instead of `otpauth`      | About 40 lines, but security code that we would maintain alone.                                              |
| `otplib`                               | Does the same, split into six packages.                                                                      |
| "Trust this browser for 30 days"       | Students stay signed in for 30 days anyway, and for admins it would weaken the step that protects them.      |

## Consequences

- Losing `AUTHENTICATOR_KEY` locks out everyone with an authenticator. It needs a copy outside the server.
- A database leak alone gives no codes. Someone with the database and the key can compute them.
- A fake page that passes a code on within a minute still gets in once. Only passkeys stop that.
- Someone who has both the password and the mailbox of an account without an authenticator can add their own.
  Only `pnpm authenticator:reset` helps then, after the owner has the mailbox back.
- Only someone with the right password can use up the tries for codes, so a stranger cannot lock a person out.
  Recovery codes have their own limit, so they still work when the app's tries are used up.
