import { SettingsView } from '../../components/SettingsView';
import { param, type SearchParams } from '../../lib/params';
import { archive } from '../../lib/server/archive';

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
    queries.listChats({ accountId: account ?? undefined, limit: 1000 }),
  ]);
  return <SettingsView accounts={accounts} chats={chats} />;
}
