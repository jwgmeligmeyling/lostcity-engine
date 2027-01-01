import Crowd from '#/bots/atlas/Crowd.js';
import { Spot, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { Place } from '#/bots/body/Eyes.js';
import { objId } from '#/bots/ids.js';
import { Activity, Session } from '#/bots/life/Activity.js';
import { AXES, chop, TREES, typesOf } from '#/bots/life/activities/woodcutting.js';
import { worth } from '#/bots/lore/prices.js';
import { Flow, rest } from '#/bots/nervous/Flow.js';
import { nearestBank } from '#/bots/skills/bank.js';
import { take } from '#/bots/skills/fight.js';
import { findRow, lightFire } from '#/bots/skills/fires.js';
import { bankTrip, calledAway, canGetTool, canSupply, chooseWorkplace, getSupplies, getTool, isAtSpot, Supply, travel, wished } from '#/bots/skills/gather.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

interface Fuel {
    name: string;
    level: number;
    log: string;
}

/** Best first. */
const FUELS: Fuel[] = TREES.map(({ log, level }) => ({ name: log === 'logs' ? 'normal logs' : log.replace('_', ' '), level, log }));
const TINDERBOX: Supply = { item: 'tinderbox', amount: 1 };

/** Not worth starting for less than this many logs. */
const PLENTY = 15;

const level = (bot: Bot) => bot.player.levels[PlayerStat.FIREMAKING];
/** What we could burn right away. */
const fuelsFor = (bot: Bot) => FUELS.filter(fuel => fuel.level <= level(bot) && bot.pack.owned(fuel.log) > 0);
/** What we could cut and burn on the spot, which is how everybody starts out. */
const treesFor = (bot: Bot) => TREES.filter(tree => tree.level <= Math.min(level(bot), bot.player.levels[PlayerStat.WOODCUTTING], 30));

/** What each bot is up to, to be able to tell people. */
const doing: WeakMap<Bot, string> = new WeakMap();

const firemaking: Activity = {
    name: 'firemaking',
    tags: ['skilling', 'calm'],
    skill: PlayerStat.FIREMAKING,

    targets: bot => [...new Set([...fuelsFor(bot).map(fuel => fuel.name), ...treesFor(bot).map(tree => FUELS.find(fuel => fuel.log === tree.log)!.name)])],
    appeal(bot) {
        if (!canSupply(bot, [TINDERBOX])) {
            return 0;
        }
        const fuel = favourite(bot);
        return fuel && bot.pack.owned(fuel.log) >= PLENTY ? 0.7 : level(bot) < 40 && canGetTool(bot, AXES) ? 0.2 : 0;
    },
    describe: bot => doing.get(bot) ?? 'going to light some fires',

    *run(bot, session) {
        doing.set(bot, 'getting ready to light some fires');
        const { pack } = bot;
        const { order } = session;

        const wish = wished(order, FUELS, fuel => fuel.name);
        if (wish === null) {
            return session.fail(`you do not know how to burn "${order.target}"`);
        }
        if (wish && wish.level > level(bot)) {
            return session.fail(`you need level ${wish.level} firemaking for ${wish.name} and have ${level(bot)}`);
        }
        if (!(yield* getSupplies(bot, session, [TINDERBOX]))) {
            return;
        }

        const goal = order.amount ?? Infinity;
        const fuel = wish ?? favourite(bot);
        if (fuel && pack.owned(fuel.log) >= Math.min(goal, wish ? 1 : PLENTY)) {
            yield* burnStock(bot, session, fuel);
        } else {
            yield* cutAndBurn(bot, session, wish ?? null);
        }
        doing.delete(bot);
    }
};

/** The logs we would like to burn: the best ones, unless they are worth too much for that. */
function favourite(bot: Bot): Fuel | null {
    const limit = 40 + 400 * (1 - bot.persona.greedy) ** 2;
    const options = fuelsFor(bot).filter(({ log }) => bot.pack.owned(log) >= PLENTY && worth(objId(log)) <= limit);
    return options[0] ?? fuelsFor(bot).find(({ log }) => worth(objId(log)) <= limit) ?? null;
}

/** Load after load from the bank, in lines through the street. */
function* burnStock(bot: Bot, session: Session, fuel: Fuel): Flow<void> {
    const { pack } = bot;
    const { order } = session;
    const bank = nearestBank(bot, order.place);
    if (!bank) {
        return session.fail('there is no bank that you can get to');
    }
    Crowd.leave(bot.player.username);
    const goal = order.amount ?? Infinity;
    let total = 0;

    while (session.going && total < goal && pack.owned(fuel.log) > 0) {
        if (!pack.has(fuel.log)) {
            doing.set(bot, `getting ${fuel.name} from the bank to burn`);
            const amount = goal === Infinity ? 'fill' : Math.min(27, goal - total);
            const loaded = yield* bankTrip(
                bot,
                session,
                [
                    { item: 'tinderbox', amount: 1 },
                    { item: fuel.log, amount, optional: true }
                ],
                bank
            );
            if (!loaded || !pack.has(fuel.log)) {
                if (session.going) {
                    session.fail('you could not get your logs from the bank');
                }
                break;
            }
        }
        doing.set(bot, `burning ${fuel.name} near ${bank.name}`);
        const lit = yield* burnAll(bot, session, fuel, bank, goal - total);
        total += lit;
        if (lit === 0) {
            if (session.going) {
                session.fail(`there is no room for fires near ${bank.name}`);
            }
            break;
        }
    }
    session.enough(total > 0 ? `you burned ${total} ${fuel.name} near ${bank.name}` : undefined);
}

/** Cuts an inventory full and sets fire to it right there. */
function* cutAndBurn(bot: Bot, session: Session, wish: Fuel | null): Flow<void> {
    const { pack } = bot;
    const { order } = session;
    const tree = wish ? treesFor(bot).find(({ log }) => log === wish.log) : treesFor(bot)[0];
    if (!tree) {
        return session.fail(`you have no ${wish?.name ?? 'logs'} to burn`);
    }
    const fuel = FUELS.find(({ log }) => log === tree.log)!;
    const spot = chooseWorkplace(bot, order, spotsOf('tree', ...tree.locs));
    if (!spot) {
        return session.fail(`you have no ${fuel.name}, and there is no good place to cut some`);
    }
    if (!(yield* getTool(bot, session, AXES))) {
        return;
    }

    const goal = order.amount ?? Infinity;
    let total = 0;
    while (session.going && total < goal) {
        doing.set(bot, `cutting ${fuel.name} to burn at ${spot.name}`);
        yield* fetchLogs(bot, session, spot, typesOf(tree), fuel, goal - total);
        if (!session.going || !pack.has(fuel.log)) {
            if (session.going) {
                session.fail(`you could not cut any ${fuel.name} at ${spot.name}`);
            }
            break;
        }
        doing.set(bot, `burning the ${fuel.name} you cut at ${spot.name}`);
        const lit = yield* burnAll(bot, session, fuel, spot, goal - total);
        total += lit;
        if (lit === 0) {
            if (session.going) {
                session.fail(`there is no room for fires at ${spot.name}`);
            }
            break;
        }
    }
    session.enough(total > 0 ? `you cut and burned ${total} ${fuel.name} at ${spot.name}` : undefined);
}

/** Cuts until we can not carry any more, or have enough for what is left to do. */
function* fetchLogs(bot: Bot, session: Session, spot: Spot, types: ReadonlySet<number>, fuel: Fuel, wanted: number): Flow<void> {
    const { pack } = bot;
    const enough = () => !session.going || pack.isFull || pack.count(fuel.log) >= wanted;
    for (let attempt = 0; attempt < 5 && !enough(); attempt++) {
        if (pack.free < 5 && !(yield* bankTrip(bot, session, [TINDERBOX, ...AXES.filter(axe => pack.has(axe)).map(axe => ({ item: axe, amount: 1 }))]))) {
            return;
        }
        if (!(yield* travel(bot, session, spot, spot.radius))) {
            return;
        }
        while (!enough() && isAtSpot(bot, spot)) {
            yield* chop(bot, types, spot, enough);
        }
    }
}

/** Burns the logs we carry in lines around a place. Returns how many fires that made. */
function* burnAll(bot: Bot, session: Session, fuel: Fuel, around: Place, most: number): Flow<number> {
    const { pack, eyes } = bot;
    let lit = 0;
    let setbacks = 0;
    while (session.going && lit < most && pack.has(fuel.log) && pack.has('tinderbox') && setbacks < 5) {
        const start = findRow(bot, around, Math.min(pack.count(fuel.log), most - lit));
        if (!start || !(yield* travel(bot, session, start))) {
            setbacks++;
            yield* rest(bot.between(3, 6));
            continue;
        }

        const before = lit;
        while (session.going && lit < most && pack.has(fuel.log)) {
            const result = yield* lightFire(bot, fuel.log);
            if (result === 'lit') {
                lit++;
                if (bot.chance(0.3 + bot.attention.absorption * 0.3)) {
                    yield* rest(bot.between(1, 3));
                }
                continue;
            }
            // interrupted attempts leave the logs on the ground
            const dropped = eyes.obj(obj => obj.type === objId(fuel.log) && eyes.distanceTo(obj) === 0, 1);
            if (dropped) {
                yield* take(bot, dropped);
            }
            if (result === 'blocked' || ++setbacks > 5) {
                // the end of the line, or somebody else's fire
                break;
            }
        }
        if (lit === before) {
            setbacks++;
        } else {
            setbacks = 0;
        }
        if (calledAway(session)) {
            break;
        }
    }
    return lit;
}

export default [firemaking];
