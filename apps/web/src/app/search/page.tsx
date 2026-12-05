import { SearchResults } from '../../components/SearchResults';
import { param, type SearchParams } from '../../lib/params';
import { archive } from '../../lib/server/archive';

/** Full-text search over archived message text and captions. */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const query = (param(params, 'q') ?? '').slice(0, 200);
  const account = param(params, 'account');
  const hits = query
    ? await archive().queries.search(query, { accountId: account ?? undefined })
    : [];
  return <SearchResults query={query} hits={hits} account={account} />;
}
