'use client';

/** Read-only conversation pane: header, day separators, messages, and "load older" paging. */

import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import { Box, Button, Chip, Divider, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import type { ChatDetail, MessageView } from '@wa-archive/db';
import Link from 'next/link';
import { Fragment, useEffect, useLayoutEffect, useRef } from 'react';
import { displayName, formatDayLabel, jidLabel, sameDay, withQuery } from '../lib/format';
import { encodeCursor } from '../lib/params';
import { tokens } from '../theme';
import { ContactAvatar } from './ContactAvatar';
import { EmptyState } from './EmptyState';
import { MessageBubble } from './MessageBubble';

/** Props for the conversation pane. */
export interface ConversationProps {
  chat: ChatDetail;
  messages: MessageView[];
  /** Older messages exist before this page. */
  hasOlder: boolean;
  /** Newer messages exist after this page (viewing history or a search hit). */
  hasNewer: boolean;
  /** Account filter in the URL (kept on links). */
  account: string | null;
  filter: string | null;
  /** Message id to scroll to and highlight. */
  focus: string | null;
}

/** Distance from the bottom (px) within which new messages keep the view pinned to the bottom. */
const PIN_THRESHOLD = 120;

/** Conversation with auto-scroll: to the focused message, else to the newest message. */
export function Conversation({
  chat,
  messages,
  hasOlder,
  hasNewer,
  account,
  filter,
  focus,
}: ConversationProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const wasNearBottom = useRef(true);
  const lastId = messages.at(-1)?.messageId;
  const name = displayName(chat.name, chat.jid);
  const isGroup = chat.type === 'group';
  const baseQuery = { account, filter, chatAccount: chat.accountId, chat: chat.jid };

  const content = useRef<HTMLDivElement>(null);
  const focusedOnce = useRef(false);

  // Initial position: the focused message (once), otherwise the newest message.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run only when the newest message changes
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const target = focus && !focusedOnce.current ? document.getElementById(`m-${focus}`) : null;
    if (target) {
      target.scrollIntoView({ block: 'center' });
      focusedOnce.current = true;
      wasNearBottom.current = false;
    } else if (wasNearBottom.current && !hasNewer) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lastId, focus]);

  // Lazy images grow the content after the first scroll; stay pinned if the user was at the bottom.
  useEffect(() => {
    const el = scroller.current;
    const inner = content.current;
    if (!el || !inner) return;
    const observer = new ResizeObserver(() => {
      if (wasNearBottom.current && !hasNewer) el.scrollTop = el.scrollHeight;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, [hasNewer]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', px: 2, py: 1.25 }}>
        <IconButton
          component={Link}
          href={withQuery('/chats', { account, filter })}
          sx={{ display: { md: 'none' } }}
          aria-label="Back to chats"
        >
          <ArrowBackIcon />
        </IconButton>
        <ContactAvatar label={name} seed={chat.jid} group={isGroup} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography noWrap sx={{ fontWeight: 500 }}>
            {name}
          </Typography>
          <Typography variant="caption" noWrap sx={{ color: 'text.secondary', display: 'block' }}>
            {isGroup ? `${chat.memberCount ?? 0} members` : jidLabel(chat.jid)} ·{' '}
            {chat.messageCount} archived messages
          </Typography>
        </Box>
        <Tooltip
          title={
            chat.tracked
              ? 'New messages in this chat are archived'
              : 'Only the chat name is stored; turn tracking on in Settings'
          }
        >
          <Chip
            label={chat.tracked ? 'Tracked' : 'Not tracked'}
            color={chat.tracked ? 'success' : 'default'}
            variant="outlined"
            size="small"
            sx={{ display: { xs: 'none', sm: 'inline-flex' } }}
          />
        </Tooltip>
        <Chip
          label={chat.accountId}
          size="small"
          variant="outlined"
          sx={{ display: { xs: 'none', sm: 'inline-flex' } }}
        />
        {isGroup && (
          <Tooltip title="Members">
            <IconButton
              component={Link}
              href={withQuery('/groups', {
                account,
                group: chat.jid,
                groupAccount: chat.accountId,
              })}
              color="primary"
              aria-label="Group members"
            >
              <GroupsOutlinedIcon />
            </IconButton>
          </Tooltip>
        )}
      </Stack>
      <Divider />
      <Box
        ref={scroller}
        onScroll={(event) => {
          const el = event.currentTarget;
          wasNearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_THRESHOLD;
        }}
        sx={{ flex: 1, overflowY: 'auto', bgcolor: '#f8fafd', py: 1 }}
      >
        {messages.length === 0 ? (
          <EmptyState icon={<ForumOutlinedIcon />} title="No archived messages">
            <Typography variant="body2">
              {chat.tracked
                ? 'Messages received from now on will appear here.'
                : 'This chat is not tracked.'}
            </Typography>
          </EmptyState>
        ) : (
          <Box ref={content}>
            {hasOlder && messages[0] && (
              <Box sx={{ textAlign: 'center', my: 1 }}>
                <Button
                  component={Link}
                  href={withQuery('/chats', {
                    ...baseQuery,
                    before: encodeCursor(messages[0]),
                  })}
                  size="small"
                  variant="outlined"
                >
                  Load older messages
                </Button>
              </Box>
            )}
            {messages.map((message, i) => {
              const previous = messages[i - 1];
              const newDay = !previous || !sameDay(previous.sentAt, message.sentAt);
              return (
                <Fragment key={message.messageId}>
                  {newDay && (
                    <Box sx={{ textAlign: 'center', my: 1.5 }}>
                      <Chip
                        label={formatDayLabel(message.sentAt)}
                        size="small"
                        sx={{
                          bgcolor: tokens.surface,
                          border: `1px solid ${tokens.border}`,
                          fontWeight: 400,
                        }}
                      />
                    </Box>
                  )}
                  <MessageBubble
                    message={message}
                    showSender={isGroup}
                    focused={message.messageId === focus}
                  />
                </Fragment>
              );
            })}
            {hasNewer && (
              <Box sx={{ textAlign: 'center', my: 1 }}>
                <Button
                  component={Link}
                  href={withQuery('/chats', baseQuery)}
                  size="small"
                  variant="contained"
                >
                  Jump to latest
                </Button>
              </Box>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}
