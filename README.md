# PoE2 Price Overlay

Hover an item in Path of Exile 2 and press a key to see what it is worth:

- **Ctrl+D** reads the item off the screen, with its modifiers and how high they rolled, and shows
  their [tiers](#tiers) and what it is worth right beside its description. Press it again to see the
  offers for it on the [official trade site](https://www.pathofexile.com/trade2), with the search
  already filled in.
- **Ctrl+G** shows what currency costs on the Currency Exchange, with a searchable table of
  everything sold there.

The prices come from [poe2scout](https://poe2scout.com).

## Installing it

1. Sign in to GitHub and open this repository's **Releases** page.
2. Under **Assets** of the newest one, click `PoE2-Price-Overlay-Setup.exe`, then run the file you
   downloaded.

It installs for your Windows user only, needs no admin rights, and can be removed from Windows' list
of installed apps. Windows will probably warn about an unknown publisher, because the program is not
signed with a paid certificate. **More info**, then **Run anyway** continues.

GitHub also builds an installer whenever the app changes, and keeps each one for 14 days. To get one
before it is released, open the **Actions** tab, click the newest **Build the Windows installer** run
that has a green check mark, and then `PoE2-Price-Overlay-Setup.exe` under **Artifacts**.

The app sits in the tray next to the clock. It does not start with Windows by itself.

### Running it from the source code

This needs [Node.js](https://nodejs.org) 22.12 or newer.

1. On the repository's page, click **Code**, then **Download ZIP**, and unzip it. Cloning it works
   too.
2. Open the unzipped folder in File Explorer, click its address bar, type `cmd` and press Enter.
   PowerShell blocks `npm` on many PCs, which is why this uses the Command Prompt.
3. Run `npm install`, then `npm start`. The price table opens after a few seconds, and the app runs
   for as long as the Command Prompt stays open.

`npm run dist` builds the installer into `dist\`. npm reports a few vulnerabilities. They are in the
tools that build the installer, not in the app.

## Using it

| In game | What happens |
| --- | --- |
| **Ctrl+D** over an item | Its value, beside its description. Moving the cursor away closes it |
| **Ctrl+D** again | The panel stays open and takes clicks: choose the modifiers, change their rolls, search |
| **Ctrl+D** once more | Your browser opens the trade site with that search, cheapest first |
| A click on an offer in the panel | It stays open beside the panel, with the way to its seller's hideout |
| **What if…** in the panel | What the item would sell for with [other modifiers](#what-if) |
| **Ctrl+G** over an item | Small price card next to the cursor. Clicks still go to the game |
| **Ctrl+G** again | Full table with that item and its stack size filled in |
| **Ctrl+G** over nothing | Full table, ready to search |
| **Esc** or a click beside the panel or table | Back to the game. **Ctrl+G** also closes the table |

In the table, just type to search every category. Up/Down picks an item, Enter jumps to the
quantity box, and the bottom bar shows what that many are worth in each currency.

You can keep Ctrl held and tap D or G over several items in a row.

If **Ctrl+D** doesn't find the item:

- **No item found here:** the item's description wasn't open at that moment. Hover the item until it
  shows, then press the key again.
- **“…” isn't an item this app knows:** this is the name in the description beside the cursor, but it is
  missing in the app's list. New leagues bring items that the app can't know yet. If that isn't the
  name of your item, the app has read the wrong text. A screenshot of the whole game window with the
  description open helps to find out why.

### What you need

- Windows 10 or 11, with the game set to **Windowed Fullscreen** or Windowed. Nothing can be drawn
  over exclusive Fullscreen, and no picture can be taken of it.
- The English game client. Items are recognised by their English names.
- For Ctrl+D, a game window at least 900 pixels high. Smaller ones work too, but now and then a
  letter is misread.
- If the game runs as administrator, this app has to as well. Windows blocks key presses sent to
  programs with more rights.

## What the numbers mean

### Any item (Ctrl+D)

| Item | What the panel shows |
| --- | --- |
| Currency and everything else on the Currency Exchange | Its price there |
| Unique | What the cheapest one costs, how well this one rolled, and what the cheapest cost on each day of the last week |
| Unidentified unique | Every unique it can be, with its price |
| Rare and magic items | The tier of each modifier, and which of them the price depends on |
| Gems, plain bases, waystones | No price, because no list has one. Press **Ctrl+D** twice more for the offers |

**The price of a unique is that of the single cheapest one, whatever its rolls.** Read it as "at
least": one with high rolls can be worth many times as much. poe2scout looks about once a day, counts
only offers that can be bought at once, and leaves out corrupted items unless they are jewels.

### Tiers

Every modifier that was rolled has its tier in front of it. **T1** is the best that this kind of item
can have, and bright yellow. From there the colours fade over orange and brown to grey for T8 and
worse. Pressing **Ctrl+D** again gives you the panel that takes clicks. Point at a tier there to see
what it can roll, and what T1 would.

| Tag | Meaning |
| --- | --- |
| **T2** | The second best of the modifier's tiers on this kind of item |
| **T2** **T5** | Two modifiers do the same, and the description only shows their sum |
| **T2–3** | One of the two, as the value fits both |
| **T4?** in a dashed frame | Probably this one, but other modifiers could add up to the same |
| **T1** in a grey frame | The only tier there is, so it says nothing about how good the roll is |

The app works this out from the value and the kind of item. Two examples:

- +156 to maximum Mana on a ring is T2, because that is the tier with 150 to 164.
- 199% increased Physical Damage on a quarterstaff is more than any modifier gives, so there have to
  be two of them: T2 with 155 to 169%, and T5 with 35 to 44%, which comes with accuracy.

With thousands of made-up items whose tiers are known, it was sure of 96 in 100 modifiers, and wrong
about one in a thousand of those.

- There is no tier for what can't be rolled any more, and for what only an essence or another special
  craft gives. Uniques, waystones, tablets, relics and sanctified items have none either.
- On items from before patch 1.0, such as old ones in Standard, a tier can be missing or one off,
  because the values were different.
- The tiers of the offers come from the trade site.
- While Alt is held, as with a hotkey like Alt+D, the game says what each modifier can roll, and the
  app goes by that. But it then shows the values without what quality adds to them on jewellery, so
  the price of those can come out a little low.

### Changing the search

After the second **Ctrl+D** every modifier of the item has a line with a tick, its tier, a least and a
most.

- **Ticked** modifiers are asked for. At first those are the ones the app thinks the price depends on,
  a little below your rolls. Example: with +158 mana, *Near* asks for at least 142 (90%), so rings
  that are slightly worse count as well. Asking for exactly your rolls mostly finds nothing.
- If hardly any offer matches, the numbers are lower, because that is the search which found the
  closest ones.
- **Loose, Close, Near, Same** set all numbers at once. You can also type them, and leave one empty.
- "Adds 1 to 53 damage" counts as its average, 27. That is how the trade site does it.
- The buttons below switch between any base and only this one, corrupted or not, and how long ago an
  offer was listed.
- **Open trade site** shows the result in your browser. **Search** shows it in the panel, but only with
  [live offers](#estimates-from-live-offers-off-by-default) switched on.

The offers in the panel have their price, match, item level, age and seller. Point at one to see its
whole item, with the tiers and your own roll beside each modifier: green is better than yours, red is
worse.

**Match** is how much an offer has of what counts on your item, at its weakest point. With all of the
life but only 74% of the resistances, it is a 74% match. From about 90% on it counts as a match and is
green. It says nothing about what only the offer has. A ring with 24% rarity and 36% resistances is
no replacement for one with 96% resistances, although somebody else may pay more for it.

If the trade site in your browser calls a search too complex, sign in there. It allows bigger searches
then. When that happens to the panel, the app asks for less and checks the rest itself. It goes
through up to 50 of the cheapest offers and shows those that have what you asked for.

### What if

You can try out changes to a rare or magic item before you make them in the game. Say a desecration
offers you three modifiers, and you can take only one:

1. Press **Ctrl+D** twice on the item and click **What if…**.
2. Type a part of the first modifier, such as `chaos res`, and press Enter. Do the same with the other
   two. Each gets a row of its own, and there is room for four.
3. Set the numbers that you see in the game. The arrows go to the next better or worse tier, and you can
   type any number.
4. Press Enter or click **Compare**. Each row then says what the item would sell for, and how much more
   or less than now that is.

- **Change a roll** and **Remove one** do the same for what is on the item already.
- **and…** changes something else in the same row. A modifier can only be added where there is a free
  prefix or suffix. If there is none, add what it would replace with **Remove one**. The row says so if
  the app is certain that there is no room.
- The list has what this kind of item can roll at its level, and what only a desecration gives.
  Modifiers from essences, runes and corruptions are missing.
- Comparing needs [live offers](#estimates-from-live-offers-off-by-default). Without them, **trade
  site** opens a search for each row in your browser.

**How it compares:** it doesn't estimate each item by itself. Such a value is often off by more than a
single modifier adds. Instead it takes a few hundred items that have the most important things in
common with yours, and looks at how much more those with the modifier cost than all of them. Example: if
that is three times as much, and your item is worth 50 Exalted Orbs, the row says 150.

With three random modifiers on made-up markets, the one that looked best really was the best in 7 of 10
cases. It was worth 92% of the best one on average, and one picked at random 67%. So it helps, but it
is no promise:

- Less than 10% apart is too close to tell, and the app says so.
- The app doesn't count what the crafting costs, or how likely it is to work.
- Which modifiers go well together shows only as far as offers like yours have them.

### Going to a seller's hideout

1. Click an offer in the panel. It stays open, so you can compare it with your item in peace. Esc or
   its cross closes it again.
2. Click **Open this offer on the trade site**. Your browser shows only that one.
3. Press **Travel to Hideout** there and go back to the game.

- The site shows that button only if you are signed in. Use the account you are playing on.
- If the page finds nothing, the item was sold or taken down in the meantime.
- Uniques, gems and plain bases can show up several times, if the seller has more of the same level. The
  panel says which price to look for.
- With live offers switched off, there are no offers in the panel. **Open trade site** gets you to a
  list of them, and each has the same button.

**Why the app doesn't press that button itself:** the site lets only signed-in players travel, so the
app would have to use your login. GGG doesn't allow other programs to do that. The author of another
overlay built it and [took it out the same day](https://github.com/Maselkov/poe-waytrade/pull/69),
saying that GGG had locked an account over it. Path of Building
[only links to the offer](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/issues/1667)
as well. This stays so if you [sign in to the app](#signing-in-optional). It uses the login for
searches only.

### Estimates from live offers (off by default)

A roll has no price of its own. What it adds shows only in what others ask for items with similar
rolls, and the trade site is the only place that has those. With **Estimates from live offers**
switched on in the settings, at the top right of the price table, the app looks there by itself. The
panel then also shows a value for rare and magic items, for the rolls of a unique, and for everything
else without a price. It says [whether such items sell](#demand), and lists the newest offers.

This is how it gets from the rolls to a value:

1. It sorts the modifiers by how much they matter for the price. That depends on what they are and
   how high they rolled. Life, resistances, damage and defences are added up first, as buyers do.
   Crafted modifiers count like all others.
2. It searches for items of the same kind that have at least 90% of **each** important one. Those are
   the matches. If there are more than 40, it asks for more of the modifiers.
3. The value is the middle of the cheapest quarter of the matches, but of at least three. The very
   cheapest are often mistakes. If there are fewer than eight matches, it is the cheapest one. Of so
   few, most are only still there because they cost too much.
4. If there are only one or two, it also looks for offers with a bit less, down to 60%. The value is
   then between the cheapest match, which mostly costs too much, and the cheapest of the three closest
   others, which lacks something.
5. If there is no match at all, the panel says so and shows no value. What the closest ones cost is
   only a rough guide.

With uniques it works the same way. There, a match has each roll at most a tenth of its range below
yours.

Asking for 90% of everything is what [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2)
does as well. Up to version 1.7, this app asked for less and took the average. That found more offers,
but many of them were worse items, so the values came out too low.

| The panel says | When | How far off, in tests |
| --- | --- | --- |
| Good estimate | Uniques with three matches or more | Half of them less than 1.3 times too high or low |
| Rough estimate | Rare and magic items with eight matches or more, uniques with fewer than three | Half of them less than 1.9 times, one in ten more than 5 times |
| Very rough estimate | Rare and magic items with fewer matches, or with a modifier the app doesn't know | Half of them less than 2.2 times, one in ten more than 7 times |
| up to 5 div | Only one or two are on sale, and nothing else comes close. It can be worth much less | |
| No match | Nothing on sale has enough of everything that counts. That was one rare item in seven | |

**The tests used made-up markets**, in which the true value of every item is known. The real one may
behave differently, so take the value of a rare item as a starting point. The app doesn't know which
modifiers go well together, and it leaves out runes, since those could be put on any other item.

One cheap offer proves little. Pricing a whole stash tab at 1 Exalted Orb is
[common advice](https://vulkk.com/2024/12/19/path-of-exile-2-trading-everything-you-need-to-know/), so
a low price can also mean that nobody looked at the item. That is why the value comes from several
offers wherever there are enough.

#### Demand

GGG publishes what was sold in the last hour
[only for the Currency Exchange](https://www.pathofexile.com/developer/docs/reference). **Ctrl+G** and
**Ctrl+D** show it for everything that is traded there. For any other item, only the offers that are
still there tell something:

| Demand | When | Sold within a day, in tests |
| --- | --- | --- |
| high | Matches that cost no more than the value are typically less than 12 hours old | 5 in 10 |
| medium | They are older than that | 2 in 10 |
| low | They have typically been waiting for more than two days | 1 in 10 |
| unclear | There are fewer than three matches, and none of them has been waiting that long | |

Buyers take these offers first, so whatever is still there after days is something that nobody wants
for that price. The panel says which offers it judges by. Below that is how many matches are on sale,
and how many of those were listed since yesterday. That is no sign of demand: they may be selling well
or piling up.

These tests used made-up markets as well, with different habits of buyers and sellers. The app shows no
number of sales, because there is no way to work it out. The best guess from the offers was no better
than always saying the same number.

#### Why it is off

GGG's [rules for tools](https://www.pathofexile.com/developer/docs) don't allow it:

> It is against our Terms of Use (section 7i) to reverse-engineer endpoints outside of this
> documentation.

> Introducing features against these guidelines or our Terms of Use can result in account termination
> for you as well as your users.

The documentation has no way to search for offers in Path of Exile 2, and GGG takes no applications
for access at the moment. Well-known price checkers such as Exiled Exchange 2 search the site in the
same way, but that is no permission. One player who used it
[reported a ban](https://www.pathofexile.com/forum/view-thread/3777565), without an explanation from
GGG. **Turn it on only if you accept that risk for your account.**

The site also allows only so many searches in a few minutes, probably counted together with those in
your browser. A look-up takes one to three of them, and comparing three modifiers about four. That is
enough for about 15 items in five minutes. The app keeps count, leaves out the less important searches
when they run low, and says so if you have to wait. Looking at the same item again within five minutes
costs nothing.

#### When the site finds a search too complex

The site limits how much a search may ask for. The limit is lower for visitors who aren't signed in,
like this app unless you [sign in](#signing-in-optional), and it moves. On 30 December 2026, price
checkers suddenly
[could hardly search at all](https://github.com/Hsiung-Shao/exile-appraiser/issues/248), while the
site still worked for players who were signed in.

The app then asks for less, step by step:

1. without totals such as "total Elemental Resistance"
2. only for the kind of item and its modifiers
3. only for the more important half of the modifiers, but at least two
4. for a unique, only for its name

It checks everything else itself in up to 50 of the cheapest offers. So it can only say about how many
match, and for a rare item with half of its modifiers the value is often too low: on made-up markets,
half of these items were worth at least 1.6 times as much. The panel says so. If the site refuses even
that, there is no value, and pressing **Ctrl+D** two more times opens the search in your browser.

The app keeps to what the site accepted for 15 minutes and then tries the full search again. After you
sign in or out, it does so right away.

#### Signing in (optional)

With **Estimates from live offers** on, the settings also have **Sign in…** for your account on the
trade site. The app's searches then count as yours, and the site takes bigger ones from players than
from visitors.

1. Click **Sign in…**. A window opens with GGG's own login page. Its title always shows whose page you
   are on: `www.pathofexile.com`, or for example Steam's if you sign in that way.
2. Sign in there. The window closes by itself, and the settings say **Trade site: signed in**. If it
   stays open although you are signed in, close it. The app then checks once more.

**What the app has of your account:** the cookie that the site gave the login window, in
`%APPDATA%\PoE2 Price Overlay`, where Windows encrypts it for your user. That protects a copy of the
file, but not against malware on your PC. The app doesn't read your password, and forgets everything
else that the window had. It sends the cookie only to the trade site, along with the searches you
start. The login may run out after a while, and then you have to sign in again.

**Sign out** deletes the cookie from your PC. Do that before you uninstall the app, because
uninstalling leaves the folder above. It doesn't end the login on GGG's side.

**The risk:** without the login, GGG sees only which internet address these searches come from. With
it, your account is on each of them, and the rules above don't allow them. Exiled Exchange 2 has such a
login as well, but that is no permission either. If you don't want to risk your account, stay signed
out and search in your browser.

### Currency (Ctrl+G)

The exchange has a separate market for each currency an item is sold for, and they disagree. In one
hour, an Uncut Spirit Gem (Level 8) went for 199 Exalted Orbs, 20.7 Chaos Orbs (worth 233 Exalted) or
0.96 Divine Orbs (worth 300). So a price in Exalted Orbs is what people paid in Exalted Orbs, and the
card lists the other markets below it. poe2scout's own site shows one average over all of them.

A price is the **average of the trades completed during one past hour**, weighted by volume. It is
not the best offer available right now. For items with fewer than 100 trades an hour, the next hour's
average is typically some 10% higher or lower, and single offers differ more.

- Without at least three trades in a currency, its price is converted from that overall average.
- The newest trades in it are between 10 minutes and an hour and a quarter old. The table shows up
  to what time they go.
- The exchange's gold fee is not included.
- An orange **!** marks a price that is old or based on very few trades. Check those in game before
  buying or selling a lot.
- The trend covers the last two days, like on poe2scout. It follows the average over all currencies,
  because there is no history of the single markets, and is measured in the currency shown. An item
  can hold steady in Exalted Orbs and still fall in Divines because the Divine got more
  expensive. The site always measures in Exalted Orbs, so for items priced in Divines its
  percentage differs from this one.

## Settings

The hotkeys, league, currency and estimates are set in the app. Everything is stored in
`%APPDATA%\PoE2 Price Overlay\settings.json`, which has two more options. Quit the app before
editing it.

| Key | Meaning |
| --- | --- |
| `gameWindowTitle` | Title of the game's window, if yours differs from `Path of Exile 2` |
| `contact` | poe2scout asks regular users of its API for a way to reach them. If you fill this in, it is sent along with each request. Empty by default |

`overlay.log` in the same folder records what went wrong since the app was last started.

## How it reads an item

**Ctrl+D** takes one picture of the game's window and reads the item's description in it, like a
person would. That happens on your PC, and the picture is never saved or sent anywhere. The trade site
gets the item's name or properties as a search, but only if you open it or switched the estimates on.

An open panel stays on your screen while the picture is taken, and Windows leaves it out of the
picture. Screen recorders may miss it as well for that moment. Before Windows 10 version 2004, the
panel closes for the picture instead.

There is one picture per key press and none without. GGG's
[rules for tools](https://www.pathofexile.com/developer/docs) demand that: "Reading from the screen
or clipboard may only be performed once per manual key press." This is why the panel doesn't open by
itself when you hover something.

**Ctrl+G** uses the game's own copy function. The game puts the hovered item's text on the clipboard
when it gets Ctrl+C. The app sends that once, reads the clipboard, and puts your own text back. An
image or file you had copied is replaced, as it would be by pressing Ctrl+C yourself.

The app's window lies over the game for as long as the game is in front, also when nothing is shown.
It is invisible then, and all clicks go to the game. Opening it with each key press would flicker.

The app never touches the game's memory or its files.

GGG permits programs that run independently of the game and keep to its rules, but it doesn't
encourage them. The risk of using a third-party tool is yours.

## Development

```bash
npm install
npm start        # run it
npm test         # unit tests
npm run dist     # build the Windows installer into dist/
```

`node test/mock-api.js` serves made-up prices on port 8787, and `node test/mock-trade.js` a small
trade site on port 8788, where any password will do. Set `POE2_OVERLAY_API` and `POE2_OVERLAY_TRADE`
to their addresses to work without the real ones.

```
src/main/      Electron main process
  main.js            decides what a hotkey press means, and connects the rest
  game-window.js     finds the game window, follows its focus and takes the picture
  item-check.js      Ctrl+D: from the picture to the panel, its search, and on to the browser
  tooltip-reader.js  runs the reader in a thread of its own
  item-grabber.js    Ctrl+G: gets the hovered item through the clipboard
  prices.js          downloads prices whenever poe2scout has new ones, and caches them
  account.js         signing in to the trade site, in a window of its own
  overlay.js         the transparent window: hidden, card, panel or table
  settings.js
src/reader/    from a picture of the game to the lines of an item's description
src/trade/     from those lines to an item, its tiers, what its price depends on, searches for
               similar ones on the trade site, and its value, also with other modifiers
src/renderer/  the page inside the overlay's window
src/shared/    logic used on both sides
assets/        among others the letter reader (reader.bin), all item names (names.json), and what each
               kind of item can roll (tiers.json)
dev/           how those three were made, and what a release says
```

The reader finds the frame around the item's name, splits what is below it into lines, and reads each
line with a small neural network made for the game's font. Windows' own text recognition and general
ones stumble over that font, whose digits look like small capitals. What it read is then matched with
the names of all items and modifiers, which corrects single misread letters.

Gems have no such frame, and other things can have one, such as the title of a shop's window. So the
reader doesn't trust a frame alone: the line below has to be what items have there, such as "Boots" or
"Stack Size", or the app has to know the name. If there is no such frame beside the cursor, it goes
through all the text on the screen, one block of lines after the other, beginning beside the cursor.
The first name of an item with a description below it is the one. Stash tabs, labels and lists of names
don't count, whatever their colour.

The app learns the names of new currency and uniques from poe2scout. New bases, gems and modifiers,
which come with big patches, need a new `names.json` and `tiers.json`: see `dev/names/README.md` and
`dev/tiers/README.md`.

All requests are made by the main process. The two services don't allow them from other web pages,
and this keeps the page itself without any network access except for item icons.

### Publishing a release

1. Raise the version in `package.json` and `package-lock.json`, and say in `CHANGELOG.md` what is new.
   That text goes into the release.
2. On the **Actions** tab, open **Publish a release** and click **Run workflow**, twice.

GitHub then runs the tests, builds the installer and publishes it with that text, which takes about
five minutes. It refuses a version that is out already or that the changelog doesn't mention. The
release can still be edited or deleted afterwards on the **Releases** page.

## Credits

- [poe2scout](https://github.com/poe2scout/poe2scout) for the prices
- [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2), whose key order and timing for
  copying items this app follows, whose lists of names it uses (MIT, see `assets/names-license.txt`),
  whose code shows how the trade site is asked, and whose price check window is the model for
  changing the search in the panel
- [Path of Building](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2), whose tables say
  what each kind of item can roll (MIT, see `assets/tiers-license.txt`)
- [poe2-price-check](https://github.com/Manu-Zaser/poe2-price-check) by Manuel Zatschkowitsch, for
  the list of modifiers that carry the price (MIT, see `src/trade/traits-license.txt`), and for how a
  link shows only one seller's offers
- [electron-overlay-window](https://github.com/SnosMe/electron-overlay-window) and
  [uiohook-napi](https://github.com/SnosMe/uiohook-napi)

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
