import Shops, { Shop } from '#/bots/atlas/shops.js';
import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { objId } from '#/bots/ids.js';
import { Activity, Session } from '#/bots/life/Activity.js';
import { foods } from '#/bots/Lore.js';
import { ammoFor, canWear, CombatStyle, isTwoHanded, rate, Slot, weaponStyle } from '#/bots/lore/equipment.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { isSoughtAfter, writePrice } from '#/bots/lore/prices.js';
import { castsLeft, COMBAT_SPELLS, runesFor } from '#/bots/lore/spells.js';
import { Flow, rest } from '#/bots/nervous/Flow.js';
import { closeBank, deposit, nearestBank, openBank, withdraw } from '#/bots/skills/bank.js';
import { carriedOf, fetchGoods, makeRoom, ownedOf } from '#/bots/skills/deals.js';
import { putAwaySpares, wear } from '#/bots/skills/gear.js';
import { calledAway, travel } from '#/bots/skills/gather.js';
import { forSale, goingPrice, recount, shopName, Stall, surplusOf, visit, Ware } from '#/bots/skills/market.js';
import { buy, closeShop, costOf, openShop, priceAt, sell, takingsOf } from '#/bots/skills/shop.js';
import { noteOf, plainOf } from '#/bots/skills/trade.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

/** Something we would like to have, and who sells it. */
interface Wish {
    id: number;
    amount: number;
    /** For all of them together. */
    price: number;
    from: { shop: Shop } | { stall: Stall; ware: Ware };
    /** How much better off we would be. */
    gain: number;
}

/** Axes and pickaxes, with the level it takes to work with them. */
const METALS: [metal: string, level: number][] = [
    ['rune', 41],
    ['adamant', 31],
    ['mithril', 21],
    ['steel', 6],
    ['iron', 1],
    ['bronze', 1]
];

/** Further than this is a journey instead of an errand. */
const WALK = 450;

const placeOf = ({ from }: Wish): Place => ('shop' in from ? from.shop : from.stall.owner.player);

const sellerOf = ({ from }: Wish): string => ('shop' in from ? shopName(from.shop) : from.stall.owner.name);

const roads: WeakMap<Bot, Map<string, { open: boolean; until: number }>> = new WeakMap();

/** Whether there is a way to a shop. Remembered for half an hour, because working it out is expensive and doors stay where they are. */
function canReach(bot: Bot, place: Place): boolean {
    const known = roads.get(bot) ?? new Map<string, { open: boolean; until: number }>();
    roads.set(bot, known);
    const key = `${place.x},${place.z},${place.level}`;
    const answer = known.get(key);
    if (answer && World.currentTick < answer.until) {
        return answer.open;
    }
    const open = bot.legs.canReach(place);
    known.set(key, { open, until: World.currentTick + bot.between(2500, 3500) });
    return open;
}

// ---- what to buy

/** What somebody fights with most of the time. */
function favouriteStyle(bot: Bot): CombatStyle {
    const { baseLevels } = bot.player;
    const melee = (baseLevels[PlayerStat.ATTACK] + baseLevels[PlayerStat.STRENGTH]) / 2;
    const [ranged, magic] = [baseLevels[PlayerStat.RANGED], baseLevels[PlayerStat.MAGIC]];
    return ranged > melee && ranged >= magic ? 'ranged' : magic >= 10 && magic > melee * 1.3 ? 'magic' : 'melee';
}

/** The best thing we own for every place on our body, by how good it is. */
function standard(bot: Bot, style: CombatStyle): Map<number, number> {
    const best: Map<number, number> = new Map();
    for (const inventory of [bot.pack.worn, bot.pack.inventory, bot.pack.bank]) {
        for (const item of inventory.items) {
            const type = item && ObjType.get(item.id);
            if (type && type.wearpos !== -1 && canWear(bot.player, type)) {
                best.set(type.wearpos, Math.max(best.get(type.wearpos) ?? 0, rate(type, style)));
            }
        }
    }
    return best;
}

