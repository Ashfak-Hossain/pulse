import { Field, FieldError, FieldLabel } from '@pulse/ui/field';
import { Input } from '@pulse/ui/input';
import { Mail } from 'lucide-react';
import type { ComponentProps } from 'react';
import type { FieldError as EmailError } from 'react-hook-form';

type EmailFieldProps = Omit<ComponentProps<'input'>, 'id' | 'type'> & {
  problem: string | undefined;
};

export function EmailField({ problem, ...props }: EmailFieldProps) {
  return (
    <Field>
      <FieldLabel htmlFor="email">University email</FieldLabel>
      <div className="relative">
        <Mail
          aria-hidden="true"
          className="pointer-events-none absolute top-3.5 left-4 size-5 text-muted-foreground"
        />
        <Input
          {...props}
          id="email"
          type="email"
          autoComplete="email"
          autoFocus
          placeholder="22-00000-1@student.aiub.edu"
          className="pl-11.5"
          aria-invalid={Boolean(problem)}
          aria-describedby="email-problem"
        />
      </div>
      <FieldError id="email-problem">{problem}</FieldError>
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
