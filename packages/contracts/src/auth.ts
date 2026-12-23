import { z } from 'zod';

// Lowercased here, so every layer below sees one spelling per address. 254 is the longest
// address SMTP can deliver. No "+tag": student+1@ lands in student@'s mailbox, and one
// mailbox must be one account (bans and reliability scores follow the account)
export const signInEmailSchema = z
  .email()
  .max(254)
  .toLowerCase()
  .refine(
    (email) => !email.slice(0, email.lastIndexOf('@')).includes('+'),
    'Plus addressing is not supported',
  );

/** Characters in a password. The upper limit also bounds the work of checking and hashing one. */
export const passwordLimits = { min: 10, max: 128 } as const;

export const userRoleSchema = z.enum([
  'student',
  'faculty',
  'staff',
  'operator',
  'campus_admin',
  'platform_admin',
]);
export const userStatusSchema = z.enum(['pending_profile', 'active', 'suspended', 'deleted']);

/** Body of POST /auth/otp/request. */
export const otpRequestBodySchema = z.strictObject({ email: signInEmailSchema });
export type OtpRequestBody = z.infer<typeof otpRequestBodySchema>;

/** Same answer whether or not the address can sign in, so nobody can probe for accounts. */
export const otpRequestAcceptedSchema = z.strictObject({ expiresInSec: z.int().positive() });
export type OtpRequestAccepted = z.infer<typeof otpRequestAcceptedSchema>;

/** Body of POST /auth/otp/verify. The code stays text: a number would drop leading zeros. */
export const otpVerifyBodySchema = z.strictObject({
  email: signInEmailSchema,
  code: z.string().regex(/^\d{6}$/),
});
export type OtpVerifyBody = z.infer<typeof otpVerifyBodySchema>;

/** The signed-in user as the API returns it: only what sign-in decides, no profile fields. */
export const authUserSchema = z.strictObject({
  id: z.uuid(),
  campusId: z.uuid(),
  email: z.string(),
  role: userRoleSchema,
  status: userStatusSchema,
});
export type AuthUser = z.infer<typeof authUserSchema>;

/** isNew is true when this verify created the account. Onboarding follows user.status. */
export const otpVerifyResultSchema = z.strictObject({ user: authUserSchema, isNew: z.boolean() });
export type OtpVerifyResult = z.infer<typeof otpVerifyResultSchema>;

/**
 * One signed-in device. id stays the same across refreshes (it is the session family).
 * lastActiveAt is the device's last refresh, so up to 15 minutes behind its last request.
 */
export const authSessionSchema = z.strictObject({
  id: z.uuid(),
  userAgent: z.string().nullable(),
  lastActiveAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  current: z.boolean(),
});
export type AuthSession = z.infer<typeof authSessionSchema>;

/** Response of GET /auth/sessions, newest activity first. */
export const authSessionListSchema = z.strictObject({ sessions: z.array(authSessionSchema) });
export type AuthSessionList = z.infer<typeof authSessionListSchema>;

/** Path of DELETE /auth/sessions/:id. */
export const authSessionParamsSchema = z.strictObject({ id: z.uuid() });
export type AuthSessionParams = z.infer<typeof authSessionParamsSchema>;
