# The list of item names and modifiers

`assets/names.json` tells the app which items and modifiers exist. A description read off the screen
is checked against it, which corrects misread letters. It also holds the ids by which the trade
site's search knows each modifier.

The game doesn't always say it the way the site does. The site's "Bow Attacks fire # additional
Arrows" reads "Bow Attacks fire an additional Arrow" on an item with one. Such wordings are in the
list too, with what the site calls them.

The list is made from the ones in [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2),
which is published under the MIT licence (`assets/names-license.txt`). GGG offers no official list.

## Bringing it up to date

New uniques and currencies need nothing: the app learns their names from poe2scout. New base items,
gems and modifiers come with bigger game updates. Once Exiled Exchange 2 has them, which takes a few
days:

1. Put these three files from its repository into a folder: `renderer/public/data/en/items.ndjson`,
   `renderer/public/data/en/stats.ndjson` and `LICENSE`.
2. Run `node dev/names/make.mjs <folder>`, then `npm test`.

Without that the app keeps working. It leaves out modifiers it doesn't know.
