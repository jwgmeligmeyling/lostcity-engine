import { Spot, SPOTS } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { Activity, Order, Session } from '#/bots/life/Activity.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { isSoughtAfter, roundPrice, writePrice } from '#/bots/lore/prices.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { closeBank, deposit, nearestBank, openBank } from '#/bots/skills/bank.js';
import { carriedOf, carries, fetchGoods, makeRoom, ownedOf } from '#/bots/skills/deals.js';
import { calledAway, travel } from '#/bots/skills/gather.js';
import { closeStall, fairPrice, findStall, goingPrice, needsOf, openStall, recount, serve, Stall, stallsAt, stockOf, surplusOf, visit, Ware } from '#/bots/skills/market.js';
import { chooseSpot } from '#/bots/skills/spots.js';
import { noteOf, plainOf } from '#/bots/skills/trade.js';
import World from '#/engine/World.js';

/** Where people went to trade, and how busy it was. */
const MARKETS: Record<string, number> = {
    hub_varrock_west_bank: 4,
    hub_falador_park: 1.6,
    hub_varrock_east_bank: 1.2,
    hub_falador_east_bank: 1.2,
    hub_falador_west_bank: 1.2,
    hub_edgeville_bank: 1,
    hub_draynor_bank: 0.7,
    hub_al_kharid_bank: 0.6,
    hub_seers_bank: 0.5,
    hub_catherby_bank: 0.5,
    hub_ardougne_north_bank: 0.4,
    hub_yanille_bank: 0.2
};
const HUBS: Spot[] = SPOTS.filter(spot => spot.id in MARKETS);

/** Not worth standing around for. */
const TRIFLE = 1500;
/** How often a line gets repeated before it is time for a new one. */
const REPEATS = 20;

/** What is worth selling to other players, instead of dumping it in a shop. */
const stockFor = (bot: Bot): Ware[] => surplusOf(bot).filter(({ id, price, count }) => isSoughtAfter(id) && price * count >= TRIFLE);

const working: WeakMap<Bot, Stall> = new WeakMap();

/** Something on the list that another trader within walking distance is after, or has. */
const matching = (bot: Bot, side: Stall['side'], wares: Ware[]): Ware | undefined =>
    wares.find(({ id }) => {
        const [low, high] = goingPrice(bot, id);
        return findStall(bot, side === 'selling' ? 'buying' : 'selling', id, side === 'selling' ? low : high) !== null;
    });

