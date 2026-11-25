import '@tatva/tokens/css';
import '@tatva/tokens/css/dark';
import './globals.css';
import { tokens } from '@tatva/tokens';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { darkThemeOn, htmlTheme } from '@/lib/web-theme';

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
  // G-01 (D-G-09): dark tokens ship off. While features.dark_theme is off, <html> is pinned to
  // light, so css/tatva-dark.css never applies, whatever the reader's system setting.
  const theme = htmlTheme(await darkThemeOn());
  return (
    <html lang="en-IN" data-surface={surface ?? undefined} data-theme={theme}>
      <body>{children}</body>
    </html>
  );
}
