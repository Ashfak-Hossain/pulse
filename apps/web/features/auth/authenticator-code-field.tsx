import { Button } from '@pulse/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@pulse/ui/field';
import { Input } from '@pulse/ui/input';
import { useId, useState, type Ref } from 'react';
import type { FieldError as CodeError } from 'react-hook-form';
import { CodeField } from './code-field';

type AuthenticatorCodeFieldProps = {
  ref: Ref<HTMLInputElement>;
  name: string;
  value: string;
  onChange: (code: string) => void;
  onBlur: () => void;
  error: CodeError | undefined;
  /** While a code is checked. Its error must not land on the other kind of code. */
  busy: boolean;
};

/** The code from the authenticator app or, for someone without their phone, a recovery code. */
export function AuthenticatorCodeField({ error, busy, ...input }: AuthenticatorCodeFieldProps) {
  const [fromApp, setFromApp] = useState(true);
  const incomplete = fromApp ? 'Enter all 6 digits.' : 'Enter all 12 letters and digits.';
  const problem = error && (error.type === 'api' ? error.message : incomplete);

  return (
    <div className="flex flex-col gap-1.5">
      {fromApp ? (
        <CodeField {...input} label="6-digit code from your app" problem={problem} />
      ) : (
        <RecoveryCodeField {...input} problem={problem} />
      )}
      <Button
        variant="ghost"
        size="inline"
        className="-ml-2 self-start"
        aria-disabled={busy}
        onClick={() => {
          if (busy) return;
          input.onChange('');
          setFromApp(!fromApp);
        }}
      >
        {fromApp ? 'Use a recovery code' : 'Use the code from your app'}
      </Button>
    </div>
  );
}

type RecoveryCodeFieldProps = Omit<AuthenticatorCodeFieldProps, 'error' | 'busy'> & {
  problem: string | undefined;
};

function RecoveryCodeField({ problem, onChange, ...props }: RecoveryCodeFieldProps) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Recovery code</FieldLabel>
      <Input
        {...props}
        // A copied code often brings a space or a line end with it
        onChange={(event) => onChange(event.target.value.trim())}
        id={id}
        autoFocus
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-invalid={Boolean(problem)}
        aria-describedby={`${id}-hint ${id}-problem`}
      />
      <FieldDescription id={`${id}-hint`}>
        One of the codes you saved when you turned on the app. Each works once.
      </FieldDescription>
      <FieldError id={`${id}-problem`}>{problem}</FieldError>
    </Field>
  );
}
