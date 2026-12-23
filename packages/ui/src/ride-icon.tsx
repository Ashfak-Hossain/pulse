import type { ComponentProps } from 'react';

/** A CNG from the side, drawn to sit beside Lucide's icons, which have none. */
export function RideIcon(props: ComponentProps<'svg'>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M4 16V9l3-4h8l5 6v5z" />
      <circle cx="8" cy="17.5" r="2" />
      <circle cx="17" cy="17.5" r="2" />
    </svg>
  );
}
