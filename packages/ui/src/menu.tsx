'use client';

import { DropdownMenu } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from './cn';

/** A button that opens a short list of actions. Arrow keys, Escape and focus are Radix's work. */
export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;

export function MenuContent({ className, ...props }: ComponentProps<typeof DropdownMenu.Content>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        sideOffset={8}
        collisionPadding={12}
        className={cn(
          'z-20 min-w-50 rounded-control border bg-popover p-1.5 text-popover-foreground shadow-lg',
          className,
        )}
        {...props}
      />
    </DropdownMenu.Portal>
  );
}

export function MenuItem({ className, ...props }: ComponentProps<typeof DropdownMenu.Item>) {
  return (
    <DropdownMenu.Item
      className={cn(
        'flex h-11 cursor-pointer items-center gap-3 rounded-lg px-3 font-medium select-none',
        'data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:size-5',
        'data-disabled:pointer-events-none data-disabled:text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}
