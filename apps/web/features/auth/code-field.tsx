import { CodeInput } from '@pulse/ui/code-input';
import { Field, FieldError, FieldLabel } from '@pulse/ui/field';
import { useId, type ComponentProps } from 'react';
import type { EmailedCode } from './mutations';

type CodeFieldProps = ComponentProps<typeof CodeInput> & {
  label?: string;
  problem: string | undefined;
};

export function CodeField({
  label = '6-digit code',
  problem,
  autoFocus = true,
  ...props
}: CodeFieldProps) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <CodeInput
        {...props}
        id={id}
        autoFocus={autoFocus}
        aria-invalid={Boolean(problem)}
        aria-describedby={`${id}-problem`}
      />
      <FieldError id={`${id}-problem`}>{problem}</FieldError>
    </Field>
  );
}

/** Where to look for the code. */
export function SentTo({ sent }: { sent: EmailedCode }) {
  return (
    <p className="text-lg/6.5 wrap-break-word text-muted-foreground">
      Look in the inbox of {/* One piece: the dashes in a student number are line breaks */}
      <span className="inline-block max-w-full">{sent.email}.</span> The code works for{' '}
      {sent.minutes} minutes.
    </p>
  );
}
