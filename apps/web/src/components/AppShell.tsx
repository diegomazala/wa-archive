'use client';

/**
 * Gmail-style shell: top bar (menu, product name, pill search, account switcher) and a left
 * navigation drawer that is permanent on desktop and temporary on small screens.
 */

import ChatOutlinedIcon from '@mui/icons-material/ChatOutlined';
import ContactsOutlinedIcon from '@mui/icons-material/ContactsOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import MenuIcon from '@mui/icons-material/Menu';
import SearchIcon from '@mui/icons-material/Search';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import {
  AppBar,
  Box,
  Drawer,
  IconButton,
  InputBase,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Paper,
  Select,
  Toolbar,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { AccountStatus } from '@wa-archive/core';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, Suspense, useState } from 'react';
import { withQuery } from '../lib/format';
import { tokens } from '../theme';

/** Minimal account info for the switcher. */
export interface ShellAccount {
  id: string;
  label: string;
  status: AccountStatus;
}

const DRAWER_WIDTH = 256;

const NAV = [
  { href: '/chats', label: 'Chats', icon: <ChatOutlinedIcon /> },
  { href: '/groups', label: 'Groups', icon: <GroupsOutlinedIcon /> },
  { href: '/contacts', label: 'Contacts', icon: <ContactsOutlinedIcon /> },
  { href: '/settings', label: 'Settings', icon: <SettingsOutlinedIcon /> },
] as const;

/** Application frame around every page. */
export function AppShell({
  accounts,
  children,
}: {
  accounts: ShellAccount[];
  children: ReactNode;
}) {
  return (
    // useSearchParams needs a Suspense boundary in the App Router.
    <Suspense>
      <Shell accounts={accounts}>{children}</Shell>
    </Suspense>
  );
}

function Shell({ accounts, children }: { accounts: ShellAccount[]; children: ReactNode }) {
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'));
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const account = params.get('account') ?? '';

  const drawer = (
    <List sx={{ pr: 2, pt: 1 }}>
      {NAV.map((item) => (
        <ListItemButton
          key={item.href}
          component={Link}
          href={withQuery(item.href, { account })}
          selected={pathname.startsWith(item.href)}
          onClick={() => setMobileOpen(false)}
          sx={{ borderRadius: '0 24px 24px 0', pl: 3, mb: 0.25, minHeight: 40 }}
        >
          <ListItemIcon sx={{ minWidth: 44 }}>{item.icon}</ListItemIcon>
          <ListItemText
            primary={item.label}
            slotProps={{ primary: { sx: { fontWeight: 500, fontSize: 14 } } }}
          />
        </ListItemButton>
      ))}
    </List>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100dvh' }}>
      <AppBar position="static" sx={{ bgcolor: tokens.canvas }}>
        <Toolbar sx={{ gap: 1.5, minHeight: 64 }}>
          {!desktop && (
            <IconButton
              edge="start"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <MenuIcon />
            </IconButton>
          )}
          <Box
            component={Link}
            href={withQuery('/chats', { account })}
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              color: 'inherit',
              textDecoration: 'none',
              width: desktop ? DRAWER_WIDTH - 24 : 'auto',
            }}
          >
            <Inventory2OutlinedIcon color="primary" />
            <Typography
              variant="h6"
              sx={{ color: 'text.secondary', display: { xs: 'none', sm: 'block' } }}
            >
              WA Archive
            </Typography>
          </Box>
          <Paper
            component="form"
            action="/search"
            sx={{
              flex: 1,
              maxWidth: 720,
              display: 'flex',
              alignItems: 'center',
              px: 2,
              height: 48,
              borderRadius: 6,
              bgcolor: tokens.searchFill,
            }}
          >
            <SearchIcon sx={{ color: 'text.secondary', mr: 1.5 }} />
            {account && <input type="hidden" name="account" value={account} />}
            <InputBase
              name="q"
              placeholder="Search messages"
              defaultValue={pathname === '/search' ? (params.get('q') ?? '') : ''}
              fullWidth
              inputProps={{ 'aria-label': 'Search messages' }}
            />
          </Paper>
          <Select
            size="small"
            value={account}
            displayEmpty
            onChange={(event) => {
              const next = new URLSearchParams(params.toString());
              if (event.target.value) next.set('account', event.target.value);
              else next.delete('account');
              // A selected chat belongs to one account, so switching clears it.
              next.delete('chat');
              router.push(`${pathname}?${next.toString()}`);
            }}
            sx={{
              minWidth: { xs: 110, sm: 160 },
              borderRadius: 6,
              bgcolor: tokens.surface,
              ml: 'auto',
            }}
            aria-label="Account"
          >
            <MenuItem value="">All accounts</MenuItem>
            {accounts.map((a) => (
              <MenuItem key={a.id} value={a.id}>
                {a.label}
              </MenuItem>
            ))}
          </Select>
        </Toolbar>
      </AppBar>

      <Box sx={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {desktop ? (
          <Box component="nav" sx={{ width: DRAWER_WIDTH, flexShrink: 0 }}>
            {drawer}
          </Box>
        ) : (
          <Drawer
            open={mobileOpen}
            onClose={() => setMobileOpen(false)}
            slotProps={{ paper: { sx: { width: DRAWER_WIDTH } } }}
          >
            {drawer}
          </Drawer>
        )}
        <Box
          component="main"
          sx={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            p: { xs: 1, md: 0 },
            pr: { md: 2 },
            pb: { md: 2 },
          }}
        >
          {children}
        </Box>
      </Box>
    </Box>
  );
}
