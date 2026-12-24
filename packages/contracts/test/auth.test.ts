import { describe, expect, it } from 'vitest';
import {
  otpRequestAcceptedSchema,
  otpRequestBodySchema,
  otpVerifyBodySchema,
  otpVerifyResultSchema,
  registerBodySchema,
  resetPasswordBodySchema,
  signInBodySchema,
} from '../src/index.js';

const requestId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('otpRequestBodySchema', () => {
  it('lowercases the email, so one address is always one user', () => {
    expect(otpRequestBodySchema.parse({ email: 'Student@AIUB.edu' })).toEqual({
      email: 'student@aiub.edu',
      // The web app sends no purpose until it asks for passwords (S85)
      purpose: 'sign_in',
    });
  });

  it.each([
    {},
    { email: 'student@aiub.edu', purpose: 'login' },
    { email: 'not-an-email' },
    { email: `${'a'.repeat(250)}@aiub.edu` },
    { email: 'student@aiub.edu', turnstileToken: 'later' },
    // One mailbox, many accounts: a ban or a reliability score could be dodged with +1, +2…
    { email: 'student+1@aiub.edu' },
  ])('rejects %o', (body) => expect(otpRequestBodySchema.safeParse(body).success).toBe(false));
});

describe('otpVerifyBodySchema', () => {
  it('keeps leading zeros in the code', () => {
    const body = { email: 'student@aiub.edu', requestId, code: '004217' };
    expect(otpVerifyBodySchema.parse(body).code).toBe('004217');
  });

  it.each(['12345', '1234567', '12345a', ' 123456', 123456])('rejects code %o', (code) =>
    expect(
      otpVerifyBodySchema.safeParse({ email: 'student@aiub.edu', requestId, code }).success,
    ).toBe(false),
  );

  it('rejects unknown fields', () => {
    const body = { email: 'student@aiub.edu', requestId, code: '123456', remember: true };
    expect(otpVerifyBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('registerBodySchema', () => {
  const body = {
    email: 'Nusrat@AIUB.test',
    requestId,
    code: '004217',
    password: '  tea boat lamp  ',
    firstName: ' Nusrat ',
    lastName: 'Jahan',
  };

  // Trimming a password would let in someone who left out the spaces, and refuse them elsewhere
  it('cleans the email and the names, but never the password', () => {
    expect(registerBodySchema.parse(body)).toEqual({
      ...body,
      email: 'nusrat@aiub.test',
      firstName: 'Nusrat',
    });
  });

  it.each([
    { password: 'nine-char' },
    { password: 'x'.repeat(129) },
    { firstName: ' ' },
    { role: 'platform_admin' },
  ])('rejects %o', (change) =>
    expect(registerBodySchema.safeParse({ ...body, ...change }).success).toBe(false),
  );
});

describe('resetPasswordBodySchema', () => {
  const body = {
    email: 'Nusrat@AIUB.test',
    requestId,
    code: '004217',
    password: '  tea boat lamp  ',
  };

  it('keeps the spaces of the password', () => {
    expect(resetPasswordBodySchema.parse(body)).toEqual({ ...body, email: 'nusrat@aiub.test' });
  });

  it.each([{ password: 'nine-char' }, { requestId: '1' }, { firstName: 'Nusrat' }])(
    'rejects %o',
    (change) =>
      expect(resetPasswordBodySchema.safeParse({ ...body, ...change }).success).toBe(false),
  );
});

describe('signInBodySchema', () => {
  // A short password is just a wrong one: the answer must not explain more than that
  it('takes any password up to the limit', () => {
    const signIn = (password: string) =>
      signInBodySchema.safeParse({ email: 'student@aiub.edu', password }).success;
    expect(signIn('x')).toBe(true);
    expect(signIn('x'.repeat(128))).toBe(true);
    expect(signIn('x'.repeat(129))).toBe(false);
    expect(signIn('')).toBe(false);
  });
});

describe('responses', () => {
  it.each([0, -600, 600.5])('rejects a request answer with expiresInSec %o', (expiresInSec) =>
    expect(otpRequestAcceptedSchema.safeParse({ expiresInSec, requestId }).success).toBe(false),
  );

  it('describes the verify answer and rejects a leaked field', () => {
    const user = {
      id: '01a1c517-cf8a-7118-b504-61790070ac1a',
      campusId: 'b5bc33b9-f2eb-4d82-849f-d5605305415b',
      email: 'student@aiub.edu',
      role: 'student',
      status: 'pending_profile',
    };
    expect(otpVerifyResultSchema.parse({ user, isNew: true })).toEqual({ user, isNew: true });
    expect(
      otpVerifyResultSchema.safeParse({ user: { ...user, codeHash: 'x' }, isNew: true }).success,
    ).toBe(false);
    // platform_admin exists since S82; a role nobody defined is still refused
    expect(
      otpVerifyResultSchema.safeParse({ user: { ...user, role: 'root' }, isNew: true }).success,
    ).toBe(false);
    expect(
      otpVerifyResultSchema.safeParse({ user: { ...user, role: 'platform_admin' }, isNew: true })
        .success,
    ).toBe(true);
  });
});
