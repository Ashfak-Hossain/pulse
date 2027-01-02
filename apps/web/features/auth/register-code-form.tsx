import { zodResolver } from '@hookform/resolvers/zod';
import { registerBodySchema, type RegisterBody } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { Controller, useForm } from 'react-hook-form';
import { CodeField, SentTo } from './code-field';
import { isApiError, wrongCodeMessage } from './messages';
import { sendCode, useRegister, type SentCode } from './mutations';
import { AccountOfPassword } from './new-password-field';
import { ResendCode } from './resend-code';

export type Account = Omit<RegisterBody, 'requestId' | 'code'>;

type RegisterCodeFormProps = {
  sent: SentCode;
  account: Account;
  onSent: (sent: SentCode) => void;
  onChangeEmail: () => void;
  onWeakPassword: () => void;
  onAccountExists: () => void;
};

/** The last step of register: the right code creates the account. */
export function RegisterCodeForm({
  sent,
  account,
  onSent,
  onChangeEmail,
  onWeakPassword,
  onAccountExists,
}: RegisterCodeFormProps) {
  const create = useRegister();
  const { control, handleSubmit, setError, clearErrors, setFocus, resetField, formState } = useForm(
    {
      resolver: zodResolver(registerBodySchema.pick({ code: true })),
      defaultValues: { code: '' },
      // Not on every key: after one wrong code it would complain about each digit of the next
      reValidateMode: 'onSubmit',
    },
  );
  const error = formState.errors.code;
  const problem = error && (error.type === 'api' ? error.message : 'Enter all 6 digits.');
  // Stays busy after a success too, until the next page has loaded
  const busy = create.isPending || create.isSuccess;

  const submit = handleSubmit(({ code }) => {
    if (busy) return;
    create.mutate(
      { ...account, requestId: sent.requestId, code },
      {
        onError: (cause) => {
          if (isApiError(cause, 'WEAK_PASSWORD')) return onWeakPassword();
          if (isApiError(cause, 'ACCOUNT_EXISTS')) return onAccountExists();
          setError('code', { type: 'api', message: wrongCodeMessage(cause) });
          // Selected, so typing starts a new code
          setFocus('code', { shouldSelect: true });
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
          <h1 className="text-4xl text-balance">Enter the code we sent</h1>
          <SentTo sent={sent} />
        </div>
        <Controller
          control={control}
          name="code"
          render={({ field }) => (
            <CodeField
              {...field}
              onChange={(code) => {
                clearErrors('code');
                field.onChange(code);
              }}
              problem={problem}
            />
          )}
        />
        <AccountOfPassword email={account.email} />
        {/* Not shown: lets a password manager save the password when this form is sent. Set by the
            ref, because value={…} would also write it into the HTML */}
        <input
          ref={(input) => {
            if (input) input.value = account.password;
          }}
          type="password"
          name="password"
          autoComplete="new-password"
          readOnly
          hidden
        />
        <Button type="submit" aria-disabled={busy}>
          {busy ? 'Creating your account…' : 'Create account'}
        </Button>
      </form>
      {/* The key restarts the countdown for each code */}
      <ResendCode
        key={sent.sentAt}
        sent={sent}
        send={() => sendCode(sent)}
        onSent={(next) => {
          onSent(next);
          resetField('code');
          setFocus('code');
        }}
        onChangeEmail={onChangeEmail}
      />
    </div>
  );
}
