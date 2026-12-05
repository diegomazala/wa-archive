'use client';

/** Settings: paired accounts with live status, and per-chat tracking switches. */

import PhonelinkOutlinedIcon from '@mui/icons-material/PhonelinkOutlined';
import {
  Box,
  Chip,
  List,
  ListItem,
  ListItemAvatar,
  ListItemText,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import type { AccountStatus } from '@wa-archive/core';
import type { AccountView, ChatListItem } from '@wa-archive/db';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { setTrackedAction } from '../app/settings/actions';
import { displayName, formatDateTime, jidLabel } from '../lib/format';
import { ContactAvatar } from './ContactAvatar';
import { EmptyState } from './EmptyState';

const STATUS_CHIP: Record<
  AccountStatus,
  { label: string; color: 'success' | 'default' | 'warning' | 'error' }
> = {
  connected: { label: 'Connected', color: 'success' },
  disconnected: { label: 'Disconnected', color: 'warning' },
  pairing: { label: 'Pairing', color: 'default' },
  logged_out: { label: 'Logged out', color: 'error' },
};

/** Settings page body. */
export function SettingsView({
  accounts,
  chats,
}: {
  accounts: AccountView[];
  chats: ChatListItem[];
}) {
  if (accounts.length === 0) {
    return (
      <Paper sx={{ height: '100%' }}>
        <EmptyState icon={<PhonelinkOutlinedIcon />} title="No phones paired yet">
          <Typography variant="body2" component="div" sx={{ textAlign: 'left' }}>
            From the repo root run:
            <Box
              component="pre"
              sx={{ bgcolor: '#f1f3f4', p: 1.5, borderRadius: 2, fontSize: 13, overflowX: 'auto' }}
            >
              pnpm listener pair diego --label "Diego"{'\n'}pnpm listener start
            </Box>
          </Typography>
        </EmptyState>
      </Paper>
    );
  }
  return (
    <Stack spacing={2} sx={{ height: '100%', overflowY: 'auto' }}>
      <Paper sx={{ p: 2 }}>
        <Typography variant="h6" gutterBottom>
          Accounts
        </Typography>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Account</TableCell>
              <TableCell>Number</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>Last seen</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {accounts.map((a) => (
              <TableRow key={a.id}>
                <TableCell>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    {a.label}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {a.id}
                  </Typography>
                </TableCell>
                <TableCell>{a.meJid ? jidLabel(a.meJid) : '—'}</TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" {...STATUS_CHIP[a.status]} />
                </TableCell>
                <TableCell>{formatDateTime(a.lastSeenAt) || '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Status is updated by the listener. Re-link a logged-out phone with{' '}
          <code>pnpm listener pair &lt;id&gt;</code>.
        </Typography>
      </Paper>
      <TrackingList chats={chats} />
    </Stack>
  );
}

/** Per-chat tracking switches with a name filter. */
function TrackingList({ chats }: { chats: ChatListItem[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState('');
  const [pending, startTransition] = useTransition();
  // Optimistic overrides keyed by account|jid until the refreshed server data arrives.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return needle
      ? chats.filter((c) => displayName(c.name, c.jid).toLowerCase().includes(needle))
      : chats;
  }, [chats, filter]);

  const toggle = (chat: ChatListItem, tracked: boolean) => {
    const key = `${chat.accountId}|${chat.jid}`;
    setOverrides((o) => ({ ...o, [key]: tracked }));
    startTransition(async () => {
      await setTrackedAction({ accountId: chat.accountId, chatJid: chat.jid, tracked });
      router.refresh();
    });
  };

  return (
    <Paper sx={{ p: 2 }}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={2}
        sx={{ alignItems: { sm: 'center' }, mb: 1 }}
      >
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6">Tracked chats</Typography>
          <Typography variant="body2" color="text.secondary">
            Only tracked chats store message content. Changes apply to messages received from now
            on.
          </Typography>
        </Box>
        <TextField
          size="small"
          placeholder="Filter chats"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </Stack>
      <List dense sx={{ opacity: pending ? 0.7 : 1 }}>
        {visible.map((chat) => {
          const key = `${chat.accountId}|${chat.jid}`;
          const tracked = overrides[key] ?? chat.tracked;
          const name = displayName(chat.name, chat.jid);
          return (
            <ListItem
              key={key}
              secondaryAction={
                <Switch
                  edge="end"
                  checked={tracked}
                  onChange={(e) => toggle(chat, e.target.checked)}
                  slotProps={{ input: { 'aria-label': `Track ${name}` } }}
                />
              }
            >
              <ListItemAvatar>
                <ContactAvatar
                  label={name}
                  seed={chat.jid}
                  group={chat.type === 'group'}
                  size={36}
                />
              </ListItemAvatar>
              <ListItemText
                primary={name}
                secondary={`${chat.type === 'group' ? 'Group' : jidLabel(chat.jid)} · ${chat.accountId}`}
              />
            </ListItem>
          );
        })}
      </List>
    </Paper>
  );
}
