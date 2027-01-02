import { zodResolver } from '@hookform/resolvers/zod';
import { signInCodeBodySchema } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { Controller, useForm } from 'react-hook-form';
import { AuthenticatorCodeField } from './authenticator-code-field';
import { authenticatorCodeMessage, isApiError } from './messages';
import { useSignInCode } from './mutations';

type SecondStepProps = {
  challenge: string;
  /** After a reset: the new password works already, whatever happens here. */
  passwordSaved?: boolean;
  onBack: () => void;
  /** The challenge lasts 5 minutes, then the password is needed again. */
  onExpired: () => void;
};

/** After the password, for an account with an authenticator app: its code signs in. */
export function SecondStep({ challenge, passwordSaved, onBack, onExpired }: SecondStepProps) {
  const signIn = useSignInCode();
  const { control, handleSubmit, setError, clearErrors, setFocus, formState } = useForm({
    resolver: zodResolver(signInCodeBodySchema.pick({ code: true })),
    defaultValues: { code: '' },
    // Not on every key: after one wrong code it would complain about each digit of the next
    reValidateMode: 'onSubmit',
  });
  // Stays busy after a success too, until the next page has loaded
  const busy = signIn.isPending || signIn.isSuccess;

  const submit = handleSubmit(({ code }) => {
    if (busy) return;
    signIn.mutate(
      { challenge, code },
      {
        onError: (error) => {
          if (isApiError(error, 'CHALLENGE_EXPIRED')) return onExpired();
          setError('code', { type: 'api', message: authenticatorCodeMessage(error, code) });
          // Selected, so typing starts a new code
          setFocus('code', { shouldSelect: true });
        },
      },
    );
  });

  return (
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col gap-2.5">
        <h1 className="text-4xl text-balance">Confirm it’s you</h1>
        <p className="text-lg/6.5 text-muted-foreground">
          {passwordSaved && 'Your new password is saved. '}
          Your account also needs a code from your authenticator app.
        </p>
      </div>
      <Controller
        control={control}
        name="code"
        render={({ field }) => (
          <AuthenticatorCodeField
            {...field}
            onChange={(code) => {
              clearErrors('code');
              field.onChange(code);
            }}
            error={formState.errors.code}
            busy={busy}
          />
        )}
      />
      <Button type="submit" aria-disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
      <Button variant="ghost" size="inline" className="-ml-2 self-start" onClick={onBack}>
        Back to sign in
      </Button>
    </form>
  );
}
