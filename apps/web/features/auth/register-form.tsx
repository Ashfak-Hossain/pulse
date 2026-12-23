import { Button } from '@pulse/ui/button';
import { Field, FieldError, FieldLabel } from '@pulse/ui/field';
import { Input } from '@pulse/ui/input';
import Link from 'next/link';
import type { ComponentProps } from 'react';
import { useWatch, type FieldError as NameError, type UseFormReturn } from 'react-hook-form';
import { CampusCheck } from './campus-check';
import { EmailField, emailMessage } from './email-field';
import { sendCodeMessage } from './messages';
import { useSendCode, type Name, type SentCode } from './mutations';

type RegisterFormProps = {
  form: UseFormReturn<Name & { email: string }>;
  /** With the name as it was checked: the fields can still change while the code is sent. */
  onSent: (sent: SentCode, name: Name) => void;
};

export function RegisterForm({ form, onSent }: RegisterFormProps) {
  const sendCode = useSendCode();
  const { control, register, handleSubmit, setError, formState } = form;
  const { errors } = formState;
  const emailProblem = emailMessage(errors.email);
  const email = useWatch({ control, name: 'email' });

  const submit = handleSubmit((checked) => {
    if (sendCode.isPending) return;
    sendCode.mutate(checked.email, {
      onSuccess: (sent) =>
        onSent(sent, { firstName: checked.firstName, lastName: checked.lastName }),
      onError: (error) =>
        setError('email', { type: 'api', message: sendCodeMessage(error) }, { shouldFocus: true }),
    });
  });

  return (
    // post: a submit before the page is ready must not put the name and address in the URL
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col gap-2.5">
        <h1 className="text-4xl text-balance">Create your account</h1>
        <p className="text-lg/6.5 text-muted-foreground">
          Your first code creates the account. No password needed.
        </p>
      </div>
      <EmailField {...register('email')} problem={emailProblem} />
      {/* One message about the email at a time */}
      <CampusCheck email={email} hidden={Boolean(emailProblem)} />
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
      <Button type="submit" aria-disabled={sendCode.isPending}>
        {sendCode.isPending ? 'Sending…' : 'Send code'}
      </Button>
      <p className="text-muted-foreground">
        Already have an account?{' '}
        <Link href="/sign-in" className="font-semibold text-primary hover:underline">
          Sign in
        </Link>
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
