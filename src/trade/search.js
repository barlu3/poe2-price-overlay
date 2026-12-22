// Decides what to ask the trade site for, so that the offers it finds say something about the
// price of the item in front of the player.
//
// Uniques, gems and base items are easy: every copy is much the same. No two rare items are, so
// for those the search asks for items of the same kind that are nearly as good in most of the
// things people pay for. The result is an estimate, and the panel says so.

// How much worse a similar item may be in each of its values.
const NEARLY = 0.8;
// The site compares armour and damage as they would be at this quality.
const FULL_QUALITY = 20;

// Nobody pays for these, and asking for them would only hide comparable items.
const WORTHLESS = [
  /light radius/i, /attribute requirements/i, /thorns/i, /on kill/i, /enem(y|ies) (killed|you kill)/i, /stun threshold/i,
  /ailment threshold/i, /regeneration/i, /per second/i, /reduced .* duration on you/i, /accuracy rating$/i, /reduced (chill|freeze|shock|ignite)/i,
];

// The site can add up what an item gives in total, no matter which modifiers it comes from. Those
// totals describe a rare item better than its separate modifiers do.
const TOTALS = [
  {
    total: '#% total Elemental Resistance',
    of: { '#% to Fire Resistance': 1, '#% to Cold Resistance': 1, '#% to Lightning Resistance': 1, '#% to all Elemental Resistances': 3 },
  },
  { total: '#% total to Chaos Resistance', of: { '#% to Chaos Resistance': 1 } },
  { total: '# total maximum Life', of: { '# to maximum Life': 1 } },
  { total: '# total maximum Mana', of: { '# to maximum Mana': 1 } },
  // This one comes in steps of 5, and each step has its own price. So "nearly as good" won't do.
  { total: '#% increased Movement Speed', of: { '#% increased Movement Speed': 1 }, isExact: true },
];

// Modifiers that only change a value the tooltip already shows, such as the armour of a helmet.
const LOCAL_DEFENCE = /^#%? (to|increased) (maximum )?(armour|evasion( rating)?|energy shield|block chance)(,? and (evasion( rating)?|energy shield|armour))*$/i;
const LOCAL_ATTACK = /^(adds # to # (physical|fire|cold|lightning|chaos) damage|#% increased (physical damage|attack speed|elemental damage))$/i;

/**
 * @param item       from readItem()
 * @param findTotal  gives the id of one of the site's totals by its text, or undefined
 * @returns { kind, query, compared, needed }. "kind" says how good the comparison is: the "same"
 *          item or only a "similar" one. "compared" lists in words what similar items are
 *          compared by, and "needed" is how many of those they must have
 */
export function buildSearch(item, findTotal) {
  // One offer per seller, or a single one with a dozen copies would decide the price.
  const filters = { trade_filters: { filters: { collapse: { option: 'true' } } } };
  const set = (group, name, value) => {
    filters[`${group}_filters`] ??= { filters: {} };
    filters[`${group}_filters`].filters[name] = value;
  };
  // "securable" are the offers that can be bought at once, without the seller being there.
  const query = { status: { option: 'securable' }, stats: [{ type: 'and', filters: [] }], filters };
  const { properties } = item;
  const same = () => ({ kind: 'same', query, compared: [], needed: 0 });

  if (item.rarity === 'gem') {
    query.type = choice(item.type, item);
    if (properties.level) set('misc', 'gem_level', { min: properties.level });
    if (properties.quality) set('type', 'quality', { min: properties.quality });
    return same();
  }

  set('misc', 'corrupted', { option: String(Boolean(item.corrupted)) });

  if (item.rarity === 'unique') {
    if (item.name) query.name = choice(item.name, item);
    else set('type', 'rarity', { option: 'unique' });
    query.type = item.type;
    if (item.unidentified) set('misc', 'identified', { option: 'false' });
    return same();
  }

  const isMap = item.category?.startsWith('map');
  const mods = item.mods.filter(({ source }) => source !== 'implicit' || item.rarity !== 'normal');
  if (item.category === 'map.waystone' || !item.category || !mods.length) {
    query.type = item.type;
    if (item.category) set('type', 'rarity', { option: item.rarity });
    // The level decides which modifiers a plain base can still get.
    if (item.rarity === 'normal' && properties.itemLevel >= 75) set('type', 'ilvl', { min: properties.itemLevel });
    return same();
  }

  if (isMap) query.type = item.type;
  else set('type', 'category', { option: item.category });
  set('type', 'rarity', { option: 'nonunique' });

  const values = isMap ? [] : equipment(item, set);
  const parts = isMap ? mods.map(single) : compare(item, mods, findTotal);
  const count = parts.length <= 2 ? parts.length : parts.length <= 4 ? parts.length - 1 : parts.length - 2;
  if (parts.length) {
    query.stats.push({
      type: 'count',
      value: { min: count },
      filters: parts.map(({ id, min }) => (min === null ? { id } : { id, value: { min } })),
    });
  }
  return { kind: 'similar', query, compared: [...values, ...parts.map(({ words }) => words)], needed: values.length + count };
}

/** What similar items are compared by, apart from the values in equipment(). */
function compare({ category, properties }, mods, findTotal) {
  const isArmour = category.startsWith('armour');
  const isAttack = category.startsWith('weapon') && Boolean(properties.attacksPerSecond);
  const rest = mods.filter(
    ({ text, source }) =>
      source !== 'added' && // a buyer can add the same rune to any other item
      !WORTHLESS.some((pattern) => pattern.test(text)) &&
      !(isArmour && LOCAL_DEFENCE.test(text)) &&
      !(isAttack && LOCAL_ATTACK.test(text)),
  );

  const parts = [];
  for (const { total, of, isExact } of TOTALS) {
    const id = findTotal(total);
    const from = rest.filter((mod) => mod.text in of);
    if (!id || !from.length) continue;
    const sum = from.reduce((value, mod) => value + mod.values[0] * of[mod.text], 0);
    for (const mod of from) rest.splice(rest.indexOf(mod), 1);
    const min = isExact ? sum : atLeast(sum);
    if (sum > 0) parts.push({ id, min, words: inWords(total, [min]) });
  }
  return [...parts, ...rest.map(single)];
}

function single({ text, stats, values, source }) {
  const stat = stats.find(({ kind }) => kind === source) ?? stats[0];
  // "Adds 10 to 15" is filed under its average.
  const min = values.length ? atLeast(values.reduce((sum, one) => sum + one, 0) / values.length) : null;
  return { id: stat.id, min, words: inWords(text, values.map(atLeast)) };
}

/** "# to Strength" with 16 -> "+16 to Strength", as the game writes it. */
function inWords(text, values) {
  let i = 0;
  return text.replace(/#/g, (_, at) => {
    const value = Number(values[i++].toFixed(1));
    return at === 0 && value > 0 && /^#%? to/.test(text) ? `+${value}` : String(value);
  });
}

