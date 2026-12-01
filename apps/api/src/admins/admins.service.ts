import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  adminRoleSchema,
  isAdminRole,
  type AdminRole,
  type AppointAdmin,
  type CampusAdmin,
  type CampusAdminList,
} from '@pulse/contracts';
import {
  and,
  appUser,
  asc,
  campus,
  DrizzleQueryError,
  eq,
  inArray,
  ne,
  sql,
  type Database,
  type Transaction,
  withCampus,
} from '@pulse/db';
import { endSessionsForRoleChange } from '../auth/session.service.js';
import { writeAudit } from '../common/audit.js';
import { writeProfileChanged } from '../common/profile-changed.js';
import { DATABASE } from '../db/db.module.js';

const ADMIN_ROLES = adminRoleSchema.options;

const adminColumns = {
  id: appUser.id,
  email: appUser.email,
  role: appUser.role,
  status: appUser.status,
  firstName: appUser.firstName,
  lastName: appUser.lastName,
};

/**
 * Who changes a role: a signed-in platform admin, or the admin:grant CLI (null), which connects
 * as the table owner. The database decides either way: set_user_role() refuses anyone but the
 * owner unless the actor is a live platform admin
 */
export type RoleChangeActor = { id: string } | null;

/**
 * Platform admins appoint, list and revoke the admins of any campus. Every query runs inside the
 * campus the request names (withCampus), never across campuses. Roles change only through
 * set_user_role() (migration 0026); each change also ends the user's sessions and writes an
 * audit row and ProfileChanged in the same transaction
 */
@Injectable()
export class AdminsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The campus's admins of both kinds, platform admins first. Deleted accounts are left out. */
  async list(campusId: string): Promise<CampusAdminList> {
    // 404 for a campus that does not exist
    await this.emailDomainsOf(campusId);
    const rows = await withCampus(this.db, campusId, (tx) =>
      tx
        .select(adminColumns)
        .from(appUser)
        .where(
          and(
            eq(appUser.campusId, campusId),
            inArray(appUser.role, [...ADMIN_ROLES]),
            ne(appUser.status, 'deleted'),
          ),
        )
        // false sorts before true, so platform admins lead
        .orderBy(sql`${appUser.role} = 'campus_admin'`, asc(appUser.email)),
    );
    return { items: rows.map(toCampusAdmin) };
  }

  /**
   * Gives the address an admin role on the campus. A new address becomes a pending account, which
   * the person completes at their first sign-in. Appoint only ever grants: someone who already
   * has the role is left as they are (nothing written), and someone with a higher one gets 409,
   * so a demotion always goes through revoke
   */
  async appoint(
    actor: RoleChangeActor,
    campusId: string,
    input: AppointAdmin,
  ): Promise<CampusAdmin> {
    const domains = await this.emailDomainsOf(campusId);
    // Sign-in finds the campus by domain, so on any other domain the role could never be used
    if (!domains.includes(input.email.slice(input.email.lastIndexOf('@') + 1))) {
      throw new UnprocessableEntityException({
        message: 'The email is not on one of this campus’s domains',
        code: 'EMAIL_NOT_IN_CAMPUS',
      });
    }

    return withRoleErrors(() =>
      withCampus(this.db, campusId, async (tx) => {
        const userId = await findOrCreateUser(tx, campusId, input.email);
        // Locked, so a revoke or another appoint of this person waits for this one to finish
        const [current] = await tx
          .select({ role: appUser.role })
          .from(appUser)
          .where(eq(appUser.id, userId))
          .for('update');
        if (current?.role === 'platform_admin' && input.role === 'campus_admin') {
          throw new ConflictException({
            message: 'This person is already a platform admin; revoke to lower the role',
            code: 'ROLE_DOWNGRADE',
          });
        }

        const previous = await setUserRole(tx, userId, input.role, actor);
        if (previous !== input.role) {
          await endSessionsForRoleChange(tx, userId);
          await writeAudit(
            tx,
            // The CLI's grant is recorded as the person granting it to themselves
            { id: actor?.id ?? userId, campusId },
            'admin.appoint',
            'app_user',
            userId,
            { role: input.role, previousRole: previous, ...(actor === null && { source: 'cli' }) },
          );
          await writeProfileChanged(tx, { id: userId, campusId });
        }

        const [row] = await tx.select(adminColumns).from(appUser).where(eq(appUser.id, userId));
        if (!row) throw new Error('appointed user vanished inside its own transaction');
        return toCampusAdmin(row);
      }),
    );
  }

  /** Takes the admin role away (back to student). False when they are not an admin here. */
  async revoke(actor: { id: string }, campusId: string, userId: string): Promise<boolean> {
    return withRoleErrors(() =>
      withCampus(this.db, campusId, async (tx) => {
        // Locked: of two revokes at once, the second waits, then finds no admin here (404)
        // instead of writing a second audit row and event
        const [target] = await tx
          .select({ id: appUser.id })
          .from(appUser)
          .where(
            and(
              eq(appUser.id, userId),
              eq(appUser.campusId, campusId),
              inArray(appUser.role, [...ADMIN_ROLES]),
            ),
          )
          .for('update');
        if (!target) return false;

        // The last-admin trigger refuses this for the last platform admin (409 below)
        const previous = await setUserRole(tx, userId, 'student', actor);
        await endSessionsForRoleChange(tx, userId);
        await writeAudit(tx, { id: actor.id, campusId }, 'admin.revoke', 'app_user', userId, {
          previousRole: previous,
        });
        await writeProfileChanged(tx, { id: userId, campusId });
        return true;
      }),
    );
  }

  // Also the 404 for a campus that does not exist. Campus rows are public, so no scope is needed
  private async emailDomainsOf(campusId: string): Promise<string[]> {
    const [row] = await this.db
      .select({ emailDomains: campus.emailDomains })
      .from(campus)
      .where(eq(campus.id, campusId))
      .limit(1);
    if (!row) throw new NotFoundException('Campus not found');
    return row.emailDomains;
  }
}

