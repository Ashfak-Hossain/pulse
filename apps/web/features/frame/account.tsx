import type { Me } from '@pulse/contracts';
import { getMe } from '@/lib/server-api';
import { AccountMenu } from './account-menu';

const ROLES: Record<Me['role'], string> = {
  student: 'Student',
  faculty: 'Faculty',
  staff: 'Staff',
  operator: 'Operator',
  campus_admin: 'Campus admin',
  platform_admin: 'Platform admin',
};

/** Who is signed in, as the button that opens their menu. */
export async function Account({ pictureOnly = false }: { pictureOnly?: boolean }) {
  const me = await getMe();
  return (
    <AccountMenu
      // A new account has no name until onboarding
      name={me.firstName ?? me.email}
      detail={`${ROLES[me.role]}, ${me.campus.slug.toUpperCase()}`}
      initials={initials(me)}
      pictureOnly={pictureOnly}
    />
  );
}

/** Empty for an account without a name yet. */
export function initials({ firstName, lastName }: Pick<Me, 'firstName' | 'lastName'>): string {
  return [firstName, lastName].map((name) => name?.at(0)?.toUpperCase() ?? '').join('');
}
