import Shops, { Shop } from '#/bots/atlas/shops.js';
import type Bot from '#/bots/Bot.js';
import { distance } from '#/bots/body/Eyes.js';
import { placeName } from '#/bots/cortex/situation.js';
import { npcName, objId } from '#/bots/ids.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import { foods } from '#/bots/Lore.js';
import { Slot } from '#/bots/lore/equipment.js';
import Lexicon, { Goods } from '#/bots/lore/lexicon.js';
import { roundPrice, streetPrice, worth } from '#/bots/lore/prices.js';
import { TOWNS } from '#/bots/nav/places.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { answerRequest, carriedOf, carries, enough, fetchGoods, ownedOf } from '#/bots/skills/deals.js';
import { bestOutfit } from '#/bots/skills/gear.js';
import { priceAt } from '#/bots/skills/shop.js';
import { plainOf, trade, tradeRequests } from '#/bots/skills/trade.js';
import ObjType from '#/cache/config/ObjType.js';
import World from '#/engine/World.js';

/** Something that is for sale or wanted, and what it costs. */
export interface Ware {
    id: number;
    count: number;
    /** For one, in coins. */
    price: number;
}

/** The line a trader keeps repeating. */
export interface Advert {
    text: string;
    colour?: string;
    effect?: string;
}

/** Another trader who has come to do business. What both sides bring is settled before the window opens. */
interface Visit {
    who: Bot;
    brings: Goods[];
    takes: Goods[];
}

/** Somebody who stands around with goods to sell, or money to buy. */
export interface Stall {
    owner: Bot;
    place: string;
    side: 'selling' | 'buying';
    wares: Ware[];
    advert: Advert | null;
    visit: Visit | null;
}

/**
 * Who is trading what. Everybody at a trading place hears what everybody else shouts; this is what that amounts to for
 * those who do not need the words. The trades themselves are real.
 */
const stalls: Set<Stall> = new Set();

export function openStall(owner: Bot, place: string, side: Stall['side'], wares: Ware[]): Stall {
    const stall: Stall = { owner, place, side, wares, advert: null, visit: null };
    stalls.add(stall);
    return stall;
}

export function closeStall(stall: Stall): void {
    stalls.delete(stall);
}

export const stallOf = (owner: Bot): Stall | null => [...stalls].find(stall => stall.owner === owner) ?? null;

export const stallsAt = (place: string): number => [...stalls].filter(stall => stall.place === place).length;

/** Whether we have nothing to think about when this player wants to trade: we expected them, or they are easy to deal with. */
export function handlesRequest(bot: Bot, from: string, canThink: boolean): boolean {
    const visitor = stallOf(bot)?.visit?.who.player;
    const host = [...stalls].find(stall => stall.visit?.who === bot)?.owner.player;
    return [visitor, host].some(player => player?.displayName === from || player?.username === from) || answerRequest(bot, from, canThink, stallOf(bot) !== null);
}

// ---- prices

/** What something goes for between players, given that nobody pays much more than what the nearest shop asks. */
export function goingPrice(bot: Bot, id: number): [low: number, high: number] {
    const [low, high] = streetPrice(id);
    const plain = plainOf(id);
    let cap = Infinity;
    for (const shop of Shops.selling(plain)) {
        // a handful in some shop at the end of the world does not matter to anybody
        if (Shops.isOpenTo(bot, shop) && (Shops.stock(bot, shop)?.getItemCount(plain) ?? 0) > 0 && WELL_KNOWN(shop.x, shop.z)) {
            cap = Math.min(cap, Math.ceil(priceAt(bot, shop, plain) * 1.25));
        }
    }
    return high <= cap ? [low, high] : [Math.max(1, Math.min(low, Math.floor(cap * 0.8))), cap];
}

/** Between Ardougne and Morytania, above ground and north of the desert: where people actually go shopping. */
const WELL_KNOWN = (x: number, z: number) => x >= 2560 && x < 3400 && z >= 3100 && z < 3530;

/** A price that people would put in an advert. */
export function fairPrice(bot: Bot, id: number): number {
    const [low, high] = goingPrice(bot, id);
    return Math.min(high, Math.max(low, roundPrice((low + high) / 2)));
}

/** "Horvik's shop in Varrock": how you would tell somebody where to go. */
export function shopName(shop: Shop): string {
    const keeper = npcName(shop.keepers[0]);
    const town = Object.entries(TOWNS).find(([, { hangouts }]) => hangouts.some(hangout => distance(hangout, shop) <= 60));
    const where = town ? `in ${town[0].replace(/\b[a-z]/g, letter => letter.toUpperCase())}` : `at ${placeName(shop).replace(/^near /, '')}`;
    return /^(shop|fairy)/i.test(keeper) ? `the ${shop.general ? 'general store' : 'shop'} ${where}` : `${keeper}'s shop ${where}`;
}

