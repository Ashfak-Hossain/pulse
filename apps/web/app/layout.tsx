import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { Toaster } from '@pulse/ui/toaster';
import { Providers } from './providers';
import './globals.css';

// Anek Latin, served from our own files (fonts/OFL.txt is its licence)
const anek = localFont({
  src: './fonts/anek-latin.woff2',
  weight: '100 800',
  variable: '--font-anek',
});

export const metadata: Metadata = {
  title: { default: 'Pulse', template: '%s · Pulse' },
  description: 'Share the ride to campus with people on your route and your timetable.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={anek.variable}>
      <body>
        <Providers>{children}</Providers>
        <Toaster />
      </body>
    </html>
  );
}
