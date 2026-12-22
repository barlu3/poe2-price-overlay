import assert from 'node:assert/strict';
import test from 'node:test';
import { isItemText, parseItemText } from '../src/shared/item-text.js';

const stackable = (name, stack) => `Item Class: Stackable Currency\r\nRarity: Currency\r\n${name}\r\n--------\r\nStack Size: ${stack}\r\n--------\r\nAugments a Rare item with a new random modifier\r\n`;

test('reads the name and stack of a currency item', () => {
  assert.deepEqual(parseItemText(stackable('Exalted Orb', '7/20')), {
    name: 'Exalted Orb', baseType: null, rarity: 'Currency', itemClass: 'Stackable Currency', stack: 7,
  });
});

test('ignores the thousands separator of any locale', () => {
  for (const stack of ['2,448/40', '2.448/40', '2\u00a0448/40', '2 448/40']) {
    assert.equal(parseItemText(stackable('Portal Scroll', stack)).stack, 2448, stack);
  }
});

test('uncut gems have no stack line and keep their level in the name', () => {
  const item = parseItemText('Item Class: Uncut Skill Gems\nRarity: Currency\nUncut Skill Gem (Level 19)\n--------\nCreates a Skill Gem\n');
  assert.equal(item.name, 'Uncut Skill Gem (Level 19)');
  assert.equal(item.stack, 1);
});

test('gems without an "Item Class" line are still recognised', () => {
  const text = 'Rarity: Gem\nMirage Archer\n--------\nBuff, Persistent\nLevel: 14\n';
  assert.ok(isItemText(text));
  assert.equal(parseItemText(text).name, 'Mirage Archer');
});

test('uniques expose both the unique name and the base type', () => {
  const item = parseItemText('Item Class: Belts\nRarity: Unique\nMageblood\nUtility Belt\n--------\nRequires: Level 55\n');
  assert.equal(item.name, 'Mageblood');
  assert.equal(item.baseType, 'Utility Belt');
});

test('gear the character cannot use still yields its name', () => {
  const item = parseItemText('Item Class: Bows\nRarity: Rare\nYou cannot use this item. Its stats will be ignored\n--------\nDoom Thirst\nWarmonger Bow\n--------\n');
  assert.equal(item.name, 'Doom Thirst');
});

test('ordinary clipboard content is not mistaken for an item', () => {
  for (const text of ['', 'hello', 'https://example.com', 'My Item Class: homework']) {
    assert.equal(parseItemText(text), null, text);
  }
});
