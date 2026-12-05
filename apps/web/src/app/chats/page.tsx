import ForumOutlinedIcon from '@mui/icons-material/ForumOutlined';
import { Box, Paper, Typography } from '@mui/material';
import { AutoRefresh } from '../../components/AutoRefresh';
import { ChatList } from '../../components/ChatList';
import { Conversation } from '../../components/Conversation';
import { EmptyState } from '../../components/EmptyState';
import { chatFilter, cursorParam, param, type SearchParams } from '../../lib/params';
import { archive } from '../../lib/server/archive';

/** Messages shown per conversation page. */
const PAGE_SIZE = 200;

/** Chats: list on the left, selected conversation on the right (one pane at a time on mobile). */
export default async function ChatsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const account = param(params, 'account');
  const filter = chatFilter(params);
  const chatJid = param(params, 'chat');
  const chatAccount = param(params, 'chatAccount') ?? account;
  const focus = param(params, 'focus');
  const { queries } = archive();

  const [chats, chat] = await Promise.all([
    queries.listChats({ accountId: account ?? undefined, filter }),
    chatJid && chatAccount ? queries.getChat(chatAccount, chatJid) : Promise.resolve(null),
  ]);
  const page = chat
    ? await queries.listMessages(chat.accountId, chat.jid, {
        before: cursorParam(params, 'before'),
        around: focus ?? undefined,
        limit: PAGE_SIZE,
      })
    : null;
  const selected = chat ? { accountId: chat.accountId, jid: chat.jid } : null;

  return (
    <Box sx={{ display: 'flex', gap: 2, height: '100%' }}>
      <AutoRefresh />
      <Paper
        sx={{
          width: { xs: '100%', md: 380 },
          flexShrink: 0,
          overflow: 'hidden',
          display: { xs: chat ? 'none' : 'block', md: 'block' },
        }}
      >
        <ChatList
          chats={chats}
          account={account}
          filter={filter}
          selected={selected}
          showAccount={!account}
        />
      </Paper>
      <Paper
        sx={{
          flex: 1,
          minWidth: 0,
          overflow: 'hidden',
          display: { xs: chat ? 'block' : 'none', md: 'block' },
        }}
      >
        {chat ? (
          <Conversation
            key={`${chat.accountId}|${chat.jid}`}
            chat={chat}
            messages={page?.messages ?? []}
            hasOlder={page?.hasOlder ?? false}
            hasNewer={page?.hasNewer ?? false}
            account={account}
            filter={filter === 'all' ? null : filter}
            focus={focus}
          />
        ) : (
          <EmptyState
            icon={<ForumOutlinedIcon />}
            title={chatJid ? 'Chat not found' : 'Select a chat'}
          >
            <Typography variant="body2">
              Pick a conversation to read its archived messages.
            </Typography>
          </EmptyState>
        )}
      </Paper>
    </Box>
  );
}
