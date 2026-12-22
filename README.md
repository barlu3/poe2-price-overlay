# PoE2 Price Overlay

Hover an item in Path of Exile 2 and press a key to see what it is worth:

- **Ctrl+D** shows the value of any item and the newest offers for it, right beside its description.
  They come from the [official trade site](https://www.pathofexile.com/trade2).
- **Ctrl+G** shows what currency costs on the Currency Exchange, with a searchable table of
  everything sold there. Those prices come from [poe2scout](https://poe2scout.com).

## Installing it

1. Sign in to GitHub and open this repository's **Actions** tab.
2. Click the newest **Build the Windows installer** run that has a green check mark.
3. Under **Artifacts**, click `PoE2-Price-Overlay-Setup.exe`, then run the file you downloaded.

It installs for your Windows user only, needs no admin rights, and can be removed from Windows' list
of installed apps. Windows will probably warn about an unknown publisher, because the program is not
signed with a paid certificate. **More info**, then **Run anyway** continues.

GitHub builds a new installer whenever the app changes, and keeps each one for 14 days. After that,
open **Build the Windows installer** on the Actions tab and click **Run workflow** for a new one.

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
| **Ctrl+D** over an item | Its value and the newest offers, beside its description. Moving the cursor away closes it |
| **Ctrl+G** over an item | Small price card next to the cursor. Clicks still go to the game |
| **Ctrl+G** again | Full table with that item and its stack size filled in |
| **Ctrl+G** over nothing | Full table, ready to search |
| **Ctrl+G**, **Esc**, or a click beside the table | Back to the game |

In the table, just type to search every category. Up/Down picks an item, Enter jumps to the
quantity box, and the bottom bar shows what that many are worth in each currency.

You can keep Ctrl held and tap D or G over several items in a row.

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

The value is the **middle one of the five cheapest offers** on the trade site, counting only those
that can be bought at once. Below it are the newest offers and how old they are. Both are what
sellers ask for. The site doesn't show what buyers really paid.

- Uniques, gems, waystones and plain bases are compared with the same item.
- No two rare items are alike. They are compared with items of the same kind that are nearly as good
  (at least 80 %) in most of the things people pay for, such as life, resistances or damage. The
  panel lists them. **Take this value as a rough estimate**: a rare item can be worth much more than
  the sum of its parts.
- Currency and everything else sold on the Currency Exchange shows its price from there instead.

The trade site allows each player only so many searches in a few minutes, and this app uses the same
allowance as the site in your browser. A look-up takes one to four searches. The app counts them,
leaves out the less important ones when they run low, and says so if you have to wait. Looking at
the same item again within five minutes costs nothing.

### Currency (Ctrl+G)

A price is the **average of the trades completed during one past hour**, weighted by volume. It is
not the best offer available right now.

- The newest trades in it are between 10 minutes and an hour and a quarter old. The table shows up
  to what time they go.
- The exchange's gold fee is not included.
- An orange **!** marks a price that is old or based on very few trades. Check those in game before
  buying or selling a lot.
- The trend covers the last two days, like on poe2scout, and is measured in the currency shown. An
  item can hold steady in Exalted Orbs and still fall in Divines because the Divine got more
  expensive. The site always measures in Exalted Orbs, so for items priced in Divines its
  percentage differs from this one.

## Settings

The hotkeys, league and currency are set in the app. Everything is stored in
`%APPDATA%\PoE2 Price Overlay\settings.json`, which has two more options. Quit the app before
editing it.

| Key | Meaning |
| --- | --- |
| `gameWindowTitle` | Title of the game's window, if yours differs from `Path of Exile 2` |
| `contact` | poe2scout asks regular users of its API for a way to reach them. If you fill this in, it is sent along with each request. Empty by default |

`overlay.log` in the same folder records what went wrong since the app was last started.

## How it reads an item

**Ctrl+D** takes one picture of the game's window and reads the item's description in it, like a
person would. That happens on your PC. The picture is never saved or sent anywhere. Only the search
goes to the trade site: the item's name, or its properties.

There is one picture per key press and none without. GGG's
[rules for tools](https://www.pathofexile.com/developer/docs) demand that: "Reading from the screen
or clipboard may only be performed once per manual key press." This is why the panel doesn't open by
itself when you hover something.

**Ctrl+G** uses the game's own copy function. The game puts the hovered item's text on the clipboard
when it gets Ctrl+C. The app sends that once, reads the clipboard, and puts your own text back. An
image or file you had copied is replaced, as it would be by pressing Ctrl+C yourself.

The app never touches the game's memory or its files.

Grinding Gear Games does not approve individual tools, and doesn't document the trade site's
addresses for other programs. The established price checkers use the same ones, but the risk of
using any third-party tool is yours.

## Development

```bash
npm install
npm start        # run it
npm test         # unit tests
npm run dist     # build the Windows installer into dist/
```

`node test/mock-api.js` serves made-up prices on port 8787, and `node test/mock-trade.js` a small
trade site on port 8788. Set `POE2_OVERLAY_API` and `POE2_OVERLAY_TRADE` to their addresses to work
without the real ones.

```
src/main/      Electron main process
  main.js            decides what a hotkey press means, and connects the rest
  game-window.js     finds the game window, follows its focus and takes the picture
  item-check.js      Ctrl+D: from the picture to the panel
  tooltip-reader.js  runs the reader in a thread of its own
  item-grabber.js    Ctrl+G: gets the hovered item through the clipboard
  prices.js          downloads exchange prices, at most once per hour of new data, and caches them
  overlay.js         the transparent window: hidden, card, panel or table
  settings.js
src/reader/    from a picture of the game to the lines of an item's description
src/trade/     from those lines to an item, a search on the trade site and a value
src/renderer/  the page inside the overlay's window
src/shared/    logic used on both sides
dev/           how the letter reader was trained
```

The reader finds the frame around the item's name, splits what is below it into lines, and reads each
line with a small neural network made for the game's font (`assets/reader.bin`). Windows' own text
recognition and general ones stumble over that font, whose digits look like small capitals.

All requests are made by the main process. The two services don't allow them from other web pages,
and this keeps the page itself without any network access except for item icons.

## Credits

- [poe2scout](https://github.com/poe2scout/poe2scout) for the exchange prices
- [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2), whose key order and timing for
  copying items this app follows, and whose code shows how the trade site is asked
- [electron-overlay-window](https://github.com/SnosMe/electron-overlay-window) and
  [uiohook-napi](https://github.com/SnosMe/uiohook-napi)

Not affiliated with or endorsed by Grinding Gear Games.
