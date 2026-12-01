import { z } from 'zod';
import { signInEmailSchema, userStatusSchema } from './auth.js';

// Platform admins appoint and revoke the admins of a campus. Emails are personal data: they go
// in request bodies and admin-only responses, never in a URL or a log line

/** The roles that run campus setup. The one list every layer uses: guards, sessions, admin lists. */
export const adminRoleSchema = z.enum(['campus_admin', 'platform_admin']);

/** True for campus and platform admins. */
export function isAdminRole(role: string): role is AdminRole {
  return adminRoleSchema.safeParse(role).success;
}

/** Path of /admin/campuses/:id/admins. */
export const campusIdParamsSchema = z.strictObject({ id: z.uuid() });

/** Path of DELETE /admin/campuses/:id/admins/:userId. */
export const campusAdminIdParamsSchema = z.strictObject({ id: z.uuid(), userId: z.uuid() });

/**
 * Body of POST /admin/campuses/:id/admins. Same address rules as sign-in, and the address must be
 * on one of the campus's email domains, or the person could never sign in to use the role
 */
export const appointAdminSchema = z.strictObject({
  email: signInEmailSchema,
  role: adminRoleSchema.default('campus_admin'),
});

/** One admin of a campus. Names are null until the person completes their profile. */
export const campusAdminSchema = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  role: adminRoleSchema,
  status: userStatusSchema,
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
});

export const campusAdminListSchema = z.strictObject({ items: z.array(campusAdminSchema) });

export type AdminRole = z.infer<typeof adminRoleSchema>;
export type CampusIdParams = z.infer<typeof campusIdParamsSchema>;
export type CampusAdminIdParams = z.infer<typeof campusAdminIdParamsSchema>;
export type AppointAdmin = z.infer<typeof appointAdminSchema>;
export type CampusAdmin = z.infer<typeof campusAdminSchema>;
export type CampusAdminList = z.infer<typeof campusAdminListSchema>;
