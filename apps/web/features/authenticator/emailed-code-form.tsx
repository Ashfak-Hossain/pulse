import { zodResolver } from '@hookform/resolvers/zod';
import { registerBodySchema, signInBodySchema, type AuthenticatorSetup } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { useMutation } from '@tanstack/react-query';
import { useController, useForm } from 'react-hook-form';
import { CodeField, SentTo } from '@/features/auth/code-field';
import { isApiError, wrongCodeMessage } from '@/features/auth/messages';
import type { EmailedCode } from '@/features/auth/mutations';
import { AccountOfPassword } from '@/features/auth/new-password-field';
import { PasswordField } from '@/features/auth/password-field';
import { ResendCode } from '@/features/auth/resend-code';
import { emailSetupCode, startSetup } from './requests';

const formSchema = signInBodySchema
  .pick({ password: true })
  .extend({ code: registerBodySchema.shape.code });

type EmailedCodeFormProps = {
  sent: EmailedCode;
  onSent: (sent: EmailedCode) => void;
  onProven: (setup: AuthenticatorSetup) => void;
  /** An app is on already, so the API wants a code from that one. */
  onOutOfDate: () => void;
  onCancel: () => void;
};

/** Before the first app: a stolen password alone must not be enough to add one. */
export function EmailedCodeForm({
  sent,
  onSent,
  onProven,
  onOutOfDate,
  onCancel,
}: EmailedCodeFormProps) {
  const setup = useMutation({ gcTime: 0, mutationFn: startSetup });
  const {
    control,
    register,
    handleSubmit,
    setError,
    clearErrors,
    setFocus,
    resetField,
    formState,
  } = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: { code: '', password: '' },
    // Not on every key: after one wrong code it would complain about each digit of the next
    reValidateMode: 'onSubmit',
  });
  // Before register('password'): after a refused submit, the first field to register gets the focus
  const { field: codeField } = useController({ control, name: 'code' });
  const { code: codeError, password: passwordError } = formState.errors;
  const busy = setup.isPending || setup.isSuccess;

  const refuse = (field: 'code' | 'password', message: string) => {
    setError(field, { type: 'api', message });
    // Selected, so typing starts a new one
    setFocus(field, { shouldSelect: true });
  };
  const submit = handleSubmit(({ code, password }) => {
    if (busy) return;
    setup.mutate(
      { password, emailCode: { requestId: sent.requestId, code } },
      {
        onSuccess: onProven,
        onError: (error) => {
          // About the app's code, not the emailed one: an app was turned on in the meantime
          if (isApiError(error, 'WRONG_CODE')) return onOutOfDate();
          if (isApiError(error, 'WRONG_PASSWORD')) return refuse('password', 'Wrong password.');
          refuse('code', wrongCodeMessage(error));
        },
      },
    );
  });

  return (
    <div className="flex flex-col gap-4">
      <form
        method="post"
        onSubmit={(event) => void submit(event)}
        noValidate
        className="flex flex-col gap-6"
      >
        <div className="flex flex-col gap-2.5">
          <h1 className="text-2xl lg:text-4xl">Confirm it’s you</h1>
          <SentTo sent={sent} />
        </div>
        <CodeField
          {...codeField}
          label="6-digit code from the email"
          onChange={(code) => {
            clearErrors('code');
            codeField.onChange(code);
          }}
          problem={
            codeError && (codeError.type === 'api' ? codeError.message : 'Enter all 6 digits.')
          }
        />
        <AccountOfPassword email={sent.email} />
        <PasswordField
          {...register('password', { onChange: () => clearErrors('password') })}
          error={passwordError}
        />
        <Button type="submit" aria-disabled={busy}>
          {busy ? 'Checking…' : 'Continue'}
        </Button>
      </form>
      {/* The key restarts the countdown for each code */}
      <ResendCode
        key={sent.sentAt}
        sent={sent}
        send={() => emailSetupCode(sent.email)}
        onSent={(next) => {
          onSent(next);
          resetField('code');
          setFocus('code');
        }}
      />
      <Button
        variant="ghost"
        size="inline"
        className="-ml-2 self-start"
        aria-disabled={busy}
        onClick={() => !busy && onCancel()}
      >
        Cancel
      </Button>
    </div>
  );
}