/**
 * The least a similar item must have. For drawbacks, which are negative, that is a bit more of
 * the drawback. Small whole numbers, such as skill levels, can't get any smaller without halving.
 */
function atLeast(value) {
  if (Math.abs(value) < 5 && Number.isInteger(value)) return value;
  const least = value > 0 ? value * NEARLY : value / NEARLY;
  return Number.isInteger(value) ? Math.floor(least) : Math.floor(least * 10) / 10;
}

/** Damage and defences, which come from the base and several modifiers together. */
function equipment(item, set) {
  const { category, properties } = item;
  // Quality multiplies the finished value, so it can be swapped for another without knowing more.
  const quality = properties.quality ?? 0;
  const isFinal = item.corrupted || item.mirrored;
  const atFull = isFinal ? 1 : (100 + Math.max(quality, FULL_QUALITY)) / (100 + quality);

  const wanted = [];
  const want = (filter, value, words) => {
    const min = Math.floor(value * NEARLY);
    if (min < 1) return;
    set('equipment', filter, { min });
    wanted.push(`${min} ${words}`);
  };
  if (category.startsWith('weapon') && properties.attacksPerSecond) {
    const perSecond = (damage) => (Array.isArray(damage) ? damage.reduce((sum, value) => sum + value, 0) / 2 : (damage ?? 0)) * properties.attacksPerSecond;
    const physical = perSecond(properties.physicalDamage) * atFull;
    const elemental = ['elementalDamage', 'fireDamage', 'coldDamage', 'lightningDamage'].reduce((sum, name) => sum + perSecond(properties[name]), 0);
    want('dps', physical + elemental + perSecond(properties.chaosDamage), 'damage per second');
    if (physical > elemental * 2) want('pdps', physical, 'physical damage per second');
    else if (elemental > physical * 2) want('edps', elemental, 'elemental damage per second');
  }
  if (category.startsWith('armour')) {
    if (properties.armour) want('ar', properties.armour * atFull, 'armour');
    if (properties.evasion) want('ev', properties.evasion * atFull, 'evasion');
    if (properties.energyShield) want('es', properties.energyShield * atFull, 'energy shield');
  }
  if (properties.spirit) want('spirit', properties.spirit, 'spirit');
  return wanted;
}

/** A few names exist twice, and the site tells them apart with an extra word. */
const choice = (option, { disc }) => (disc ? { option, discriminator: disc } : option);
