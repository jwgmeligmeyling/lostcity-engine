import { Spot, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { distance } from '#/bots/body/Eyes.js';
import { locDebugName, varpId } from '#/bots/ids.js';
import { bonus, CombatStyle } from '#/bots/lore/equipment.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import NpcType from '#/cache/config/NpcType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

// ---- prayers

/** Required level by prayer, in the order of the prayer book. */
const PRAYERS: Record<string, number> = {
    thickskin: 1,
    strengthburst: 4,
    clarity: 7,
    rockskin: 10,
    superhumanstrength: 13,
    improvedreflexes: 16,
    rapidrestore: 19,
    rapidheal: 22,
    protectitems: 25,
    steelskin: 28,
    ultimatestrength: 31,
    incrediblereflexes: 34,
    protectfrommagic: 37,
    protectfrommissiles: 40,
    protectfrommelee: 43
};
const BOOK = Object.keys(PRAYERS);

export type Prayer = keyof typeof PRAYERS & string;

/** Prayer points that we have left. */
export const devotion = (bot: Bot): number => bot.player.levels[PlayerStat.PRAYER];

export const isPraying = (bot: Bot, prayer: Prayer): boolean => bot.player.getVar(varpId(`prayer${BOOK.indexOf(prayer)}`)) === 1;

export const canPray = (bot: Bot, prayer: Prayer): boolean => bot.player.baseLevels[PlayerStat.PRAYER] >= PRAYERS[prayer];

/** The best prayers for hitting hard and often. The game has none for archers and wizards. */
export function battlePrayers(bot: Bot, style: CombatStyle): Prayer[] {
    if (style !== 'melee') {
        return [];
    }
    const best = (...prayers: Prayer[]) => prayers.filter(prayer => canPray(bot, prayer)).slice(0, 1);
    return [...best('ultimatestrength', 'superhumanstrength', 'strengthburst'), ...best('incrediblereflexes', 'improvedreflexes', 'clarity')];
}

/** The prayer that stops the claws, arrows or spells of a monster. */
export function protection(bot: Bot, monster: NpcType): Prayer | null {
    const kind = bonus(monster, 'damagetype');
    const prayer = kind === 3 ? 'protectfrommissiles' : kind === 4 ? 'protectfrommagic' : 'protectfrommelee';
    return canPray(bot, prayer) ? prayer : null;
}

/** Turns prayers on. This interrupts an attack, so do it before hitting something. */
export function* pray(bot: Bot, prayers: readonly Prayer[]): Flow<void> {
    for (const prayer of prayers) {
        if (devotion(bot) > 0 && canPray(bot, prayer) && !isPraying(bot, prayer)) {
            yield* bot.hands.free();
            bot.hands.press(`prayer:prayer_${prayer}`);
        }
    }
}

/** Turns all prayers off, they cost points. */
export function* stopPraying(bot: Bot): Flow<void> {
    for (const prayer of BOOK) {
        if (isPraying(bot, prayer)) {
            yield* bot.hands.free();
            bot.hands.press(`prayer:prayer_${prayer}`);
        }
    }
}

const ALTARS = new Set(['altar', 'chaosaltar', 'monks_altar']);

/** Walks to an altar and prays until we are full of faith again. */
export function* recharge(bot: Bot, maxDistance: number = Infinity): Flow<boolean> {
    const { player, legs, eyes, hands } = bot;
    const isFull = () => devotion(bot) >= player.baseLevels[PlayerStat.PRAYER];
    if (isFull()) {
        return true;
    }
    let best: { spot: Spot; away: number } | null = null;
    for (const spot of spotsOf('altar', ...ALTARS)) {
        // the monks only let the devout upstairs, and nobody goes that far into the wilderness for this
        if (spot.wilderness > 0 || spot.level > 0 || distance(player, { x: spot.x, z: spot.z }) > maxDistance) {
            continue;
        }
        const away = legs.distanceTo(spot);
        if (away <= maxDistance && (!best || away < best.away)) {
            best = { spot, away };
        }
    }
    if (!best || !(yield* legs.goTo(best.spot, { radius: 2 }))) {
        return false;
    }
    for (let attempt = 0; attempt < 4 && !isFull(); attempt++) {
        yield* hands.free();
        const altar = eyes.loc(loc => ALTARS.has(locDebugName(loc.type)), 10);
        if (!altar || !hands.useLoc(altar, 1)) {
            yield* rest(2);
            continue;
        }
        yield* until(isFull, 12);
    }
    return isFull();
}

// ---- potions

/** What to look for in the bank for a certain effect, by the part of the name after the number of doses. Best first. */
const POTIONS = {
    attack: ['dose2attack', 'dose1attack'],
    strength: ['dose2strength', 'dose1strength'],
    defence: ['dose2defense', 'dose1defense'],
    ranged: ['doserangerspotion'],
    magic: ['dose1magic'],
    prayer: ['doseprayerrestore', 'dose2restore'],
    dragonfire: ['dose1antidragon']
};
export type Potion = keyof typeof POTIONS;

const SIPS: Record<CombatStyle, [Potion, PlayerStat][]> = {
    melee: [
        ['strength', PlayerStat.STRENGTH],
        ['attack', PlayerStat.ATTACK],
        ['defence', PlayerStat.DEFENCE]
    ],
    ranged: [['ranged', PlayerStat.RANGED]],
    magic: [['magic', PlayerStat.MAGIC]]
};

/** All debug names of a potion, the fullest vials first. */
const vials = (potion: Potion): string[] => POTIONS[potion].flatMap(name => [4, 3, 2, 1].map(doses => (doses === 4 && name === 'dose1strength' ? 'strength4' : `${doses}${name}`)));

/** Doses of a potion on us, or in the bank as well. */
export const doses = (bot: Bot, potion: Potion, from: 'inventory' | 'everything' = 'inventory'): number =>
    vials(potion).reduce((total, name) => total + (from === 'inventory' ? bot.pack.count(name) : bot.pack.owned(name)) * (name === 'strength4' ? 4 : parseInt(name)), 0);

/** The fullest vial of a potion in our possession. */
export const ownedPotion = (bot: Bot, potion: Potion): string | null => vials(potion).find(name => bot.pack.owned(name) > 0) ?? null;

/** Potions that help with a style of fighting. */
export const potionsFor = (style: CombatStyle): Potion[] => SIPS[style].map(([potion]) => potion);

/** Takes a sip, from the vial that is nearly empty. */
export function* drink(bot: Bot, potion: Potion): Flow<boolean> {
    const { hands, pack } = bot;
    const name = vials(potion)
        .reverse()
        .find(candidate => pack.has(candidate));
    if (!name) {
        return false;
    }
    yield* hands.free();
    const before = doses(bot, potion);
    if (!hands.useItem(pack.slot(name), 'drink')) {
        return false;
    }
    yield* until(() => doses(bot, potion) < before, 3);
    yield* rest(1);
    return doses(bot, potion) < before;
}

/** Tick until which the last sip of a dragonfire potion works. */
const fireproof: WeakMap<Bot, number> = new WeakMap();

/** Drinks whatever helps in the fight to come and has worn off. */
export function* boostUp(bot: Bot, style: CombatStyle, options: { dragonfire?: boolean } = {}): Flow<void> {
    const { player } = bot;
    for (const [potion, stat] of SIPS[style]) {
        // the effect fades by a level a minute, drinking again at every one of those would be a waste
        if (doses(bot, potion) > 0 && player.levels[stat] < player.baseLevels[stat] + Math.floor(player.baseLevels[stat] * 0.05)) {
            yield* drink(bot, potion);
        }
    }
    if (options.dragonfire && doses(bot, 'dragonfire') > 0 && (fireproof.get(bot) ?? 0) < World.currentTick && (yield* drink(bot, 'dragonfire'))) {
        fireproof.set(bot, World.currentTick + 550);
    }
    if (devotion(bot) < player.baseLevels[PlayerStat.PRAYER] * 0.35 && doses(bot, 'prayer') > 0) {
        yield* drink(bot, 'prayer');
    }
}
