import type { ComponentProps } from 'react';
import { cn } from './cn';

/** Takes its size from the font size and the colour of the word from the text colour. */
export function Logo({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-[0.4em] text-[1.5625rem] leading-none font-extrabold tracking-[-0.02em]',
        className,
      )}
      {...props}
    >
      <svg viewBox="0 0 26 26" className="size-[1.04em]" aria-hidden="true">
        <rect width="26" height="26" rx="7" fill="#ffc21a" />
        <circle cx="7" cy="16" r="3" fill="#0e2a22" />
        <circle cx="13" cy="10" r="3" fill="#0e2a22" />
        <circle cx="19" cy="16" r="3" fill="#0e2a22" />
      </svg>
      Pulse
    </span>
  );
}
