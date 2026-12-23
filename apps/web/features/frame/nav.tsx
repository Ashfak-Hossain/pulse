'use client';

import { RideIcon } from '@pulse/ui/ride-icon';
import { Calendar, House, List, Route, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const SIDEBAR = [
  { href: '/home', label: 'Home', Icon: House },
  { href: '/go', label: 'Request a ride', Icon: RideIcon },
  { href: '/trips', label: 'My trips', Icon: Route },
  { href: '/week', label: 'Week', Icon: Calendar },
  { href: '/routine', label: 'Routine', Icon: List },
  { href: '/settings/profile', label: 'Settings', Icon: Settings2 },
];

// Five fit under a thumb, so Routine is left out on a phone
const TABS = [
  { href: '/home', label: 'Home', Icon: House },
  { href: '/week', label: 'Week', Icon: Calendar },
  { href: '/go', label: 'Ride', Icon: RideIcon },
  { href: '/trips', label: 'Trips', Icon: Route },
  { href: '/settings/profile', label: 'Settings', Icon: Settings2 },
];

export function SidebarNav() {
  const current = useCurrent();
  return (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {SIDEBAR.map(({ href, label, Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={current(href)}
          className="flex h-11 items-center gap-3 rounded-lg px-3 font-medium text-sidebar-foreground outline-sidebar-foreground transition-colors hover:text-sidebar-accent-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-semibold aria-[current=page]:text-sidebar-accent-foreground"
        >
          <Icon aria-hidden="true" strokeWidth={1.9} className="size-5" />
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function BottomTabs() {
  const current = useCurrent();
  return (
    <nav
      aria-label="Main"
      // The padding keeps the tabs above the iPhone's home bar
      className="fixed inset-x-0 bottom-0 z-10 flex border-t bg-background pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] lg:hidden"
    >
      {TABS.map(({ href, label, Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={current(href)}
          className="flex h-19 flex-1 flex-col items-center gap-0.5 pt-2.5 text-[0.8125rem]/4.5 font-medium text-muted-foreground -outline-offset-2 aria-[current=page]:font-bold aria-[current=page]:text-primary"
        >
          <Icon aria-hidden="true" strokeWidth={1.9} className="size-6" />
          {label}
        </Link>
      ))}
    </nav>
  );
}

// By the first part of the path, so /settings/vehicles still marks Settings
function useCurrent() {
  const section = usePathname().split('/')[1];
  return (href: string) => (href.split('/')[1] === section ? 'page' : undefined);
}
