import { zodResolver } from '@hookform/resolvers/zod';
import { otpRequestBodySchema } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { Field, FieldError, FieldLabel } from '@pulse/ui/field';
import { Input } from '@pulse/ui/input';
import { Mail } from 'lucide-react';
import { useForm, type FieldError as EmailError } from 'react-hook-form';
import { sendCodeMessage } from './messages';
import { useSendCode, type SentCode } from './mutations';

type EmailFormProps = { email: string; onSent: (sent: SentCode) => void };

export function EmailForm({ email, onSent }: EmailFormProps) {
  const sendCode = useSendCode();
  const { register, handleSubmit, setError, formState } = useForm({
    resolver: zodResolver(otpRequestBodySchema),
    defaultValues: { email },
  });
  const problem = emailMessage(formState.errors.email);

  const submit = handleSubmit((form) => {
    if (sendCode.isPending) return;
    sendCode.mutate(form.email, {
      onSuccess: onSent,
      onError: (error) => setError('email', { type: 'api', message: sendCodeMessage(error) }),
    });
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
        <h1 className="text-4xl text-balance">Sign in with your university email</h1>
        <p className="text-lg/6.5 text-muted-foreground">
          We send a 6-digit code. There is no password to remember.
        </p>
      </div>
      <Field>
        <FieldLabel htmlFor="email">University email</FieldLabel>
        <div className="relative">
          <Mail
            aria-hidden="true"
            className="pointer-events-none absolute top-3.5 left-4 size-5 text-muted-foreground"
          />
          <Input
            {...register('email')}
            id="email"
            type="email"
            autoComplete="email"
            autoFocus
            placeholder="22-00000-1@student.aiub.edu"
            className="pl-11.5"
            aria-invalid={Boolean(problem)}
            aria-describedby="email-problem"
          />
        </div>
        <FieldError id="email-problem">{problem}</FieldError>
      </Field>
      <Button type="submit" aria-disabled={sendCode.isPending}>
        {sendCode.isPending ? 'Sending…' : 'Send code'}
      </Button>
    </form>
  );
}

function emailMessage(error: EmailError | undefined): string | undefined {
  if (!error) return undefined;
  if (error.type === 'api') return error.message;
  // The schema's own rule: student+1@ would be a second account in the same mailbox
  if (error.type === 'custom') return 'Use your address without the + part.';
  return 'Enter your full email, like 22-00000-1@student.aiub.edu.';
}
