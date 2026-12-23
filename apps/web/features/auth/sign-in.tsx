// Covers the forms it imports too, so they do not repeat it
'use client';

import { useState } from 'react';
import { CodeForm } from './code-form';
import { EmailForm } from './email-form';
import type { SentCode } from './mutations';

/** Email first, then the code sent to it. A first sign-in creates the account. */
export function SignIn() {
  const [sent, setSent] = useState<SentCode | null>(null);
  // Kept when going back, so a typo is corrected instead of typed again
  const [email, setEmail] = useState('');

  if (!sent) return <EmailForm email={email} onSent={setSent} />;
  return (
    <CodeForm
      sent={sent}
      onSent={setSent}
      onChangeEmail={() => {
        setEmail(sent.email);
        setSent(null);
      }}
    />
  );
}
