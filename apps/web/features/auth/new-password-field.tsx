import { passwordLimits } from '@pulse/contracts';
import type { PasswordOwner } from '@pulse/contracts/password-strength';
import { cn } from '@pulse/ui/cn';
import { Field, FieldDescription, FieldError, FieldLabel } from '@pulse/ui/field';
import { PasswordInput } from '@pulse/ui/password-input';
import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useId, useState, type ComponentProps } from 'react';
import type { FieldError as PasswordError } from 'react-hook-form';

const METER = {
  short: { label: 'Too short', bars: 1, tone: 'bg-destructive' },
  weak: { label: 'Too easy to guess', bars: 2, tone: 'bg-destructive' },
  good: { label: 'Good password', bars: 3, tone: 'bg-primary' },
  strong: { label: 'Strong password', bars: 4, tone: 'bg-primary' },
} as const;

/**
 * The rule the API uses. Its word lists are large (855 KB), so they load once someone starts
 * choosing a password. Until then, or if they cannot load, there is no meter and the API decides alone.
 */
export function useStrengthRule() {
  const [wanted, setWanted] = useState(false);
  const { data } = useQuery({
    queryKey: ['password-strength'],
    queryFn: () => import('@pulse/contracts/password-strength'),
    enabled: wanted,
    staleTime: Infinity,
    gcTime: Infinity,
    networkMode: 'always',
  });
  return {
    load: () => setWanted(true),
    check: data?.passwordStrength,
    isWeak: (password: string, owner: PasswordOwner) =>
      data?.isWeakPassword(password, owner) ?? false,
  };
}

type NewPasswordFieldProps = Omit<ComponentProps<'input'>, 'id' | 'type'> & {
  label?: string;
  rule: ReturnType<typeof useStrengthRule>;
  /** What is typed, for the meter. */
  password: string;
  owner: PasswordOwner;
  problem: string | undefined;
};

export function NewPasswordField({
  label = 'Password',
  rule,
  password,
  owner,
  problem,
  ...props
}: NewPasswordFieldProps) {
  const id = useId();
  // The box stays quick on a slow phone; the meter may follow a moment later
  const typed = useDeferredValue(password);
  // Not next to an error: the API knows the names on a reset, so it can refuse a "strong" password
  const meter = !problem && typed && rule.check ? METER[rule.check(typed, owner)] : undefined;

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <PasswordInput
        {...props}
        id={id}
        onFocus={rule.load}
        autoComplete="new-password"
        aria-invalid={Boolean(problem)}
        aria-describedby={`${id}-problem ${id}-hint`}
      />
      <FieldError id={`${id}-problem`}>{problem}</FieldError>
      {meter && (
        <div aria-hidden="true" className="mt-1 flex gap-1.5">
          {[1, 2, 3, 4].map((bar) => (
            <span
              key={bar}
              className={cn(
                'h-1.5 flex-1 rounded-full',
                bar <= meter.bars ? meter.tone : 'bg-muted',
              )}
            />
          ))}
        </div>
      )}
      {/* Always there, or screen readers would miss the first word put into it */}
      <p role="status" className={cn('text-sm font-semibold', !meter && 'sr-only')}>
        {meter?.label}
      </p>
      <FieldDescription id={`${id}-hint`}>
        At least {passwordLimits.min} characters. A few random words work well.
      </FieldDescription>
    </Field>
  );
}

export function newPasswordMessage(error: PasswordError | undefined): string | undefined {
  if (!error) return undefined;
  if (error.type === 'api') return error.message;
  if (error.type === 'too_big') return `Use at most ${passwordLimits.max} characters.`;
  return `Use at least ${passwordLimits.min} characters.`;
}

/** Not shown: tells a password manager which account the password in this form is for. */
export function AccountOfPassword({ email }: { email: string }) {
  return <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />;
}
