// The address of the trade site's own page with a search already filled in, for the player's browser.
// The site takes the search from the part after "?q=". The "Trade" button of Exiled Exchange 2 makes
// the same kind of link.

const REALM = 'poe2';
// The site's usual order. Each offer there says when it was listed.
const SORT = { price: 'asc' };
// Windows refuses to open anything longer.
// https://www.electronjs.org/docs/latest/api/shell#shellopenexternalurl-options
const LONGEST = 2081;

/** @param query  from buildSearch() */
export function pageFor(base, league, query) {
  const start = `${base}/trade2/search/${REALM}/${encodeURIComponent(league)}?q=`;
  const compared = query.stats.find(({ type }) => type === 'count')?.filters ?? [];
  // Too much to fit in, which takes an item with a dozen modifiers: the last ones matter least.
  for (let count = compared.length; ; count--) {
    const address = start + encode(JSON.stringify({ query: withFewer(query, count), sort: SORT }));
    if (address.length <= LONGEST || count === 0) return address;
  }
}

function withFewer(query, count) {
  const stats = query.stats
    .map((group) => (group.type === 'count' ? { ...group, value: { min: Math.min(group.value.min, count) }, filters: group.filters.slice(0, count) } : group))
    .filter(({ type, filters }) => type !== 'count' || filters.length);
  return { ...query, stats };
}

/** Colons and commas may stay as they are, and a search is full of them. A quote mark could end the address early. */
const encode = (text) => encodeURIComponent(text).replace(/%3A/g, ':').replace(/%2C/g, ',').replace(/'/g, '%27');
