import type { Metadata } from 'next';
import { Inter, Manrope } from 'next/font/google';
import Script from 'next/script';
import './globals.css';
import './dashboard.css';
import './zone.css';
import './auth.css';
import './ops.css';
import './workzone-ui.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const manrope = Manrope({
  subsets: ['latin'],
  variable: '--font-manrope',
  display: 'swap',
});

const themeScript = `(function(){try{var t=localStorage.getItem('aces-theme');var theme=t==='dark'||t==='light'?t:(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.dataset.theme=theme;}catch(e){}})();`;

export const metadata: Metadata = {
  title: 'ACES Intelligence Workzone',
  description: 'One workspace for your team’s tasks, time, and projects. Built for Aces Intelligence.',
  icons: { icon: '/favicon.svg?v=3', apple: '/aces-logo.svg?v=3' },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${manrope.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        {children}
        <Script src="/aces-logo.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}

