import { zodResolver } from '@hookform/resolvers/zod';
import { otpRequestBodySchema } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { EmailField, emailMessage } from './email-field';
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
      <EmailField {...register('email')} problem={problem} />
      <Button type="submit" aria-disabled={sendCode.isPending}>
        {sendCode.isPending ? 'Sending…' : 'Send code'}
      </Button>
      <p className="text-muted-foreground">
        New to Pulse?{' '}
        <Link href="/register" className="font-semibold text-primary hover:underline">
          Create an account
        </Link>
      </p>
    </form>
  );
}
