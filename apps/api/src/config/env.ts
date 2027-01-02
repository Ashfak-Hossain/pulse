import { z } from 'zod';

// 32 random bytes or more, URL-safe (openssl rand -hex 32), so a placeholder cannot pass
const secret = z.string().regex(/^[A-Za-z0-9_-]{43,512}$/, 'must be 43+ letters, digits, - or _');

// Settings the API reads from the environment. Env values are always strings, so PORT is coerced
const envSchema = z
  .object({
    // No default: a deploy that forgets it must not boot as development and log emailed codes
    NODE_ENV: z.enum(['development', 'test', 'production']),
    HOST: z.string().min(1).default('127.0.0.1'),
    // 3000 belongs to the Next.js web app, which proxies /api to this port
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    // The app role (pulse_app), never the owner: row-level security only limits pulse_app
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    // Sign-in rate-limit counters. Sign-in answers 503 while Redis is down, never "allowed"
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    // Keys every code hash and IP hash. Changing it voids every code still waiting to be used
    OTP_PEPPER: secret,
    // Signs every access token. Whoever has it can sign in as anyone; changing it signs everyone out
    JWT_SECRET: secret,
    // Encrypts every authenticator secret and keys the recovery code hashes. Changing or losing it
    // breaks both: everyone who uses an authenticator app is locked out, so keep a copy outside the
    // server
    AUTHENTICATOR_KEY: secret,
    // The web app's origin; every request that changes something must carry it (OriginGuard)
    APP_ORIGIN: z
      .url({ protocol: /^https?$/ })
      .refine(
        (value) => URL.canParse(value) && new URL(value).origin === value,
        'must be scheme://host[:port] only',
      ),
    // Path of the refresh cookie as the browser calls it: /api/auth behind the web app's proxy.
    // Unset means /auth, for direct callers (Postman on this port, the e2e tests)
    REFRESH_COOKIE_PATH: z
      .string()
      .regex(/^(\/[a-z0-9-]+)+$/, 'must look like /auth or /api/auth')
      .optional(),
    // Sends emailed codes. Left out, they go to the log instead (development and tests only)
    SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
    MAIL_FROM: z.email().optional(),
    // How many proxies in front of the API to believe about the caller's IP (X-Forwarded-For):
    // 0 = none, 1 = Caddy, 2 = two in a row, loopback = one on this host. The Next dev proxy does
    // not count: it adds no caller IP and passes on the client's own header. Trusting more hops
    // than really exist lets a client pick its own IP and dodge the per-IP limits
    TRUST_PROXY: z.union([z.literal('loopback'), z.coerce.number().int().min(0).max(2)]).default(0),
  })
  // One secret per job: a leaked pepper (it keys hashes stored in the database) must not sign tokens
  .refine((env) => env.JWT_SECRET !== env.OTP_PEPPER, {
    path: ['JWT_SECRET'],
    message: 'must differ from OTP_PEPPER',
  })
  .refine((env) => ![env.JWT_SECRET, env.OTP_PEPPER].includes(env.AUTHENTICATOR_KEY), {
    path: ['AUTHENTICATOR_KEY'],
    message: 'must differ from JWT_SECRET and OTP_PEPPER',
  })
  // Production always sits behind Caddy, whose path the browser sees; the /auth default would
  // quietly break refresh there
  .refine((env) => env.NODE_ENV !== 'production' || env.REFRESH_COOKIE_PATH !== undefined, {
    path: ['REFRESH_COOKIE_PATH'],
    message: 'must be set in production (/api/auth behind Caddy)',
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.SMTP_URL !== undefined, {
    path: ['SMTP_URL'],
    message: 'must be set in production; without it emailed codes go to the log',
  })
  .refine((env) => (env.SMTP_URL === undefined) === (env.MAIL_FROM === undefined), {
    path: ['MAIL_FROM'],
    message: 'must be set together with SMTP_URL',
  })
  .transform((env) => ({ ...env, REFRESH_COOKIE_PATH: env.REFRESH_COOKIE_PATH ?? '/auth' }));

export type Env = z.infer<typeof envSchema>;

// ConfigModule calls this once at startup with the merged env (process env + .env file).
// Throwing stops the boot. The message names keys only: values may hold passwords
export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid environment:\n  ${problems.join('\n  ')}`);
  }
  return result.data;
}
