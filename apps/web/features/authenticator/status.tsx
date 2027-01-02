import type { AuthenticatorStatus } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { FieldError } from '@pulse/ui/field';
import { useMutation } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { sendCodeMessage } from '@/features/auth/messages';
import type { EmailedCode } from '@/features/auth/mutations';
import { focusHeading } from './focus-heading';
import { emailSetupCode } from './requests';

type StatusProps = {
  email: string;
  status: AuthenticatorStatus;
  /** Shown again after another view, not when the page opens. */
  again: boolean;
  /** A code emailed earlier on this page and not used yet. */
  sent: EmailedCode | undefined;
  onCodeSent: (sent: EmailedCode) => void;
  onChoose: (view: 'new-phone' | 'new-codes' | 'turn-off') => void;
};

/** Whether the app is on, and what can be changed. */
export function Status({ email, status, again, sent, onCodeSent, onChoose }: StatusProps) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2.5">
        <h1
          ref={again ? focusHeading : undefined}
          tabIndex={-1}
          className="text-2xl outline-none lg:text-4xl"
        >
          Authenticator app
        </h1>
        <p className="text-muted-foreground lg:text-lg/6.5">
          An app on your phone shows a new code every 30 seconds. With it on, nobody can sign in
          with your password alone.
        </p>
      </div>
      {status.on ? (
        <On status={status} onChoose={onChoose} />
      ) : (
        <Off email={email} required={status.required} sent={sent} onCodeSent={onCodeSent} />
      )}
    </div>
  );
}

type OffProps = Pick<StatusProps, 'email' | 'sent' | 'onCodeSent'> & { required: boolean };

function Off({ email, required, sent, onCodeSent }: OffProps) {
  const sendCode = useMutation({ mutationFn: () => emailSetupCode(email) });

  const start = () => {
    if (sendCode.isPending) return;
    const stillWorks = sent && Date.now() < sent.sentAt + sent.minutes * 60_000;
    if (stillWorks) return onCodeSent(sent);
    sendCode.mutate(undefined, { onSuccess: onCodeSent });
  };

  return (
    <>
      {required && (
        <p className="rounded-2xl bg-muted p-5 text-balance">
          Admins need one. The admin pages stay closed until yours is on.
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Button aria-disabled={sendCode.isPending} className="sm:self-start" onClick={start}>
          {sendCode.isPending ? 'Sending a code…' : 'Turn on'}
        </Button>
        <FieldError>{sendCode.isError && sendCodeMessage(sendCode.error)}</FieldError>
        <p className="text-sm text-muted-foreground">
          We email you a code first, to be sure it is you.
        </p>
      </div>
    </>
  );
}

function On({ status, onChoose }: Pick<StatusProps, 'status' | 'onChoose'>) {
  const left = status.recoveryCodesLeft;
  return (
    <>
      <div className="flex items-start gap-3 rounded-2xl bg-success p-5 text-success-foreground">
        <ShieldCheck aria-hidden="true" className="size-6 shrink-0" />
        <div>
          <p className="font-semibold">Your authenticator app is on</p>
          <p>
            {left === 0 ? 'No' : left} recovery {left === 1 ? 'code' : 'codes'} left.
            {left <= 3 && ' Get new ones, so you can still sign in without your phone.'}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-3 sm:items-start">
        <Button variant="secondary" onClick={() => onChoose('new-phone')}>
          Use a new phone
        </Button>
        <Button variant="secondary" onClick={() => onChoose('new-codes')}>
          Get new recovery codes
        </Button>
        {status.required ? (
          <p className="text-sm text-muted-foreground">Admins cannot turn it off.</p>
        ) : (
          <Button variant="destructive" onClick={() => onChoose('turn-off')}>
            Turn off
          </Button>
        )}
      </div>
    </>
  );
}