/** Armour and weapons that are better than what we have, one for every place on our body. */
function outfitWishes(bot: Bot, shops: Shop[], budget: number): Wish[] {
    const { player } = bot;
    const style = favouriteStyle(bot);
    const owned = standard(bot, style);
    const best: Map<number, Wish> = new Map();
    const consider = (id: number, price: number, from: Wish['from']) => {
        const type = ObjType.get(id);
        const slot = type.wearpos;
        if (slot === -1 || slot === Slot.QUIVER || price > budget || isTwoHanded(type) || (type.debugname?.includes('skirt') && player.gender === 0) || !canWear(player, type)) {
            return;
        }
        // half a point of armour is not worth the walk
        const better = rate(type, style) - (owned.get(slot) ?? 0);
        const gain = better * (1 - (0.4 * price) / budget) * (slot === Slot.WEAPON ? 2 : 1);
        if (better >= 3 && gain > (best.get(slot)?.gain ?? 0)) {
            best.set(slot, { id, amount: 1, price, from, gain });
        }
    };
    for (const shop of shops) {
        for (const item of Shops.stock(bot, shop)?.items ?? []) {
            if (item && item.count > 0 && Shops.selling(item.id).includes(shop)) {
                consider(item.id, priceAt(bot, shop, item.id), { shop });
            }
        }
    }
    for (const { stall, ware } of forSale(bot)) {
        consider(ware.id, ware.price, { stall, ware });
    }
    return [...best.values()];
}

/** Where to get a number of something for the least trouble, or null. */
function sourceOf(bot: Bot, id: number, amount: number, near?: Place): Wish | null {
    const from = near ?? bot.player;
    const options: { wish: Wish; away: number }[] = [];
    for (const shop of Shops.selling(id)) {
        const stock = Shops.stock(bot, shop)?.getItemCount(id) ?? 0;
        if (Shops.isOpenTo(bot, shop) && stock > 0) {
            const count = Math.min(amount, stock);
            options.push({ wish: { id, amount: count, price: costOf(bot, shop, id, count), from: { shop }, gain: 0 }, away: distance(from, shop) });
        }
    }
    for (const { stall, ware } of forSale(bot)) {
        if (ware.id === id && ware.price <= goingPrice(bot, id)[1]) {
            const count = Math.min(amount, ware.count);
            options.push({ wish: { id, amount: count, price: count * ware.price, from: { stall, ware }, gain: 0 }, away: distance(from, stall.owner.player) });
        }
    }
    // a shop that is almost empty is not worth it when the next one has plenty
    const score = ({ wish, away }: (typeof options)[number]) => (away + 60) / Math.min(1, wish.amount / Math.min(amount, 50));
    return (
        options
            .filter(({ away }) => !near || away <= 100)
            .sort((a, b) => score(a) - score(b))
            .slice(0, 4)
            .find(({ wish }) => canReach(bot, placeOf(wish)))?.wish ?? null
    );
}

/** Axes and pickaxes that are better than what we have, for those who use them. */
function toolWishes(bot: Bot, budget: number): Wish[] {
    const wishes: Wish[] = [];
    for (const [tool, stat] of [
        ['axe', PlayerStat.WOODCUTTING],
        ['pickaxe', PlayerStat.MINING]
    ] as const) {
        const level = bot.player.baseLevels[stat];
        const usable = METALS.filter(([, needed]) => needed <= level).map(([metal]) => `${metal}_${tool}`);
        const have = usable.findIndex(name => bot.pack.owned(name) > 0);
        const better = usable.slice(0, have === -1 ? usable.length : have);
        if (level < 10) {
            continue;
        }
        for (const [index, name] of better.entries()) {
            const wish = ObjType.get(objId(name)).cost <= budget * 0.6 ? sourceOf(bot, objId(name), 1) : null;
            if (wish) {
                wishes.push({ ...wish, gain: 8 + 5 * ((have === -1 ? usable.length : have) - index) });
                break;
            }
        }
    }
    return wishes;
}

