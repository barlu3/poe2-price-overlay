# Changes

What is new in each version. A release takes its text from here, where every line break counts, so
the points below stay on one line each.

## 1.10.0

- **What if…** in the item panel: add modifiers, change rolls or remove some, and compare what the item would sell for. For example with each of the three modifiers that a desecration offers. It needs **Estimates from live offers**. Without them, it opens a search for each one in your browser.
- The panel, card and table appear without flickering. The app's window now stays over the game for as long as the game is in front, invisible and without taking any clicks, instead of being shown and hidden with every key press.
- The second press no longer changes how the panel looks. All of it stays where it was and only starts to take clicks.
- Values settle sooner. The app no longer waits for the trade site's limit only to make a value a little more exact, loads the offers at the same time instead of one part after the other, and needs fewer searches for each item.
- Fixed: if the second key press came while the app was still searching, your changes to the search could get lost. The fields showed them, but **Search** and **Open trade site** still used the old numbers.

## 1.9.1

- The second press on an item no longer closes the panel and opens it again when the mouse has moved a little. The panel now stays on the screen and becomes the one that takes clicks. This needs Windows 10 version 2004 or newer.
- Checking another item while the panel is open replaces what it shows, also without closing it.
- With more than 1080 lines on the screen, the mouse may move further before the panel closes, as items are bigger there.

## 1.9.0

- Optional sign-in to the trade site, in the settings once **Estimates from live offers** is on. The site takes bigger searches from players who are signed in. The searches are then tied to your account, and GGG's rules don't allow tools to search this way, so read "Signing in" in the README first.
- If the site refuses even small searches, the panel says what you can do.
