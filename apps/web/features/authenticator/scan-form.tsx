import { zodResolver } from '@hookform/resolvers/zod';
import {
  turnOnAuthenticatorBodySchema,
  type AuthenticatorSetup,
  type RecoveryCodes,
} from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { useMutation } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { Controller, useForm } from 'react-hook-form';
import { CodeField } from '@/features/auth/code-field';
import { isApiError } from '@/features/auth/messages';
import { errorMessage } from '@/lib/error-message';
import { CopyButton } from './copy-button';
import { focusHeading } from './focus-heading';
import { turnOn } from './requests';

type ScanFormProps = {
  setup: AuthenticatorSetup;
  onDone: (answer: RecoveryCodes) => void;
  /** After 10 minutes, or when the app was turned on in another tab. */
  onExpired: () => void;
  onCancel: () => void;
};

/** The secret goes into the app, and the app's first code proves that it is there. */
export function ScanForm({ setup, onDone, onExpired, onCancel }: ScanFormProps) {
  const confirm = useMutation({ gcTime: 0, mutationFn: turnOn });
  const { control, handleSubmit, setError, clearErrors, setFocus, formState } = useForm({
    resolver: zodResolver(turnOnAuthenticatorBodySchema.pick({ code: true })),
    defaultValues: { code: '' },
    // Not on every key: after one wrong code it would complain about each digit of the next
    reValidateMode: 'onSubmit',
  });
  const error = formState.errors.code;
  // Cancel waits too: the app would be on already, and nobody would see the recovery codes
  const busy = confirm.isPending || confirm.isSuccess;

  const submit = handleSubmit(({ code }) => {
    if (busy) return;
    confirm.mutate(
      { setupToken: setup.setupToken, code },
      {
        onSuccess: onDone,
        onError: (cause) => {
          if (isApiError(cause, 'SETUP_EXPIRED')) return onExpired();
          setError('code', { type: 'api', message: firstCodeMessage(cause) });
          // Selected, so typing starts a new code
          setFocus('code', { shouldSelect: true });
        },
      },
    );
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2.5">
        <h1 ref={focusHeading} tabIndex={-1} className="text-2xl outline-none lg:text-4xl">
          Add Pulse to your app
        </h1>
        <p className="text-muted-foreground lg:text-lg/6.5">
          Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator
          or Apple’s Passwords.
        </p>
      </div>
      <div className="flex flex-col items-start gap-3">
        {/* Black on white in dark mode too, with its margin: some apps cannot read it otherwise */}
        <QRCodeSVG
          value={setup.uri}
          size={224}
          marginSize={4}
          title="QR code for your authenticator app"
          className="rounded-2xl border"
        />
        {/* A phone cannot scan its own screen */}
        <Button asChild variant="ghost" size="inline" className="-ml-2">
          <a href={setup.uri}>Open in an app on this device</a>
        </Button>
        <div className="flex w-full flex-col gap-1">
          <p className="text-sm text-muted-foreground">Or type this key into the app:</p>
          <p translate="no" className="font-mono wrap-break-word select-all">
            {inFours(setup.secret)}
          </p>
          <div className="-ml-2">
            <CopyButton text={setup.secret} label="Copy the key" />
          </div>
        </div>
      </div>
      <form
        method="post"
        onSubmit={(event) => void submit(event)}
        noValidate
        className="flex flex-col gap-6"
      >
        <Controller
          control={control}
          name="code"
          render={({ field }) => (
            <CodeField
              {...field}
              label="6-digit code from your app"
              // It would open the keyboard of a phone over the QR code
              autoFocus={false}
              onChange={(code) => {
                clearErrors('code');
                field.onChange(code);
              }}
              problem={error && (error.type === 'api' ? error.message : 'Enter all 6 digits.')}
            />
          )}
        />
        <p className="text-muted-foreground">You will be signed out on all your other devices.</p>
        <Button type="submit" aria-disabled={busy}>
          {busy ? 'Checking…' : 'Turn on'}
        </Button>
        <Button
          variant="ghost"
          size="inline"
          className="-ml-2 self-start"
          aria-disabled={busy}
          onClick={() => !busy && onCancel()}
        >
          Cancel
        </Button>
      </form>
    </div>
  );
}

const inFours = (secret: string) => secret.match(/.{1,4}/g)?.join(' ');

function firstCodeMessage(error: unknown): string {
  // A right key gives wrong codes when the phone's clock is wrong, or from an older Pulse entry
  if (isApiError(error, 'WRONG_CODE')) {
    return 'That code is wrong. Use the newest Pulse entry in your app, and let your phone set its time automatically.';
  }
  return errorMessage(error);
}