/** Arrows, runes and food that are running out. */
function supplyWishes(bot: Bot, budget: number): Wish[] {
    const { pack, player } = bot;
    const wishes: Wish[] = [];
    const need = (id: number, amount: number, gain: number) => {
        const affordable = Math.min(amount, Math.floor((budget * 0.4) / Math.max(1, goingPrice(bot, id)[0])));
        const wish = affordable >= amount / 4 ? sourceOf(bot, id, affordable) : null;
        if (wish && wish.price <= budget * 0.6) {
            wishes.push({ ...wish, gain });
        }
    };

    const style = favouriteStyle(bot);
    const bow = [...pack.worn.items, ...pack.inventory.items, ...pack.bank.items].map(item => item && ObjType.get(item.id)).find(type => type && weaponStyle(type) === 'ranged' && ammoFor(type).length > 0 && canWear(player, type));
    if (bow && style === 'ranged') {
        const ammo = ammoFor(bow);
        if (ammo.reduce((total, name) => total + pack.owned(name), 0) < 100) {
            const best = ammo.find(name => Shops.selling(objId(name)).length > 0 && ObjType.get(objId(name)).cost * 200 <= budget * 0.4) ?? ammo[ammo.length - 1];
            need(objId(best), 200, 18);
        }
    }
    if (style === 'magic') {
        const spells = COMBAT_SPELLS.filter(spell => spell.level <= player.baseLevels[PlayerStat.MAGIC]);
        const cost = (runes: Record<string, number>) => Object.entries(runes).reduce((total, [rune, count]) => total + ObjType.get(objId(rune)).cost * count, 0);
        const spell = spells.reverse().find(spell => cost(runesFor(spell, 100, null)) <= budget * 0.4);
        if (spell && castsLeft(bot, spell, 'everything') < 50) {
            for (const [rune, count] of Object.entries(runesFor(spell, 100, pack.wornAt(Slot.WEAPON)?.debugname ?? null))) {
                if (pack.owned(rune) < count) {
                    need(objId(rune), count, 18);
                }
            }
        }
    }
    if (player.combatLevel >= 20 && [...foods.keys()].reduce((total, id) => total + (foods.get(id)! >= 8 ? ownedOf(bot, id) : 0), 0) < 20) {
        // nobody eats kebabs when there is somebody who sells lobsters
        const meal = forSale(bot)
            .filter(({ ware }) => (foods.get(ware.id) ?? 0) >= 8)
            .sort((a, b) => foods.get(b.ware.id)! - foods.get(a.ware.id)!)[0];
        if (meal) {
            need(meal.ware.id, 60, 15);
        }
    }
    return wishes;
}

const lists: WeakMap<Bot, { until: number; wishes: Wish[] }> = new WeakMap();

/** What we would buy if we went to the shops now, best first. Thinks about it once every couple of minutes. */
function wishesOf(bot: Bot): Wish[] {
    const known = lists.get(bot);
    if (known && World.currentTick < known.until) {
        return known.wishes;
    }
    const { player, pack } = bot;
    const budget = pack.wealth * 0.6;
    const wishes: Wish[] = [];
    if (budget >= 50) {
        let shops = Shops.all.filter(shop => Shops.isOpenTo(bot, shop) && distance(player, shop) <= WALK);
        let choice = outfitWishes(bot, shops, budget);
        // only looks for a way to the shops that have something for us
        for (let round = 0; round < 8; round++) {
            const closed = new Set(choice.map(({ from }) => ('shop' in from ? from.shop : null)).filter(shop => shop !== null && !canReach(bot, shop)));
            if (closed.size === 0) {
                break;
            }
            shops = shops.filter(shop => !closed.has(shop));
            choice = outfitWishes(bot, shops, budget);
        }
        wishes.push(...choice, ...toolWishes(bot, budget), ...supplyWishes(bot, budget));
    }
    wishes.sort((a, b) => b.gain - a.gain);
    lists.set(bot, { until: World.currentTick + bot.between(300, 500), wishes });
    return wishes;
}

// ---- what to sell

/** Things that only shops are interested in. */
const junkOf = (bot: Bot): Ware[] =>
    surplusOf(bot)
        .filter(({ id }) => !isSoughtAfter(id) && ObjType.get(id).cost >= 10)
        .slice(0, 12);

/** How many of something to bring to a shop, before it pays next to nothing. */
function batch(bot: Bot, shop: Shop, { id, count }: Ware, all: boolean): number {
    const first = takingsOf(bot, shop, id, 1);
    let amount = 1;
    while (amount < Math.min(count, all ? 500 : 20) && (all || takingsOf(bot, shop, id, amount + 1) - takingsOf(bot, shop, id, amount) >= first * 0.45)) {
        amount++;
    }
    return amount;
}

