import { Spot, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { locId, objId, varpId } from '#/bots/ids.js';
import { Activity, Order, Session } from '#/bots/life/Activity.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { bankById, Load } from '#/bots/skills/bank.js';
import { bankOf, bankTrip, calledAway, canGetTool, chooseWorkplace, dropAll, getTool, harvest, isAtSpot, isAvoided, isWorthBanking, nearness, regainTool, travel, wield, wished } from '#/bots/skills/gather.js';
import Loc from '#/engine/entity/Loc.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

/** Best first, with the mining level that it takes to use them. */
const PICKAXES: [name: string, level: number][] = [
    ['rune_pickaxe', 41],
    ['adamant_pickaxe', 31],
    ['mithril_pickaxe', 21],
    ['steel_pickaxe', 6],
    ['iron_pickaxe', 1],
    ['bronze_pickaxe', 1]
];

interface Ore {
    name: string;
    level: number;
    rocks: string[];
    ores: string[];
    /** Ticks before a rock is full again. */
    regrowth: number;
    /** How much people like to do this once they have the level for it. */
    fun: number;
}

/** Hardest first. */
const ORES: Ore[] = [
    { name: 'runite', level: 85, rocks: ['runiterock1', 'runiterock2'], ores: ['runite_ore'], regrowth: 2400, fun: 1 },
    { name: 'adamantite', level: 70, rocks: ['adamantiterock1', 'adamantiterock2'], ores: ['adamantite_ore'], regrowth: 800, fun: 0.6 },
    { name: 'mithril', level: 55, rocks: ['mithrilrock1', 'mithrilrock2'], ores: ['mithril_ore'], regrowth: 400, fun: 0.9 },
    { name: 'gold', level: 40, rocks: ['goldrock1', 'goldrock2'], ores: ['gold_ore'], regrowth: 200, fun: 0.4 },
    { name: 'coal', level: 30, rocks: ['coalrock1', 'coalrock2'], ores: ['coal'], regrowth: 100, fun: 1.6 },
    { name: 'silver', level: 20, rocks: ['silverrock1', 'silverrock2'], ores: ['silver_ore'], regrowth: 200, fun: 0.3 },
    { name: 'iron', level: 15, rocks: ['ironrock1', 'ironrock2'], ores: ['iron_ore'], regrowth: 20, fun: 1.5 },
    { name: 'limestone', level: 10, rocks: ['loc_4027', 'loc_4028', 'loc_4029'], ores: ['limestone'], regrowth: 40, fun: 0.1 },
    { name: 'copper and tin', level: 1, rocks: ['copperrock1', 'copperrock2', 'tinrock1', 'tinrock2'], ores: ['copper_ore', 'tin_ore'], regrowth: 10, fun: 1.2 },
    { name: 'copper', level: 1, rocks: ['copperrock1', 'copperrock2'], ores: ['copper_ore'], regrowth: 10, fun: 0.3 },
    { name: 'tin', level: 1, rocks: ['tinrock1', 'tinrock2'], ores: ['tin_ore'], regrowth: 10, fun: 0.3 },
    { name: 'clay', level: 1, rocks: ['clayrock1', 'clayrock2'], ores: ['clay'], regrowth: 6, fun: 0.2 }
];
const COAL = ORES.find(ore => ore.name === 'coal')!;
const ESSENCE: Ore = { name: 'rune essence', level: 1, rocks: ['blankrunestone'], ores: ['blankrune'], regrowth: 0, fun: 0.7 };

/** Where the wizard in Varrock hangs out who can send people to the essence. */
const AUBURY = { x: 3253, z: 3402, level: 0 };
/** Value of the quest variable once the wizards trust you. */
const RUNE_MYSTERIES_DONE = 6;

const level = (bot: Bot) => bot.player.levels[PlayerStat.MINING];
const knowsEssence = (bot: Bot) => (bot.player.getVar(varpId('runemysteries')) as number) >= RUNE_MYSTERIES_DONE;
const isWithEssence = (bot: Bot) => bot.player.x >> 6 === 45 && bot.player.z >> 6 === 75;

const pickaxesFor = (bot: Bot) => PICKAXES.filter(([, needed]) => needed <= level(bot)).map(([name]) => name);
const spotsFor = (bot: Bot, ore: Ore) => spotsOf('rock', ...ore.rocks).filter(spot => spot.minLevel <= Math.max(level(bot), ore.level));
/** What this bot could go and mine, hardest first. */
const oresFor = (bot: Bot) => [...ORES.filter(ore => ore.level <= level(bot) && spotsFor(bot, ore).length > 0), ...(knowsEssence(bot) ? [ESSENCE] : [])];

/** What each bot is up to, to be able to tell people. */
const doing: WeakMap<Bot, string> = new WeakMap();

const mining: Activity = {
    name: 'mining',
    tags: ['skilling', 'gathering', 'calm'],
    skill: PlayerStat.MINING,

    targets: bot =>
        oresFor(bot)
            .filter(ore => ore.fun > 0.1)
            .map(ore => ore.name),
    appeal: bot => (canGetTool(bot, pickaxesFor(bot)) ? 1 : 0),
    describe: bot => doing.get(bot) ?? 'going mining',

    *run(bot, session) {
        doing.set(bot, 'getting ready to go mining');
        const { order } = session;
        const wish = wished(order, [...ORES, ESSENCE], ore => ore.name);
        if (wish === null) {
            return session.fail(`you do not know where to mine "${order.target}"`);
        }
        if (wish && wish.level > level(bot)) {
            return session.fail(`you need level ${wish.level} mining for ${wish.name} and have ${level(bot)}`);
        }
        if (wish === ESSENCE && !knowsEssence(bot)) {
            return session.fail('you have not done the rune mysteries quest, so nobody will take you to the rune essence');
        }

        const plan = wish === ESSENCE ? { ore: ESSENCE, spot: null } : choosePlace(bot, order, wish ? [wish] : inOrderOfTaste(bot, oresFor(bot)));
        if (!plan) {
            return session.fail(`there is no good place to mine ${wish?.name ?? 'anything'}${order.place ? ` near ${order.place.name}` : ''} that you can get to, or it is too crowded`);
        }
        const pickaxe = yield* getTool(bot, session, pickaxesFor(bot));
        if (!pickaxe) {
            return;
        }
        yield* wield(bot, pickaxe);

        if (plan.spot) {
            yield* mineRocks(bot, session, pickaxe, plan.ore, plan.spot);
        } else {
            yield* mineEssence(bot, session, pickaxe);
        }
        doing.delete(bot);
    }
};

/** Everything a bot could mine, in the order in which it feels like doing it. */
function inOrderOfTaste(bot: Bot, ores: Ore[]): Ore[] {
    const { greedy } = bot.persona;
    return ores
        .map((ore, index) => ({ ore, score: (ore.fun * (ore.level >= 30 ? 0.5 + greedy : 1) * (0.3 + bot.random())) / (1 + index * 0.35) }))
        .sort((a, b) => b.score - a.score)
        .map(({ ore }) => ore);
}

/** Finds a place for the first of these ores that can be had. A null spot means that a wizard has to take us there. */
function choosePlace(bot: Bot, order: Order, ores: Ore[]): { ore: Ore; spot: Spot | null } | null {
    for (const ore of ores) {
        if (ore === ESSENCE) {
            if (bot.chance(nearness(bot, AUBURY, 250))) {
                return { ore, spot: null };
            }
            continue;
        }
        const spot = chooseWorkplace(bot, order, spotsFor(bot, ore), { weight: spot => Math.sqrt(rocksAt(spot, ore)) });
        if (spot) {
            return { ore, spot };
        }
    }
    return null;
}

const rocksAt = (spot: Spot, ore: Ore) => ore.rocks.reduce((sum, rock) => sum + (spot.counts[rock] ?? 0), 0);
const typesOf = (ore: Ore) => new Set(ore.rocks.map(locId));

function* mineRocks(bot: Bot, session: Session, pickaxe: string, ore: Ore, start: Spot): Flow<void> {
    const { pack } = bot;
    const { order } = session;
    const wanted = typesOf(ore);
    // when what we came for takes minutes to grow back, there is always coal to kill the time with
    const pastime = ore.regrowth >= 200 && level(bot) >= COAL.level ? typesOf(COAL) : new Set<number>();
    const products = new Set([...ore.ores, ...(pastime.size > 0 ? COAL.ores : [])]);
    const mined = () => ore.ores.reduce((sum, item) => sum + pack.count(item), 0);
    const goal = order.amount ?? Infinity;

    let spot = start;
    const banks = order.amount !== undefined || isWorthBanking(bot, spot, ore.ores[0]);
    let total = 0;
    let lastSeen = World.currentTick;

    while (session.going) {
        if (!pack.has(pickaxe) && !pack.wears(pickaxe) && !(yield* regainTool(bot, pickaxe))) {
            // blown up, or lost for good
            const other = yield* getTool(bot, session, pickaxesFor(bot));
            if (!other) {
                break;
            }
            pickaxe = other;
        }
        if (pack.free < 5 && mined() === 0 && !(yield* bankTrip(bot, session, [{ item: pickaxe, amount: 1, optional: true }]))) {
            if (session.going) {
                session.fail('you could not get to a bank');
            }
            break;
        }
        doing.set(bot, `on your way to ${spot.name} to mine ${ore.name}`);
        if (!(yield* travel(bot, session, spot, spot.radius))) {
            if (session.going) {
                session.fail(`you could not get to ${spot.name}`);
            }
            break;
        }

        doing.set(bot, `mining ${ore.name} at ${spot.name}`);
        lastSeen = World.currentTick;
        const patience = Math.max(100, ore.regrowth * 1.5);
        while (session.going && !pack.isFull && total < goal && isAtSpot(bot, spot) && (pack.has(pickaxe) || pack.wears(pickaxe)) && World.currentTick - lastSeen < patience) {
            const before = mined();
            let rock = chooseRock(bot, wanted, spot);
            if (rock) {
                lastSeen = World.currentTick;
            } else {
                rock = chooseRock(bot, pastime, spot);
            }
            if (rock) {
                yield* harvest(bot, rock, 'mine', () => pack.isFull || !session.going);
                yield* rest(1 + Math.floor(bot.random() * (1 + 4 * bot.attention.absorption)));
            } else {
                // stare at the empty rocks
                yield* rest(bot.between(2, 5));
            }
            total += Math.max(0, mined() - before);
        }

        const done = !session.going || total >= goal;
        if (calledAway(session)) {
            break;
        }
        if (!done && World.currentTick - lastSeen >= patience) {
            // others keep getting there first, see if it is quieter somewhere else
            const other = chooseWorkplace(bot, order, spotsFor(bot, ore), { weight: candidate => (candidate === spot ? 0.1 : 1) });
            if (other && other !== spot) {
                bot.cortex.journal.add(`you leave ${spot.name}, there is too little ${ore.name} for everybody`);
                spot = other;
            }
            continue;
        }
        if (banks && (done || pack.isFull)) {
            doing.set(bot, `bringing ${ore.name} to the bank`);
            if (!(yield* bankTrip(bot, session, [{ item: pickaxe, amount: 1, optional: true }], bankOf(bot, spot))) && session.going) {
                session.fail('you could not get to a bank');
                break;
            }
        } else if (!done && pack.isFull) {
            yield* dropAll(bot, type => products.has(type.debugname ?? ''));
            if (pack.isFull) {
                // full of other things
                yield* bankTrip(bot, session, [{ item: pickaxe, amount: 1, optional: true }], bankOf(bot, spot));
            }
        }
        if (done) {
            break;
        }
    }
    session.enough(total > 0 ? `you mined ${total} ${ore.name} at ${spot.name}` : undefined);
}

/** The nearest rock with something in it, but rather not one that somebody else is already working on. */
function chooseRock(bot: Bot, types: ReadonlySet<number>, spot: Spot): Loc | null {
    if (types.size === 0) {
        return null;
    }
    const { eyes } = bot;
    const taken = new Set(eyes.players(other => other.target instanceof Loc).map(other => other.target as Loc));
    let best: { rock: Loc; score: number } | null = null;
    for (const rock of eyes.locs(loc => types.has(loc.type) && !isAvoided(bot, loc), spot.radius + 4, spot)) {
        const score = eyes.distanceTo(rock) + (taken.has(rock) ? 4 : 0) + bot.random() * 1.5;
        if (!best || score < best.score) {
            best = { rock, score };
        }
    }
    return best?.rock ?? null;
}

/** Lets the wizard take us to the essence, fills up, and walks back through the portal. */
function* mineEssence(bot: Bot, session: Session, pickaxe: string): Flow<void> {
    const { pack, eyes, hands } = bot;
    const goal = session.order.amount ?? Infinity;
    const stones = typesOf(ESSENCE);
    const bank = bankById('varrock_east');
    const loads: Load[] = [{ item: pickaxe, amount: 1, optional: true }];
    const essence = objId('blankrune');
    let total = 0;
    let mishaps = 0;

    while (session.going && total < goal) {
        if (!isWithEssence(bot)) {
            if (pack.free < 20 && !(yield* bankTrip(bot, session, loads, bank))) {
                if (session.going) {
                    session.fail('you could not get to a bank');
                }
                break;
            }
            doing.set(bot, 'on your way to Aubury, who takes you to the rune essence');
            if (!(yield* travel(bot, session, AUBURY, 4))) {
                if (session.going) {
                    session.fail('you could not get to the rune shop');
                }
                break;
            }
            const aubury = eyes.npc('aubury');
            if (!aubury || !hands.useNpc(aubury, 'teleport')) {
                yield* rest(2);
            } else {
                yield* until(() => isWithEssence(bot), 20);
            }
            if (!isWithEssence(bot) && ++mishaps > 5) {
                session.fail('Aubury would not take you to the rune essence');
                break;
            }
            continue;
        }

        doing.set(bot, 'mining rune essence');
        mishaps = 0;
        const stone = eyes.loc(loc => stones.has(loc.type) && !isAvoided(bot, loc), 40);
        const before = pack.count(essence);
        if (stone && !pack.isFull) {
            yield* harvest(bot, stone, 'mine', () => pack.isFull || !session.going || total + pack.count(essence) - before >= goal, 400);
            total += Math.max(0, pack.count(essence) - before);
            yield* rest(bot.between(1, 4));
        } else if (!stone) {
            yield* rest(2);
        }
        if (pack.isFull || total >= goal || !session.going) {
            doing.set(bot, 'bringing rune essence to the bank');
            if (!calledAway(session) && !(yield* bankTrip(bot, session, loads, bank))) {
                if (session.going) {
                    session.fail('you could not find the way out of the essence mine');
                }
                break;
            }
        }
    }
    session.enough(total > 0 ? `you mined ${total} rune essence` : undefined);
}

export default [mining];
