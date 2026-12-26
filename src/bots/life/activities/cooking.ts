import { Spot, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { locId, varpId } from '#/bots/ids.js';
import { Activity } from '#/bots/life/Activity.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { bankOf, bankTrip, calledAway, chooseWorkplace, dropAll, nearness, travel, wished } from '#/bots/skills/gather.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

interface Dish {
    name: string;
    level: number;
    raw: string;
    cooked: string;
}

/** Hardest first. */
const DISHES: Dish[] = [
    { name: 'sharks', level: 80, raw: 'raw_shark', cooked: 'shark' },
    { name: 'swordfish', level: 45, raw: 'raw_swordfish', cooked: 'swordfish' },
    { name: 'bass', level: 43, raw: 'raw_bass', cooked: 'bass' },
    { name: 'lobsters', level: 40, raw: 'raw_lobster', cooked: 'lobster' },
    { name: 'tuna', level: 30, raw: 'raw_tuna', cooked: 'tuna' },
    { name: 'salmon', level: 25, raw: 'raw_salmon', cooked: 'salmon' },
    { name: 'pike', level: 20, raw: 'raw_pike', cooked: 'pike' },
    { name: 'cod', level: 18, raw: 'raw_cod', cooked: 'cod' },
    { name: 'trout', level: 15, raw: 'raw_trout', cooked: 'trout' },
    { name: 'mackerel', level: 10, raw: 'raw_mackerel', cooked: 'mackerel' },
    { name: 'herring', level: 5, raw: 'raw_herring', cooked: 'herring' },
    { name: 'sardines', level: 1, raw: 'raw_sardine', cooked: 'sardine' },
    { name: 'anchovies', level: 1, raw: 'raw_anchovies', cooked: 'anchovies' },
    { name: 'shrimps', level: 1, raw: 'raw_shrimp', cooked: 'shrimp' },
    { name: 'chicken', level: 1, raw: 'raw_chicken', cooked: 'cooked_chicken' },
    { name: 'beef', level: 1, raw: 'raw_beef', cooked: 'cooked_meat' },
    { name: 'rat meat', level: 1, raw: 'raw_rat_meat', cooked: 'cooked_meat' },
    { name: 'bear meat', level: 1, raw: 'raw_bear_meat', cooked: 'cooked_meat' }
];

/** Not worth walking to a stove for less than this. */
const PLENTY = 10;

/** The range in Lumbridge castle, which the cook only lets you use after you have helped him. */
const COOKS_RANGE = 'cooksquestrange';
const COOKS_QUEST_DONE = 2;

const level = (bot: Bot) => bot.player.levels[PlayerStat.COOKING];
/** What we have the ingredients and the level for, most plentiful first. */
const dishesFor = (bot: Bot, least: number = 1) =>
    DISHES.map(dish => ({ dish, count: bot.pack.owned(dish.raw) }))
        .filter(({ dish, count }) => dish.level <= level(bot) && count >= least)
        .sort((a, b) => b.count - a.count);

/** What each bot is up to, to be able to tell people. */
const doing: WeakMap<Bot, string> = new WeakMap();

const cooking: Activity = {
    name: 'cooking',
    tags: ['skilling', 'calm'],
    skill: PlayerStat.COOKING,

    targets: bot => dishesFor(bot).map(({ dish }) => dish.name),
    appeal(bot) {
        const [most] = dishesFor(bot, PLENTY);
        return most ? Math.min(1.2, 0.4 + most.count / 60) : 0;
    },
    describe: bot => doing.get(bot) ?? 'going to cook something',

    *run(bot, session) {
        doing.set(bot, 'getting ready to cook something');
        const { pack } = bot;
        const { order } = session;

        const wish = wished(order, DISHES, dish => (dish.name === 'beef' ? 'beef meat' : dish.name));
        if (wish === null) {
            return session.fail(`you do not know how to cook "${order.target}"`);
        }
        if (wish && wish.level > level(bot)) {
            return session.fail(`you need level ${wish.level} cooking for ${wish.name} and have ${level(bot)}`);
        }
        const dish = wish ?? favourite(bot);
        if (!dish || pack.owned(dish.raw) === 0) {
            return session.fail(`you have no raw ${dish?.name ?? 'fish or meat'} to cook`);
        }

        const allowed = (bot.player.getVar(varpId('cookquest')) as number) >= COOKS_QUEST_DONE;
        const spots = spotsOf('range').filter(spot => allowed || !spot.counts[COOKS_RANGE]);
        // half of the work is walking back and forth, so close to the bank is what counts
        const spot = chooseWorkplace(bot, order, spots, { capacity: () => 12, weight: spot => nearness(bot, spot, 100) / (0.3 + spot.bankDistance / 25) });
        if (!spot) {
            return session.fail(`there is no range that you can use${order.place ? ` near ${order.place.name}` : ''}`);
        }

        const goal = order.amount ?? Infinity;
        let cooked = 0;
        let burnt = 0;
        while (session.going && cooked < goal && pack.owned(dish.raw) > 0) {
            if (!pack.has(dish.raw)) {
                doing.set(bot, `getting raw ${dish.name} from the bank to cook`);
                if (!(yield* bankTrip(bot, session, [{ item: dish.raw, amount: 'fill' }], bankOf(bot, spot)))) {
                    if (session.going) {
                        session.fail('you could not get your food from the bank');
                    }
                    break;
                }
            }
            doing.set(bot, `cooking ${dish.name} at ${spot.name}`);
            if (!(yield* travel(bot, session, spot, 1))) {
                if (session.going) {
                    session.fail(`you could not get to ${spot.name}`);
                }
                break;
            }
            const result = yield* cookAll(bot, dish, spot, done => !session.going || cooked + done >= goal);
            cooked += result.cooked;
            burnt += result.burnt;
            if (result.stuck) {
                session.fail(`you could not use ${spot.name}`);
                break;
            }
            if (!calledAway(session)) {
                // nobody wants to look at that
                yield* dropAll(bot, type => type.debugname?.startsWith('burnt'));
            }
        }

        if (!calledAway(session) && pack.has(dish.cooked)) {
            doing.set(bot, `bringing the ${dish.name} to the bank`);
            yield* bankTrip(bot, session, [], bankOf(bot, spot));
        }
        doing.delete(bot);
        session.enough(cooked + burnt > 0 ? `you cooked ${cooked} ${dish.name}${burnt > 0 ? ` and burned ${burnt}` : ''} at ${spot.name}` : undefined);
    }
};

/** Something we have plenty of, rather difficult than easy. */
function favourite(bot: Bot): Dish | null {
    const options = dishesFor(bot, 5).map(({ dish, count }) => ({ dish, score: Math.min(count, 100) * (1 + dish.level / 20) * (0.5 + bot.random()) }));
    return options.sort((a, b) => b.score - a.score)[0]?.dish ?? dishesFor(bot)[0]?.dish ?? null;
}

/** Puts what we carry on the stove, one at a time, until there have been enough good ones. */
function* cookAll(bot: Bot, dish: Dish, spot: Spot, enough: (cooked: number) => boolean): Flow<{ cooked: number; burnt: number; stuck: boolean }> {
    const { pack, hands, eyes } = bot;
    const stoves = new Set(Object.keys(spot.counts).map(locId));
    const raw = pack.count(dish.raw);
    const good = pack.count(dish.cooked);
    // counted from what we hold, because we do not always get to see the moment it is done
    const cooked = () => Math.max(0, pack.count(dish.cooked) - good);
    const burnt = () => Math.max(0, raw - pack.count(dish.raw) - cooked());
    let failures = 0;

    while (pack.has(dish.raw) && !enough(cooked()) && failures < 6 && eyes.at(spot, 15)) {
        yield* hands.free();
        const left = pack.count(dish.raw);
        const stove = eyes.loc(stoves);
        const wake = stove && hands.useItemOnLoc(pack.slot(dish.raw), stove) ? yield* until(() => pack.count(dish.raw) < left, 8) : 'timeout';
        if (wake === 'disturbed') {
            // whatever is on the fire will be done by the time we look again
            yield* rest(3);
        }
        if (pack.count(dish.raw) < left) {
            failures = 0;
            // most people wait for the last one before they click on the next
            yield* rest(bot.chance(0.7) ? 1 : bot.between(2, 5));
        } else {
            failures++;
            yield* rest(1);
        }
    }
    return { cooked: cooked(), burnt: burnt(), stuck: failures >= 6 };
}

export default [cooking];
