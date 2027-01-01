import { Bank, BANKS } from '#/bots/atlas/banks.js';
import Crowd from '#/bots/atlas/Crowd.js';
import Shops from '#/bots/atlas/shops.js';
import { Spot } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { npcDebugName, objDebugName, objId, objName } from '#/bots/ids.js';
import { Order, Session } from '#/bots/life/Activity.js';
import { findTarget, placesFor } from '#/bots/life/targets.js';
import { canWear, Slot } from '#/bots/lore/equipment.js';
import { worth } from '#/bots/lore/prices.js';
import WorldNav from '#/bots/nav/WorldNav.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { closeBank, depositAll, Load, nearestBank, openBank, restock, withdraw } from '#/bots/skills/bank.js';
import { take } from '#/bots/skills/fight.js';
import { undress, wear } from '#/bots/skills/gear.js';
import { costOf, goBuy, priceAt, shopSelling } from '#/bots/skills/shop.js';
import { capacityOf, chooseSpot, SpotOptions } from '#/bots/skills/spots.js';
import ObjType from '#/cache/config/ObjType.js';
import Loc from '#/engine/entity/Loc.js';
import Npc from '#/engine/entity/Npc.js';
import World from '#/engine/World.js';

// ---- orders

/** What people say when they do not have anything in particular in mind. */
const VAGUE = /^(?:any|some|the|best|good|more|my)?\s*(?:kind of |type of )?(?:raw )?(?:fish|fishes|fishing|trees?|logs?|wood|ores?|rocks?|food|fires?|anything|whatever|stuff)$/i;

/**
 * What somebody asked for, out of everything there is to get. Undefined when it does not matter to them, null when
 * there is no such thing.
 */
export function wished<T>(order: Order, options: readonly T[], name: (option: T) => string): T | null | undefined {
    if (!order.target || VAGUE.test(order.target.trim())) {
        return undefined;
    }
    return findTarget(options, name, order.target);
}

/** Whether somebody has other plans for us, as opposed to us having done this for long enough. */
export function calledAway(session: Session): boolean {
    return !session.going && World.currentTick < session.until;
}

// ---- places

/** Things that turned out to be out of reach: across the water, behind a fence. By bot, by tile, until when. */
const duds: WeakMap<Bot, Map<string, number>> = new WeakMap();
const tileOf = (place: Place) => `${place.x},${place.z},${place.level}`;

/** Leaves something alone for a while, because we can not get to it. */
export function avoid(bot: Bot, place: Place, ticks: number = 500): void {
    const known = duds.get(bot) ?? new Map<string, number>();
    known.set(tileOf(place), World.currentTick + ticks);
    duds.set(bot, known);
}

export function isAvoided(bot: Bot, place: Place): boolean {
    return (duds.get(bot)?.get(tileOf(place)) ?? 0) > World.currentTick;
}

/** Whether we are at a spot, or close enough to see it. False after dying or being teleported away. */
export function isAtSpot(bot: Bot, spot: Spot): boolean {
    return bot.eyes.at(spot, spot.radius + 10);
}

/** How pleasant it is to stand somewhere for an hour, from 0 to 1: nobody likes to work between things that bite. */
function comfort(bot: Bot, spot: Spot): number {
    if (spot.wilderness > 0) {
        return 0;
    }
    let worst = 0;
    for (let x = spot.x - spot.radius; x <= spot.x + spot.radius; x += 8) {
        for (let z = spot.z - spot.radius; z <= spot.z + spot.radius; z += 8) {
            worst = Math.max(worst, WorldNav.dangerAt(x, z, spot.level));
        }
    }
    // monsters leave you alone when you are more than twice their level, and nobody is afraid of a rat
    const { combatLevel } = bot.player;
    return combatLevel > worst * 2 ? 1 : combatLevel > worst * 1.2 || worst <= 8 ? 0.4 : 0.08;
}

/** From 1 for around the corner to next to nothing for the other side of the world. Half at the given number of tiles. */
export function nearness(bot: Bot, place: Place, half: number): number {
    return 1 / (1 + (distance({ x: bot.player.x, z: bot.player.z % 6400 }, { x: place.x, z: place.z % 6400 }) / half) ** 2);
}

/** How much of the way to a place leads past monsters that would make short work of us, in stretches of 8 tiles. */
function perils(bot: Bot, place: Place): number {
    const { combatLevel } = bot.player;
    const legs = WorldNav.plan(bot.legs.here, place, { combatLevel, canUse: link => !link.when || link.when(bot), fearless: false }) ?? [];
    return legs
        .flatMap(leg => leg.nodes)
        .map(node => WorldNav.centre(node))
        .filter(({ x, z, level }) => WorldNav.dangerAt(x, z, level) > combatLevel * 1.5 + 10).length;
}

