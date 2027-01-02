// Works out in which tier each modifier of an item is, with 1 as the best.
//
// The game only says so while Alt is held. But every tier has a range of its own, so the value and
// the kind of item tell it as well: +156 to maximum Mana on a ring has to be the second best, as that
// is the one with 150 to 164.
//
// It takes more if two modifiers do the same, because the tooltip only has their sum. No modifier
// gives a quarterstaff 199% increased Physical Damage. But one with 155 to 169% does together with
// another that gives 35 to 44% and some accuracy. So this looks for all combinations that add up to
// what the tooltip says, and weighs how likely each of them is.
//
// While Alt is held, every modifier has lines of its own, with what can be rolled in its tier. The
// values are then without what quality adds to them.
//
// The table comes with the app, see dev/tiers.

import { defencesIn, defencesOf } from './traits.js';

// How likely it is to find a certain tier of a certain modifier on an item: it is one of about ten
// for its three places, and has about eight tiers itself.
const CHANCE = 0.04;
// A combination with at least this share of all the chances counts as certain.
const SURE = 0.9;
// The least likely tiers of a modifier are left out, up to a twentieth of the chances.
const COVERED = 0.95;
const TINY = 1e-6; // for sums like 0.1 + 0.2

export class Tiers {
  #table;

  /** @param table  the content of assets/tiers.json */
  constructor(table) {
    this.#table = table;
  }

