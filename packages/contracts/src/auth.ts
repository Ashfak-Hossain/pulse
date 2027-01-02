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

/**
 * What someone without a session can ask an emailed code for. A register code never works for a
 * reset, or the other way round.
 */
export const codePurposeSchema = z.enum(['register', 'reset']);
export type CodePurpose = z.infer<typeof codePurposeSchema>;

/** Body of POST /auth/otp/request. */
export const otpRequestBodySchema = z.strictObject({
  email: signInEmailSchema,
  purpose: codePurposeSchema,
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

/** The signed-in user as the API returns it: only what sign-in decides, no profile fields. */
export const authUserSchema = z.strictObject({
  id: z.uuid(),
  campusId: z.uuid(),
  email: z.string(),
  role: userRoleSchema,
  status: userStatusSchema,
});
export type AuthUser = z.infer<typeof authUserSchema>;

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

/** Response once someone is signed in. The session itself is in cookies. */
export const signedInResultSchema = z.strictObject({ user: authUserSchema });
export type SignedInResult = z.infer<typeof signedInResultSchema>;

// Opaque: only the API can read or make one
const sealedTokenSchema = z.string().min(1).max(1000);

/** The password was right, but this account also needs a code. No cookies yet. */
export const authenticatorChallengeSchema = z.strictObject({
  challenge: sealedTokenSchema,
  expiresInSec: z.int().positive(),
});
export type AuthenticatorChallenge = z.infer<typeof authenticatorChallengeSchema>;

/** Response of sign-in and password reset. */
export const signedInOrChallengeSchema = z.union([
  signedInResultSchema,
  authenticatorChallengeSchema,
]);
export type SignedInOrChallenge = z.infer<typeof signedInOrChallengeSchema>;

// Text, like the emailed code: a number would drop leading zeros
const appCodeSchema = z.string().regex(/^\d{6}$/);
// As printed (k7mq-2xhp-9fwa), or typed without the dashes, with spaces or in capitals
const recoveryCodeSchema = z.string().regex(/^[0-9a-z]{4}[ -]?[0-9a-z]{4}[ -]?[0-9a-z]{4}$/i);
// One field for both: someone without their phone types a recovery code in the same place
const secondStepCodeSchema = z.union([appCodeSchema, recoveryCodeSchema]);

/** Body of POST /auth/sign-in/authenticator. */
export const signInCodeBodySchema = z.strictObject({
  challenge: sealedTokenSchema,
  code: secondStepCodeSchema,
});
export type SignInCodeBody = z.infer<typeof signInCodeBodySchema>;

/** Response of GET /auth/authenticator. required: this account's role must use one. */
export const authenticatorStatusSchema = z.strictObject({
  on: z.boolean(),
  required: z.boolean(),
  recoveryCodesLeft: z.int().min(0),
});
export type AuthenticatorStatus = z.infer<typeof authenticatorStatusSchema>;

/** Body of the calls that change an authenticator: a session alone is not enough for them. */
export const authenticatorProofBodySchema = z.strictObject({
  password: signInBodySchema.shape.password,
  code: secondStepCodeSchema,
});
export type AuthenticatorProofBody = z.infer<typeof authenticatorProofBodySchema>;

/**
 * Body of POST /auth/authenticator/setup. The first time it needs emailCode, from POST
 * /auth/authenticator/email-code: the password alone may be stolen. Later it needs code instead.
 */
export const authenticatorSetupBodySchema = z.strictObject({
  password: signInBodySchema.shape.password,
  code: secondStepCodeSchema.optional(),
  emailCode: z.strictObject({ requestId: emailProof.requestId, code: emailProof.code }).optional(),
});
export type AuthenticatorSetupBody = z.infer<typeof authenticatorSetupBodySchema>;

/** Response of POST /auth/authenticator/setup. uri is what the QR code holds. */
export const authenticatorSetupSchema = z.strictObject({
  setupToken: sealedTokenSchema,
  secret: z.string(),
  uri: z.string(),
  expiresInSec: z.int().positive(),
});
export type AuthenticatorSetup = z.infer<typeof authenticatorSetupSchema>;

/** Body of POST /auth/authenticator: the first code, which proves that the app has the secret. */
export const turnOnAuthenticatorBodySchema = z.strictObject({
  setupToken: sealedTokenSchema,
  code: appCodeSchema,
});
export type TurnOnAuthenticatorBody = z.infer<typeof turnOnAuthenticatorBodySchema>;

/** New recovery codes. This response is the only time anyone sees them. */
export const recoveryCodesSchema = z.strictObject({ recoveryCodes: z.array(recoveryCodeSchema) });
export type RecoveryCodes = z.infer<typeof recoveryCodesSchema>;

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
