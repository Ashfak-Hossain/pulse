'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { passwordLimits, signInBodySchema } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { Field, FieldError, FieldLabel } from '@pulse/ui/field';
import { PasswordInput } from '@pulse/ui/password-input';
import { useId } from 'react';
import { useForm, type FieldError as PasswordError } from 'react-hook-form';
import { AuthLink } from './auth-link';
import { EmailField, emailMessage } from './email-field';
import { signInMessage } from './messages';
import { useSignIn } from './mutations';
import { useEmailFromOtherPages } from './typed-email';

export function SignIn() {
  const signIn = useSignIn();
  const passwordId = useId();
  const { register, handleSubmit, setError, setFocus, setValue, formState } = useForm({
    resolver: zodResolver(signInBodySchema),
    defaultValues: { email: '', password: '' },
  });
  const { errors } = formState;
  const passwordProblem = passwordMessage(errors.password);
  // Stays busy after a success too, until the next page has loaded
  const busy = signIn.isPending || signIn.isSuccess;
  useEmailFromOtherPages((email) => {
    setValue('email', email);
    setFocus('password');
  });

  const submit = handleSubmit((form) => {
    if (busy) return;
    signIn.mutate(form, {
      onError: (error) => {
        setError('password', { type: 'api', message: signInMessage(error) });
        setFocus('password', { shouldSelect: true });
      },
    });
  });

  return (
    // post: a submit before the page is ready must not put the password in the URL
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-6"
    >
      <h1 className="text-4xl text-balance">Sign in to Pulse</h1>
      <EmailField {...register('email')} problem={emailMessage(errors.email)} />
      <Field>
        <FieldLabel htmlFor={passwordId}>Password</FieldLabel>
        <PasswordInput
          {...register('password')}
          id={passwordId}
          autoComplete="current-password"
          aria-invalid={Boolean(passwordProblem)}
          aria-describedby={`${passwordId}-problem`}
        />
        <FieldError id={`${passwordId}-problem`}>{passwordProblem}</FieldError>
        <Button asChild variant="ghost" size="inline" className="-ml-2 self-start">
          <AuthLink href="/forgot-password">Forgot password?</AuthLink>
        </Button>
      </Field>
      <Button type="submit" aria-disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="text-muted-foreground">
        New to Pulse?{' '}
        <AuthLink href="/register" className="font-semibold text-primary hover:underline">
          Create an account
        </AuthLink>
      </p>
    </form>
  );
}

function passwordMessage(error: PasswordError | undefined): string | undefined {
  if (!error) return undefined;
  if (error.type === 'api') return error.message;
  if (error.type === 'too_big') return `Passwords have at most ${passwordLimits.max} characters.`;
  return 'Enter your password.';
}
