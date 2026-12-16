import type { Metadata } from "next";
import "./globals.css";
import "./brand-theme.css";
import "./experience-theme.css";
import "./ui-clarity.css";
import FeedbackWidget from './feedback-widget';
import {WorkspaceSettingsProvider} from './workspace-settings';
import './usability-preview.css';
import './workspace-density.css';
import {resolveDevelopmentJourneyStart} from '@/lib/development-journey';

// Per-request script nonces must never be baked into a prerendered/shared HTML page.
export const dynamic='force-dynamic';

export const metadata: Metadata = {
  title: "顽啤猴 · 酒桶与酒头管理",
  manifest: "/manifest.webmanifest",
  description: "20个销售位的入库、换桶、盘点与日报。",
  other: {
    "codex-preview": "development",
  },
  icons: {
    icon: [{url:"/favicon.svg?v=english-20261106",type:"image/svg+xml"},{url:"/brand/favicon-32.png?v=english-20261106",sizes:"32x32",type:"image/png"}],
    shortcut: "/brand/favicon-32.png?v=english-20261106",
    apple: "/brand/favicon-180.png?v=english-20261106",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The public store proxy serves no supplier routes. Private installations still do.
  const settings = {
    startedAt: resolveDevelopmentJourneyStart(process.env.DEVELOPMENT_STARTED_AT),
    supplierLogin: process.env.APP_PUBLIC_ORIGIN?.replace(/\/+$/, '') !== 'https://test.naughtymonkey.cn',
  };
  return (
    <html lang="zh-CN">
      <body className="antialiased">
        <WorkspaceSettingsProvider settings={settings}>{children}</WorkspaceSettingsProvider>
        <FeedbackWidget />
      </body>
    </html>
  );
}