// ---- what to trade

/** Materials that people buy to train with, from which level to which, and how many at a time. */
const MATERIALS: [item: string, stat: number, from: number, to: number, amount: number][] = [
    ['iron_ore', PlayerStat.SMITHING, 15, 45, 200],
    ['coal', PlayerStat.SMITHING, 30, 99, 300],
    ['steel_bar', PlayerStat.SMITHING, 35, 68, 100],
    ['mithril_ore', PlayerStat.SMITHING, 55, 99, 50],
    ['raw_lobster', PlayerStat.COOKING, 45, 80, 200],
    ['raw_swordfish', PlayerStat.COOKING, 60, 90, 200],
    ['cow_hide', PlayerStat.CRAFTING, 1, 45, 100],
    ['dragonhide_green', PlayerStat.CRAFTING, 60, 80, 50],
    ['bow_string', PlayerStat.FLETCHING, 40, 99, 200],
    ['yew_logs', PlayerStat.FLETCHING, 70, 99, 200],
    ['big_bones', PlayerStat.PRAYER, 20, 60, 100],
    ['willow_logs', PlayerStat.FIREMAKING, 30, 50, 200],
    ['blankrune', PlayerStat.RUNECRAFT, 5, 99, 500],
    ['naturerune', PlayerStat.MAGIC, 55, 99, 200],
    ['lawrune', PlayerStat.MAGIC, 45, 99, 100],
    ['unidentified_guam', PlayerStat.HERBLORE, 5, 50, 30]
];

/** The materials that somebody trains with at the moment, and how many they like to have. */
const materialsFor = ({ player }: Bot) => MATERIALS.filter(([, stat, from, to]) => player.baseLevels[stat] >= from && player.baseLevels[stat] <= to);

/** How much of something we keep for ourselves. */
function reserveOf(bot: Bot, type: ObjType): number {
    if (foods.has(type.id)) {
        // fighters eat a lot
        return bot.player.combatLevel >= 40 ? 150 : 40;
    }
    if (type.debugname === 'feather') {
        return 500;
    }
    const material = materialsFor(bot).find(([item]) => item === type.debugname);
    if (material) {
        return material[4];
    }
    if (type.debugname?.endsWith('rune') || type.wearpos === Slot.QUIVER) {
        return 200;
    }
    return /_(axe|pickaxe)$|^(tinderbox|hammer|chisel|knife|needle|spade|rope|shears|net|big_net|harpoon|fishing_rod|fly_fishing_rod|lobster_pot)$/.test(type.debugname ?? '') ? 1 : 0;
}

/** Things that people hold on to until somebody makes them an offer they can not refuse. */
const PRECIOUS = 1000000;

const surpluses: WeakMap<Bot, { at: number; wares: Ware[] }> = new WeakMap();

/** What we own and could do without, most valuable first. Not worked out again for a minute, so ask as often as you like. */
export function surplusOf(bot: Bot): Ware[] {
    const known = surpluses.get(bot);
    if (known && World.currentTick - known.at < 100) {
        return known.wares;
    }
    const { pack } = bot;
    const needed = new Set<number>(pack.worn.items.filter(item => item !== null).map(item => item.id));
    for (const style of ['melee', 'ranged', 'magic'] as const) {
        for (const type of bestOutfit(bot, style).values()) {
            needed.add(type.id);
        }
    }
    const owned: Map<number, number> = new Map();
    for (const item of [...pack.bank.items, ...pack.inventory.items]) {
        if (item) {
            owned.set(plainOf(item.id), (owned.get(plainOf(item.id)) ?? 0) + item.count);
        }
    }
    const wares: Ware[] = [];
    for (const [id, count] of owned) {
        const type = ObjType.get(id);
        const spare = count - Math.max(reserveOf(bot, type), needed.has(id) && type.wearpos !== Slot.QUIVER ? 1 : 0);
        if (type.tradeable && type.debugname !== 'coins' && spare > 0 && worth(id) < PRECIOUS) {
            wares.push({ id, count: spare, price: worth(id) });
        }
    }
    wares.sort((a, b) => b.price * b.count - a.price * a.count);
    surpluses.set(bot, { at: World.currentTick, wares });
    return wares;
}

/** Forgets what we thought we could do without, because it has changed. */
export const recount = (bot: Bot) => surpluses.delete(bot);

/** Things we could use and pay for without spending more than a part of our money. */
export function needsOf(bot: Bot): Ware[] {
    const { player } = bot;
    const budget = bot.pack.wealth * 0.35;
    const needs: Ware[] = [];
    const consider = (item: string, amount: number) => {
        const id = objId(item);
        const price = worth(id);
        const count = Math.min(amount, Math.floor(budget / price / 10) * 10);
        if (ownedOf(bot, id) < Math.min(amount, count) / 2 && count >= Math.min(10, amount) && count * price >= 1000) {
            needs.push({ id, count, price });
        }
    };
    for (const [item, , , , amount] of materialsFor(bot)) {
        consider(item, amount);
    }
    if (player.combatLevel >= 40) {
        consider(player.combatLevel >= 70 ? 'swordfish' : 'lobster', 100);
    }
    return needs;
}