/**
 * Picks a place to work. When it is up to us that is somewhere quiet, that we can get to alive and, for beginners, not on
 * the other side of the world. Those who have been told where to go do as they are told, and do not mind company.
 */
export function chooseWorkplace(bot: Bot, order: Order, spots: readonly Spot[], options: SpotOptions = {}): Spot | null {
    const { capacity = capacityOf, weight = () => 1 } = options;
    if (order.place) {
        return chooseSpot(bot, placesFor(order, spots), { capacity: spot => capacity(spot) * 3, weight });
    }
    const isBeginner = bot.player.combatLevel < 40;
    const outOfBounds: Set<Spot> = new Set();
    for (let attempt = 0; attempt < 4; attempt++) {
        const spot = chooseSpot(bot, spots, { capacity, weight: spot => (outOfBounds.has(spot) ? 0 : weight(spot) * comfort(bot, spot) * (isBeginner ? nearness(bot, spot, 150) : 1)) });
        if (!spot || perils(bot, spot) < 5) {
            return spot;
        }
        outOfBounds.add(spot);
    }
    Crowd.leave(bot.player.username);
    return null;
}

/** Goes somewhere for an activity, and stops halfway when somebody has other plans for us. */
export function* travel(bot: Bot, session: Session, place: Place, radius: number = 0): Flow<boolean> {
    return yield* bot.legs.goTo(place, { radius, unless: () => calledAway(session) });
}

// ---- trees and rocks

/** The nearest of these that belongs to a spot and that we can get to. Null when they are all gone for the moment. */
export function findAtSpot(bot: Bot, types: ReadonlySet<number>, spot: Spot): Loc | null {
    const { eyes } = bot;
    return eyes.locs(loc => types.has(loc.type) && !isAvoided(bot, loc), spot.radius + 4, spot).reduce<Loc | null>((best, loc) => (!best || eyes.distanceTo(loc) < eyes.distanceTo(best) ? loc : best), null);
}

/** Clicks on a tree or rock and waits until it is gone, we have what we need, or something else happens. */
export function* harvest(bot: Bot, loc: Loc, option: string, enough: () => unknown, timeout: number = 150): Flow<void> {
    const { hands, eyes, player } = bot;
    const { type } = loc;
    yield* hands.free();
    if (!hands.useLoc(loc, option)) {
        yield* rest(1);
        return;
    }
    const wake = yield* until(() => !eyes.stillThere(loc, type) || player.target !== loc || enough(), timeout);
    if (!eyes.stillThere(loc, type)) {
        yield* letGo(bot, loc);
    } else if (wake === 'ready' && !enough() && !eyes.besideLoc(loc)) {
        // "I can't reach that!"
        avoid(bot, loc);
    }
}

/** Trees turn into ents and rocks fill up with gas. The arms keep swinging until the tool breaks, unless we stop them. */
function* letGo(bot: Bot, loc: Loc): Flow<void> {
    const { player } = bot;
    const swinging = () => player.target === loc || (player.target instanceof Npc && npcDebugName(player.target.type).startsWith('macro_ent'));
    yield* rest(1);
    if (swinging()) {
        yield* rest(bot.between(1, 5));
        if (swinging()) {
            bot.hands.stop();
        }
    }
}

// ---- tools and supplies

/** The best of these tools that we own, anywhere. Best first. */
export function bestOwned(bot: Bot, tools: readonly string[]): string | null {
    return tools.find(tool => bot.pack.owned(tool) > 0) ?? null;
}

/** Whether some shop has this many of an item and we could pay for them. Does not look at how to get there, so it is cheap. */
export function canBuy(bot: Bot, item: string, amount: number = 1): boolean {
    const id = objId(item);
    const { wealth } = bot.pack;
    return Shops.selling(id).some(shop => Shops.isOpenTo(bot, shop) && (Shops.stock(bot, shop)?.getItemCount(id) ?? 0) >= amount && priceAt(bot, shop, id) * amount * 1.3 <= wealth);
}

/** Whether we have one of these tools, or could go and buy one. */
export function canGetTool(bot: Bot, tools: readonly string[]): boolean {
    return bestOwned(bot, tools) !== null || tools.some(tool => canBuy(bot, tool));
}

/** The best tool that does not cost more than a third of what we have, or the cheapest when we just need anything. */
function affordable(bot: Bot, tools: readonly string[]): string | null {
    const { wealth } = bot.pack;
    for (const tool of tools) {
        const shop = canBuy(bot, tool) ? shopSelling(bot, tool) : null;
        const price = shop ? priceAt(bot, shop, tool) : Infinity;
        if (price <= wealth && (price <= wealth / 3 || price < 100)) {
            return tool;
        }
    }
    return null;
}

