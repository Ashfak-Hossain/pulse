'use client';

import { Check, CircleAlert, X } from 'lucide-react';
import { Toaster as Sonner } from 'sonner';

/** Goes once in the root layout. Show a message with `toast()` from the sonner package. */
export function Toaster() {
  return (
    <Sonner
      position="bottom-center"
      icons={{
        success: <Check className="size-5 text-live" />,
        error: <CircleAlert className="size-5 text-live" />,
        close: <X className="size-5" />,
      }}
      toastOptions={{
        // Dark in both themes, so it stands out from any page under it
        unstyled: true,
        classNames: {
          toast:
            'flex w-full items-center gap-3 rounded-control bg-sidebar px-4.5 py-3 text-base font-semibold text-sidebar-accent-foreground ring-1 ring-sidebar-accent font-sans',
          description: 'text-sm font-normal text-sidebar-foreground',
          closeButton:
            'order-last -mr-2.5 ml-auto grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg outline-sidebar-foreground',
        },
      }}
    />
  );
}