/** The shop that pays best for a pile of things, taking the walk into account. */
function bestBuyer(bot: Bot, wares: Ware[], all: boolean, near?: Place): { shop: Shop; loot: Ware[] } | null {
    const from = near ?? bot.player;
    return (
        Shops.all
            .filter(shop => Shops.isOpenTo(bot, shop) && distance(from, shop) <= (near ? 100 : WALK))
            .map(shop => {
                const loot = wares.filter(({ id }) => Shops.buying(id).includes(shop)).map(ware => ({ ...ware, count: batch(bot, shop, ware, all) }));
                const takings = loot.reduce((total, { id, count }) => total + takingsOf(bot, shop, id, count), 0);
                return { shop, loot, score: takings / (1 + distance(from, shop) / 150) };
            })
            .filter(({ score }) => score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 5)
            .find(({ shop }) => canReach(bot, shop)) ?? null
    );
}

// ---- the trip

interface Trip {
    wishes: Wish[];
    /** What to sell while we are there, by shop. */
    loot: Map<Shop, Ware[]>;
}

const errands: WeakMap<Bot, string> = new WeakMap();
const lastTrip: WeakMap<Bot, number> = new WeakMap();

const shopping: Activity = {
    name: 'shopping',
    tags: ['trading', 'town', 'money'],

    targets: bot => [
        ...wishesOf(bot)
            .slice(0, 5)
            .map(({ id }) => Lexicon.nameOf(id)),
        ...junkOf(bot)
            .slice(0, 3)
            .map(({ id }) => `selling ${Lexicon.nameOf(id)}`)
    ],

    appeal(bot) {
        const [best] = wishesOf(bot);
        const junk = junkOf(bot).reduce((total, { id, count }) => total + ObjType.get(id).cost * 0.4 * Math.min(count, 10), 0);
        const appeal = Math.max(best ? 0.3 + Math.min(0.5, best.gain / 50) : 0, junk >= 200 ? Math.min(0.45, 0.2 + junk / 10000) : 0);
        // nobody spends all day in shops
        return World.currentTick - (lastTrip.get(bot) ?? -Infinity) < 2500 ? appeal * 0.15 : appeal;
    },

    describe: bot => errands.get(bot) ?? 'doing some shopping',

    *run(bot, session) {
        errands.delete(bot);
        const trip = decide(bot, session);
        if (!trip) {
            return;
        }
        lastTrip.set(bot, World.currentTick);
        const goal = trip.wishes[0];
        errands.set(bot, goal ? `on your way to buy ${Lexicon.writeGoods(trip.wishes.map(({ id, amount }) => ({ id, count: amount })))} from ${sellerOf(goal)}` : `on your way to sell things to ${shopName([...trip.loot.keys()][0])}`);

        if (!(yield* pack(bot, session, trip))) {
            if (session.going) {
                session.fail('you could not get to your money in the bank');
            }
            return;
        }
        const bought: Ware[] = [];
        const sold: Ware[] = [];
        const coins = bot.pack.coins;
        yield* visitShops(bot, session, trip, bought, sold);
        lists.delete(bot);
        recount(bot);

        const profit = bot.pack.coins - coins;
        if (bought.length === 0 && sold.length === 0) {
            if (!calledAway(session)) {
                session.fail(goal ? `you could not buy ${Lexicon.nameOf(goal.id)} from ${sellerOf(goal)}` : 'you could not sell anything');
            }
            return;
        }
        const worn = bought.filter(({ id }) => bot.pack.wears(id));
        yield* unpack(bot, session, bought);
        session.enough(
            [
                bought.length > 0 ? `you bought ${Lexicon.writeGoods(bought)}${worn.length > 0 ? ' and put it on' : ''}` : '',
                sold.length > 0 ? `${bought.length > 0 ? '' : 'you '}sold ${Lexicon.writeGoods(sold)}` : '',
                `${profit < 0 ? 'it cost you' : 'it brought in'} ${writePrice(Math.abs(profit))} coins`
            ]
                .filter(part => part)
                .join(', ')
        );
    }
};

