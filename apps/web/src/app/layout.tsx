import '@fontsource/roboto/300.css';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';
import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AppShell } from '../components/AppShell';
import { archive } from '../lib/server/archive';
import { theme } from '../theme';

export const metadata: Metadata = {
  title: 'WA Archive',
  description: 'Local, read-only archive of WhatsApp conversations',
  robots: { index: false, follow: false },
};

// Every page reads live data from Postgres.
export const dynamic = 'force-dynamic';

/** Root layout: theme, Emotion cache for the App Router, and the Gmail-style shell. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const accounts = await archive().queries.listAccounts();
  return (
    <html lang="en-GB">
      <body>
        <AppRouterCacheProvider>
          <ThemeProvider theme={theme}>
            <CssBaseline />
            <AppShell accounts={accounts.map(({ id, label, status }) => ({ id, label, status }))}>
              {children}
            </AppShell>
          </ThemeProvider>
        </AppRouterCacheProvider>
      </body>
    </html>
  );
}
