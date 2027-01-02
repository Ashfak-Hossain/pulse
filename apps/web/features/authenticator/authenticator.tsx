'use client';

import type { AuthenticatorSetup, AuthenticatorStatus, RecoveryCodes } from '@pulse/contracts';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import type { EmailedCode } from '@/features/auth/mutations';
import { StartAgainWhenLeft } from '@/features/auth/start-again';
import { EmailedCodeForm } from './emailed-code-form';
import { ProofForm } from './proof-form';
import { RecoveryCodeList } from './recovery-code-list';
import { replaceRecoveryCodes, startSetup, turnOff } from './requests';
import { ScanForm } from './scan-form';
import { Status } from './status';

type View =
  | { name: 'status'; again?: boolean }
  | { name: 'emailed-code' | 'new-phone' | 'new-codes' | 'turn-off' }
  | { name: 'scan'; setup: AuthenticatorSetup }
  | { name: 'save-codes'; codes: string[] };

// What needs a code from the app that is on, and what each says and sends
const PROOFS = {
  newPhone: {
    title: 'Use a new phone',
    text: 'First a code from the app you use now. It keeps working until the new one is set up.',
    action: 'Continue',
    send: startSetup,
  },
  newCodes: {
    title: 'Get new recovery codes',
    text: 'Your old recovery codes stop working.',
    action: 'Get new codes',
    send: replaceRecoveryCodes,
  },
  turnOff: {
    title: 'Turn off your authenticator app',
    text: 'Your password alone will be enough to sign in. Your recovery codes stop working.',
    action: 'Turn off',
    destructive: true,
    send: turnOff,
  },
};

type AuthenticatorProps = { email: string; status: AuthenticatorStatus };

/** The settings of the authenticator app. */
export function Authenticator(props: AuthenticatorProps) {
  const router = useRouter();
  return (
    // Next also keeps the status from before, and it may have been changed here since then
    <StartAgainWhenLeft onReturn={() => router.refresh()}>
      <Views {...props} />
    </StartAgainWhenLeft>
  );
}

// The secret and the recovery codes are only in this state: never in the URL, in storage or in a
// cache (so the forms set gcTime: 0)
function Views({ email, status }: AuthenticatorProps) {
  const [view, setView] = useState<View>({ name: 'status' });
  // Kept after a cancel: only a few emails an hour are allowed, and the last code still works
  const [sent, setSent] = useState<EmailedCode>();
  const [refreshing, startRefresh] = useTransition();
  const router = useRouter();

  const showStatus = () => setView({ name: 'status', again: true });
  // One transition: the status appears together with its new data, never with the old
  const showNewStatus = () =>
    startRefresh(() => {
      router.refresh();
      showStatus();
    });
  const showScan = (setup: AuthenticatorSetup) => {
    setSent(undefined);
    setView({ name: 'scan', setup });
  };
  const outOfDate = () => {
    toast.info('Your authenticator app was changed somewhere else. This is how it is now.');
    showNewStatus();
  };
  const showCodes = ({ recoveryCodes }: RecoveryCodes) =>
    setView({ name: 'save-codes', codes: recoveryCodes });
  const everyProof = { email, onOutOfDate: outOfDate, onCancel: showStatus };

  switch (view.name) {
    case 'status':
      return (
        <Status
          email={email}
          status={status}
          sent={sent}
          again={Boolean(view.again)}
          onCodeSent={(next) => {
            setSent(next);
            setView({ name: 'emailed-code' });
          }}
          onChoose={(name) => setView({ name })}
        />
      );
    case 'emailed-code':
      return (
        sent && (
          <EmailedCodeForm
            sent={sent}
            onSent={setSent}
            onProven={showScan}
            onOutOfDate={outOfDate}
            onCancel={showStatus}
          />
        )
      );
    case 'new-phone':
      return <ProofForm {...everyProof} {...PROOFS.newPhone} onDone={showScan} />;
    case 'scan':
      return (
        <ScanForm
          setup={view.setup}
          onDone={showCodes}
          onExpired={() => {
            toast.error('This setup no longer works. Start again.');
            showNewStatus();
          }}
          // New data here too: a recovery code may have been used to get this far
          onCancel={showNewStatus}
        />
      );
    case 'save-codes':
      return (
        <RecoveryCodeList
          email={email}
          codes={view.codes}
          closing={refreshing}
          onClose={showNewStatus}
        />
      );
    case 'new-codes':
      return <ProofForm {...everyProof} {...PROOFS.newCodes} onDone={showCodes} />;
    case 'turn-off':
      return (
        <ProofForm
          {...everyProof}
          {...PROOFS.turnOff}
          onDone={() => {
            toast.success('Your authenticator app is off.');
            showNewStatus();
          }}
        />
      );
  }
}
