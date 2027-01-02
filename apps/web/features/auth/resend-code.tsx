import { Button } from '@pulse/ui/button';
import { FieldError } from '@pulse/ui/field';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { sendCodeMessage } from './messages';
import type { EmailedCode } from './mutations';

const RESEND_AFTER_MS = 60_000;

type ResendCodeProps<Sent extends EmailedCode> = {
  sent: Sent;
  send: () => Promise<Sent>;
  onSent: (sent: Sent) => void;
  /** Left out when the code can only go to the account's own address. */
  onChangeEmail?: () => void;
};

export function ResendCode<Sent extends EmailedCode>({
  sent,
  send,
  onSent,
  onChangeEmail,
}: ResendCodeProps<Sent>) {
  const sendCode = useMutation({ mutationFn: send });
  const secondsLeft = useSecondsUntil(sent.sentAt + RESEND_AFTER_MS);

  const resend = () => {
    if (sendCode.isPending) return;
    sendCode.mutate(undefined, {
      onSuccess: (next) => {
        onSent(next);
        toast.success('We sent a new code.');
      },
    });
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="-ml-2 flex flex-wrap items-center gap-x-1">
        {secondsLeft > 0 ? (
          <span className="px-2 text-muted-foreground tabular-nums">
            Send a new code in {secondsLeft} s
          </span>
        ) : (
          <Button variant="ghost" size="inline" aria-disabled={sendCode.isPending} onClick={resend}>
            {sendCode.isPending ? 'Sending…' : 'Send a new code'}
          </Button>
        )}
        {onChangeEmail && (
          <Button variant="ghost" size="inline" onClick={onChangeEmail}>
            Change email
          </Button>
        )}
      </div>
      <FieldError>{sendCode.isError && sendCodeMessage(sendCode.error)}</FieldError>
    </div>
  );
}

// Counts from the clock, not from ticks: a phone pauses timers while its owner reads the email
function useSecondsUntil(time: number): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= time) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [time]);

  return Math.max(0, Math.ceil((time - now) / 1000));
}
