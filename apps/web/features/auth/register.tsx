'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { registerBodySchema } from '@pulse/contracts';
import { Button } from '@pulse/ui/button';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { initials } from '@/lib/initials';
import { AuthLink } from './auth-link';
import { AuthPage } from './auth-page';
import { WEAK_PASSWORD_MESSAGE } from './messages';
import type { SentCode } from './mutations';
import { RegisterCodeForm, type Account } from './register-code-form';
import { RegisterForm } from './register-form';

type Step =
  | { name: 'account'; unusedCode?: SentCode }
  | { name: 'code'; sent: SentCode; account: Account }
  | { name: 'exists'; email: string };

/** Name, email and password first. The account is created once the emailed code proves the email. */
export function Register() {
  // Here, not in the form: the seat shows the name, and "Change email" finds everything still filled
  const form = useForm({
    resolver: zodResolver(registerBodySchema.omit({ requestId: true, code: true })),
    defaultValues: { email: '', firstName: '', lastName: '', password: '' },
  });
  const [firstName, lastName] = useWatch({
    control: form.control,
    name: ['firstName', 'lastName'],
  });
  const [step, setStep] = useState<Step>({ name: 'account' });
  const seat = initials({ firstName, lastName });

  return (
    <AuthPage
      className="lg:mt-18"
      panel="green"
      headline="One seat is yours. Two are still open."
      seats={[null, seat ? { initials: seat, tone: 'green' } : null, null]}
    >
      {step.name === 'account' && (
        <RegisterForm
          form={form}
          unusedCode={step.unusedCode}
          onSent={(sent, account) => setStep({ name: 'code', sent, account })}
        />
      )}
      {step.name === 'code' && (
        <RegisterCodeForm
          sent={step.sent}
          account={step.account}
          onSent={(sent) => setStep({ ...step, sent })}
          onChangeEmail={() => setStep({ name: 'account' })}
          onWeakPassword={() => {
            form.setError('password', { type: 'api', message: WEAK_PASSWORD_MESSAGE });
            setStep({ name: 'account', unusedCode: step.sent });
          }}
          onAccountExists={() => setStep({ name: 'exists', email: step.account.email })}
        />
      )}
      {step.name === 'exists' && (
        <AccountExists email={step.email} onOtherEmail={() => setStep({ name: 'account' })} />
      )}
    </AuthPage>
  );
}

type AccountExistsProps = { email: string; onOtherEmail: () => void };

/** Safe to say: the code has just proven that the address is theirs. */
function AccountExists({ email, onOtherEmail }: AccountExistsProps) {
  return (
    <div className="flex flex-col gap-6">
      <div role="status" className="flex flex-col gap-2.5">
        <h1 className="text-4xl text-balance">You already have an account</h1>
        <p className="text-lg/6.5 wrap-break-word text-muted-foreground">
          <span className="inline-block max-w-full">{email}</span> is on Pulse. Sign in, or choose a
          new password if you forgot yours.
        </p>
      </div>
      <Button asChild>
        <AuthLink href="/sign-in">Sign in</AuthLink>
      </Button>
      <Button asChild variant="secondary">
        <AuthLink href="/forgot-password">Choose a new password</AuthLink>
      </Button>
      <Button variant="ghost" size="inline" className="-ml-2 self-start" onClick={onOtherEmail}>
        Use another email
      </Button>
    </div>
  );
}
