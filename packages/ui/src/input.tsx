import type { ComponentProps } from 'react';
import { cn } from './cn';

/** Set `aria-invalid` when its value is wrong: that turns the border red as well. */
export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        // text-base (16px) is also what stops iPhones from zooming in on focus
        'h-12 w-full min-w-0 rounded-control border-[1.5px] border-input bg-background px-3.5 text-base',
        'placeholder:text-muted-foreground',
        'focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
        'aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive',
        'aria-invalid:focus-visible:ring-3',
        'disabled:cursor-not-allowed disabled:bg-disabled disabled:text-disabled-foreground',
        className,
      )}
      {...props}
    />
  );
}