/** What to buy or sell: what somebody asked for, or else whatever does us the most good. */
function decide(bot: Bot, session: Session): Trip | null {
    const { target, amount, place } = session.order;
    const words = target?.toLowerCase() ?? '';
    const selling = /^(sell|dump|get rid)/.test(words);
    const item = Lexicon.findItem(words.replace(/^(buying|selling|buy|sell|getting|get)\s+/, ''));
    const nothing = (reason: string) => {
        session.fail(reason);
        return null;
    };

    if (selling) {
        const id = item && Lexicon.kin(plainOf(item.value)).find(kin => ownedOf(bot, kin) > 0);
        if (item && id === undefined) {
            return nothing(`you have no ${Lexicon.nameOf(item.value)} to sell`);
        }
        const wares = id ? [{ id, count: Math.min(amount ?? Infinity, ownedOf(bot, id)), price: 0 }] : junkOf(bot);
        const buyer = bestBuyer(bot, wares, amount !== undefined, place);
        return buyer ? { wishes: [], loot: new Map([[buyer.shop, buyer.loot]]) } : nothing(wares.length > 0 ? `no shop ${place ? `at ${place.name}` : 'that you can get to'} wants to buy that` : 'you have nothing to spare that a shop would want');
    }
    if (item) {
        return order(bot, plainOf(item.value), amount, place) ?? nothing(whyNot(bot, plainOf(item.value), place));
    }
    if (target && !/^(any|stuff|thing|gear|armou?r|weapon|upgrade|supplies|something|clothes|equipment|food|rune|arrow|shop|buy)/.test(words)) {
        return nothing(`you do not know what "${target}" is`);
    }

    const wishes = wishesOf(bot).filter(wish => !place || distance(placeOf(wish), place) <= 100);
    if (wishes.length > 0) {
        // one thing at a time, and whatever else can be had around the corner
        const [first, ...others] = wishes;
        const chosen = [first];
        let left = bot.pack.wealth * 0.7 - first.price;
        for (const wish of others) {
            if (chosen.length < 4 && wish.price <= left && distance(placeOf(first), placeOf(wish)) <= 80) {
                chosen.push(wish);
                left -= wish.price;
            }
        }
        return { wishes: chosen, loot: alongTheWay(bot, chosen) };
    }
    const buyer = bestBuyer(bot, junkOf(bot), false, place);
    return buyer ? { wishes: [], loot: new Map([[buyer.shop, buyer.loot]]) } : nothing('there is nothing in the shops that you need and can afford, and you have nothing to sell');
}

/** Buys what somebody asked for, as much of it as we can pay for. */
function order(bot: Bot, id: number, amount: number | undefined, place: Place | undefined): Trip | null {
    const { wealth } = bot.pack;
    const wanted = amount ?? (ObjType.get(id).stackable ? 100 : 1);
    let wish = sourceOf(bot, id, wanted, place);
    while (wish && wish.price > wealth && wish.amount > 1) {
        wish = sourceOf(bot, id, Math.floor(wish.amount * 0.7), place);
    }
    return wish && wish.price <= wealth ? { wishes: [wish], loot: alongTheWay(bot, [wish]) } : null;
}

function whyNot(bot: Bot, id: number, place?: Place & { name: string }): string {
    const name = Lexicon.nameOf(id);
    const wish = sourceOf(bot, id, 1, place);
    if (wish) {
        return `${name} costs ${writePrice(wish.price)} from ${sellerOf(wish)} and you only have ${writePrice(bot.pack.wealth)} coins`;
    }
    const [low, high] = goingPrice(bot, id);
    return `no shop ${place ? `at ${place.name}` : 'that you can get to'} has any ${name} at the moment. Other players sell it for ${writePrice(low)} to ${writePrice(high)}, so you could go merchanting with target "buying ${name}"`;
}

/** Things to get rid of in the shops that we visit anyway. */
function alongTheWay(bot: Bot, wishes: Wish[]): Trip['loot'] {
    const loot: Trip['loot'] = new Map();
    const junk = junkOf(bot).filter(({ id }) => !wishes.some(wish => wish.id === id));
    for (const { from } of wishes) {
        if ('shop' in from && !loot.has(from.shop)) {
            const wares = junk
                .filter(({ id }) => Shops.buying(id).includes(from.shop) && takingsOf(bot, from.shop, id, 1) >= 10 && ![...loot.values()].flat().some(ware => ware.id === id))
                .slice(0, 3)
                .map(ware => ({ ...ware, count: batch(bot, from.shop, ware, false) }));
            if (wares.length > 0) {
                loot.set(from.shop, wares);
            }
        }
    }
    return loot;
}

