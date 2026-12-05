import { SettingsView } from '../../components/SettingsView';
import { param, type SearchParams } from '../../lib/params';
import { archive } from '../../lib/server/archive';

/** Chats listed for toggling; beyond this the CLI `track` command is the way. */
const CHAT_LIMIT = 2000;

/** Settings: accounts and chat tracking. */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const account = param(await searchParams, 'account');
  const { queries } = archive();
  const [accounts, chats] = await Promise.all([
    queries.listAccounts(),
    queries.listChats({ accountId: account ?? undefined, limit: CHAT_LIMIT + 1 }),
  ]);
  return (
    <SettingsView
      accounts={accounts}
      chats={chats.slice(0, CHAT_LIMIT)}
      truncated={chats.length > CHAT_LIMIT}
    />
  );
}
