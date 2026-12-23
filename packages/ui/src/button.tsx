import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from './cn';

const buttonVariants = cva(
  [
    'inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-control font-semibold whitespace-nowrap transition-colors',
    'disabled:pointer-events-none disabled:border-transparent disabled:bg-disabled disabled:text-disabled-foreground',
    // For a button that is busy: unlike disabled, it keeps the keyboard focus
    'aria-disabled:pointer-events-none aria-disabled:border-transparent aria-disabled:bg-disabled aria-disabled:text-disabled-foreground',
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  ],
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary-hover',
        secondary:
          'border-[1.5px] border-input bg-secondary text-secondary-foreground hover:bg-muted',
        destructive:
          'border-[1.5px] border-destructive-border bg-background text-destructive hover:bg-danger hover:text-danger-foreground',
        // For the yellow background, which stays yellow in dark mode
        dark: 'bg-live-foreground text-white outline-live-foreground hover:bg-live-foreground/85',
        // Reads as a link, so it keeps no background when disabled either
        ghost:
          'text-primary hover:text-primary-hover hover:underline disabled:bg-transparent aria-disabled:bg-transparent',
      },
      size: {
        default: 'h-12 px-5.5',
        lg: 'h-13.5 px-6 text-lg',
        // At least 44px tall: the smallest comfortable target for a thumb
        inline: 'h-11 px-2',
      },
    },
    defaultVariants: { variant: 'primary', size: 'default' },
  },
);

type ButtonProps = ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    /** Gives its look to its only child instead, for a link that looks like a button. */
    asChild?: boolean;
  };

export function Button({ className, variant, size, asChild, type, ...props }: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild) return <Slot.Root className={classes} {...props} />;
  // HTML's default is submit, which sends the form from any forgotten button inside it
  return <button type={type ?? 'button'} className={classes} {...props} />;
}
