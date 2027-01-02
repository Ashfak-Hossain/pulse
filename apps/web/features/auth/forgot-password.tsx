'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { otpRequestBodySchema, resetPasswordBodySchema } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useController, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { AuthLink } from './auth-link';
import { CodeField, SentTo } from './code-field';
import { EmailField, emailMessage } from './email-field';
import { isApiError, sendCodeMessage, WEAK_PASSWORD_MESSAGE, wrongCodeMessage } from './messages';
import { sendCode, useResetPassword, useSendCode, type SentCode } from './mutations';
import {
  AccountOfPassword,
  NewPasswordField,
  newPasswordMessage,
  useStrengthRule,
} from './new-password-field';
import { ResendCode } from './resend-code';
import { SecondStep } from './second-step';
import { useEmailFromOtherPages } from './typed-email';

/**
 * The email first, then the emailed code and the new password together. That also signs in, unless
 * the account has an authenticator app: then the app's code comes last.
 */
export function ForgotPassword() {
  const [sent, setSent] = useState<SentCode | null>(null);
  const [challenge, setChallenge] = useState<string | null>(null);
  const router = useRouter();

  if (challenge) {
    const signInInstead = () => {
      toast.success('Your new password is saved. Sign in with it.');
      // Keeps ?next=
      router.replace(`/sign-in${window.location.search}`);
    };
    return (
      <SecondStep
        challenge={challenge}
        passwordSaved
        onBack={signInInstead}
        onExpired={signInInstead}
      />
    );
  }
  if (!sent) return <EmailStep onSent={setSent} />;
  return (
    <NewPasswordStep
      sent={sent}
      onSent={setSent}
      onChangeEmail={() => setSent(null)}
      onChallenge={setChallenge}
    />
  );
}

function EmailStep({ onSent }: { onSent: (sent: SentCode) => void }) {
  const codeRequest = useSendCode();
  const { register, handleSubmit, setError, setValue, formState } = useForm({
    resolver: zodResolver(otpRequestBodySchema.pick({ email: true })),
    defaultValues: { email: '' },
  });
  useEmailFromOtherPages((email) => setValue('email', email));

  const submit = handleSubmit(({ email }) => {
    if (codeRequest.isPending) return;
    codeRequest.mutate(
      { email, purpose: 'reset' },
      {
        onSuccess: onSent,
        onError: (error) => setError('email', { type: 'api', message: sendCodeMessage(error) }),
      },
    );
  });

  return (
    // post: a submit before the page is ready must not put the address in the URL
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-7"
    >
      <div className="flex flex-col gap-2.5">
        <h1 className="text-4xl text-balance">Choose a new password</h1>
        <p className="text-lg/6.5 text-muted-foreground">
          We send a 6-digit code to your university email first.
        </p>
      </div>
      <EmailField {...register('email')} problem={emailMessage(formState.errors.email)} />
      <Button type="submit" aria-disabled={codeRequest.isPending}>
        {codeRequest.isPending ? 'Sending…' : 'Send code'}
      </Button>
      <p className="text-muted-foreground">
        Remember it?{' '}
        <AuthLink href="/sign-in" className="font-semibold text-primary hover:underline">
          Sign in
        </AuthLink>
      </p>
    </form>
  );
}

type NewPasswordStepProps = {
  sent: SentCode;
  onSent: (sent: SentCode) => void;
  onChangeEmail: () => void;
  onChallenge: (challenge: string) => void;
};

function NewPasswordStep({ sent, onSent, onChangeEmail, onChallenge }: NewPasswordStepProps) {
  const reset = useResetPassword();
  const rule = useStrengthRule();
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
    resolver: zodResolver(resetPasswordBodySchema.pick({ code: true, password: true })),
    defaultValues: { code: '', password: '' },
    // Not on every key: after one wrong code it would complain about each digit of the next
    reValidateMode: 'onSubmit',
  });
  // Before register('password'): after a refused submit, the first field to register gets the focus
  const { field: codeField } = useController({ control, name: 'code' });
  const { code: codeError, password: passwordError } = formState.errors;
  const password = useWatch({ control, name: 'password' });
  // The API also knows the names, so it can still refuse one that passes here
  const owner = { email: sent.email, firstName: '', lastName: '', campusName: sent.campusName };
  // Stays busy after a success too, until the next page has loaded
  const busy = reset.isPending || reset.isSuccess;

  const refuse = (field: 'code' | 'password', message: string) => {
    setError(field, { type: 'api', message });
    // Selected, so typing starts a new one
    setFocus(field, { shouldSelect: true });
  };
  const submit = handleSubmit((form) => {
    if (busy) return;
    if (rule.isWeak(form.password, owner)) return refuse('password', WEAK_PASSWORD_MESSAGE);
    reset.mutate(
      { email: sent.email, requestId: sent.requestId, ...form },
      {
        onSuccess: (answer) => {
          if ('challenge' in answer) onChallenge(answer.challenge);
        },
        onError: (error) =>
          isApiError(error, 'WEAK_PASSWORD')
            ? refuse('password', WEAK_PASSWORD_MESSAGE)
            : refuse('code', wrongCodeMessage(error)),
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
          <h1 className="text-4xl text-balance">Enter the code and a new password</h1>
          <SentTo sent={sent} />
        </div>
        <CodeField
          {...codeField}
          onChange={(code) => {
            clearErrors('code');
            codeField.onChange(code);
          }}
          problem={
            codeError && (codeError.type === 'api' ? codeError.message : 'Enter all 6 digits.')
          }
        />
        <AccountOfPassword email={sent.email} />
        <NewPasswordField
          {...register('password', { onChange: () => clearErrors('password') })}
          label="New password"
          rule={rule}
          password={password}
          owner={owner}
          problem={newPasswordMessage(passwordError)}
        />
        <p className="text-muted-foreground">You will be signed out on all your other devices.</p>
        <Button type="submit" aria-disabled={busy}>
          {busy ? 'Saving…' : 'Save and sign in'}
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
