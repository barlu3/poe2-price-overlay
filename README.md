# PoE2 Price Overlay

Press a key in Path of Exile 2 and see what a currency item is worth, without walking to the
Currency Exchange. Prices come from [poe2scout](https://poe2scout.com).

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
| **Ctrl+G** over an item | Small price card next to the cursor. Clicks still go to the game |
| **Ctrl+G** again | Full table with that item and its stack size filled in |
| **Ctrl+G** over nothing | Full table, ready to search |
| **Ctrl+G**, **Esc**, or a click beside the table | Back to the game |

In the table, just type to search every category. Up/Down picks an item, Enter jumps to the
quantity box, and the bottom bar shows what that many are worth in each currency.

You can keep Ctrl held and tap G over several items in a row.

### What you need

- Windows 10 or 11, with the game set to **Windowed Fullscreen** or Windowed. Nothing can be drawn
  over exclusive Fullscreen.
- The English game client. Items are recognised by their English names.
- If the game runs as administrator, this app has to as well. Windows blocks key presses sent to
  programs with more rights.

## What the numbers mean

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

Only things sold on the Currency Exchange have a price here. Unique, rare and other gear needs a
search on the trade site, which [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2)
does well.

## Settings

The hotkey, league and currency are set in the app. Everything is stored in
`%APPDATA%\PoE2 Price Overlay\settings.json`, which has two more options. Quit the app before
editing it.

| Key | Meaning |
| --- | --- |
| `gameWindowTitle` | Title of the game's window, if yours differs from `Path of Exile 2` |
| `contact` | poe2scout asks regular users of its API for a way to reach them. If you fill this in, it is sent along with each request. Empty by default |

`overlay.log` in the same folder records what went wrong since the app was last started.

## How it reads an item

The game copies the hovered item's text when it gets Ctrl+C. On your key press, the app sends that
once, reads the clipboard, and puts your own text back. An image or file you had copied is replaced,
as it would be by pressing Ctrl+C yourself. It never reads the game's memory or changes its files,
and sends nothing to the game's servers.

Grinding Gear Games does not approve individual tools. This is the same method the established
price checkers use, but the risk of using any third-party tool is yours.

## Development

```bash
npm install
npm start        # run it
npm test         # unit tests
npm run dist     # build the Windows installer into dist/
```

`node test/mock-api.js` serves made-up prices on port 8787. Set `POE2_OVERLAY_API` to its address to
work without the real service.

```
src/main/      Electron main process
  main.js          decides what a hotkey press means, and connects the rest
  game-window.js   finds the game window and follows its focus
  item-grabber.js  gets the hovered item through the clipboard
  prices.js        downloads prices, at most once per hour of new data, and caches them
  overlay.js       the transparent window: hidden, card or table
  settings.js
src/renderer/  the page inside that window
src/shared/    logic without Electron, covered by the unit tests
```

Prices are only downloaded from the main process. poe2scout's API does not allow requests from
other web pages, and this keeps the page itself without any network access except for item icons.

## Credits

- [poe2scout](https://github.com/poe2scout/poe2scout) for the data
- [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2), whose key order and timing for
  copying items this app follows
- [electron-overlay-window](https://github.com/SnosMe/electron-overlay-window) and
  [uiohook-napi](https://github.com/SnosMe/uiohook-napi)

Not affiliated with or endorsed by Grinding Gear Games.