/**
 * Makes sure we carry (or wear) the best of these tools that we own, and buys one when we have none. Returns its name,
 * or null after telling the session why it did not work out.
 */
export function* getTool(bot: Bot, session: Session, tools: readonly string[]): Flow<string | null> {
    const { pack } = bot;
    const giveUp = (reason: string) => {
        if (session.going) {
            session.fail(reason);
        }
        return null;
    };
    const best = bestOwned(bot, tools);
    if (best && (pack.has(best) || pack.wears(best))) {
        return best;
    }
    if (best) {
        if (yield* collect(bot, session, best, 1)) {
            return best;
        }
        // the one we carry will do
        return tools.find(tool => pack.has(tool) || pack.wears(tool)) ?? giveUp('you could not get to a bank');
    }

    for (let attempt = 0; attempt < 2 && session.going; attempt++) {
        const wish = affordable(bot, tools);
        const shop = wish && shopSelling(bot, wish);
        if (!wish || !shop) {
            return giveUp(`you have no ${objName(objId(tools[tools.length - 1])).toLowerCase()} and not enough coins to buy one`);
        }
        const price = Math.ceil(priceAt(bot, shop, wish) * 1.2 + 10);
        if (pack.coins < price && !(yield* collect(bot, session, 'coins', price - pack.coins))) {
            return giveUp('you could not get to your money');
        }
        // somebody else may have bought the last one before we get there
        if ((yield* travel(bot, session, shop, 3)) && (yield* goBuy(bot, wish, 1)) > 0) {
            return wish;
        }
    }
    return giveUp('the shops have sold out of what you need');
}

/** Gets something out of the bank. Returns whether we have it now. */
function* collect(bot: Bot, session: Session, item: string, amount: number): Flow<boolean> {
    const bank = nearestBank(bot);
    if (!bank || !(yield* travel(bot, session, bank, 3)) || !(yield* openBank(bot, bank))) {
        return false;
    }
    if (bot.pack.isFull) {
        yield* depositAll(bot);
    }
    const got = yield* withdraw(bot, item, amount);
    yield* closeBank(bot);
    return got > 0;
}

/** Holds a tool in our hands when they are free and strong enough, which saves a slot and looks the part. */
export function* wield(bot: Bot, tool: string): Flow<void> {
    if (bot.pack.has(tool) && !bot.pack.wornAt(Slot.WEAPON) && canWear(bot.player, ObjType.get(objId(tool)))) {
        yield* wear(bot, tool);
    }
}

/** What is left of an axe or pickaxe whose head flew off, and what that head is called. */
const HANDLES: Record<string, RegExp> = {
    macro_hatchethandle: /^macro_\w+_hatchethead$/,
    macro_pickaxehandle: /^macro_\w+_pickaxehead$/
};

/**
 * Finds back a tool that we just had: the head of an axe that came loose, or a harpoon that a big fish ran off with.
 * It lands a few steps away. Returns whether we have the tool again.
 */
export function* regainTool(bot: Bot, tool: string): Flow<boolean> {
    const { pack, eyes, hands } = bot;
    const holding = () => pack.has(tool) || pack.wears(tool);
    const handle = Object.keys(HANDLES).find(name => pack.has(name) || pack.wears(name));
    const lost = handle ? HANDLES[handle] : new RegExp(`^${tool}$`);

    for (let attempt = 0; attempt < 3 && !holding(); attempt++) {
        yield* hands.free();
        const part = pack.find(type => lost.test(type.debugname ?? ''));
        const obj = eyes.obj(candidate => lost.test(objDebugName(candidate.type)), 10);
        if (part === -1 && !obj) {
            // it is still up in the air
            yield* rest(2);
            continue;
        }
        if (part === -1 && !(yield* take(bot, obj!))) {
            continue;
        }
        if (handle && pack.wears(handle)) {
            yield* undress(bot, Slot.WEAPON);
        }
        if (handle && pack.has(handle)) {
            yield* rest(1);
            hands.combine(
                pack.find(type => lost.test(type.debugname ?? '')),
                pack.slot(handle)
            );
            yield* until(holding, 3);
        }
    }
    return holding();
}

/** Something to bring along: a tool, bait, coins for the boat. */
export interface Supply {
    item: string;
    amount: number;
    /** Making do with this many is fine too. */
    least?: number;
}

/** Whether we could lay our hands on all of these. Cheap enough to ask often. */
export function canSupply(bot: Bot, wanted: readonly Supply[]): boolean {
    return wanted.every(({ item, amount, least = amount }) => bot.pack.owned(item) >= least || (item !== 'coins' && canBuy(bot, item, least)));
}

