import Crowd from '#/bots/atlas/Crowd.js';
import { Spot, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { npcDebugName, objId, objName } from '#/bots/ids.js';
import { Activity, Order, Session } from '#/bots/life/Activity.js';
import { placesFor } from '#/bots/life/targets.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Load } from '#/bots/skills/bank.js';
import { avoid, bankOf, bankTrip, calledAway, canSupply, chooseWorkplace, dropAll, getSupplies, isAtSpot, isAvoided, isWorthBanking, regainTool, Supply, travel, wished } from '#/bots/skills/gather.js';
import { goSell } from '#/bots/skills/shop.js';
import { capacityOf } from '#/bots/skills/spots.js';
import Npc from '#/engine/entity/Npc.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

interface Method {
    name: string;
    level: number;
    /** Kind of fishing spot, which is how the names of these npcs end. */
    water: string;
    /** Which of its options. "Net" and "Harpoon" mean different things on different spots, so it has to be the number. */
    option: 1 | 3;
    tool: string;
    bait?: string;
    /** What comes out, and from which level. */
    fish: [item: string, level: number][];
    /** How much people like to do this once they have the level for it. */
    fun: number;
}

/** Hardest first. */
const METHODS: Method[] = [
    { name: 'sharks', level: 76, water: 'memberfish', option: 3, tool: 'harpoon', fish: [['raw_shark', 76]], fun: 1.5 },
    { name: 'lobsters', level: 40, water: 'rarefish', option: 1, tool: 'lobster_pot', fish: [['raw_lobster', 40]], fun: 1.5 },
    {
        name: 'tuna and swordfish',
        level: 35,
        water: 'rarefish',
        option: 3,
        tool: 'harpoon',
        fish: [
            ['raw_tuna', 35],
            ['raw_swordfish', 50]
        ],
        fun: 1
    },
    { name: 'pike', level: 25, water: 'freshfish', option: 3, tool: 'fishing_rod', bait: 'fishing_bait', fish: [['raw_pike', 25]], fun: 0.3 },
    {
        name: 'trout and salmon',
        level: 20,
        water: 'freshfish',
        option: 1,
        tool: 'fly_fishing_rod',
        bait: 'feather',
        fish: [
            ['raw_trout', 20],
            ['raw_salmon', 30]
        ],
        fun: 1.2
    },
    {
        name: 'mackerel, cod and bass',
        level: 16,
        water: 'memberfish',
        option: 1,
        tool: 'big_net',
        fish: [
            ['raw_mackerel', 16],
            ['raw_cod', 23],
            ['raw_bass', 46]
        ],
        fun: 0.4
    },
    {
        name: 'sardines and herring',
        level: 5,
        water: 'saltfish',
        option: 3,
        tool: 'fishing_rod',
        bait: 'fishing_bait',
        fish: [
            ['raw_sardine', 5],
            ['raw_herring', 10]
        ],
        fun: 0.8
    },
    {
        name: 'shrimps and anchovies',
        level: 1,
        water: 'saltfish',
        option: 1,
        tool: 'net',
        fish: [
            ['raw_shrimp', 1],
            ['raw_anchovies', 15]
        ],
        fun: 1
    }
];

interface Wish {
    name: string;
    level: number;
    method: Method;
    /** The items to count. */
    fish: string[];
}

/** Everything somebody could ask for: a way of fishing, or one kind of fish in particular. */
const WISHES: Wish[] = METHODS.flatMap(method => [
    { name: method.name, level: method.level, method, fish: method.fish.map(([item]) => item) },
    ...method.fish.map(([item, level]) => ({ name: item.replace('raw_', '').replace('_', ' '), level, method, fish: [item] }))
]);

/** Best fishing in the south, but there is no bank and the boat costs money. */
const ISLAND = 'fish_karamja';
const FARE = 60;
const isOnIsland = (bot: Bot) => bot.player.x < 2958 && bot.player.x > 2750 && bot.player.z < 3200 && bot.player.z > 2880;

/** Ticks without a bite before we give up on a place. */
const PATIENCE = 600;

const level = (bot: Bot) => bot.player.levels[PlayerStat.FISHING];

/** Names of the fishing spots at a place that are good for this. */
const watersAt = (spot: Spot, method: Method) => Object.keys(spot.counts).filter(name => name.endsWith(`_${method.water}`));
const spotsFor = (bot: Bot, method: Method) => spotsOf('fish').filter(spot => spot.minLevel <= Math.max(level(bot), method.level) && watersAt(spot, method).length > 0);

/** What to bring. */
function suppliesFor(method: Method, bait: number = 30): Supply[] {
    return [{ item: method.tool, amount: 1 }, ...(method.bait ? [{ item: method.bait, amount: bait, least: Math.min(bait, 20) }] : [])];
}

/** What this bot could go and catch, hardest first. */
const methodsFor = (bot: Bot) => METHODS.filter(method => method.level <= level(bot) && canSupply(bot, suppliesFor(method)));

/** What each bot is up to, to be able to tell people. */
const doing: WeakMap<Bot, string> = new WeakMap();

const fishing: Activity = {
    name: 'fishing',
    tags: ['skilling', 'gathering', 'calm'],
    skill: PlayerStat.FISHING,

    targets: bot => methodsFor(bot).map(method => method.name),
    appeal: bot => (methodsFor(bot).length > 0 ? 1 : 0),
    describe: bot => doing.get(bot) ?? 'going fishing',

    *run(bot, session) {
        doing.set(bot, 'getting ready to go fishing');
        const { pack, player } = bot;
        const { order } = session;

        const wish = wished(order, WISHES, option => option.name);
        if (wish === null) {
            return session.fail(`you do not know where to catch "${order.target}"`);
        }
        if (wish && wish.level > level(bot)) {
            return session.fail(`you need level ${wish.level} fishing for ${wish.name} and have ${level(bot)}`);
        }
        const methods = wish ? [wish.method] : inOrderOfTaste(bot, methodsFor(bot));
        const plan = choosePlace(bot, order, methods);
        if (!plan) {
            return session.fail(
                wish || methods.length > 0
                    ? `there is no good place for ${wish?.name ?? 'fishing'}${order.place ? ` near ${order.place.name}` : ''} that you can get to, or it is too crowded`
                    : 'you have no fishing gear and not enough coins to buy any'
            );
        }

        const { method, spot } = plan;
        const waters = watersAt(spot, method);
        const wanted = wish ? wish.fish : method.fish.map(([item]) => item);
        const caught = () => wanted.reduce((sum, item) => sum + pack.count(item), 0);
        const what = wish?.name ?? method.name;
        const overseas = spot.id === ISLAND;

        // bait lasts for the whole session, nobody wants to go back for it
        const supplies = suppliesFor(method, bot.between(3, 6) * 50);
        if (overseas) {
            supplies.push({ item: 'coins', amount: FARE + bot.between(0, 4) * 10, least: isOnIsland(bot) ? 0 : FARE });
        }
        doing.set(bot, `getting your fishing gear together to catch ${what}`);
        if (!(yield* getSupplies(bot, session, supplies))) {
            return;
        }

        const banks = order.amount !== undefined || isWorthBanking(bot, spot, method.fish[method.fish.length - 1][0]);
        const loads: Load[] = supplies.map(({ item, amount }) => ({ item, amount, optional: item !== method.tool }));
        let total = 0;

        while (session.going) {
            if (pack.free < 5 && caught() === 0 && !(yield* bankTrip(bot, session, loads))) {
                if (session.going) {
                    session.fail('you could not get to a bank');
                }
                break;
            }
            if (!(yield* isEquipped(bot, session, method, supplies))) {
                break;
            }
            doing.set(bot, `on your way to ${spot.name} to catch ${what}`);
            if (!(yield* travel(bot, session, spot, spot.radius))) {
                if (session.going) {
                    session.fail(`you could not get to ${spot.name}`);
                }
                break;
            }

            doing.set(bot, `fishing for ${what} at ${spot.name}`);
            const goal = order.amount ?? Infinity;
            let lastBite = World.currentTick;
            while (session.going && !pack.isFull && total < goal && isAtSpot(bot, spot) && hasGear(bot, method)) {
                const before = caught();
                const experience = player.stats[PlayerStat.FISHING];
                yield* cast(bot, method, waters, spot, () => !session.going || total + caught() - before >= goal);
                total += Math.max(0, caught() - before);
                if (player.stats[PlayerStat.FISHING] > experience) {
                    lastBite = World.currentTick;
                } else if (World.currentTick - lastBite > PATIENCE) {
                    session.fail(`you have not caught anything at ${spot.name} for minutes`);
                }
            }

            const done = !session.going || total >= goal;
            if (calledAway(session)) {
                break;
            }
            if (done || pack.isFull) {
                yield* unload(bot, session, { method, spot, banks, loads, done });
            }
            if (done) {
                break;
            }
        }
        doing.delete(bot);
        session.enough(total > 0 ? `you caught ${total} ${what} at ${spot.name}` : undefined);
    }
};

/** Everything a bot could do, in the order in which it feels like doing it. */
function inOrderOfTaste(bot: Bot, methods: Method[]): Method[] {
    const { greedy } = bot.persona;
    return methods
        .map((method, index) => {
            const isMoney = method.level >= 35;
            // what you just got the level for is the most exciting, and nobody goes back to shrimps
            const score = (method.fun * (isMoney ? 0.6 + greedy : 1) * (bot.pack.owned(method.tool) > 0 ? 1.5 : 1) * (0.3 + bot.random())) / (1 + index * 0.6);
            return { method, score };
        })
        .sort((a, b) => b.score - a.score)
        .map(({ method }) => method);
}

function choosePlace(bot: Bot, order: Order, methods: Method[]): { method: Method; spot: Spot } | null {
    // fishermen stand shoulder to shoulder, one spot is enough for all of them
    const capacity = (spot: Spot) => Math.max(8, capacityOf(spot) * 3);
    const canCross = isOnIsland(bot) || bot.pack.coins >= FARE;
    for (const method of methods) {
        const spots = placesFor(order, spotsFor(bot, method));
        const island = spots.find(spot => spot.id === ISLAND);
        const isWorthIt = spots.length === 1 || (method.level >= 35 && bot.chance(0.4));
        if (island && !isOnIsland(bot) && bot.pack.wealth >= FARE * 2 && isWorthIt && Crowd.at(island.id) < capacity(island)) {
            // out of reach until we have been to the bank for the boat fare
            Crowd.join(island.id, bot.player.username);
            return { method, spot: island };
        }
        const spot = chooseWorkplace(bot, order, spots, { capacity, weight: spot => (spot.id === ISLAND && (!canCross || (method.level < 35 && !order.place && !isOnIsland(bot))) ? 0 : 1) });
        if (spot) {
            return { method, spot };
        }
    }
    return null;
}

const hasGear = (bot: Bot, method: Method) => bot.pack.has(method.tool) && (!method.bait || bot.pack.has(method.bait));

/** Makes sure that we still have our tool and some bait. */
function* isEquipped(bot: Bot, session: Session, method: Method, supplies: Supply[]): Flow<boolean> {
    if (hasGear(bot, method) || ((yield* regainTool(bot, method.tool)) && hasGear(bot, method))) {
        return true;
    }
    return yield* getSupplies(bot, session, supplies);
}

/**
 * Fishes at one spot until it moves, we have enough or something else happens. One click is all it takes: clicking again
 * while the line is out would make us reel it in.
 */
function* cast(bot: Bot, method: Method, waters: string[], spot: Spot, enough: () => boolean): Flow<void> {
    const { eyes, hands, player, pack } = bot;
    const isFishing = (npc: Npc) => player.target === npc && waters.includes(npcDebugName(npc.type));

    let water = player.target instanceof Npc && isFishing(player.target) && eyes.beside(player.target) ? player.target : null;
    if (!water) {
        yield* hands.free();
        water = eyes.npc(npc => waters.includes(npcDebugName(npc.type)) && !isAvoided(bot, npc));
        if (!water) {
            // too far away to see any, or they have all turned into whirlpools
            if (!eyes.at(spot, 3)) {
                yield* bot.legs.goTo(spot, { radius: 3, timeout: 60 });
            }
            yield* rest(bot.between(3, 8));
            return;
        }
        if (!hands.useNpc(water, method.option)) {
            yield* rest(2);
            return;
        }
    }

    const { x, z } = water;
    const target = water;
    const hasMoved = () => target.x !== x || target.z !== z;
    const wake = yield* until(() => !isFishing(target) || hasMoved() || pack.isFull || enough() || !hasGear(bot, method), 300);
    if (wake !== 'ready' || pack.isFull || enough()) {
        return;
    }
    if (!isFishing(target) && !hasMoved() && !eyes.beside(target)) {
        // on the other side of the water
        avoid(bot, target, 200);
        return;
    }
    if (player.target === target && !hasMoved()) {
        // something large is moving down there, get that net out of the water
        hands.stop();
    }
    // it takes a while before you notice that it has gone quiet, more when you are not paying attention
    yield* rest(bot.between(2, 4) + Math.floor(bot.random() * 8 * bot.attention.absorption));
}

/** Gets rid of a full inventory: to the bank, into the shop, or back into the water. */
function* unload(bot: Bot, session: Session, { method, spot, banks, loads, done }: { method: Method; spot: Spot; banks: boolean; loads: Load[]; done: boolean }): Flow<void> {
    const { pack } = bot;
    const junk = new Set(['raw_shrimp', 'raw_anchovies', 'raw_mackerel', 'raw_cod', 'seaweed', 'leather_boots', 'leather_gloves', ...method.fish.map(([item]) => item)]);

    if (banks) {
        if (spot.id === ISLAND && pack.wealth < FARE + 30) {
            // the boat back to the bank, and then out here again
            doing.set(bot, 'selling some fish on Karamja to pay for the boat');
            yield* goSell(bot, method.fish[0][0], 5, 200);
        }
        doing.set(bot, `bringing ${objName(objId(method.fish[0][0])).toLowerCase()} to the bank`);
        if ((yield* bankTrip(bot, session, loads, bankOf(bot, spot))) || calledAway(session)) {
            return;
        }
    } else if (spot.id === ISLAND) {
        doing.set(bot, 'selling fish to the general store on Karamja');
        for (const [item] of method.fish) {
            if (pack.has(item)) {
                yield* goSell(bot, item, Infinity, 200);
            }
        }
    }
    if (!done) {
        yield* dropAll(bot, type => junk.has(type.debugname ?? ''));
    }
}

export default [fishing];
