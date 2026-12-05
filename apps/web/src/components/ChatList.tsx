'use client';

/** Gmail-like chat list with filter chips and last-message previews. */

import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutlineOutlined';
import { Box, Chip, List, ListItemAvatar, ListItemButton, Stack, Typography } from '@mui/material';
import type { ChatFilter, ChatListItem } from '@wa-archive/db';
import Link from 'next/link';
import { displayName, formatListTime, withQuery } from '../lib/format';
import { ContactAvatar } from './ContactAvatar';
import { EmptyState } from './EmptyState';
import { previewText } from './messagePreview';

const FILTERS: { value: ChatFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'direct', label: 'Direct' },
  { value: 'groups', label: 'Groups' },
  { value: 'tracked', label: 'Tracked' },
];

/** Props for the chat list. */
export interface ChatListProps {
  chats: ChatListItem[];
  account: string | null;
  filter: ChatFilter;
  selected: { accountId: string; jid: string } | null;
  /** Show which account a chat belongs to (when viewing all accounts). */
  showAccount: boolean;
}

/** Scrollable chat list; selection and filters live in the URL. */
export function ChatList({ chats, account, filter, selected, showAccount }: ChatListProps) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Stack direction="row" spacing={1} sx={{ px: 2, py: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
        {FILTERS.map((f) => (
          <Chip
            key={f.value}
            label={f.label}
            component={Link}
            href={withQuery('/chats', { account, filter: f.value === 'all' ? null : f.value })}
            clickable
            color={filter === f.value ? 'primary' : 'default'}
            variant={filter === f.value ? 'filled' : 'outlined'}
            size="small"
          />
        ))}
      </Stack>
      {chats.length === 0 ? (
        <EmptyState icon={<ChatBubbleOutlineIcon />} title="No chats yet">
          <Typography variant="body2">
            Chats appear here as soon as the listener receives messages.
          </Typography>
        </EmptyState>
      ) : (
        <List sx={{ overflowY: 'auto', flex: 1, py: 0 }}>
          {chats.map((chat) => {
            const name = displayName(chat.name, chat.jid);
            const isSelected = selected?.accountId === chat.accountId && selected.jid === chat.jid;
            return (
              <ListItemButton
                key={`${chat.accountId}|${chat.jid}`}
                component={Link}
                href={withQuery('/chats', {
                  account,
                  filter: filter === 'all' ? null : filter,
                  chatAccount: chat.accountId,
                  chat: chat.jid,
                })}
                selected={isSelected}
                sx={{ alignItems: 'flex-start', py: 1.25, px: 2 }}
              >
                <ListItemAvatar sx={{ minWidth: 52 }}>
                  <ContactAvatar label={name} seed={chat.jid} group={chat.type === 'group'} />
                </ListItemAvatar>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline' }}>
                    <Typography noWrap sx={{ flex: 1, fontWeight: 500, fontSize: 14 }}>
                      {name}
                    </Typography>
                    <Typography variant="caption" sx={{ color: 'text.secondary', flexShrink: 0 }}>
                      {formatListTime(chat.lastMessageAt)}
                    </Typography>
                  </Stack>
                  <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                    <Typography
                      variant="body2"
                      noWrap
                      sx={{ color: 'text.secondary', flex: 1, fontSize: 13 }}
                    >
                      {previewText(chat)}
                    </Typography>
                    {!chat.tracked && (
                      <Chip label="Not tracked" size="small" sx={{ height: 18, fontSize: 10 }} />
                    )}
                    {showAccount && (
                      <Chip
                        label={chat.accountId}
                        size="small"
                        variant="outlined"
                        sx={{ height: 18, fontSize: 10 }}
                      />
                    )}
                  </Stack>
                </Box>
              </ListItemButton>
            );
          })}
        </List>
      )}
    </Box>
  );
}
