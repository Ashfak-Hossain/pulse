import { Field, FieldError, FieldLabel } from '@pulse/ui/field';
import { Input } from '@pulse/ui/input';
import { Mail } from 'lucide-react';
import { useId, type ComponentProps } from 'react';
import type { FieldError as EmailError } from 'react-hook-form';
import { typedEmailStore } from './typed-email';

type EmailFieldProps = Omit<ComponentProps<'input'>, 'id' | 'type'> & {
  problem: string | undefined;
};

export function EmailField({ problem, onChange, ...props }: EmailFieldProps) {
  // Not "email": Next keeps the last pages in the document, and a label finds the first match
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>University email</FieldLabel>
      <div className="relative">
        <Mail
          aria-hidden="true"
          className="pointer-events-none absolute top-3.5 left-4 size-5 text-muted-foreground"
        />
        <Input
          {...props}
          id={id}
          type="email"
          // Not "email": password managers look for this one
          autoComplete="username"
          autoFocus
          placeholder="22-00000-1@student.aiub.edu"
          className="pl-11.5"
          aria-invalid={Boolean(problem)}
          aria-describedby={`${id}-problem`}
          onChange={(event) => {
            typedEmailStore.setState({ email: event.target.value });
            onChange?.(event);
          }}
        />
      </div>
      <FieldError id={`${id}-problem`}>{problem}</FieldError>
    </Field>
  );
}

export function emailMessage(error: EmailError | undefined): string | undefined {
  if (!error) return undefined;
  if (error.type === 'api') return error.message;
  // The schema's own rule: student+1@ would be a second account in the same mailbox
  if (error.type === 'custom') return 'Use your address without the + part.';
  return 'Enter your full email, like 22-00000-1@student.aiub.edu.';
}