const merchanting: Activity = {
    name: 'merchanting',
    tags: ['trading', 'money', 'social', 'town'],

    targets: bot => [
        ...stockFor(bot)
            .slice(0, 5)
            .map(({ id }) => `selling ${Lexicon.nameOf(id)}`),
        ...needsOf(bot)
            .slice(0, 3)
            .map(({ id }) => `buying ${Lexicon.nameOf(id)}`)
    ],

    appeal(bot) {
        const stock = stockFor(bot).slice(0, 3);
        const value = stock.reduce((total, { price, count }) => total + price * count, 0);
        const riches = value / (bot.pack.wealth + 5000);
        const needs = needsOf(bot);
        // it is easier to say yes to somebody than to stand around waiting
        const chance = matching(bot, 'selling', stock) || matching(bot, 'buying', needs) ? 0.2 : 0;
        // the emptier our purse, the better the idea
        return (value >= TRIFLE ? Math.min(1.1, 0.35 + riches * 0.4) : needs.length > 0 ? 0.25 : 0) + chance;
    },

    describe(bot) {
        const stall = working.get(bot);
        if (!stall) {
            return 'on your way to trade with other players';
        }
        const wares = stall.wares.map(({ id, count, price }) => `${count} ${Lexicon.nameOf(id)} for ${writePrice(price)} each`).join(', ');
        return `${stall.side} ${wares || 'things'} at ${stall.place}`;
    },

    *run(bot, session) {
        working.delete(bot);
        const plan = decide(bot, session);
        if (!plan) {
            return;
        }
        const { side, wares } = plan;

        // somebody may be waiting for exactly this
        const quick = yield* seekOut(bot, session, side, wares);
        if (quick) {
            yield* putAway(bot, session);
            return session.enough(quick);
        }
        if (side === 'selling' && !(yield* bringGoods(bot, wares))) {
            return session.fail(`you could not get your ${Lexicon.nameOf(wares[0].id)} from the bank`);
        }
        const budget = Math.min(
            bot.pack.wealth,
            wares.reduce((total, { price, count }) => total + price * count, 0)
        );
        if (side === 'buying' && !(yield* fetchGoods(bot, [{ id: Lexicon.findItem('coins')!.value, count: budget, noted: false }]))) {
            return session.fail('you could not get to your money');
        }

        const market = marketFor(bot, session.order);
        if (!market) {
            return session.fail('there is no good place to trade that you can get to');
        }
        if (!(yield* travel(bot, session, someTile(bot, market), 1))) {
            if (!calledAway(session)) {
                session.fail(`you could not get to ${market.name}`);
            }
            return;
        }

        const stall = openStall(bot, market.name, side, wares);
        working.set(bot, stall);
        const before = wares.map(({ id }) => carriedOf(bot, id));
        let story: string | null = null;
        try {
            story = yield* standAround(bot, session, stall, market);
        } finally {
            closeStall(stall);
            working.delete(bot);
            recount(bot);
        }
        const traded = wares.map((ware, index) => ({ id: ware.id, count: Math.abs(carriedOf(bot, ware.id) - before[index]) })).filter(({ count }) => count > 0);
        const goods = Lexicon.writeGoods(plan.wares.map(({ id }) => ({ id, count: 1 })));
        yield* putAway(bot, session);
        session.enough(story ?? (traded.length > 0 ? `you ${side === 'selling' ? 'sold' : 'bought'} ${Lexicon.writeGoods(traded)} at ${market.name}` : `nobody ${side === 'selling' ? 'wanted to buy' : 'sold you'} ${goods} at ${market.name}`));
    }
};

/** What to trade: what somebody asked for, or else what we have too much or not enough of. */
function decide(bot: Bot, session: Session): { side: Stall['side']; wares: Ware[] } | null {
    const { target, amount } = session.order;
    const text = target?.toLowerCase() ?? '';
    const buying = /^(buy|want|look)/.test(text);
    const item = Lexicon.findItem(text.replace(/^(buying|selling|buy|sell)\s+/, ''));
    const nothing = (reason: string) => {
        session.fail(reason);
        return null;
    };

    if (target && !item && !/^(buy|sell|trad|merch|any|loot|stuff|everything)/.test(text)) {
        return nothing(`you do not know what "${target}" is`);
    }
    if (item && buying) {
        const price = fairPrice(bot, item.value);
        const count = Math.min(amount ?? Math.max(1, Math.floor((bot.pack.wealth * 0.5) / price)), Math.floor(bot.pack.wealth / price), 1000);
        if (count < (amount ? 1 : Math.min(1, 1000 / price))) {
            return nothing(`${Lexicon.nameOf(item.value)} goes for about ${writePrice(price)} and you have ${bot.pack.wealth} coins`);
        }
        return { side: 'buying', wares: [{ id: plainOf(item.value), count, price }] };
    }
    if (item) {
        const id = Lexicon.kin(plainOf(item.value)).find(kin => ownedOf(bot, kin) > 0);
        if (id === undefined) {
            return nothing(`you have no ${Lexicon.nameOf(item.value)} to sell`);
        }
        const spare = surplusOf(bot).find(ware => ware.id === id)?.count ?? 0;
        return { side: 'selling', wares: [{ id, count: Math.min(amount ?? (spare > 0 ? spare : ownedOf(bot, id)), ownedOf(bot, id)), price: fairPrice(bot, id) }] };
    }

    const stock = stockFor(bot).slice(0, 4);
    const needs = needsOf(bot).slice(0, 4);
    const wanted = matching(bot, 'selling', stock);
    if (needs.length > 0 && (buying || (!wanted && !text.startsWith('sell') && (stock.length === 0 || matching(bot, 'buying', needs) || bot.chance(0.25))))) {
        const need = matching(bot, 'buying', needs) ?? bot.pick(needs);
        return { side: 'buying', wares: [{ ...need, price: fairPrice(bot, need.id) }] };
    }
    if (buying || stock.length === 0) {
        return nothing(buying ? 'there is nothing that you need and can afford' : 'you have nothing that is worth selling to other players');
    }
    // one thing at a time, perhaps with something on the side
    const wares = wanted ? [wanted] : bot.chance(0.5) ? [bot.pick(stock)] : stock.slice(0, 2);
    return { side: 'selling', wares: wares.map(({ id, count }) => ({ id, count, price: fairPrice(bot, id) })) };
}

