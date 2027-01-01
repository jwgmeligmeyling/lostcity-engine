import Crowd from '#/bots/atlas/Crowd.js';
import { Spot, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { npcDebugName, objId, objName } from '#/bots/ids.js';
import { Order, Session } from '#/bots/life/Activity.js';
import { placesFor } from '#/bots/life/targets.js';
import { ammoFor, CombatStyle, Slot } from '#/bots/lore/equipment.js';
import { findQuarry, QUARRIES, Quarry } from '#/bots/lore/monsters.js';
import { breathesFire, Odds, odds } from '#/bots/lore/odds.js';
import { worth } from '#/bots/lore/prices.js';
import { castsLeft } from '#/bots/lore/spells.js';
import { foods } from '#/bots/Lore.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Load, nearestBank, openBank, restock } from '#/bots/skills/bank.js';
import { battlePrayers, boostUp, canPray, devotion, doses, ownedPotion, potionsFor, Prayer, protection, recharge, stopPraying } from '#/bots/skills/boosts.js';
import { buryBones, fight, findPrey, health, isInCombat, loot, rations } from '#/bots/skills/fight.js';
import { calledAway, canBuy, getSupplies, travel } from '#/bots/skills/gather.js';
import { Aim, ammoLeft, autocast, chooseStyle, dress, fillQuiver, isAutocasting, Kit, kitFor, weakestAim } from '#/bots/skills/gear.js';
import { journey } from '#/bots/skills/journey.js';
import { eatUp, packFood } from '#/bots/skills/provisions.js';
import { DRAGON_SHIELD } from '#/bots/skills/shield.js';
import { shopSelling } from '#/bots/skills/shop.js';
import { capacityOf } from '#/bots/skills/spots.js';
import NpcType from '#/cache/config/NpcType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import Npc from '#/engine/entity/Npc.js';
import { NpcStat } from '#/engine/entity/NpcStat.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';

/** Something to go and fight, how to go about it and what to expect. */
export interface Hunt {
    quarry: Quarry;
    kit: Kit;
    odds: Odds;
    /** How good an idea it is: around 1 for the best there is at a level, 0 when it is hopeless. */
    merit: number;
    /** Whether we stay out of its reach, on the other side of the bars of its cage. */
    caged: boolean;
}

// ---- what to fight

/** The meanest of a kind that you will run into. */
function meanest(quarry: Quarry): NpcType | null {
    const types = quarry.npcs.map(name => NpcType.getByName(name)).filter(type => type !== null);
    return types.reduce<NpcType | null>((best, type) => (!best || type.vislevel > best.vislevel ? type : best), null);
}

/** Hitpoints that we expect to lose on one of them, out of what we have. */
const toll = (bot: Bot, { pain, time }: Odds): number => (pain * time) / bot.player.baseLevels[PlayerStat.HITPOINTS];

/** Hitpoints worth of food in the bank and on us, as far as that matters. */
function larder(bot: Bot): number {
    let total = 0;
    for (const [id, heal] of foods) {
        total += bot.pack.owned(id) * heal;
    }
    return Math.min(total, 1000);
}

/** What it is worth to fight something in a certain outfit. */
function appraise(bot: Bot, quarry: Quarry, kit: Kit, pantry: number, caged: boolean = false): Hunt | null {
    const type = meanest(quarry);
    if (!type) {
        return null;
    }
    const max = bot.player.baseLevels[PlayerStat.HITPOINTS];
    const expected = odds(bot, kit.outfit, kit.style, type, kit.spell?.hit);
    if (caged) {
        expected.pain = 0;
        expected.fire = 0;
        expected.worst = 0;
    }
    // finding the next one takes a moment as well
    const cycle = expected.time + 8;
    const experience = expected.hitpoints / cycle;
    // what it drops stays in the cage as well
    const profit = caged ? 0 : Math.min(1, quarry.gold / (cycle + 12) / 40) * bot.persona.greedy;
    const safety = 1 / (1 + (toll(bot, expected) / 0.15) ** 1.5) / (1 + Math.max(0, expected.worst / max - 0.35) * 8);
    // half an hour of this, on what there is to eat
    const meals = (expected.pain * expected.time * 1500) / cycle;
    const fed = Math.min(1, (pantry + max * 0.6) / Math.max(1, meals));
    return { quarry, kit, odds: expected, merit: (experience + profit) * safety * Math.sqrt(fed) * challenge(bot, type), caged };
}

/** Nobody in dragon armour wants to be seen with goblins, however quickly those die. */
const challenge = (bot: Bot, type: NpcType) => Math.min(1, 0.35 + (1.6 * Math.max(type.vislevel, type.stats[NpcStat.HITPOINTS])) / bot.player.combatLevel);

interface Outlook {
    until: number;
    hunts: Hunt[];
}
const outlooks: WeakMap<Bot, Outlook> = new WeakMap();

/** How much somebody likes to fight in a certain way, going by who they are and what they are good at. */
function fondness(bot: Bot, style: CombatStyle): number {
    const { baseLevels } = bot.player;
    const { archetype } = bot.persona;
    const melee = (baseLevels[PlayerStat.ATTACK] + baseLevels[PlayerStat.STRENGTH]) / 2;
    if (style === 'melee') {
        return archetype === 'ranger' || archetype === 'mage' ? 0.25 : 1;
    }
    const skill = baseLevels[style === 'ranged' ? PlayerStat.RANGED : PlayerStat.MAGIC] / Math.max(1, melee);
    const devoted = archetype === (style === 'ranged' ? 'ranger' : 'mage');
    return devoted ? 1.5 : skill > 1.3 ? 1 : skill > 0.6 ? 0.25 : 0.05;
}

/** Things that turned out to be for sale only in places that we can not get to, and until when to believe that. */
const outOfReach: WeakMap<Bot, Map<string, number>> = new WeakMap();

/** Whether we could spare the money for something. Only the devoted buy arrows and runes for the fun of it. */
const affords = (bot: Bot, budget: number) => (item: string, amount: number) => worth(objId(item), amount) <= Math.max(150, bot.pack.wealth * budget) && (outOfReach.get(bot)?.get(item) ?? 0) < World.currentTick && canBuy(bot, item, amount);

/** Whether there is a shop within reach for everything that we do not have yet. Remembers it when there is not. */
function canShopFor(bot: Bot, kit: Kit): boolean {
    const missing = kit.supplies.find(({ item, least }) => bot.pack.owned(item) < least && shopSelling(bot, item) === null);
    if (missing) {
        const known = outOfReach.get(bot) ?? new Map<string, number>();
        known.set(missing.item, World.currentTick + 3000);
        outOfReach.set(bot, known);
        rethink(bot);
    }
    return !missing;
}

function kitsFor(bot: Bot, style: CombatStyle): { plain: Kit | null; fireproof: Kit | null } {
    const spend = affords(bot, fondness(bot, style) >= 1 ? 0.3 : 0);
    const shielded = bot.pack.owned(DRAGON_SHIELD) > 0;
    return { plain: kitFor(bot, style, [], spend), fireproof: shielded ? kitFor(bot, style, [DRAGON_SHIELD], spend) : null };
}

/** Everything there is to fight for somebody like this, best first. Looked at again every few minutes. */
export function outlook(bot: Bot): Hunt[] {
    const known = outlooks.get(bot);
    if (known && known.until > World.currentTick) {
        return known.hunts;
    }
    const pantry = larder(bot);
    const hunts: Hunt[] = [];
    for (const style of ['melee', 'ranged', 'magic'] as const) {
        const kits = kitsFor(bot, style);
        for (const quarry of QUARRIES) {
            const type = meanest(quarry);
            const kit = type && breathesFire(type) ? kits.fireproof : kits.plain;
            for (const caged of kit ? waysTo(style, habitats(quarry)) : []) {
                const hunt = appraise(bot, quarry, kit!, pantry, caged);
                if (hunt && hunt.merit > 0.02) {
                    hunt.merit *= Math.sqrt(fondness(bot, style));
                    hunts.push(hunt);
                }
            }
        }
    }
    hunts.sort((a, b) => b.merit - a.merit);
    outlooks.set(bot, { until: World.currentTick + bot.between(250, 400), hunts });
    return hunts;
}

/** Forgets what we thought was a good idea, because things have changed. */
export function rethink(bot: Bot): void {
    outlooks.delete(bot);
}

/**
 * How we would fight one particular kind of monster at one of these places, in the style that suits us best or the one
 * we are asked for.
 */
export function planFor(bot: Bot, quarry: Quarry, style?: CombatStyle, spots: readonly Spot[] = habitats(quarry)): Hunt | null {
    for (let attempt = 0; attempt < 6; attempt++) {
        const hunt = conceive(bot, quarry, spots, style);
        if (!hunt || canShopFor(bot, hunt.kit)) {
            return hunt;
        }
    }
    return conceive(bot, quarry, spots, 'melee');
}

function conceive(bot: Bot, quarry: Quarry, spots: readonly Spot[], style?: CombatStyle): Hunt | null {
    const pantry = larder(bot);
    const type = meanest(quarry);
    if (!type) {
        return null;
    }
    const options: Hunt[] = [];
    for (const option of ['melee', 'ranged', 'magic'] as const) {
        if (style && option !== style) {
            continue;
        }
        const kits = kitsFor(bot, option);
        const kit = breathesFire(type) ? (kits.fireproof ?? kits.plain) : kits.plain;
        for (const caged of kit ? waysTo(option, spots) : []) {
            const hunt = appraise(bot, quarry, kit!, pantry, caged);
            if (hunt) {
                hunt.merit *= Math.sqrt(fondness(bot, option));
                options.push(hunt);
            }
        }
    }
    return options.reduce<Hunt | null>((best, hunt) => (!best || hunt.merit > best.merit ? hunt : best), null);
}

/** Hitpoints worth of food that fits next to the potions. */
const FEAST = 380;

/**
 * Whether we could kill something that is too much for an ordinary day, when we bring everything we have: potions,
 * prayers and a bag full of food.
 */
export function canTakeOn(bot: Bot, quarry: Quarry): boolean {
    const type = meanest(quarry);
    const kit = planFor(bot, quarry, 'melee')?.kit;
    if (!type || !kit) {
        return false;
    }
    const might = 1 + (ownedPotion(bot, 'strength') ? 0.15 : 0) + (canPray(bot, 'ultimatestrength') ? 0.15 : 0.05);
    const { time, pain, fire } = odds(bot, kit.outfit, 'melee', type, 0, might);
    const faith = bot.player.baseLevels[PlayerStat.PRAYER];
    const points = faith + Math.min(12, doses(bot, 'prayer', 'everything')) * (7 + faith / 4);
    // claws do nothing for as long as the prayers last, and three of those cost more than half a point per tick
    const covered = protection(bot, type) ? Math.min(0.9, points / (0.6 * time)) : 0;
    return time < 700 && (fire + (pain - fire) * (1 - covered)) * time < FEAST * 0.7;
}

/** Below this, a fight is more likely to end in Lumbridge than in glory. */
export const HOPELESS = 0.04;

const VAGUE = /^(?:any|some|the|best|good|more)?\s*(?:kind of |type of )?(?:monsters?|mobs?|npcs?|things?|stuff|anything|something|whatever|xp|exp)$/i;

/** What an order is about: a kind of monster, undefined when it does not matter, null when we never heard of it. */
export function wishOf(order: Order): Quarry | undefined | null {
    if (!order.target || VAGUE.test(order.target.trim())) {
        return undefined;
    }
    return findQuarry(order.target);
}

// ---- where to find it

/** Where to stand for monsters that are behind bars, out of reach of a sword. */
const STANDS: Record<string, Place> = {
    mob_lesser_wizard_tower: { x: 3110, z: 3163, level: 2 }
};

const isCage = (spot: Spot): boolean => STANDS[spot.id] !== undefined;

/** Whether some of these places have it in a cage and others do not. A sword is of no use where it is. */
function waysTo(style: CombatStyle, spots: readonly Spot[]): boolean[] {
    const ways: boolean[] = [];
    if (spots.length === 0 || !spots.every(isCage)) {
        ways.push(false);
    }
    if (style !== 'melee' && spots.some(isCage)) {
        ways.push(true);
    }
    return ways;
}

const lairs: Map<string, Spot[]> = new Map();

/** Places where a monster lives that is not in the atlas, going by where they hang out in the world right now. */
function lairsOf(quarry: Quarry): Spot[] {
    const known = lairs.get(quarry.name);
    if (known) {
        return known;
    }
    const homes: { x: number; z: number; level: number; type: number }[] = [];
    for (const npc of World.npcs) {
        if (quarry.npcs.includes(npcDebugName(npc.type)) && NpcType.get(npc.type).op?.[1] === 'Attack') {
            homes.push({ x: npc.startX, z: npc.startZ, level: npc.startLevel, type: npc.type });
        }
    }
    const spots: Spot[] = [];
    while (homes.length > 0) {
        const first = homes[0];
        const group = homes.filter(home => home.level === first.level && distance(home, first) <= 14);
        homes.splice(0, homes.length, ...homes.filter(home => !group.includes(home)));
        const x = Math.round(group.reduce((sum, home) => sum + home.x, 0) / group.length);
        const z = Math.round(group.reduce((sum, home) => sum + home.z, 0) / group.length);
        // the middle can be in a wall, the home of a monster never is
        const heart = group.reduce((best, home) => (distance(home, { x, z }) < distance(best, { x, z }) ? home : best));
        spots.push({
            id: `lair_${quarry.name}_${heart.x}_${heart.z}`,
            name: `the ${quarry.name} at ${heart.x}, ${heart.z}`,
            kind: 'monster',
            x: heart.x,
            z: heart.z,
            level: heart.level,
            counts: { [npcDebugName(heart.type)]: group.length },
            radius: Math.max(6, ...group.map(home => distance(home, heart))),
            minLevel: 1,
            members: false,
            bank: '',
            bankDistance: 200,
            multi: World.gameMap.isMulti(CoordGrid.packCoord(heart.level, heart.x, heart.z)),
            wilderness: heart.z >= 3520 && heart.z < 4000 && heart.x >= 2944 && heart.x < 3392 ? Math.floor((heart.z - 3520) / 8) + 1 : 0,
            levels: [NpcType.get(heart.type).vislevel],
            famous: false
        });
    }
    spots.sort((a, b) => Object.values(b.counts)[0] - Object.values(a.counts)[0]);
    lairs.set(quarry.name, spots.slice(0, 12));
    return lairs.get(quarry.name)!;
}

/** All places we know of where a monster lives. */
export function habitats(quarry: Quarry): Spot[] {
    const spots = spotsOf('monster', ...quarry.npcs, ...(quarry.asleep ?? []));
    return (spots.length > 0 ? spots : lairsOf(quarry)).filter(spot => !spot.members || Environment.node.members);
}

/** Where we stand to fight at a spot. */
export const standOf = (spot: Spot): Place => STANDS[spot.id] ?? spot;

/** How much we would like to go somewhere, apart from what we would fight there. */
function inviting(bot: Bot, spot: Spot, order: Order): number {
    const { player, persona } = bot;
    const full = Crowd.at(spot.id) / capacityOf(spot);
    if (full >= 1 && !order.place) {
        return 0;
    }
    const crowded = Math.min(1, full);
    const daring = spot.wilderness === 0 || order.target || order.place ? 1 : persona.bravery < 0.35 ? 0 : 0.35 * persona.bravery;
    const away = distance({ x: spot.x, z: spot.z % 6400 }, { x: player.x, z: player.z % 6400 });
    return daring * (spot.famous ? 1 : 0.45) * Crowd.pull(spot) * (1 - crowded * 0.6) * (spot.id.includes(persona.home) ? 1.3 : 1) * (1 / (1 + away / 250)) * (bot.events.shuns(spot) ? 0.01 : 1);
}

export interface Expedition {
    hunt: Hunt;
    spot: Spot;
}

/** Picks something to fight and a place to do it, out of these. Null when none of it can be reached. */
export function chooseHunt(bot: Bot, hunts: readonly Hunt[], order: Order, except?: Spot): Expedition | null {
    const best = Math.max(...hunts.map(hunt => hunt.merit));
    const options: { hunt: Hunt; spot: Spot; score: number }[] = [];
    for (const hunt of hunts) {
        if (hunt.merit < best * 0.5) {
            continue;
        }
        for (const spot of placesFor(order, habitats(hunt.quarry))) {
            if (spot === except || isCage(spot) !== hunt.caged) {
                continue;
            }
            const score = (hunt.merit / best) ** 2 * inviting(bot, spot, order) * (0.4 + bot.random());
            if (score > 0) {
                options.push({ hunt, spot, score });
            }
        }
    }
    options.sort((a, b) => b.score - a.score);
    for (const { hunt, spot } of options.slice(0, 8)) {
        // working out the route is the expensive part, so that comes last
        if (canShopFor(bot, hunt.kit) && journey(bot, standOf(spot))) {
            Crowd.join(spot.id, bot.player.username);
            return { hunt, spot };
        }
    }
    return null;
}

// ---- getting ready

/** Whether this takes more than showing up. */
export const isHard = (bot: Bot, hunt: Hunt): boolean => toll(bot, hunt.odds) > 0.12 || hunt.odds.worst > bot.player.baseLevels[PlayerStat.HITPOINTS] * 0.3;

/** Hitpoints worth of food to bring. None for a chicken. */
function appetite(bot: Bot, hunt: Hunt): number {
    const max = bot.player.baseLevels[PlayerStat.HITPOINTS];
    const { pain, time } = hunt.odds;
    const spent = (pain * time * 900) / (time + 12);
    return spent < max * 0.25 ? 0 : Math.min(spent, max * (isHard(bot, hunt) ? 4 : 2.5), 420);
}

/** Whether what we wear and carry will do. */
function isReady(bot: Bot, hunt: Hunt, fare: ReadonlyMap<string, number>): boolean {
    const { pack } = bot;
    const { kit } = hunt;
    return (
        [...kit.outfit.values()].every(type => pack.wears(type.id)) &&
        kit.supplies.every(({ item, least }) => pack.count(item) + pack.worn.getItemCount(objId(item)) >= least) &&
        [...fare].every(([item, amount]) => pack.count(item) >= amount || (item !== 'coins' && pack.wears(item))) &&
        ammoLeft(bot) >= 40 &&
        rations(bot) >= appetite(bot, hunt) * 0.6 &&
        pack.free >= 8
    );
}

export interface Luggage {
    /** Other things to bring, if we have them. */
    extra?: Load[];
    /** More food than usual, in hitpoints. */
    food?: number;
    /** The bank to leave from. */
    bank?: ReturnType<typeof nearestBank>;
}

/** Eats until we are fit to walk around again, with food from the bank when we have none. Poison does not wait for us. */
export function* recover(bot: Bot): Flow<void> {
    if (health(bot) < 0.7) {
        const missing = bot.player.baseLevels[PlayerStat.HITPOINTS] - bot.player.levels[PlayerStat.HITPOINTS];
        if (rations(bot) < missing) {
            yield* packFood(bot, missing, nearestBank(bot));
        }
        yield* eatUp(bot, 0.85);
    }
}

/**
 * Dresses for the occasion and packs food, potions, arrows, runes and the money for the boat. Goes shopping for what is
 * missing. Returns false after telling the session why it can not be done, or when we were called away.
 */
export function* prepare(bot: Bot, session: Session, { hunt, spot }: Expedition, luggage: Luggage = {}): Flow<boolean> {
    const { pack } = bot;
    const { kit } = hunt;
    const where = standOf(spot);

    const direct = journey(bot, where);
    if (direct && !luggage.extra && isFit(bot, hunt) && isReady(bot, hunt, direct.fare)) {
        return true;
    }

    if (kit.supplies.some(({ item, least }) => pack.owned(item) < least) && !(yield* getSupplies(bot, session, kit.supplies))) {
        return false;
    }

    if (isHard(bot, hunt) && protection(bot, meanest(hunt.quarry)!) && devotion(bot) < bot.player.baseLevels[PlayerStat.PRAYER] * 0.5) {
        yield* recover(bot);
        yield* recharge(bot, 200);
    }

    const bank = luggage.bank ?? nearestBank(bot);
    if (!bank || !(yield* travel(bot, session, bank, 3)) || !(yield* openBank(bot, bank))) {
        if (!calledAway(session)) {
            session.fail('you could not get to a bank');
        }
        return false;
    }
    yield* rest(bot.between(1, 3));
    yield* dress(bot, kit.style, kit.must);

    const trip = journey(bot, where, bank);
    if (!trip) {
        session.fail(`you do not know how to get to ${spot.name}`);
        return false;
    }
    const loads: Load[] = [...trip.fare].filter(([item]) => !pack.wears(item)).map(([item, amount]) => ({ item, amount }));
    for (const { item, amount } of kit.supplies) {
        if (!kit.outfit.get(Slot.WEAPON) || objId(item) !== kit.outfit.get(Slot.WEAPON)!.id) {
            loads.push({ item, amount, optional: true });
        }
    }
    if (isHard(bot, hunt)) {
        for (const potion of potionsFor(kit.style)) {
            const vial = ownedPotion(bot, potion);
            if (vial) {
                loads.push({ item: vial, amount: 1, optional: true });
            }
        }
    }
    loads.push(...(luggage.extra ?? []));
    // what we have already packed can stay where it is
    const meals = pack.items(type => foods.has(type.id));
    for (const id of new Set(meals.map(item => item.id))) {
        loads.push({ item: id, amount: Math.min(20, pack.count(id)), optional: true });
    }
    if (!(yield* restock(bot, loads, bank))) {
        session.fail(`you could not get what you need for the way to ${spot.name}`);
        return false;
    }

    // somebody who comes back hurt wants to eat something first
    const missing = bot.player.baseLevels[PlayerStat.HITPOINTS] * 0.8 - bot.player.levels[PlayerStat.HITPOINTS];
    const food = Math.max(luggage.food ?? 0, appetite(bot, hunt), missing);
    if (food > 0) {
        const fed = yield* packFood(bot, food, bank);
        if (!fed && isHard(bot, hunt)) {
            session.fail(`you have no food left for ${hunt.quarry.name}`);
            return false;
        }
    }
    yield* eatUp(bot, 0.75);
    yield* fillQuiver(bot);
    if (!isFit(bot, hunt)) {
        session.fail(kit.style === 'melee' || rations(bot) === 0 ? 'you are too weak to fight and have nothing to eat' : `you ran out of ${kit.style === 'ranged' ? 'arrows' : 'runes'}`);
        return false;
    }
    return session.going;
}

// ---- the hunt itself

/** How a trip ended. */
export type Ending =
    /** Out of food, out of arrows or out of space. */
    | 'supplies'
    /** Enough of them are dead, or it is time for something else. */
    | 'done'
    /** There is nothing left to fight for us here. */
    | 'crowded'
    /** We are not there anymore: dead, or taken away. */
    | 'gone';

export interface Tally {
    kills: number;
    /** What we are doing about it right now. */
    waiting: boolean;
}

export interface HuntOptions {
    /** Bury the bones. */
    buries: boolean;
    /** Use prayers, potions and everything else we have. */
    allOut?: boolean;
    /** Ticks without anything to fight before we give up on this place. */
    patience?: number;
}

/** Whether we can take another one, or have to go and get something first. A giant takes a team, so there we keep enough for the way home. */
function isFit(bot: Bot, { kit, odds: expected }: Hunt, allOut: boolean = false): boolean {
    const { player, pack } = bot;
    const max = player.baseLevels[PlayerStat.HITPOINTS];
    const reserve = allOut ? max * 0.5 + expected.worst : Math.min(max * 0.85, Math.max(expected.worst * 1.5, expected.pain * expected.time, max * 0.3));
    if (player.levels[PlayerStat.HITPOINTS] + rations(bot) < reserve) {
        return false;
    }
    if (kit.style === 'ranged' && ammoLeft(bot) < 3) {
        return false;
    }
    return !kit.spell || castsLeft(bot, kit.spell) >= 3 || !pack.wornAt(Slot.WEAPON);
}

/** The point at which we run for it, whatever is hitting us. */
const inPeril = (bot: Bot, hunt: Hunt): boolean => rations(bot) === 0 && bot.player.levels[PlayerStat.HITPOINTS] <= Math.max(hunt.odds.worst, bot.player.baseLevels[PlayerStat.HITPOINTS] * 0.15);

const aims: WeakMap<Bot, Aim> = new WeakMap();

/** Makes sure that we train what we want to train. */
function* assumeStance(bot: Bot, { kit }: Hunt, fresh: boolean): Flow<void> {
    if (kit.spell && !isAutocasting(bot, kit.spell)) {
        yield* autocast(bot, kit.spell);
        return;
    }
    const aim: Aim = kit.style === 'melee' ? weakestAim(bot) : kit.style === 'ranged' ? 'ranged' : 'magic';
    if (kit.style !== 'magic' && (fresh || aims.get(bot) !== aim)) {
        yield* bot.hands.free();
        chooseStyle(bot, aim);
        aims.set(bot, aim);
    }
}

/** Makes room in a full inventory: bones go in the ground, food goes where it belongs. */
function* makeRoom(bot: Bot, buries: boolean): Flow<void> {
    if (buries) {
        yield* buryBones(bot);
    }
    if (bot.pack.isFull && health(bot) < 0.9) {
        yield* eatUp(bot, 0.95);
    }
}

/** Prayers for a fight that needs them. */
function prayersFor(bot: Bot, hunt: Hunt, npc: Npc, allOut: boolean): Prayer[] {
    if (devotion(bot) === 0) {
        return [];
    }
    const type = NpcType.get(npc.type);
    const shield = protection(bot, type);
    if (allOut) {
        return [...(shield ? [shield] : []), ...(devotion(bot) > 15 ? battlePrayers(bot, hunt.kit.style) : [])];
    }
    // on an ordinary day, prayer is for when things go wrong
    return shield && isHard(bot, hunt) && health(bot) < 0.45 && rations(bot) < 20 ? [shield] : [];
}

/** Fights monsters at a spot until something runs out. Assumes that we are there. */
export function* hunting(bot: Bot, session: Session, { hunt, spot }: Expedition, tally: Tally, options: HuntOptions): Flow<Ending> {
    const { eyes, pack } = bot;
    const { quarry, kit } = hunt;
    const stand = standOf(spot);
    const caged = stand !== spot;
    const amount = session.order.amount ?? Infinity;
    const treats = new Set([...(quarry.keep ?? []), ...(options.buries ? BONES : []), ...(kit.style === 'ranged' ? ammoFor(kit.outfit.get(Slot.WEAPON)!) : [])]);
    /** Monsters that we could not get to, and since when. */
    const shunned: Map<Npc, number> = new Map();
    let quiet = World.currentTick;
    let fresh = true;

    while (true) {
        if (!session.going || tally.kills >= amount) {
            yield* stopPraying(bot);
            return 'done';
        }
        if (!eyes.at(stand, spot.radius + 14)) {
            return 'gone';
        }
        if (pack.isFull) {
            yield* makeRoom(bot, options.buries);
        }
        // food makes room when there is something to pick up
        if (!isFit(bot, hunt, options.allOut) || (pack.isFull && !caged && rations(bot) === 0)) {
            yield* stopPraying(bot);
            return 'supplies';
        }
        yield* assumeStance(bot, hunt, fresh);
        fresh = false;

        const free = (npc: Npc) => quarry.npcs.includes(npcDebugName(npc.type)) && World.currentTick - (shunned.get(npc) ?? -1000) > (caged ? 4 : 30) && (!caged || eyes.canSee(npc));
        const prey = findPrey(bot, free, spot.radius + 6, spot);
        if (!prey) {
            tally.waiting = true;
            if (World.currentTick - quiet > (options.patience ?? 80)) {
                yield* stopPraying(bot);
                return 'crowded';
            }
            yield* lookAround(bot, session, hunt, spot, caged);
            continue;
        }

        tally.waiting = false;
        if (options.allOut || isHard(bot, hunt)) {
            yield* boostUp(bot, kit.style, { dragonfire: breathesFire(NpcType.get(prey.type)) });
        }
        const before = pack.wealth;
        const begun = World.currentTick;
        const result = yield* fight(bot, prey, {
            unless: () => calledAway(session) || inPeril(bot, hunt) || (kit.style === 'ranged' && ammoLeft(bot) === 0) || (kit.spell && castsLeft(bot, kit.spell) === 0),
            prayers: prayersFor(bot, hunt, prey, options.allOut ?? false),
            keepPraying: options.allOut
        });
        if (bot.senses.lastXp >= begun) {
            quiet = World.currentTick;
        }
        if (result === 'won') {
            // where everybody can join in, it only counts when we did some of the work
            if (bot.senses.lastXp >= begun) {
                tally.kills++;
            }
            yield* reap(bot, prey, treats, options, before, caged);
        } else if (result !== 'stopped') {
            shunned.set(prey, World.currentTick);
            yield* rest(1);
        }
        // a moment to see what is next
        yield* rest(Math.floor(bot.random() * (1 + 3 * bot.attention.absorption)));
    }
}

const BONES = ['bones', 'big_bones', 'babydragon_bones', 'dragon_bones', 'wolf_bones', 'bat_bones'];

/** Takes what is worth taking after a kill, and makes a fuss about it when it is special. */
function* reap(bot: Bot, corpse: Npc, treats: ReadonlySet<string>, options: HuntOptions, wealth: number, caged: boolean): Flow<void> {
    const { pack, cortex, memory } = bot;
    if (caged) {
        return;
    }
    const had = new Map(pack.items().map(item => [item.id, pack.count(item.id)]));
    yield* loot(bot, { corpse, extra: treats, radius: bot.pack.wornAt(Slot.WEAPON) && ammoLeft(bot) < Infinity ? 9 : 6 });
    for (const { id } of pack.items()) {
        const gained = pack.count(id) - (had.get(id) ?? 0);
        const value = gained > 0 ? worth(id, gained) : 0;
        if (value >= Math.max(4000, wealth * 0.03)) {
            const text = `got ${gained > 1 ? `${gained} ` : ''}${objName(id).toLowerCase()} from a ${(NpcType.get(corpse.type).name ?? 'monster').toLowerCase()}`;
            cortex.journal.add(`you ${text}, worth about ${value} coins`);
            memory.record(text);
            cortex.ponder(`You just ${text}. That is a nice one.`, Urgency.BANTER, { delay: 1 });
        }
    }
    yield* fillQuiver(bot);
    if (options.buries && !isInCombat(bot)) {
        yield* buryBones(bot);
    }
}

/** Nothing to fight for the moment: wakes up what is asleep, or walks around to see whether there are more. */
function* lookAround(bot: Bot, session: Session, { quarry }: Hunt, spot: Spot, caged: boolean): Flow<void> {
    const { eyes, legs } = bot;
    const awake = () => calledAway(session) || findPrey(bot, quarry.npcs, spot.radius + 6, spot) !== null;
    const sleeper = quarry.asleep && eyes.npc(npc => quarry.asleep!.includes(npcDebugName(npc.type)) && distance(npc, spot) <= spot.radius + 6, 20);
    if (sleeper) {
        yield* legs.goTo({ x: sleeper.x, z: sleeper.z, level: sleeper.level }, { radius: 1, timeout: 30 });
        if ((yield* until(awake, 5)) === 'timeout') {
            // they have got used to us, and only forget after we have been away for a while
            const { x, z } = spot;
            const bank = nearestBank(bot, spot);
            if (bank) {
                yield* legs.goTo(bank, { timeout: 120, unless: () => calledAway(session) || distance(bot.player, { x, z }) > spot.radius + 30 });
                yield* legs.goTo(spot, { radius: 4, timeout: 150, unless: () => calledAway(session) });
            }
        }
        return;
    }
    if ((yield* until(awake, bot.between(4, 12))) === 'timeout' && !caged) {
        const reach = Math.max(2, spot.radius - 3);
        const corner = { x: spot.x + bot.between(-reach, reach), z: spot.z + bot.between(-reach, reach), level: spot.level };
        const target = legs.canReach(corner) ? corner : spot;
        yield* legs.goTo(target, { radius: 3, timeout: 40, unless: awake });
    }
}

/** "1 cow", "24 hill giants". */
export function describeKills(kills: number, { name }: Quarry): string {
    if (kills === 1) {
        return `1 ${name.replace(/men$/, 'man').replace(/s$/, '')}`;
    }
    return `${kills} ${/(?:s|men)$/.test(name) ? name : `${name}s`}`;
}