  /**
   * @param item  from readItem()
   * @returns a Map from its modifiers to the tiers in them, the best first. That is one for most of
   *   them, and two for the sum of two: [{ family, best, worst, of, isSure, isPart, affix, range, top }]
   *     family       the id of the modifier, see possible()
   *     best, worst  the tier, or the numbers it is between if several are possible
   *     of           how many there are for this kind of item
   *     isSure       false if the value may well come from other modifiers
   *     isPart       whether there are more in the same line
   *     range        what can be rolled in it: [[lowest, highest]] for each number in the line
   *     top          the same for the best tier
   *   Lines that no known modifier explains aren't in the Map
   */
  of(item) {
    if (item.sanctified || !['magic', 'rare'].includes(item.rarity)) return new Map();
    const rolled = item.mods.filter(({ source }) => source === 'explicit');
    const isDetailed = rolled.some(({ ranges }) => ranges);
    // If there are two lines of the same, nothing else says which modifier is in which.
    const lines = isDetailed ? rolled : rolled.filter((line) => !rolled.some((other) => other !== line && other.text === line.text));
    const attempts = [true, false].flatMap((usesLevel) =>
      this.#kindsOf(item).map((kind) => {
        const families = this.#familiesOn(item, kind, { usesLevel, isDetailed });
        return isDetailed ? explainEach(lines, families) : explain(lines, families, roomOn(item));
      }),
    );
    // If more of them can be explained without the level, it was misread.
    return attempts.reduce((best, one) => (one.size > best.size ? one : best), new Map());
  }

  /** How many tiers a modifier has on such an item. If several read the same, the most of them. */
  count(text, item) {
    const kinds = this.#kindsOf(item);
    return Math.max(0, ...this.#table.families.flatMap(({ texts, tiers }) => (texts.includes(text) ? kinds.map((kind) => this.#on(kind, tiers).length) : [])));
  }

  /**
   * All modifiers that an item of this kind can roll at its level, as
   *   [{ id, affix, texts, isLess, isDesecrated, tiers: [{ number, ranges }] }]
   *     affix, texts, isLess  see family()
   *     isDesecrated  whether only a desecration gives it
   *     tiers         the best first, each with what can be rolled: [[[lowest, highest]]] for each
   *                   number in each line
   */
  possible(item) {
    const { itemLevel = Infinity } = item.properties;
    const kinds = this.#likelyKindsOf(item);
    return this.#table.families.flatMap(({ tags, tiers }, id) => {
      const [all = []] = kinds.map((kind) => this.#on(kind, tiers)).sort((a, b) => b.length - a.length);
      const own = all.map(([level, ranges]) => ({ level, number: 1 + all.filter(([other]) => other > level).length, ranges })).filter(({ level }) => level <= itemLevel);
      return own.length ? { id, ...this.family(id), isDesecrated: tags.includes('unveiled_mod'), tiers: own.map(({ number, ranges }) => ({ number, ranges })) } : [];
    });
  }

  /**
   * A modifier by its id: { affix, texts, isLess }
   *   affix   "prefix" or "suffix"
   *   texts   its lines. All of them come and go together
   *   isLess  for each line, whether it always reduces something: the site files "20% reduced" as "-20%
   *           increased"
   */
  family(id) {
    const { affix, texts, tiers } = this.#table.families[id];
    const isLess = texts.map((_, t) => tiers.every(([, ranges]) => ranges[t].length > 0 && ranges[t].flat().every((end) => end < 0)));
    return { affix, texts, isLess };
  }

  /** The numbers of the kinds that an item can be. An unknown base can be any of its category. */
  #kindsOf({ type, category }) {
    const { bases, kinds } = this.#table;
    return Object.hasOwn(bases, type) ? [bases[type]] : kinds.flatMap((other, kind) => (other === category ? [kind] : []));
  }

  /** The same, but without those of a category that can't have what an unknown base has. */
  #likelyKindsOf(item) {
    const kinds = this.#kindsOf(item);
    const textsOn = (kind) => this.#table.families.flatMap(({ texts, tiers }) => (this.#on(kind, tiers).length ? texts : []));
    // Armour can only increase the defences it has.
    const defencesOn = (texts) => [...new Set(texts.filter((text) => text.startsWith('#% increased')).flatMap(defencesIn))].sort().join();
    const own = defencesOf(item).sort().join();
    const rolled = item.mods.filter(({ source }) => source === 'explicit').map(({ text }) => text);
    const fits = kinds.map((kind) => {
      const texts = textsOn(kind);
      return rolled.filter((text) => texts.includes(text)).length + (own && defencesOn(texts) === own ? rolled.length + 1 : 0);
    });
    return kinds.filter((_, i) => fits[i] === Math.max(...fits));
  }

  #on(kind, tiers) {
    return tiers.filter(([, , combination]) => this.#table.combinations[combination].includes(kind));
  }

  /** The modifiers that can be behind the lines of an item, each with its tiers. */
  #familiesOn(item, kind, { usesLevel, isDetailed }) {
    const isThere = (text) => item.mods.some((mod) => mod.source === 'explicit' && mod.text === text);
    return this.#table.families.flatMap(({ affix, tags, texts, tiers }, id) => {
      // All that it does has to be on the item, or be among what couldn't be read.
      if (!texts.some(isThere) || (!item.unread.length && !texts.every(isThere))) return [];
      const own = this.#on(kind, tiers);
      if (!own.length) return [];
      const factor = isDetailed ? 1 : factorFor({ affix, tags, texts }, item);
      const isWhole = own.every(([, ranges]) => ranges.flat(2).every(Number.isInteger));
      const all = own.map(([level, ranges]) => ({
        level,
        number: 1 + own.filter(([other]) => other > level).length,
        ranges: ranges.map((numbers) => numbers.map((range) => multiply(range, factor, isWhole))),
      }));
      const ends = (t, n) => all.flatMap(({ ranges }) => ranges[t][n]);
      return {
        id,
        affix,
        texts,
        of: all.length,
        top: all[0].ranges,
        tiers: all.filter(({ level }) => !usesLevel || isAllowed(level, item.properties)),
        // From nothing to the most, for as long as it is open which tier it is, if any.
        any: { ranges: all[0].ranges.map((numbers, t) => numbers.map((_, n) => [Math.min(0, ...ends(t, n)), Math.max(0, ...ends(t, n))])) },
      };
    });
  }
}

/** Whether an item can have a modifier of this level. It requires at least four fifths of that. */
const isAllowed = (level, { itemLevel = Infinity, requiredLevel = Infinity }) => level <= itemLevel && Math.floor((level * 4) / 5) <= requiredLevel;