/** Walks up to a trader who is after what we have, or has what we are after. Returns what came of it, or null. */
function* seekOut(bot: Bot, session: Session, side: Stall['side'], wares: Ware[]): Flow<string | null> {
    for (const ware of wares) {
        const [low, high] = goingPrice(bot, ware.id);
        const found = findStall(bot, side === 'selling' ? 'buying' : 'selling', ware.id, side === 'selling' ? low : high);
        if (!found || (session.order.place && distance(session.order.place, found.stall.owner.player) > 40)) {
            continue;
        }
        const name = found.stall.owner.name;
        const { price } = found.ware;
        const count = yield* visit(bot, found.stall, found.ware, ware.count);
        if (count > 0) {
            return `you ${side === 'selling' ? 'sold' : 'bought'} ${Lexicon.writeGoods([{ id: ware.id, count }])} ${side === 'selling' ? 'to' : 'from'} ${name} for ${writePrice(price * count)}`;
        }
    }
    return null;
}

/** Takes the goods out of the bank, as notes. What we happen to have loose on us is put in first. */
function* bringGoods(bot: Bot, wares: Ware[]): Flow<boolean> {
    const loose = wares.filter(({ id }) => noteOf(id) !== id && bot.pack.count(id) > 3);
    const goods = wares.map(({ id, count }) => ({ id, count, noted: true }));
    if (loose.length > 0 || !carries(bot, goods)) {
        if (!(yield* openBank(bot))) {
            return false;
        }
        for (const { id } of loose) {
            yield* deposit(bot, id);
        }
        // room for the money, and for what somebody may want to swap
        yield* makeRoom(
            bot,
            wares.length + 6,
            wares.map(({ id }) => id)
        );
        yield* fetchGoods(bot, goods);
        yield* closeBank(bot);
    }
    for (const ware of wares) {
        ware.count = Math.min(ware.count, carriedOf(bot, ware.id));
    }
    return wares.some(({ count }) => count > 0);
}

function marketFor(bot: Bot, order: Order): Spot | null {
    const { place } = order;
    if (place) {
        const near = [...HUBS].filter(hub => distance(hub, { x: place.x, z: place.z }) <= 60).sort((a, b) => distance(a, place) - distance(b, place))[0];
        // anywhere is fine when they say so
        return near ?? { ...HUBS[0], ...place, id: `market_${place.name}`, radius: 5 };
    }
    return chooseSpot(bot, HUBS, { capacity: spot => 5 + MARKETS[spot.id] * 4, weight: spot => MARKETS[spot.id] });
}

/** Somewhere to stand, so that not everybody is in the same spot. */
function someTile(bot: Bot, market: Spot): Place {
    for (let attempt = 0; attempt < 5; attempt++) {
        const tile = { x: market.x + bot.between(-4, 4), z: market.z + bot.between(-4, 4), level: market.level };
        // not on the wrong side of the counter
        if (bot.legs.canReach(tile)) {
            return tile;
        }
    }
    return market;
}