/** Takes the money and whatever we want to sell, and makes room for what we buy. */
function* pack(bot: Bot, session: Session, { wishes, loot }: Trip): Flow<boolean> {
    const { pack } = bot;
    const price = wishes.reduce((total, wish) => total + wish.price, 0);
    // somebody may be ahead of us, which makes it more expensive
    const money = Math.min(pack.wealth, Math.ceil(price * 1.15) + (price > 0 ? 10 : 0));
    const slots = wishes.reduce((total, { id, amount }) => total + (ObjType.get(id).stackable ? 1 : amount), 0);
    const goods = [...loot.values()].flat().map(({ id, count }) => ({ id, count, noted: true }));
    const missing = goods.filter(({ id, count }) => carriedOf(bot, id) < count);

    if (pack.coins >= money && missing.length === 0 && pack.free >= Math.min(slots + 1, 24)) {
        return true;
    }
    const bank = nearestBank(bot);
    if (!bank || !(yield* travel(bot, session, bank, 3)) || !(yield* openBank(bot, bank))) {
        return pack.coins >= money && pack.free >= 1;
    }
    yield* rest(bot.between(1, 2));
    yield* makeRoom(
        bot,
        Math.min(slots + missing.length + 2, 26),
        goods.map(({ id }) => id)
    );
    if (pack.coins < money) {
        yield* withdraw(bot, 'coins', money - pack.coins);
    }
    if (missing.length > 0) {
        yield* fetchGoods(bot, goods);
    }
    yield* closeBank(bot);
    return pack.coins >= Math.min(money, price);
}

/** Goes past everybody we want something from. Fills in what was bought and sold. */
function* visitShops(bot: Bot, session: Session, { wishes, loot }: Trip, bought: Ware[], sold: Ware[]): Flow<void> {
    const shops = [...new Set([...wishes.map(({ from }) => ('shop' in from ? from.shop : null)).filter(shop => shop !== null), ...loot.keys()])];
    for (const wish of wishes) {
        const { from } = wish;
        if ('stall' in from && session.going) {
            const count = yield* visit(bot, from.stall, from.ware, wish.amount);
            if (count > 0) {
                bought.push({ id: wish.id, count, price: from.ware.price });
                yield* tryOn(bot, wish.id);
            }
        }
    }
    for (const shop of shops) {
        if (!session.going || !(yield* travel(bot, session, shop, 3)) || !(yield* openShop(bot, shop))) {
            continue;
        }
        errands.set(bot, `shopping at ${shopName(shop)}`);
        yield* rest(bot.between(2, 5));
        for (const ware of loot.get(shop) ?? []) {
            const form = [noteOf(ware.id), ware.id].find(id => bot.pack.has(id));
            const count = form === undefined ? 0 : yield* sell(bot, form, ware.count);
            if (count > 0) {
                sold.push({ ...ware, count });
                yield* rest(bot.between(1, 3));
            }
        }
        const here = wishes.filter(({ from }) => 'shop' in from && from.shop === shop);
        for (const { id, amount } of here) {
            const count = yield* buy(bot, shop, id, amount);
            if (count > 0) {
                bought.push({ id, count, price: 0 });
            }
            yield* rest(bot.between(1, 4));
        }
        yield* closeShop(bot);
        for (const { id } of here) {
            yield* tryOn(bot, id);
        }
    }
}

/** Puts on what we just bought when it is better than what we are wearing. */
function* tryOn(bot: Bot, id: number): Flow<void> {
    const type = ObjType.get(id);
    if (type.wearpos === -1 || type.wearpos === Slot.QUIVER || !bot.pack.has(id) || !canWear(bot.player, type)) {
        return;
    }
    const style = type.wearpos === Slot.WEAPON ? (weaponStyle(type) ?? 'melee') : favouriteStyle(bot);
    const current = bot.pack.wornAt(type.wearpos);
    if (!current || rate(type, style) > rate(current, style)) {
        yield* rest(bot.between(1, 3));
        yield* wear(bot, id);
    }
}

/** Puts away the old armour and whatever came as bank notes, when there is a bank around the corner. */
function* unpack(bot: Bot, session: Session, bought: Ware[]): Flow<void> {
    const bank = nearestBank(bot);
    if (calledAway(session) || !bank || distance(bot.player, bank) > 60) {
        return;
    }
    const notes = bought.map(({ id }) => noteOf(id)).filter(note => ObjType.get(note).certtemplate !== -1 && bot.pack.has(note));
    if ((notes.length > 0 || bought.some(({ id }) => bot.pack.wears(id))) && (yield* openBank(bot, bank))) {
        for (const note of notes) {
            yield* deposit(bot, note);
        }
        yield* putAwaySpares(bot);
        yield* closeBank(bot);
    }
}

export default [shopping];
