import { ContactsView } from '../../components/ContactsView';
import { param, type SearchParams } from '../../lib/params';
import { archive } from '../../lib/server/archive';

/** Contacts: everyone seen in chats, groups or contact sync. */
export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const account = param(await searchParams, 'account');
  const contacts = await archive().queries.listContacts(account ?? undefined);
  return <ContactsView contacts={contacts} account={account} />;
}
