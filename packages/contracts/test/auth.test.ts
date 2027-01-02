import { describe, expect, it } from 'vitest';
import {
  otpRequestAcceptedSchema,
  otpRequestBodySchema,
  registerBodySchema,
  resetPasswordBodySchema,
  signedInResultSchema,
  signInCodeBodySchema,
  signInBodySchema,
} from '../src/index.js';

const requestId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('otpRequestBodySchema', () => {
  it('lowercases the email, so one address is always one user', () => {
    expect(otpRequestBodySchema.parse({ email: 'Student@AIUB.edu', purpose: 'reset' })).toEqual({
      email: 'student@aiub.edu',
      purpose: 'reset',
    });
  });

  it.each([
    { purpose: undefined },
    // Gone since S85: a code alone must not sign anyone in
    { purpose: 'sign_in' },
    { email: 'not-an-email' },
    { email: `${'a'.repeat(250)}@aiub.edu` },
    { turnstileToken: 'later' },
    // One mailbox, many accounts: a ban or a reliability score could be dodged with +1, +2…
    { email: 'student+1@aiub.edu' },
  ])('rejects %o', (change) => {
    const body = { email: 'student@aiub.edu', purpose: 'register', ...change };
    expect(otpRequestBodySchema.safeParse(body).success).toBe(false);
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
    { code: '12345' },
    { code: '1234567' },
    { code: '12345a' },
    { code: ' 123456' },
    { code: 123456 },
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

describe('the code of the second step', () => {
  const accepts = (code: string) =>
    signInCodeBodySchema.safeParse({ challenge: 'v1.x', code }).success;

  it.each(['012345', 'k7mq-2xhp-9fwa', 'K7MQ 2XHP 9FWA', 'k7mq2xhp9fwa'])('accepts %s', (code) =>
    expect(accepts(code)).toBe(true),
  );
  it.each(['', '12345', '1234567', 'k7mq-2xhp', 'k7mq--2xhp-9fwa', '１２３４５６'])(
    'rejects %o',
    (code) => expect(accepts(code)).toBe(false),
  );
});

describe('responses', () => {
  it.each([0, -600, 600.5])('rejects a request answer with expiresInSec %o', (expiresInSec) =>
    expect(otpRequestAcceptedSchema.safeParse({ expiresInSec, requestId }).success).toBe(false),
  );

  it('describes the sign-in answer and rejects a leaked field', () => {
    const user = {
      id: '01a1c517-cf8a-7118-b504-61790070ac1a',
      campusId: 'b5bc33b9-f2eb-4d82-849f-d5605305415b',
      email: 'student@aiub.edu',
      role: 'student',
      status: 'pending_profile',
    };
    expect(signedInResultSchema.parse({ user })).toEqual({ user });
    expect(signedInResultSchema.safeParse({ user: { ...user, codeHash: 'x' } }).success).toBe(
      false,
    );
    // platform_admin exists since S82; a role nobody defined is still refused
    expect(signedInResultSchema.safeParse({ user: { ...user, role: 'root' } }).success).toBe(false);
    expect(
      signedInResultSchema.safeParse({ user: { ...user, role: 'platform_admin' } }).success,
    ).toBe(true);
  });
});
