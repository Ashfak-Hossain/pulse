'use client';

import { cn } from '@pulse/ui/cn';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@pulse/ui/menu';
import { LogOut, ShieldCheck, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useSignOut } from '@/features/auth/mutations';

type AccountMenuProps = { name: string; detail: string; initials: string; pictureOnly: boolean };

export function AccountMenu({ name, detail, initials, pictureOnly }: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const signOut = useSignOut();
  // Stays busy after a success too, until the next page has loaded
  const busy = signOut.isPending || signOut.isSuccess;

  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        className={cn(
          'flex cursor-pointer items-center gap-2.5 text-left',
          pictureOnly
            ? '-mr-1 size-11 justify-center rounded-full'
            : 'w-full rounded-lg px-3 py-2 outline-sidebar-foreground hover:bg-sidebar-accent',
        )}
      >
        <span className="sr-only">Account: {pictureOnly && name}</span>
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground"
        >
          {initials || <UserRound className="size-5" />}
        </span>
        {!pictureOnly && (
          <span className="min-w-0 leading-5">
            <span className="block truncate font-semibold text-sidebar-accent-foreground">
              {name}
            </span>
            <span className="block truncate text-sm/5 text-sidebar-foreground">{detail}</span>
          </span>
        )}
      </MenuTrigger>
      <MenuContent align={pictureOnly ? 'end' : 'start'}>
        {/* Only here until there is a settings page to link from */}
        <MenuItem asChild>
          <Link href="/settings/authenticator">
            <ShieldCheck aria-hidden="true" />
            Authenticator app
          </Link>
        </MenuItem>
        <MenuItem
          disabled={busy}
          onSelect={(event) => {
            // Stays open, to show that it is working. Closed on a failure, or it covers the message
            event.preventDefault();
            signOut.mutate(undefined, { onError: () => setOpen(false) });
          }}
        >
          <LogOut aria-hidden="true" />
          {busy ? 'Signing out…' : 'Sign out'}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