// Same insert as sign-in: no "exists?" SELECT first, which would race with that sign-in. The
// insert guard makes every new account a pending student; set_user_role() then gives the role
async function findOrCreateUser(tx: Transaction, campusId: string, email: string): Promise<string> {
  const [created] = await tx
    .insert(appUser)
    .values({ campusId, email })
    .onConflictDoNothing({ target: appUser.email })
    .returning({ id: appUser.id });
  if (created) return created.id;

  // Under RLS this finds nothing when the address belongs to a user of another campus
  const [existing] = await tx
    .select({ id: appUser.id })
    .from(appUser)
    .where(eq(appUser.email, email))
    .limit(1);
  if (!existing) {
    throw new ConflictException({
      message: 'This address belongs to an account on another campus',
      code: 'EMAIL_IN_OTHER_CAMPUS',
    });
  }
  return existing.id;
}

async function setUserRole(
  tx: Transaction,
  userId: string,
  role: AdminRole | 'student',
  actor: RoleChangeActor,
): Promise<string> {
  const result = await tx.execute<{ previous: string }>(
    sql`select set_user_role(${userId}, ${role}, ${actor?.id ?? null}) as previous`,
  );
  const previous = result.rows[0]?.previous;
  if (previous === undefined) throw new Error('set_user_role returned no row');
  return previous;
}

// The role guards of migration 0026 name a CONSTRAINT on each refusal; only those become HTTP
// answers. Any other database error (an RLS refusal, a broken query) stays a logged 500
async function withRoleErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    switch (guardName(error)) {
      case 'keep_one_platform_admin':
        throw new ConflictException({
          message: 'Pulse needs at least one platform admin',
          code: 'LAST_PLATFORM_ADMIN',
        });
      case 'set_user_role_live_target':
        throw new ConflictException({
          message: 'A suspended or deleted account cannot be made an admin',
          code: 'USER_NOT_ACTIVE',
        });
      // The route guard passed a moment ago, so the caller was revoked since
      case 'set_user_role_actor':
        throw new ForbiddenException();
      default:
        throw error;
    }
  }
}

// Drizzle wraps driver errors; the constraint PostgreSQL reported sits on the original (`cause`)
function guardName(error: unknown): string | undefined {
  if (!(error instanceof DrizzleQueryError)) return undefined;
  const cause: unknown = error.cause;
  return typeof cause === 'object' &&
    cause !== null &&
    'constraint' in cause &&
    typeof cause.constraint === 'string'
    ? cause.constraint
    : undefined;
}

function toCampusAdmin(row: {
  id: string;
  email: string;
  role: string;
  status: CampusAdmin['status'];
  firstName: string | null;
  lastName: string | null;
}): CampusAdmin {
  // Every query here filters to admin roles; a student would mean a broken query
  if (!isAdminRole(row.role)) throw new Error(`user ${row.id} is not an admin`);
  return { ...row, role: row.role };
}
