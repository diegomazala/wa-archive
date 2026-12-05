'use client';

/** One message in the timeline: bubble, sender, quote, media, reactions and edit/delete badges. */

import ContactPageOutlinedIcon from '@mui/icons-material/ContactPageOutlined';
import DownloadIcon from '@mui/icons-material/Download';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import PollOutlinedIcon from '@mui/icons-material/PollOutlined';
import { Box, Button, Chip, Stack, Tooltip, Typography } from '@mui/material';
import type { MessageView } from '@wa-archive/db';
import { colorFor, displayName, formatDateTime, formatMessageTime } from '../lib/format';
import { isInlineMedia } from '../lib/mime';
import { tokens } from '../theme';
import { describeMessage } from './messagePreview';

/** Props for a message bubble. */
export interface MessageBubbleProps {
  message: MessageView;
  /** Group chats show the sender name above incoming bubbles. */
  showSender: boolean;
  /** Highlights the message (search result target). */
  focused: boolean;
}

const MEDIA_STATUS_LABEL = {
  pending: 'Downloading…',
  failed: 'Download failed',
  expired: 'No longer available',
  skipped: 'Too large, not downloaded',
} as const;

/** Renders a single message. System messages render as a centered note instead of a bubble. */
export function MessageBubble({ message, showSender, focused }: MessageBubbleProps) {
  if (message.type === 'system') {
    return (
      <Typography
        id={`m-${message.messageId}`}
        variant="caption"
        sx={{ display: 'block', textAlign: 'center', color: 'text.secondary', my: 1 }}
      >
        {message.text}
      </Typography>
    );
  }

  const mine = message.fromMe;
  const sender = displayName(message.senderName, message.senderJid);
  const deleted = message.deletedAt !== null;

  return (
    <Box
      id={`m-${message.messageId}`}
      sx={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start', px: 2, py: 0.25 }}
    >
      <Box sx={{ maxWidth: { xs: '88%', md: '70%' } }}>
        <Box
          sx={{
            bgcolor: focused ? '#fef7e0' : mine ? tokens.outBubble : tokens.inBubble,
            border: mine ? 'none' : `1px solid ${tokens.border}`,
            borderRadius: mine ? '18px 18px 4px 18px' : '18px 18px 18px 4px',
            px: 1.5,
            py: 1,
            boxShadow: focused ? '0 0 0 2px #f9ab00' : 'none',
          }}
        >
          {showSender && !mine && (
            <Typography
              variant="caption"
              sx={{
                display: 'block',
                fontWeight: 500,
                color: colorFor(message.senderJid ?? sender),
              }}
            >
              {sender}
            </Typography>
          )}
          {message.quotedMessageId && <Quote message={message} />}
          <Content message={message} />
          <Stack
            direction="row"
            spacing={0.75}
            sx={{ justifyContent: 'flex-end', alignItems: 'center', mt: 0.25 }}
          >
            {deleted && (
              <Tooltip
                title={`Deleted ${formatDateTime(message.deletedAt)}. The archive keeps the original.`}
              >
                <Chip
                  label="Deleted"
                  size="small"
                  color="error"
                  variant="outlined"
                  sx={{ height: 18, fontSize: 10 }}
                />
              </Tooltip>
            )}
            {message.editedAt && (
              <Tooltip title={`Edited ${formatDateTime(message.editedAt)}`}>
                <Typography variant="caption" sx={{ color: 'text.secondary', fontStyle: 'italic' }}>
                  edited
                </Typography>
              </Tooltip>
            )}
            <Tooltip title={formatDateTime(message.sentAt)}>
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                {formatMessageTime(message.sentAt)}
              </Typography>
            </Tooltip>
          </Stack>
        </Box>
        {message.reactions.length > 0 && (
          <Stack
            direction="row"
            spacing={0.5}
            sx={{ justifyContent: mine ? 'flex-end' : 'flex-start', mt: -0.5, px: 1 }}
          >
            {message.reactions.map((r) => (
              <Chip
                key={r.emoji}
                label={r.count > 1 ? `${r.emoji} ${r.count}` : r.emoji}
                size="small"
                sx={{ height: 22, bgcolor: tokens.surface, border: `1px solid ${tokens.border}` }}
              />
            ))}
          </Stack>
        )}
      </Box>
    </Box>
  );
}

/** Replied-to message, clickable to jump to it when it is on the page. */
function Quote({ message }: { message: MessageView }) {
  return (
    <Box
      component="a"
      href={`#m-${message.quotedMessageId}`}
      sx={{
        display: 'block',
        borderLeft: '3px solid',
        borderColor: 'primary.main',
        bgcolor: 'rgba(0,0,0,0.04)',
        borderRadius: 1,
        px: 1,
        py: 0.5,
        mb: 0.75,
        color: 'inherit',
        textDecoration: 'none',
      }}
    >
      <Typography
        variant="caption"
        sx={{ fontWeight: 500, color: 'primary.main', display: 'block' }}
      >
        {message.quotedSenderName ?? 'You'}
      </Typography>
      <Typography
        variant="caption"
        sx={{
          color: 'text.secondary',
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
        }}
      >
        {message.quotedText ?? 'Original message not archived'}
      </Typography>
    </Box>
  );
}

/** Body of the message by type. */
function Content({ message }: { message: MessageView }) {
  const text = message.text ? <Text value={message.text} /> : null;
  switch (message.type) {
    case 'image':
    case 'sticker':
    case 'video':
    case 'audio':
    case 'document':
      return (
        <>
          <Media message={message} />
          {message.type !== 'document' && text}
        </>
      );
    case 'location':
      return (
        <IconLine icon={<PlaceOutlinedIcon fontSize="small" />} text={message.text ?? 'Location'} />
      );
    case 'contact':
      return (
        <IconLine
          icon={<ContactPageOutlinedIcon fontSize="small" />}
          text={message.text ?? 'Contact card'}
        />
      );
    case 'poll':
      return (
        <IconLine
          icon={<PollOutlinedIcon fontSize="small" />}
          text={`Poll: ${message.text ?? ''}`}
        />
      );
    case 'unknown':
      return (
        <Typography variant="body2" sx={{ fontStyle: 'italic', color: 'text.secondary' }}>
          {message.deletedAt
            ? 'This message was deleted before it could be archived'
            : 'Unsupported message type'}
        </Typography>
      );
    default:
      return text;
  }
}

function Text({ value }: { value: string }) {
  return (
    <Typography
      variant="body2"
      sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14 }}
    >
      {value}
    </Typography>
  );
}

