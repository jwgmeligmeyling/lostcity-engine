import { Spot, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { objName } from '#/bots/ids.js';
import { Activity } from '#/bots/life/Activity.js';
import { Flow, rest } from '#/bots/nervous/Flow.js';
import { bankOf, bankTrip, calledAway, canGetTool, chooseWorkplace, dropAll, findAtSpot, getTool, harvest, isAtSpot, isWorthBanking, regainTool, travel, wield, wished } from '#/bots/skills/gather.js';
import LocType from '#/cache/config/LocType.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** Best first. Any axe can be used at any level. */
export const AXES = ['rune_axe', 'adamant_axe', 'mithril_axe', 'black_axe', 'steel_axe', 'iron_axe', 'bronze_axe'];

export interface Tree {
    name: string;
    level: number;
    locs: string[];
    log: string;
}

/** Hardest first. */
export const TREES: Tree[] = [
    { name: 'magic trees', level: 75, locs: ['magictree'], log: 'magic_logs' },
    { name: 'yew trees', level: 60, locs: ['yewtree'], log: 'yew_logs' },
    { name: 'maple trees', level: 45, locs: ['mapletree'], log: 'maple_logs' },
    { name: 'willow trees', level: 30, locs: ['willowtree'], log: 'willow_logs' },
    { name: 'oak trees', level: 15, locs: ['oaktree'], log: 'oak_logs' },
    { name: 'normal trees', level: 1, locs: ['tree', 'tree2', 'tree3', 'lighttree', 'lighttree2', 'evergreen'], log: 'logs' }
];

const level = (bot: Bot) => bot.player.baseLevels[PlayerStat.WOODCUTTING];
const treesFor = (bot: Bot) => TREES.filter(tree => tree.level <= level(bot) && spotsOf('tree', ...tree.locs).length > 0);

/** What each bot is cutting right now, to be able to tell people. */
const cutting: WeakMap<Bot, { tree: Tree; place: string; banking: boolean }> = new WeakMap();

const woodcutting: Activity = {
    name: 'woodcutting',
    tags: ['skilling', 'gathering', 'calm'],
    skill: PlayerStat.WOODCUTTING,

    targets: bot => treesFor(bot).map(tree => tree.name),
    appeal: bot => (canGetTool(bot, AXES) ? 1 : 0),
    describe(bot) {
        const now = cutting.get(bot);
        return !now ? 'going woodcutting' : now.banking ? `bringing ${objName(ObjType.getId(now.tree.log)).toLowerCase()} to the bank` : `cutting ${now.tree.name} at ${now.place}`;
    },

    *run(bot, session) {
        const { pack } = bot;
        const { order } = session;
        cutting.delete(bot);

        const options = treesFor(bot);
        const wish = wished(order, TREES, tree => tree.name);
        if (wish === null) {
            return session.fail(`you do not know where to cut "${order.target}"`);
        }
        if (wish && !options.includes(wish)) {
            return session.fail(`you need level ${wish.level} woodcutting for ${wish.name} and have ${level(bot)}`);
        }
        // the hardest trees make money, the ones just below that are faster experience
        const tree = wish ?? (bot.chance(0.65) || options.length < 2 ? options[0] : options[1]);
        const spot = chooseWorkplace(bot, order, spotsOf('tree', ...tree.locs));
        if (!spot) {
            return session.fail(`there is no good place for ${tree.name}${order.place ? ` near ${order.place.name}` : ''}, or it is too crowded`);
        }

        cutting.set(bot, { tree, place: spot.name, banking: false });
        let axe = yield* getTool(bot, session, AXES);
        if (!axe) {
            return;
        }
        yield* wield(bot, axe);

        // cheap logs are not worth the walk
        const banks = order.amount !== undefined || (spot.bankDistance > 0 && spot.bankDistance <= 60) || isWorthBanking(bot, spot, tree.log);
        const types = typesOf(tree);
        const log = ObjType.getId(tree.log);
        const goal = order.amount ?? Infinity;
        let total = 0;

        while (session.going) {
            const holds = (tool: string) => pack.has(tool) || pack.wears(tool);
            if (!holds(axe) && !(yield* regainTool(bot, axe))) {
                // broken, or lost for good
                const other = yield* getTool(bot, session, AXES);
                if (!other) {
                    break;
                }
                axe = other;
            }
            const loads = [{ item: axe, amount: 1, optional: true }];
            if (pack.free < 5 && !pack.has(tree.log) && !(yield* bankTrip(bot, session, loads))) {
                if (session.going) {
                    session.fail('you could not get to a bank');
                }
                break;
            }
            if (!(yield* travel(bot, session, spot, spot.radius))) {
                if (session.going) {
                    session.fail(`you could not get to ${spot.name}`);
                }
                break;
            }

            while (!pack.isFull && session.going && isAtSpot(bot, spot) && total < goal && holds(axe)) {
                const before = pack.count(log);
                yield* chop(bot, types, spot, () => !session.going || total + pack.count(log) - before >= goal);
                total += Math.max(0, pack.count(log) - before);
            }

            const done = !session.going || total >= goal;
            if (calledAway(session) || (!done && !pack.isFull)) {
                // we have somewhere else to be, or ended up somewhere else and should go back
                continue;
            }
            if (banks) {
                cutting.set(bot, { tree, place: spot.name, banking: true });
                yield* bankTrip(bot, session, loads, bankOf(bot, spot));
                cutting.set(bot, { tree, place: spot.name, banking: false });
            } else if (!done) {
                yield* dropAll(bot, type => type.id === log);
            }
            if (done) {
                break;
            }
        }
        cutting.delete(bot);
        session.enough(total > 0 ? `you cut ${total} ${objName(log).toLowerCase()} at ${spot.name}` : undefined);
    }
};

export const typesOf = (tree: Tree): ReadonlySet<number> => new Set(tree.locs.map(name => LocType.getId(name)));

/** Cuts one tree until it falls, we have enough, or something else happens. */
export function* chop(bot: Bot, types: ReadonlySet<number>, spot: Spot, enough: () => boolean): Flow<void> {
    const tree = findAtSpot(bot, types, spot);
    if (!tree) {
        // all of them are gone, wait for one to grow back
        yield* rest(bot.between(2, 6));
        return;
    }
    yield* harvest(bot, tree, 'chop down', () => bot.pack.isFull || enough());
    // it takes a moment to see that it is gone and find another one, more when we are not paying attention
    yield* rest(1 + Math.floor(bot.random() * (1 + 5 * bot.attention.absorption)));
}

export default [woodcutting];
