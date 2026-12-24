import { Button } from '@pulse/ui/button';
import { Field, FieldError, FieldLabel } from '@pulse/ui/field';
import { Input } from '@pulse/ui/input';
import type { ComponentProps } from 'react';
import { useWatch, type FieldError as NameError, type UseFormReturn } from 'react-hook-form';
import { AuthLink } from './auth-link';
import { CampusCheck, useCampusOf } from './campus-check';
import { EmailField, emailMessage } from './email-field';
import { sendCodeMessage, WEAK_PASSWORD_MESSAGE } from './messages';
import { useSendCode, type SentCode } from './mutations';
import { NewPasswordField, newPasswordMessage, useStrengthRule } from './new-password-field';
import type { Account } from './register-code-form';
import { useEmailFromOtherPages } from './typed-email';

type RegisterFormProps = {
  form: UseFormReturn<Account>;
  /** Still works: the API refused only the password that came with it. */
  unusedCode: SentCode | undefined;
  /** With the account as it was checked: the fields can still change while the code is sent. */
  onSent: (sent: SentCode, account: Account) => void;
};

export function RegisterForm({ form, unusedCode, onSent }: RegisterFormProps) {
  const sendCode = useSendCode();
  const rule = useStrengthRule();
  const { control, register, handleSubmit, setError, setFocus, setValue, formState } = form;
  const { errors } = formState;
  const emailProblem = emailMessage(errors.email);
  const [email, firstName, lastName, password] = useWatch({
    control,
    name: ['email', 'firstName', 'lastName', 'password'],
  });
  const campusLookup = useCampusOf(email);
  const campusName = campusLookup.data?.campus?.name ?? '';
  useEmailFromOtherPages((typed) => {
    setValue('email', typed);
    if (unusedCode) setFocus('password');
  });

  const submit = handleSubmit((account) => {
    if (sendCode.isPending) return;
    // Before the email goes out. If the rule has not loaded, the API says it after the code
    if (rule.isWeak(account.password, { ...account, campusName })) {
      setError('password', { type: 'api', message: WEAK_PASSWORD_MESSAGE }, { shouldFocus: true });
      return;
    }
    if (unusedCode?.email === account.email) return onSent(unusedCode, account);
    sendCode.mutate(
      { email: account.email, purpose: 'register' },
      {
        onSuccess: (sent) => onSent(sent, account),
        onError: (error) =>
          setError(
            'email',
            { type: 'api', message: sendCodeMessage(error) },
            { shouldFocus: true },
          ),
      },
    );
  });

  return (
    // post: a submit before the page is ready must not put these in the URL
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col gap-2.5">
        <h1 className="text-4xl text-balance">Create your account</h1>
        <p className="text-lg/6.5 text-muted-foreground">
          We send a code to check that the email is yours.
        </p>
      </div>
      <EmailField {...register('email')} problem={emailProblem} />
      {/* One message about the email at a time */}
      <CampusCheck campusLookup={campusLookup} hidden={Boolean(emailProblem)} />
      <div className="grid grid-cols-2 items-start gap-4">
        <NameField
          {...register('firstName')}
          id="first-name"
          label="First name"
          autoComplete="given-name"
          problem={nameMessage(errors.firstName, 'first')}
        />
        <NameField
          {...register('lastName')}
          id="last-name"
          label="Last name"
          autoComplete="family-name"
          problem={nameMessage(errors.lastName, 'last')}
        />
      </div>
      <NewPasswordField
        {...register('password')}
        rule={rule}
        password={password}
        owner={{ email, firstName, lastName, campusName }}
        problem={newPasswordMessage(errors.password)}
      />
      <Button type="submit" aria-disabled={sendCode.isPending}>
        {sendCode.isPending ? 'Sending the code…' : 'Continue'}
      </Button>
      <p className="text-muted-foreground">
        Already have an account?{' '}
        <AuthLink href="/sign-in" className="font-semibold text-primary hover:underline">
          Sign in
        </AuthLink>
      </p>
    </form>
  );
}

type NameFieldProps = ComponentProps<'input'> & {
  id: string;
  label: string;
  problem: string | undefined;
};

function NameField({ id, label, problem, ...props }: NameFieldProps) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        {...props}
        id={id}
        autoCapitalize="words"
        aria-invalid={Boolean(problem)}
        aria-describedby={`${id}-problem`}
      />
      <FieldError id={`${id}-problem`}>{problem}</FieldError>
    </Field>
  );
}

function nameMessage(error: NameError | undefined, which: 'first' | 'last'): string | undefined {
  if (!error) return undefined;
  if (error.type === 'too_small') return `Enter your ${which} name.`;
  if (error.type === 'too_big') return 'Use at most 100 letters.';
  return 'Remove the hidden characters.';
}
