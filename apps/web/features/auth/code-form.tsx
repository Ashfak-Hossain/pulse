import { zodResolver } from '@hookform/resolvers/zod';
import { otpVerifyBodySchema } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { CodeInput } from '@pulse/ui/code-input';
import { Field, FieldError, FieldLabel } from '@pulse/ui/field';
import { Controller, useForm } from 'react-hook-form';
import { verifyCodeMessage } from './messages';
import { useVerifyCode, type Name, type SentCode } from './mutations';
import { ResendCode } from './resend-code';

type CodeFormProps = {
  sent: SentCode;
  /** Saved with a new account. */
  name?: Name;
  onSent: (sent: SentCode) => void;
  onChangeEmail: () => void;
};

export function CodeForm({ sent, name, onSent, onChangeEmail }: CodeFormProps) {
  const verify = useVerifyCode(name);
  const { control, handleSubmit, setError, clearErrors, setFocus, resetField, formState } = useForm(
    {
      resolver: zodResolver(otpVerifyBodySchema.pick({ code: true })),
      defaultValues: { code: '' },
      // Not on every key: after one wrong code it would complain about each digit of the next
      reValidateMode: 'onSubmit',
    },
  );
  const error = formState.errors.code;
  const problem = error && (error.type === 'api' ? error.message : 'Enter all 6 digits.');
  // Stays busy after a success too, until the next page has loaded
  const busy = verify.isPending || verify.isSuccess;

  const submit = handleSubmit(({ code }) => {
    if (busy) return;
    verify.mutate(
      { email: sent.email, requestId: sent.requestId, code },
      {
        onError: (cause) => {
          setError('code', { type: 'api', message: verifyCodeMessage(cause) });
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
          <p id="code-hint" className="text-lg/6.5 wrap-break-word text-muted-foreground">
            Look in the inbox of {/* One piece: the dashes in a student number are line breaks */}
            <span className="inline-block max-w-full">{sent.email}.</span> The code works for{' '}
            {sent.minutes} minutes.
          </p>
        </div>
        <Field>
          <FieldLabel htmlFor="code">6-digit code</FieldLabel>
          <Controller
            control={control}
            name="code"
            render={({ field }) => (
              <CodeInput
                {...field}
                onChange={(code) => {
                  clearErrors('code');
                  field.onChange(code);
                }}
                id="code"
                autoFocus
                aria-invalid={Boolean(problem)}
                aria-describedby="code-problem code-hint"
              />
            )}
          />
          <FieldError id="code-problem">{problem}</FieldError>
        </Field>
        <Button type="submit" aria-disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      {/* The key restarts the countdown for each code */}
      <ResendCode
        key={sent.sentAt}
        sent={sent}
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
