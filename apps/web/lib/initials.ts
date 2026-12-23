type Name = { firstName?: string | null; lastName?: string | null };

/** Empty without a name, as for a new account. */
export function initials({ firstName, lastName }: Name): string {
  return [firstName, lastName].map((name) => name?.trim().at(0)?.toUpperCase() ?? '').join('');
}
