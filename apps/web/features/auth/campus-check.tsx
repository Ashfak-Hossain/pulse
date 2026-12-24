import { campusLookupBodySchema } from '@pulse/contracts';
import { cn } from '@pulse/ui/cn';
import { useQuery } from '@tanstack/react-query';
import { Check, CircleAlert, LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { lookUpCampus } from './mutations';

/** The campus of a typed address, looked up before a code is asked for. */
export function useCampusOf(email: string) {
  // Waits for a pause: student.ai is a full address too, on the way to student.aiub.edu
  const typed = useSettled(email.trim(), 500);
  const domain = campusLookupBodySchema.safeParse({ email: typed }).data?.email.split('@').at(-1);
  return useQuery({
    queryKey: ['campus-of', domain],
    // Not the person's own address: they have not pressed "Continue" yet
    queryFn: () => lookUpCampus(`someone@${domain}`),
    enabled: domain !== undefined,
    staleTime: Infinity,
    // Only a hint, so it asks once and fails at once. "Continue" says what went wrong
    retry: false,
    networkMode: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

type CampusCheckProps = { campusLookup: ReturnType<typeof useCampusOf>; hidden: boolean };

/** Says whether that address belongs to a campus on Pulse. */
export function CampusCheck({ campusLookup, hidden }: CampusCheckProps) {
  const { data, isLoading, isError } = campusLookup;
  const nothing = hidden || isError || (!data && !isLoading);
  return (
    // Always there, or screen readers would miss the first message put into it. While it is empty,
    // -mt-6 cancels the form's gap-6
    <div role="status" className={cn(nothing && '-mt-6')}>
      {nothing ? null : isLoading ? (
        <Answer icon={LoaderCircle} title="Looking for your university" className="bg-muted">
          This takes a moment.
        </Answer>
      ) : data?.campus ? (
        <Answer
          icon={Check}
          title={`${data.campus.slug.toUpperCase()} is on Pulse`}
          className="bg-success"
          titleClassName="text-success-foreground"
        >
          You will ride with students of this campus only.
        </Answer>
      ) : (
        <Answer
          icon={CircleAlert}
          title="Pulse is not at this university yet"
          className="bg-danger"
          titleClassName="text-danger-foreground"
        >
          Check the part after the @.
        </Answer>
      )}
    </div>
  );
}

type AnswerProps = {
  icon: typeof Check;
  title: string;
  children: string;
  className: string;
  titleClassName?: string;
};

function Answer({ icon: Icon, title, children, className, titleClassName }: AnswerProps) {
  return (
    <div className={cn('flex items-center gap-3 rounded-control px-3.5 py-3', className)}>
      <Icon aria-hidden="true" className={cn('size-5.5 shrink-0', titleClassName)} />
      <div>
        <p className={cn('font-semibold', titleClassName)}>{title}</p>
        <p className="text-sm">{children}</p>
      </div>
    </div>
  );
}

function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
