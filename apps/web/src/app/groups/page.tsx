import { GroupsView } from '../../components/GroupsView';
import { displayName } from '../../lib/format';
import { param, type SearchParams } from '../../lib/params';
import { archive } from '../../lib/server/archive';

/** Groups: table of all groups, plus members of the selected one. */
export default async function GroupsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const account = param(params, 'account');
  const groupJid = param(params, 'group');
  const groupAccount = param(params, 'groupAccount') ?? account;
  const { queries } = archive();

  const [groups, accounts] = await Promise.all([
    queries.listGroups(account ?? undefined),
    queries.listAccounts(),
  ]);
  const group = groups.find((g) => g.jid === groupJid && g.accountId === groupAccount);
  const selected = group
    ? {
        accountId: group.accountId,
        jid: group.jid,
        name: displayName(group.name, group.jid),
        meJid: accounts.find((a) => a.id === group.accountId)?.meJid ?? null,
        members: await queries.listGroupMembers(group.accountId, group.jid),
      }
    : null;

  return <GroupsView groups={groups} account={account} selected={selected} />;
}