/**
 * Makes sure that we carry all of this: from the bank, or else from a shop. Returns false after telling the session what
 * could not be had, or when we were called away.
 */
export function* getSupplies(bot: Bot, session: Session, wanted: readonly Supply[]): Flow<boolean> {
    const { pack } = bot;
    const plural = (item: string) => objName(objId(item)).toLowerCase();
    const isMissing = ({ item, amount, least = amount }: Supply) => pack.count(item) < least;
    if (!wanted.some(isMissing)) {
        return true;
    }

    const purse = wanted.find(supply => supply.item === 'coins')?.amount ?? 0;
    let budget = 0;
    const shopping: { item: string; amount: number }[] = [];
    for (const { item, amount, least = amount } of wanted) {
        const have = pack.owned(item);
        if (have >= least) {
            continue;
        }
        if (item === 'coins') {
            session.fail(`you need ${least} coins for that and have ${have}`);
            return false;
        }
        const shop = shopSelling(bot, item);
        if (!shop) {
            session.fail(`you have no ${plural(item)} and no shop has any at the moment`);
            return false;
        }
        // nobody spends half of what they own on bait, but we do need some
        const room = pack.wealth - purse - budget;
        let buy = amount - have;
        while (buy > least - have && costOf(bot, shop, item, buy) > room / 3) {
            buy = Math.max(least - have, Math.floor(buy * 0.7));
        }
        const price = Math.ceil(costOf(bot, shop, item, buy) * 1.1);
        if (price > room) {
            session.fail(`you have no ${plural(item)} and not enough coins to buy ${least > 1 ? 'some' : 'one'}`);
            return false;
        }
        shopping.push({ item, amount: buy });
        budget += price;
    }

    const short = wanted.filter(isMissing);
    if (short.some(({ item }) => pack.banked(item) > 0) || pack.coins < budget + Math.min(purse, 1) || pack.free < short.length + 1) {
        const loads: Load[] = wanted.filter(({ item }) => item !== 'coins').map(({ item, amount }) => ({ item, amount, optional: true }));
        if (budget + purse > 0) {
            loads.push({ item: 'coins', amount: budget + purse, optional: true });
        }
        if (!(yield* bankTrip(bot, session, loads))) {
            if (session.going) {
                session.fail('you could not get to a bank');
            }
            return false;
        }
    }

    for (const { item, amount } of shopping) {
        const shop = shopSelling(bot, item);
        if (!shop || !(yield* travel(bot, session, shop, 3))) {
            break;
        }
        yield* goBuy(bot, item, amount);
    }
    const missing = wanted.find(isMissing);
    if (missing && session.going) {
        session.fail(`you could not get hold of ${plural(missing.item)}`);
    }
    return !missing;
}

// ---- what to do with a full inventory

/** The bank that goes with a spot. */
export function bankOf(bot: Bot, spot: Spot): Bank | null {
    return BANKS.find(bank => bank.id === spot.bank) ?? nearestBank(bot, spot);
}

/** Banks everything except the tools. Returns whether that worked out. */
export function* bankLoot(bot: Bot, keep: readonly string[], bank?: Bank | null): Flow<boolean> {
    if (!(yield* openBank(bot, bank ?? nearestBank(bot)))) {
        return false;
    }
    yield* rest(bot.between(1, 2));
    const tools = new Set(keep.map(name => ObjType.getId(name)));
    yield* depositAll(bot, id => tools.has(id));
    yield* closeBank(bot);
    return true;
}

/** Walks to a bank, puts away everything that is not part of the loads and tops those up. Can be called away on the road. */
export function* bankTrip(bot: Bot, session: Session, loads: Load[], bank: Bank | null = nearestBank(bot)): Flow<boolean> {
    return bank !== null && (yield* travel(bot, session, bank, 3)) && (yield* restock(bot, loads, bank));
}

/** Whether to bring what we gather at a spot to the bank, or to drop it and carry on: a matter of money, distance and temper. */
export function isWorthBanking(bot: Bot, spot: Spot, item: string): boolean {
    const { greedy, patience } = bot.persona;
    const profit = (worth(objId(item)) * 27) / (spot.bankDistance || 300);
    return bot.chance(0.1 + greedy * 0.5 + (patience - 0.5) * 0.3 + profit / 40);
}

/** Drops everything of these kinds, the way people do who are in it for the experience. */
export function* dropAll(bot: Bot, match: (type: ObjType) => unknown): Flow<void> {
    for (let guard = 0; guard < 60; guard++) {
        const item = bot.pack.items(match)[0];
        if (!item) {
            return;
        }
        bot.hands.useItem(item.slot, 'drop');
        yield* rest(1);
    }
}
