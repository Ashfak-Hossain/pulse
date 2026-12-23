import type { ComponentProps } from 'react';
import { cn } from './cn';

/** A label, its control and the messages under it. */
export function Field({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-1.5', className)} {...props} />;
}

export function FieldLabel({ className, ...props }: ComponentProps<'label'>) {
  return <label className={cn('w-fit text-[0.9375rem]/5 font-semibold', className)} {...props} />;
}

/** Point the control's `aria-describedby` at its id, so screen readers read it too. */
export function FieldDescription({ className, ...props }: ComponentProps<'p'>) {
  return <p className={cn('text-sm text-muted-foreground', className)} {...props} />;
}

/** Announced when it appears. Renders nothing without a message. */
export function FieldError({ className, children, ...props }: ComponentProps<'p'>) {
  if (!children) return null;
  return (
    <p role="alert" className={cn('text-sm text-destructive', className)} {...props}>
      {children}
    </p>
  );
}
