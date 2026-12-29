import type { Metadata } from 'next';
import Script from 'next/script';
import './globals.css';
import './dashboard.css';
import './zone.css';
import './auth.css';
import './ops.css';
import './workzone-ui.css';
export const metadata: Metadata = { title: 'ACES Intelligence Workzone', description: 'One workspace for your team’s tasks, time, and projects. Built for Aces Intelligence.', icons: { icon: '/favicon.svg?v=3', apple: '/aces-logo.svg?v=3' } };
export default function RootLayout({ children }: {
    children: React.ReactNode;
}) { return <html lang="en"><body>{children}<Script src="/aces-logo.js" strategy="afterInteractive" /></body></html>; }
