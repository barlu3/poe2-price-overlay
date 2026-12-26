# The table of tiers

`assets/tiers.json` says which modifiers each kind of item can roll, in which tiers, and with which
values. The app needs it to work out that +156 to maximum Mana is the second best on a ring.

It is made from the tables of
[Path of Building for Path of Exile 2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2),
which is published under the MIT licence (`assets/tiers-license.txt`). GGG offers no official list.

A tier's number is its place among those that can appear on the same kind of item, the highest level
first. That is how the game counts them, whatever the level of the item. What can't be rolled any more
isn't in the table, and neither is what only an essence or the like can give.

## Bringing it up to date

Bigger game updates change what can be rolled. Once Path of Building has the changes:

1. Bring `assets/names.json` up to date first, see `dev/names/README.md`. Modifiers that are missing
   there are left out here, and listed at the end.
2. Put these files from the repository's `src/Data` into a folder: `ModItem.lua`, `ModJewel.lua`,
   `ModCharm.lua`, `ModFlask.lua`, `ModVeiled.lua`, `ModBloodmarked.lua` and the folder `Bases`. Add
   `LICENSE.md`, which is in its main folder.
3. Run `node dev/tiers/make.mjs <folder>`, then `npm test`.

Without that the app keeps working, but tiers can be missing or one off.
