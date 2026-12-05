'use client';

/** Settings: paired accounts with live status, and per-chat tracking switches. */

import PhonelinkOutlinedIcon from '@mui/icons-material/PhonelinkOutlined';
import {
  Alert,
  Box,
  Chip,
  List,
  ListItem,
  ListItemAvatar,
  ListItemText,
  Paper,
  Snackbar,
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
import { useMemo, useOptimistic, useState, useTransition } from 'react';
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
  truncated,
}: {
  accounts: AccountView[];
  chats: ChatListItem[];
  /** True when more chats exist than were loaded. */
  truncated: boolean;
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
      <TrackingList chats={chats} truncated={truncated} />
    </Stack>
  );
}

/** Per-chat tracking switches with a name filter. */
function TrackingList({ chats, truncated }: { chats: ChatListItem[]; truncated: boolean }) {
  const router = useRouter();
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Optimistic switches: reverted automatically when the transition ends and server data refreshes.
  const [optimistic, setOptimistic] = useOptimistic(
    chats,
    (current, change: { key: string; tracked: boolean }) =>
      current.map((c) =>
        `${c.accountId}|${c.jid}` === change.key ? { ...c, tracked: change.tracked } : c,
      ),
  );
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return needle
      ? optimistic.filter((c) => displayName(c.name, c.jid).toLowerCase().includes(needle))
      : optimistic;
  }, [optimistic, filter]);

  const toggle = (chat: ChatListItem, tracked: boolean) => {
    startTransition(async () => {
      setOptimistic({ key: `${chat.accountId}|${chat.jid}`, tracked });
      try {
        const ok = await setTrackedAction({
          accountId: chat.accountId,
          chatJid: chat.jid,
          tracked,
        });
        if (!ok) setError('That chat no longer exists.');
      } catch {
        setError('Could not save the change. Is the database running?');
      }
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
      {truncated && (
        <Alert severity="info" sx={{ mb: 1 }}>
          Showing the {chats.length} most recently active chats. Use{' '}
          <code>pnpm listener track</code> for older ones.
        </Alert>
      )}
      <List dense sx={{ opacity: pending ? 0.7 : 1 }}>
        {visible.map((chat) => {
          const name = displayName(chat.name, chat.jid);
          return (
            <ListItem
              key={`${chat.accountId}|${chat.jid}`}
              secondaryAction={
                <Switch
                  edge="end"
                  checked={chat.tracked}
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
      <Snackbar open={error !== null} autoHideDuration={6000} onClose={() => setError(null)}>
        <Alert severity="error" onClose={() => setError(null)} variant="filled">
          {error}
        </Alert>
      </Snackbar>
    </Paper>
  );
}
