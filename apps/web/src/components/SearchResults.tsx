'use client';

/** Search hits with highlighted matches, each linking to the message in its conversation. */

import SearchOffIcon from '@mui/icons-material/SearchOff';
import { Box, List, ListItemAvatar, ListItemButton, Paper, Stack, Typography } from '@mui/material';
import { HIGHLIGHT_END, HIGHLIGHT_START } from '@wa-archive/core';
import type { SearchHit } from '@wa-archive/db';
import Link from 'next/link';
import { displayName, formatListTime, withQuery } from '../lib/format';
import { ContactAvatar } from './ContactAvatar';
import { EmptyState } from './EmptyState';

/** Splits a snippet on highlight markers into React nodes (no HTML injection). */
export function Highlighted({ snippet }: { snippet: string }) {
  const parts: React.ReactNode[] = [];
  let rest = snippet;
  let key = 0;
  while (rest.length > 0) {
    const start = rest.indexOf(HIGHLIGHT_START);
    if (start < 0) {
      parts.push(rest);
      break;
    }
    const end = rest.indexOf(HIGHLIGHT_END, start);
    parts.push(rest.slice(0, start));
    const match = rest.slice(start + 1, end < 0 ? undefined : end);
    parts.push(
      <Box
        key={key++}
        component="mark"
        sx={{ bgcolor: '#fde293', borderRadius: 0.5, px: 0.25, color: 'inherit' }}
      >
        {match}
      </Box>,
    );
    rest = end < 0 ? '' : rest.slice(end + 1);
  }
  return <>{parts}</>;
}

/** One hour after the hit, so the conversation page that loads around it includes the message. */
const PAGE_ANCHOR_MS = 60 * 60_000;

/** Result list for a query. */
export function SearchResults({
  query,
  hits,
  account,
}: {
  query: string;
  hits: SearchHit[];
  account: string | null;
}) {
  if (!query) {
    return <EmptyState icon={<SearchOffIcon />} title="Type in the search box to find messages" />;
  }
  if (hits.length === 0) {
    return (
      <EmptyState icon={<SearchOffIcon />} title={`No messages match “${query}”`}>
        <Typography variant="body2">
          Try fewer or different words. Use quotes for exact phrases.
        </Typography>
      </EmptyState>
    );
  }
  return (
    <Paper sx={{ height: '100%', overflowY: 'auto' }}>
      <Typography variant="body2" sx={{ px: 2, pt: 2, color: 'text.secondary' }}>
        {hits.length === 100
          ? 'Showing the 100 most recent matches'
          : `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`}
      </Typography>
      <List>
        {hits.map((hit) => {
          const chatName = displayName(hit.chatName, hit.chatJid);
          return (
            <ListItemButton
              key={`${hit.accountId}|${hit.chatJid}|${hit.messageId}`}
              component={Link}
              href={withQuery('/chats', {
                account,
                chatAccount: hit.accountId,
                chat: hit.chatJid,
                focus: hit.messageId,
                before: new Date(hit.sentAt.getTime() + PAGE_ANCHOR_MS).toISOString(),
              })}
              sx={{ alignItems: 'flex-start', px: 2 }}
            >
              <ListItemAvatar sx={{ minWidth: 52 }}>
                <ContactAvatar
                  label={chatName}
                  seed={hit.chatJid}
                  group={hit.chatJid.endsWith('@g.us')}
                />
              </ListItemAvatar>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Stack direction="row" spacing={1}>
                  <Typography noWrap sx={{ flex: 1, fontWeight: 500, fontSize: 14 }}>
                    {chatName}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {formatListTime(hit.sentAt)}
                  </Typography>
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>
                  <strong>{hit.fromMe ? 'You' : (hit.senderName ?? 'Them')}:</strong>{' '}
                  <Highlighted snippet={hit.snippet} />
                </Typography>
              </Box>
            </ListItemButton>
          );
        })}
      </List>
    </Paper>
  );
}
