import { z } from 'zod';
import { personNameSchema } from './visible-text.js';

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

/** What an emailed code may be used for. A code for one never works for another. */
export const codePurposeSchema = z.enum(['sign_in', 'register', 'reset']);
export type CodePurpose = z.infer<typeof codePurposeSchema>;

/** Body of POST /auth/otp/request. */
export const otpRequestBodySchema = z.strictObject({
  email: signInEmailSchema,
  purpose: codePurposeSchema.default('sign_in'),
});
export type OtpRequestBody = z.infer<typeof otpRequestBodySchema>;

/**
 * Same answer whether or not the address can sign in, so nobody can probe for accounts. Send
 * requestId back with the code: only the browser that asked can try it, so a stranger's wrong
 * tries never use up someone else's.
 */
export const otpRequestAcceptedSchema = z.strictObject({
  expiresInSec: z.int().positive(),
  requestId: z.uuid(),
});
export type OtpRequestAccepted = z.infer<typeof otpRequestAcceptedSchema>;

// What proves an address: the code from the email, and the request it was sent for
const emailProof = {
  email: signInEmailSchema,
  requestId: z.uuid(),
  // Stays text: a number would drop leading zeros
  code: z.string().regex(/^\d{6}$/),
};

// Never trimmed: its spaces count
const newPasswordSchema = z.string().min(passwordLimits.min).max(passwordLimits.max);

/** Body of POST /auth/otp/verify. */
export const otpVerifyBodySchema = z.strictObject(emailProof);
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

/** Body of POST /auth/register. */
export const registerBodySchema = z.strictObject({
  ...emailProof,
  password: newPasswordSchema,
  firstName: personNameSchema,
  lastName: personNameSchema,
});
export type RegisterBody = z.infer<typeof registerBodySchema>;

/** Body of POST /auth/password/reset. */
export const resetPasswordBodySchema = z.strictObject({
  ...emailProof,
  password: newPasswordSchema,
});
export type ResetPasswordBody = z.infer<typeof resetPasswordBodySchema>;

/** Body of POST /auth/sign-in. No lower limit: a short password is simply a wrong one. */
export const signInBodySchema = z.strictObject({
  email: signInEmailSchema,
  password: z.string().min(1).max(passwordLimits.max),
});
export type SignInBody = z.infer<typeof signInBodySchema>;

/** Response of register, sign-in and password reset. The session itself is in cookies. */
export const signedInResultSchema = z.strictObject({ user: authUserSchema });
export type SignedInResult = z.infer<typeof signedInResultSchema>;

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
