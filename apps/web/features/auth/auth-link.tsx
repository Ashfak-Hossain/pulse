import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, type ComponentProps } from 'react';

type AuthLinkProps = Omit<ComponentProps<typeof Link>, 'href'> & {
  href: '/sign-in' | '/register' | '/forgot-password';
};

/** A link between these pages that keeps `?next=`, so people still end where they were going. */
export function AuthLink(props: AuthLinkProps) {
  return (
    // These pages are built ahead, and only the browser knows the query
    <Suspense fallback={<Link {...props} />}>
      <LinkWithNext {...props} />
    </Suspense>
  );
}

function LinkWithNext({ href, ...props }: AuthLinkProps) {
  const next = useSearchParams().get('next');
  return <Link {...props} href={next ? `${href}?${new URLSearchParams({ next })}` : href} />;
}
