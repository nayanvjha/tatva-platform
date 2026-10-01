import '@tatva/tokens/css';
import './globals.css';
import { tokens } from '@tatva/tokens';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: { default: 'Tatva', template: '%s · Tatva' },
  description: 'Verified home professionals in Gurugram.',
  icons: { icon: '/brand/tatva-symbol-ink.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: tokens.semantic.bg.page,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading request headers renders every page per request, which the CSP nonce requires.
  const surface = (await headers()).get('x-tatva-surface');
  return (
    <html lang="en-IN" data-surface={surface ?? undefined}>
      <body>{children}</body>
    </html>
  );
}
