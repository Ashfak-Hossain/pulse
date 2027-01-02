import { zodResolver } from '@hookform/resolvers/zod';
import { authenticatorProofBodySchema, type AuthenticatorProofBody } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { useMutation } from '@tanstack/react-query';
import { useController, useForm } from 'react-hook-form';
import { AuthenticatorCodeField } from '@/features/auth/authenticator-code-field';
import { authenticatorCodeMessage, isApiError } from '@/features/auth/messages';
import { AccountOfPassword } from '@/features/auth/new-password-field';
import { PasswordField } from '@/features/auth/password-field';
import { ApiRequestError } from '@/lib/api';
import { errorMessage } from '@/lib/error-message';

type ProofFormProps<Answer> = {
  email: string;
  title: string;
  text: string;
  /** What the button says. */
  action: string;
  destructive?: boolean;
  send: (proof: AuthenticatorProofBody) => Promise<Answer>;
  onDone: (answer: Answer) => void;
  /** The app was turned off in the meantime. */
  onOutOfDate: () => void;
  onCancel: () => void;
};

/** A code and the password, before anything about an app that is on can change. */
export function ProofForm<Answer>({
  email,
  title,
  text,
  action,
  destructive = false,
  send,
  onDone,
  onOutOfDate,
  onCancel,
}: ProofFormProps<Answer>) {
  const change = useMutation({ gcTime: 0, mutationFn: send });
  const { control, register, handleSubmit, setError, clearErrors, setFocus, formState } = useForm({
    resolver: zodResolver(authenticatorProofBodySchema),
    defaultValues: { code: '', password: '' },
    // Not on every key: after one wrong code it would complain about each digit of the next
    reValidateMode: 'onSubmit',
  });
  // Before register('password'): after a refused submit, the first field to register gets the focus
  const { field: codeField } = useController({ control, name: 'code' });
  // Stays busy after a success too, until the next view is shown
  const busy = change.isPending || change.isSuccess;

  const refuse = (field: 'code' | 'password', message: string) => {
    setError(field, { type: 'api', message });
    // Selected, so typing starts a new one
    setFocus(field, { shouldSelect: true });
  };
  const submit = handleSubmit((proof) => {
    if (busy) return;
    change.mutate(proof, {
      onSuccess: onDone,
      onError: (error) => {
        // Without an app, the setup asks for an emailed code instead
        if (isApiError(error, 'AUTHENTICATOR_OFF') || isApiError(error, 'WRONG_EMAIL_CODE')) {
          return onOutOfDate();
        }
        if (isApiError(error, 'WRONG_PASSWORD')) return refuse('password', 'Wrong password.');
        // The limit may be on wrong passwords, and then "use a recovery code" is bad advice
        const tooMany = error instanceof ApiRequestError && error.status === 429;
        refuse('code', tooMany ? errorMessage(error) : authenticatorCodeMessage(error, proof.code));
      },
    });
  });

  return (
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col gap-2.5">
        <h1 className="text-2xl lg:text-4xl">{title}</h1>
        <p className="text-muted-foreground lg:text-lg/6.5">{text}</p>
      </div>
      <AuthenticatorCodeField
        {...codeField}
        onChange={(code) => {
          clearErrors('code');
          codeField.onChange(code);
        }}
        error={formState.errors.code}
        busy={busy}
      />
      <AccountOfPassword email={email} />
      <PasswordField
        {...register('password', { onChange: () => clearErrors('password') })}
        error={formState.errors.password}
      />
      <Button type="submit" variant={destructive ? 'destructive' : 'primary'} aria-disabled={busy}>
        {busy ? 'Checking…' : action}
      </Button>
      <Button
        variant="ghost"
        size="inline"
        className="-ml-2 self-start"
        aria-disabled={busy}
        onClick={() => !busy && onCancel()}
      >
        Cancel
      </Button>
    </form>
  );
}
