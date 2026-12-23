import type { Campus, CampusList as Campuses } from '@pulse/contracts';
import { cacheLife } from 'next/cache';
import Link from 'next/link';
import { connection } from 'next/server';
import { API_URL } from '@/lib/api-url';

const COLUMNS = 'items-center lg:grid-cols-[43fr_25fr_12fr]';

/** The campuses on Pulse. Needs a Suspense around it. */
export async function CampusList() {
  // Read when someone visits, never while building: a build has no API to ask
  await connection();
  const campuses = await getCampuses().catch(() => null);

  if (!campuses) {
    return (
      <p className="lg:pt-2.5">
        We could not load the list. You can still create an account: we look for your university as
        you type your email.
      </p>
    );
  }
  if (campuses.length === 0)
    return <p className="lg:pt-2.5">No campus yet. The first one is close.</p>;

  return (
    <div>
      {/* Each row says it too, for a phone and for screen readers */}
      <div
        aria-hidden="true"
        className={`hidden h-10 border-b border-input text-sm font-semibold text-muted-foreground lg:grid ${COLUMNS}`}
      >
        <span>Campus</span>
        <span>Email ending in</span>
      </div>
      <ul>
        {campuses.map((campus) => (
          <CampusRow key={campus.id} campus={campus} />
        ))}
      </ul>
    </div>
  );
}

function CampusRow({ campus }: { campus: Campus }) {
  return (
    <li className={`grid min-h-16 grid-cols-[1fr_auto] border-b py-2.5 ${COLUMNS}`}>
      <p className="pr-4 font-semibold">{campus.name}</p>
      <p className="pr-4 wrap-break-word">
        <span className="text-muted-foreground lg:sr-only">Email ending in </span>
        {campus.emailDomains.join(' or ')}
      </p>
      <Link
        href="/register"
        aria-label={`Join ${campus.name}`}
        className="col-start-2 row-span-2 row-start-1 inline-flex h-11 w-fit items-center px-2 font-semibold text-primary hover:underline lg:col-start-3 lg:row-span-1 lg:-ml-2"
      >
        Join
      </Link>
    </li>
  );
}

// An error is not kept, so the list is back as soon as the API is
async function getCampuses(): Promise<Campus[]> {
  'use cache';
  cacheLife('hours');

  const response = await fetch(`${API_URL}/campuses`, { signal: AbortSignal.timeout(3_000) });
  if (!response.ok) throw new Error(`GET /campuses answered ${response.status}`);
  return ((await response.json()) as Campuses).items;
}