function IconLine({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
      {icon}
      <Typography variant="body2">{text}</Typography>
    </Stack>
  );
}

/** Media player/preview, or a status chip while it is not available. */
function Media({ message }: { message: MessageView }) {
  if (message.mediaStatus !== 'stored' || !message.mediaKey) {
    const status = message.mediaStatus ?? 'pending';
    return (
      <Chip
        size="small"
        variant="outlined"
        label={`${describeMessage(message.type, null)} · ${MEDIA_STATUS_LABEL[status as keyof typeof MEDIA_STATUS_LABEL] ?? status}`}
        sx={{ my: 0.5 }}
      />
    );
  }
  const src = `/api/media/${message.mediaKey}`;
  // Untrusted MIME (e.g. SVG declared as an image) is offered as a download, never rendered.
  const kind = isInlineMedia(message.mediaMime) ? message.type : 'document';
  switch (kind) {
    case 'image':
    case 'sticker':
      return (
        <Box
          component="a"
          href={src}
          target="_blank"
          rel="noreferrer"
          sx={{ display: 'block', my: 0.5 }}
        >
          <Box
            component="img"
            src={src}
            alt={message.text ?? 'Image'}
            loading="lazy"
            sx={{
              display: 'block',
              maxWidth: message.type === 'sticker' ? 160 : 320,
              maxHeight: 320,
              borderRadius: 2,
              objectFit: 'cover',
            }}
          />
        </Box>
      );
    case 'video':
      return (
        <Box
          component="video"
          src={src}
          controls
          preload="metadata"
          sx={{ display: 'block', maxWidth: 360, borderRadius: 2, my: 0.5 }}
        />
      );
    case 'audio':
      return (
        <Box
          component="audio"
          src={src}
          controls
          preload="metadata"
          sx={{ display: 'block', width: 280, my: 0.5 }}
        />
      );
    default:
      return (
        <Button
          href={src}
          download={message.mediaFileName ?? undefined}
          variant="outlined"
          startIcon={<InsertDriveFileOutlinedIcon />}
          endIcon={<DownloadIcon />}
          sx={{ my: 0.5, maxWidth: '100%', justifyContent: 'flex-start' }}
        >
          <Typography noWrap variant="body2">
            {message.mediaFileName ?? message.text ?? 'Document'}
          </Typography>
        </Button>
      );
  }
}
