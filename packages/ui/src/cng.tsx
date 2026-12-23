import type { ComponentProps } from 'react';

// Background, then text
const TONES = {
  green: ['#08784a', '#ffffff'],
  pink: ['#f3b7c6', '#5c1229'],
  blue: ['#bfd9f2', '#123b63'],
} as const;

const SEATS_X = [44, 104, 164] as const;

export type Rider = { initials: string; tone: keyof typeof TONES };

type CngProps = Omit<ComponentProps<'svg'>, 'children'> & {
  /** The three passenger seats, left to right. An empty one is dashed. */
  seats: readonly [Rider | null, Rider | null, Rider | null];
  /** Lighter paint, for a dark green background. */
  onGreen?: boolean;
};

/**
 * Pulse's signature picture: a CNG from above whose seats fill as the crew forms. It is hidden from
 * screen readers, so say the same thing in words beside it. The colours are the vehicle's own and
 * stay the same in dark mode, except the wheels, which would vanish into a dark page.
 */
export function Cng({ seats, onGreen = false, ...props }: CngProps) {
  return (
    <svg viewBox="0 0 260 300" aria-hidden="true" {...props}>
      <g className="fill-[light-dark(#0e2a22,#67877a)]">
        <rect x="121" y="4" width="18" height="40" rx="8" />
        <rect x="8" y="196" width="18" height="56" rx="8" />
        <rect x="234" y="196" width="18" height="56" rx="8" />
      </g>
      <path
        d="M66 46C72 26 96 18 130 18s58 8 64 28l18 48c20 10 26 26 26 50v118c0 16-10 24-26 24H48c-16 0-26-8-26-24V144c0-24 6-40 26-50z"
        fill={onGreen ? '#0b8f59' : '#08784a'}
      />
      <path d="M76 52c14-9 94-9 108 0l12 34H64z" fill="#cfe6db" />
      <rect
        x="36"
        y="150"
        width="188"
        height="122"
        rx="14"
        fill={onGreen ? '#08784a' : '#075c39'}
      />
      <rect x="106" y="98" width="48" height="42" rx="12" fill="#0e2a22" />
      {SEATS_X.map((x, index) => (
        <Seat key={x} x={x} rider={seats[index] ?? null} />
      ))}
    </svg>
  );
}

function Seat({ x, rider }: { x: number; rider: Rider | null }) {
  const shape = { x, y: 170, width: 52, height: 84, rx: 12 };
  if (!rider) {
    return (
      <rect {...shape} fill="#0b6b43" stroke="#8fc3aa" strokeWidth="2" strokeDasharray="5 5" />
    );
  }

  const [background, text] = TONES[rider.tone];
  return (
    <g>
      <rect {...shape} fill="#ffc21a" />
      <circle cx={x + 26} cy="212" r="19" fill={background} />
      <text
        x={x + 26}
        y="212"
        dy="0.35em"
        textAnchor="middle"
        fontSize="14.5"
        fontWeight="700"
        fill={text}
      >
        {rider.initials}
      </text>
    </g>
  );
}
