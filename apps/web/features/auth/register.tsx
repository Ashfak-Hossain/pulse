'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { personNameSchema, otpRequestBodySchema } from '@pulse/contracts';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { initials } from '@/lib/initials';
import { AuthPage } from './auth-page';
import { CodeForm } from './code-form';
import type { Name, SentCode } from './mutations';
import { RegisterForm } from './register-form';

const registerSchema = otpRequestBodySchema.extend({
  firstName: personNameSchema,
  lastName: personNameSchema,
});

/** The same steps as signing in, plus a name, which waits here until the code proves the email. */
export function Register() {
  // Here, not in the form: the seat shows the name, and "Change email" finds everything still filled
  const form = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: { email: '', firstName: '', lastName: '' },
  });
  const [firstName, lastName] = useWatch({
    control: form.control,
    name: ['firstName', 'lastName'],
  });
  const [sent, setSent] = useState<SentCode | null>(null);
  const [name, setName] = useState<Name>();
  const seat = initials({ firstName, lastName });

  return (
    <AuthPage
      className="lg:mt-27.5"
      panel="green"
      headline="One seat is yours. Two are still open."
      seats={[null, seat ? { initials: seat, tone: 'green' } : null, null]}
    >
      {sent ? (
        <CodeForm sent={sent} name={name} onSent={setSent} onChangeEmail={() => setSent(null)} />
      ) : (
        <RegisterForm
          form={form}
          onSent={(code, checkedName) => {
            setSent(code);
            setName(checkedName);
          }}
        />
      )}
    </AuthPage>
  );
}
