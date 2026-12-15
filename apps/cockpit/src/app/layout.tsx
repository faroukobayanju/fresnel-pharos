import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import './globals.css';

// Self-hosted Space Grotesk + JetBrains Mono variable woff2 (SIL OFL 1.1) via next/font/local
// so builds remain deterministic offline and when fonts.gstatic.com TLS is unreachable.
const spaceGrotesk = localFont({
  src: './fonts/space-grotesk-latin-wght-normal.woff2',
  weight: '300 700',
  style: 'normal',
  variable: '--font-space-grotesk',
  display: 'swap',
  fallback: ['ui-sans-serif', 'system-ui', '-apple-system', 'sans-serif'],
});

const jetbrainsMono = localFont({
  src: './fonts/jetbrains-mono-latin-wght-normal.woff2',
  weight: '100 800',
  style: 'normal',
  variable: '--font-jetbrains-mono',
  display: 'swap',
  fallback: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
});

export const metadata: Metadata = {
  title: 'Fresnel — Pre-Broadcast Type 0x53 Firewall & Fee-Attribution Forensics',
  description:
    'Pre-broadcast Type 0x53 Preflight Guard, Wei-Level Fee-Attribution X-Ray & Concurrency Race Lab for Pharos Atlantic Testnet (688689).',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-dvh bg-[var(--ground)] text-[var(--ink)] antialiased">
        {children}
      </body>
    </html>
  );
}
