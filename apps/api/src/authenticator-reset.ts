import 'reflect-metadata';
import { and, appUser, eq, userAuthenticator, withCampus } from '@pulse/db';
import { endSessionsForAuthenticatorReset } from './auth/session.service.js';
import { writeAudit } from './common/audit.js';
import { runOwnerCli } from './common/owner-cli.js';

// pnpm authenticator:reset --email <address> --campus <slug>
//
// For someone who lost both the phone and the recovery codes: removes their authenticator and
// signs them out everywhere. After that the password alone signs them in, so first make sure that
// the person asking is really them. An admin has to set up a new one before any admin route works.
// Running it twice changes nothing
await runOwnerCli('authenticator:reset', (db, { email, campusId, campusSlug }) =>
  withCampus(db, campusId, async (tx) => {
    // The lock order of AuthenticatorService: app_user, user_authenticator, auth_session. Shared,
    // because a sign-in that holds the authenticator row needs this row too, for its new session
    const [user] = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(and(eq(appUser.email, email), eq(appUser.campusId, campusId)))
      .for('share');
    if (!user) throw new Error(`No account with this address on ${campusSlug}`);

    const removed = await tx
      .delete(userAuthenticator)
      .where(eq(userAuthenticator.userId, user.id))
      .returning({ userId: userAuthenticator.userId });
    if (removed.length === 0) return `User ${user.id} has no authenticator. Nothing changed.`;

    await endSessionsForAuthenticatorReset(tx, user.id);
    // Recorded as the person doing it to themselves, like the grant of admin:grant
    await writeAudit(tx, { id: user.id, campusId }, 'authenticator.reset', 'app_user', user.id, {
      source: 'cli',
    });
    return `Removed the authenticator of user ${user.id}. They can sign in with the password alone.`;
  }),
);
