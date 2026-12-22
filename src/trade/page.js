// The address of the trade site's own page with a search already filled in, for the player's browser.
// The site takes the search from the part after "?q=". The "Trade" button of Exiled Exchange 2 makes
// the same kind of link.

const REALM = 'poe2';
// The site's usual order. Each offer there says when it was listed.
const SORT = { price: 'asc' };
// Windows refuses to open anything longer.
// https://www.electronjs.org/docs/latest/api/shell#shellopenexternalurl-options
const LONGEST = 2081;

/**
 * @param count     how many traits the search compares, the most important ones first
 * @param queryFor  gives the query for only the first so many of them, see buildSearch()
 */
export function pageFor(base, league, count, queryFor) {
  // Too much to fit in takes an item with a dozen modifiers, and the last ones matter least.
  for (; ; count--) {
    const search = encode(JSON.stringify({ query: queryFor(count), sort: SORT }));
    const address = `${base}/trade2/search/${REALM}/${encodeURIComponent(league)}?q=${search}`;
    if (address.length <= LONGEST || count === 0) return address;
  }
}

/** Colons and commas may stay as they are, and a search is full of them. A quote mark could end the address early. */
const encode = (text) => encodeURIComponent(text).replace(/%3A/g, ':').replace(/%2C/g, ',').replace(/'/g, '%27');
