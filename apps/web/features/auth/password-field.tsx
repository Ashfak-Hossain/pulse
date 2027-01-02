import { passwordLimits } from '@pulse/contracts';
import { Field, FieldError, FieldLabel } from '@pulse/ui/field';
import { PasswordInput } from '@pulse/ui/password-input';
import { useId, type ComponentProps } from 'react';
import type { FieldError as PasswordError } from 'react-hook-form';

type PasswordFieldProps = Omit<ComponentProps<'input'>, 'id' | 'type'> & {
  error: PasswordError | undefined;
};

/** For the password someone already has. `children` go under it. */
export function PasswordField({ error, children, ...props }: PasswordFieldProps) {
  const id = useId();
  const problem = passwordMessage(error);
  return (
    <Field>
      <FieldLabel htmlFor={id}>Password</FieldLabel>
      <PasswordInput
        {...props}
        id={id}
        autoComplete="current-password"
        aria-invalid={Boolean(problem)}
        aria-describedby={`${id}-problem`}
      />
      <FieldError id={`${id}-problem`}>{problem}</FieldError>
      {children}
    </Field>
  );
}

function passwordMessage(error: PasswordError | undefined): string | undefined {
  if (!error) return undefined;
  if (error.type === 'api') return error.message;
  if (error.type === 'too_big') return `Passwords have at most ${passwordLimits.max} characters.`;
  return 'Enter your password.';
}