// ---- doing business

const money = (count: number): Goods => ({ id: objId('coins'), count, noted: false });

/** Everything that traders within walking distance have for sale. */
export function forSale(bot: Bot, maxDistance: number = 400): { stall: Stall; ware: Ware }[] {
    return [...stalls]
        .filter(({ owner, side }) => side === 'selling' && owner !== bot && owner.player.slot !== -1 && distance(bot.player, owner.player) <= maxDistance)
        .flatMap(stall => stall.wares.filter(({ count }) => count > 0).map(ware => ({ stall, ware })));
}

/** The nearest trader who sells or buys something for a price we like. */
export function findStall(bot: Bot, side: Stall['side'], id: number, limit: number, maxDistance: number = 400): { stall: Stall; ware: Ware } | null {
    let best: { stall: Stall; ware: Ware } | null = null;
    let bestDistance = maxDistance;
    for (const stall of stalls) {
        const ware = stall.wares.find(ware => ware.id === id && ware.count > 0 && (side === 'selling' ? ware.price <= limit : ware.price >= limit));
        const away = distance(bot.player, stall.owner.player);
        if (ware && stall.side === side && stall.owner !== bot && stall.owner.player.slot !== -1 && away < bestDistance) {
            best = { stall, ware };
            bestDistance = away;
        }
    }
    return best;
}

/** Walks up to a trader and buys or sells up to this many of something. Returns how many changed hands. */
export function* visit(bot: Bot, stall: Stall, ware: Ware, count: number): Flow<number> {
    const selling = stall.side === 'selling';
    const { owner } = stall;
    const settle = (): { amount: number; brings: Goods[]; takes: Goods[] } => {
        const means = selling ? Math.floor(bot.pack.wealth / ware.price) : Infinity;
        const amount = Math.max(0, Math.min(count, ware.count, means));
        const goods: Goods[] = [{ id: ware.id, count: amount, noted: amount > 5 }];
        const coins = [money(amount * ware.price)];
        return selling ? { amount, brings: coins, takes: goods } : { amount, brings: goods, takes: coins };
    };

    let terms = settle();
    if (terms.amount === 0 || (!carries(bot, terms.brings) && !(yield* fetchGoods(bot, terms.brings)))) {
        return 0;
    }
    if (!(yield* bot.legs.goTo({ x: owner.player.x, z: owner.player.z, level: owner.player.level }, { radius: 2 }))) {
        return 0;
    }
    // wait for our turn
    yield* until(() => !stall.visit || !stalls.has(stall), 80);
    terms = settle();
    if (stall.visit || !stalls.has(stall) || terms.amount === 0 || !carries(bot, terms.brings) || !bot.eyes.sees(owner.player)) {
        return 0;
    }
    stall.visit = { who: bot, brings: terms.brings, takes: terms.takes };
    try {
        yield* rest(bot.between(1, 4));
        const { brings, takes } = terms;
        const result = yield* trade(bot, owner.player, { give: brings.map(({ id, count }) => ({ item: id, count })), fair: theirs => enough(theirs, takes), patience: 60 });
        recount(bot);
        return result === 'done' ? terms.amount : 0;
    } finally {
        if (stall.visit?.who === bot) {
            stall.visit = null;
        }
    }
}

/** Helps the trader who came to us. Returns whether we did business. */
export function* serve(stall: Stall): Flow<boolean> {
    const { owner, visit } = stall;
    if (!visit) {
        return false;
    }
    const { who, brings, takes } = visit;
    // look up when they ask
    yield* until(() => stall.visit !== visit || tradeRequests(owner).includes(who.player), 25);
    if (stall.visit !== visit) {
        return false;
    }
    yield* rest(owner.between(1, 3));
    const result = yield* trade(owner, who.player, { give: takes.map(({ id, count }) => ({ item: id, count })), fair: theirs => enough(theirs, brings), patience: 50 });
    recount(owner);
    if (result === 'done') {
        owner.cortex.journal.add(`${who.name} came to trade: you gave ${Lexicon.writeGoods(takes)} and got ${Lexicon.writeGoods(brings)}`);
    }
    return result === 'done';
}

/** How many of a ware we have left to sell, or can still pay for. */
export function stockOf(bot: Bot, side: Stall['side'], ware: Ware): number {
    return side === 'selling' ? carriedOf(bot, ware.id) : Math.floor(bot.pack.coins / ware.price);
}
