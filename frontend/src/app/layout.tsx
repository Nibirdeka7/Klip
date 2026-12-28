import {Geist, Geist_Mono} from 'next/font/google';
import type {Metadata} from 'next';
import type {ReactNode} from 'react';

import './globals.css';

const geist = Geist({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
});

const geistMono = Geist_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'Klip',
  description: 'Video transcoding and adaptive HLS streaming platform',
};

export default function RootLayout({children}: {children: ReactNode}) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable}`}>
      <body className="min-h-dvh bg-bg text-fg selection:bg-white/20 selection:text-white">
        {children}
      </body>
    </html>
  );
}