/** Stands at a trading place, shouting now and then, and helps whoever comes along. Returns the deal that made an end to it, if any. */
function* standAround(bot: Bot, session: Session, stall: Stall, market: Spot): Flow<string | null> {
    const { cortex, mouth } = bot;
    let shouted = 0;
    let nextShout = World.currentTick + bot.between(3, 10);
    let nextIdea = 0;
    let nextLook = World.currentTick + bot.between(40, 90);
    let lastSale = World.currentTick;
    let stock = stall.wares.map(ware => stockOf(bot, stall.side, ware));

    while (session.going) {
        const now = World.currentTick;
        if (stall.visit) {
            yield* serve(stall);
        }

        // humans buy things too, through a trade of their own, so look at what is left
        const left = stall.wares.map(ware => stockOf(bot, stall.side, ware));
        if (left.some((count, index) => count < stock[index])) {
            stall.wares.forEach((ware, index) => (ware.count -= Math.max(0, stock[index] - left[index])));
            stall.wares = stall.wares.filter(({ count, id }) => count > 0 && (stall.side === 'buying' || carriedOf(bot, id) > 0));
            stall.advert = null;
            lastSale = now;
        }
        stock = stall.wares.map(ware => stockOf(bot, stall.side, ware));
        if (stall.wares.length === 0 || (stall.side === 'buying' && stock.every(count => count === 0))) {
            return null;
        }
        if (now - lastSale > 500) {
            lastSale = now;
            haggle(bot, stall);
            stock = stall.wares.map(ware => stockOf(bot, stall.side, ware));
        }
        if (stall.side === 'buying' && now >= nextLook) {
            // sellers stand still, buyers look around
            nextLook = now + bot.between(40, 90);
            const deal = yield* seekOut(bot, session, stall.side, stall.wares);
            if (deal) {
                return deal;
            }
        }

        if (!bot.eyes.at(market, 12)) {
            // we got dragged away
            if (!(yield* travel(bot, session, market, 5))) {
                return null;
            }
        } else if (bot.chance(0.012)) {
            yield* bot.legs.goTo(someTile(bot, market), { radius: 1, timeout: 12 });
        }

        if (cortex.hasAudience && !cortex.isReserved && !cortex.inConversation && !mouth.isBusy) {
            if (!stall.advert && now >= nextIdea) {
                nextIdea = now + 150;
                shouted = 0;
                cortex.ponder(ideaFor(bot, stall), Urgency.CHOICE, { only: 'advertise' });
            } else if (stall.advert && now >= nextShout) {
                const { text, colour, effect } = stall.advert;
                mouth.say(text, { colour, effect, ttl: 10, isAdvert: true });
                nextShout = now + bot.between(11, 20) + Math.min(20, 3 * stallsAt(stall.place));
                if (++shouted >= REPEATS) {
                    stall.advert = null;
                }
            }
        }
        yield* until(() => stall.visit !== null || !session.going, bot.between(2, 4));
    }
    return null;
}

/** Why it is time to think of a line: nobody knows yet what we have. */
function ideaFor(bot: Bot, stall: Stall): string {
    const wares = stall.wares.map(({ id, count, price }) => {
        const [low, high] = goingPrice(bot, id);
        return `${count} ${Lexicon.nameOf(id)} for ${writePrice(price)} each (they go for ${writePrice(low)} to ${writePrice(high)})`;
    });
    return `You stand at ${stall.place}, ${stall.side} ${wares.join(' and ')}. Write the line that you will keep repeating to tell everybody, the way traders do.`;
}

/** Nobody is interested, so meet them halfway. */
function haggle(bot: Bot, stall: Stall): void {
    for (const ware of stall.wares) {
        const [low, high] = goingPrice(bot, ware.id);
        const price = stall.side === 'selling' ? Math.max(low, roundPrice(ware.price * 0.93)) : Math.min(high, roundPrice(ware.price * 1.07));
        if (price !== ware.price) {
            ware.price = price;
            stall.advert = null;
        }
    }
}

/** Brings the money, what we bought and what is left to the bank, when that is around the corner. */
function* putAway(bot: Bot, session: Session): Flow<void> {
    const notes = bot.pack.items(type => type.certtemplate !== -1);
    const bank = nearestBank(bot);
    if (calledAway(session) || !bank || distance(bot.player, bank) > 60 || (bot.pack.coins < 5000 && notes.length === 0)) {
        return;
    }
    yield* rest(bot.between(2, 6));
    if (yield* openBank(bot, bank)) {
        yield* deposit(bot, 'coins');
        for (const { id } of notes) {
            yield* deposit(bot, id);
        }
        yield* closeBank(bot);
    }
}

export default [merchanting];