/** How many prefixes and suffixes an item can have. */
export function roomOn({ rarity, category, mods }) {
  const most = rarity === 'magic' ? 1 : category === 'jewel' ? 2 : 3;
  const more = (text) => mods.reduce((sum, mod) => sum + (mod.text === text ? mod.values[0] : 0), 0);
  return { prefix: most + more('# Prefix Modifier allowed'), suffix: most + more('# Suffix Modifier allowed') };
}

/** What the rolls of a modifier are multiplied with: 1.2 for all life with "Quality (Life Modifiers): +20%". */
function factorFor({ affix, tags, texts }, { properties: { quality, qualityOf }, mods }) {
  const isMeant = (words) => words.toLowerCase().split(' ').every((word) => [affix, ...tags].some((tag) => tag.startsWith(word)));
  let percent = qualityOf && isMeant(qualityOf) ? quality : 0;
  for (const { text, values } of mods) {
    const [, some, all] = text.match(/^#% increased (?:Explicit (.+) Modifier magnitudes|Effect of (Prefix|Suffix)es)$/) ?? [];
    if ((some || all) && isMeant(some ?? all) && !texts.includes(text)) percent += values[0];
  }
  return 1 + percent / 100;
}

/** The game rounds whole numbers down after that. The others have one digit, rounded up or down. */
function multiply([low, high], factor, isWhole) {
  if (factor === 1) return [low, high];
  if (isWhole) return [low, high].map((value) => Math.trunc(value * factor + Math.sign(value) * TINY));
  return [Math.floor(low * factor * 10 + TINY) / 10, Math.ceil(high * factor * 10 - TINY) / 10];
}

/** The tiers in some lines of a tooltip, as Tiers.of() returns them. */
function explain(lines, families, room) {
  const groups = groupsOf(lines, families).map((group) => waysFor(group, families, room)).filter((ways) => ways.length);
  const verdicts = groups.flatMap((ways, i) => {
    const likely = withRoomFor(groups.toSpliced(i, 1), ways, room);
    const own = [...new Set(ways.flatMap((way) => way.lines))];
    return own.map((line) => [line, verdictOn(line, likely)]);
  });
  return new Map(verdicts.filter(([, tiers]) => tiers.length));
}

/** The same for a tooltip that has every modifier in lines of its own, with what can be rolled. */
function explainEach(lines, families) {
  const says = (text, range) => lines.some((line) => line.text === text && String(line.ranges ?? line.values.map((value) => [value, value])) === String(range));
  const verdicts = lines.map((line) => {
    const ways = families.flatMap((family) => combine([line], [family], { prefix: 1, suffix: 1 }));
    // The ranges may be misread or from before a patch changed them. Then it is up to the values.
    const certain = ways.filter(({ picks: [{ family, tier }] }) => family.texts.every((text, t) => says(text, tier.ranges[t])));
    return [line, ways.length ? verdictOn(line, certain.length ? certain : ways) : []];
  });
  return new Map(verdicts.filter(([, tiers]) => tiers.length));
}

/** Lines that can come from the same modifier belong together. */
function groupsOf(lines, families) {
  let groups = lines.map((line) => [line]);
  for (const { texts } of families) {
    const touched = groups.filter((group) => group.some(({ text }) => texts.includes(text)));
    if (touched.length > 1) groups = [...groups.filter((group) => !touched.includes(group)), touched.flat()];
  }
  return groups;
}

/** All ways to get as many of the lines as possible. One that was misread shouldn't spoil the others. */
function waysFor(lines, families, room) {
  for (let missing = 0; missing < lines.length; missing++) {
    const ways = without(missing, lines).flatMap((some) => combine(some, families, room));
    if (ways.length) return ways;
  }
  return [];
}

/** All ways to leave out so many of a list. */
const without = (count, list) => (count ? list.flatMap((_, i) => without(count - 1, list.slice(i + 1)).map((rest) => [...list.slice(0, i), ...rest])) : [list]);

/**
 * All combinations of modifiers that add up to what the lines say, as
 *   [{ lines, picks: [{ family, tier }], prefix, suffix, chance }]
 * "prefix" and "suffix" are how many of them there are.
 */
function combine(lines, families, room) {
  const ways = [];
  const add = (picks, open) => {
    const count = (affix) => picks.filter(({ family }) => family.affix === affix).length;
    const [prefix, suffix] = [count('prefix'), count('suffix')];
    if (prefix > room.prefix || suffix > room.suffix) return;
    // What it comes to with these, whatever happens with those that are still open.
    const possible = [...picks, ...open.map((family) => ({ family, tier: family.any }))];
    const sums = lines.map((line) => sumOf(line, possible));
    if (!lines.every(({ values }, l) => values.every((value, n) => sums[l][n][0] <= value + TINY && value <= sums[l][n][1] + TINY))) return;
    if (open.length) {
      const [family, ...rest] = open;
      add(picks, rest);
      for (const tier of family.tiers) add([...picks, { family, tier }], rest);
    } else if (lines.every((line) => inLine(line, picks).length)) {
      // The more a combination could have come to instead, the less this value speaks for it.
      const alternatives = sums.flat().reduce((product, [low, high]) => product * (high - low + 1), 1);
      ways.push({ lines, picks, prefix, suffix, chance: CHANCE ** picks.length / alternatives });
    }
  };
  add([], families.filter(({ texts }) => lines.some(({ text }) => texts.includes(text))));
  return ways;
}

const inLine = ({ text }, picks) => picks.filter(({ family }) => family.texts.includes(text));

/** The least and the most that some modifiers add up to in a line, for each of its numbers. */
function sumOf(line, picks) {
  const own = inLine(line, picks).map(({ family, tier }) => tier.ranges[family.texts.indexOf(line.text)]);
  return line.values.map((_, n) => own.reduce(([low, high], ranges) => [low + ranges[n][0], high + ranges[n][1]], [0, 0]));
}

/** The chances of some ways, now that the other groups need room on the item as well. */
function withRoomFor(others, ways, room) {
  let taken = [{ prefix: 0, suffix: 0, chance: 1 }];
  for (const group of others) {
    // Only the numbers matter here, and there are few different ones.
    const sorts = Object.values(Object.groupBy(group, ({ prefix, suffix }) => `${prefix} ${suffix}`)).map((same) => ({ ...same[0], chance: chanceOf(same) }));
    taken = taken.flatMap((a) => sorts.map((b) => ({ prefix: a.prefix + b.prefix, suffix: a.suffix + b.suffix, chance: a.chance * b.chance })));
  }
  const fitting = ({ prefix, suffix }) => taken.filter((one) => one.prefix + prefix <= room.prefix && one.suffix + suffix <= room.suffix);
  const weighed = ways.map((way) => ({ ...way, chance: way.chance * chanceOf(fitting(way)) }));
  // Some crafts give an item more than it could have otherwise.
  return chanceOf(weighed) > 0 ? weighed : ways;
}

const chanceOf = (ways) => ways.reduce((sum, { chance }) => sum + chance, 0);
const likeliestFirst = (groups) => Object.values(groups).sort((a, b) => chanceOf(b) - chanceOf(a));

/** What most of the ways agree on about a line. */
function verdictOn(line, ways) {
  const own = (way) => (way.lines.includes(line) ? inLine(line, way.picks) : []);
  const [best] = likeliestFirst(Object.groupBy(ways, (way) => own(way).map(({ family }) => family.id).join()));
  const found = own(best[0]).map(({ family }, i, { length }) => {
    let covered = 0;
    const tiers = [];
    for (const same of likeliestFirst(Object.groupBy(best, (way) => own(way)[i].tier.number))) {
      if (covered < COVERED * chanceOf(best)) tiers.push(own(same[0])[i].tier);
      covered += chanceOf(same);
    }
    tiers.sort((a, b) => a.number - b.number);
    const t = family.texts.indexOf(line.text);
    const ends = (n) => tiers.flatMap(({ ranges }) => ranges[t][n]);
    return {
      family: family.id,
      best: tiers[0].number,
      worst: tiers.at(-1).number,
      of: family.of,
      isSure: chanceOf(best) >= SURE * chanceOf(ways),
      isPart: length > 1,
      affix: family.affix,
      range: line.values.map((_, n) => [Math.min(...ends(n)), Math.max(...ends(n))]),
      top: family.top[t],
    };
  });
  return found.sort((a, b) => a.worst - b.worst);
}
