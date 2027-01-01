import { Spot, spot } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { Place } from '#/bots/body/Eyes.js';
import { locDebugName, varpId } from '#/bots/ids.js';
import { Activity } from '#/bots/life/Activity.js';
import { findTarget, placesFor } from '#/bots/life/targets.js';
import { Flow, rest } from '#/bots/nervous/Flow.js';
import { health } from '#/bots/skills/fight.js';
import { eatUp, packFood } from '#/bots/skills/provisions.js';
import Loc from '#/engine/entity/Loc.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import Environment from '#/util/Environment.js';

/** One way to take an obstacle: what to click, and the tile to do that from. */
interface Lane {
    loc: string;
    at: [x: number, z: number];
    stand: [x: number, z: number];
}

interface Obstacle {
    /** Floor it starts on. */
    level: number;
    /** Some have room for several people next to each other. */
    lanes: Lane[];
    /** Whether we made it to the other side. */
    over: (here: Place) => boolean;
}

interface Course {
    name: string;
    level: number;
    spot: Spot;
    /** Hitpoints worth of food to bring. */
    food: number;
    /** In order. The last one completes the lap. */
    obstacles: Obstacle[];
    /** Not everybody is allowed in. */
    open?: (bot: Bot) => boolean;
}

const lane = (loc: string, at: Lane['at'], stand: Lane['stand']): Lane => ({ loc, at, stand });

/** Easiest first. */
const COURSES: Course[] = [
    {
        name: 'gnome stronghold course',
        level: 1,
        spot: spot('agility_gnome'),
        food: 0,
        obstacles: [
            { level: 0, lanes: [lane('gnome_log_balance1', [2474, 3435], [2474, 3436])], over: ({ z }) => z <= 3430 },
            { level: 0, lanes: [2471, 2473, 2475].map(x => lane('obstical_net2', [x, 3425], [x, 3426])), over: ({ level }) => level === 1 },
            { level: 1, lanes: [lane('gnome_tree_branch_1', [2473, 3422], [2473, 3423])], over: ({ level }) => level === 2 },
            { level: 2, lanes: [lane('balancing_rope', [2478, 3420], [2477, 3420])], over: ({ x }) => x >= 2483 },
            { level: 2, lanes: [lane('climbing_tree', [2486, 3419], [2485, 3419]), lane('climbing_tree2', [2487, 3420], [2486, 3420])], over: ({ level }) => level === 0 },
            { level: 0, lanes: [2483, 2485, 2487].map(x => lane('obstical_net3', [x, 3426], [x, 3425])), over: ({ z }) => z >= 3427 },
            { level: 0, lanes: [lane('loc_154', [2484, 3431], [2484, 3430]), lane('gnome_obstacle_pipe', [2487, 3431], [2487, 3430])], over: ({ z }) => z >= 3436 }
        ]
    },
    {
        name: 'barbarian outpost course',
        level: 35,
        spot: spot('agility_barbarian'),
        food: 40,
        open: bot => bot.player.getVar(varpId('barcrawl')) === 2,
        obstacles: [
            { level: 0, lanes: [lane('barbarian_rope_swing', [2551, 3550], [2551, 3554])], over: ({ z }) => z <= 3550 },
            { level: 0, lanes: [lane('barbarian_log_balance', [2550, 3546], [2551, 3546])], over: ({ x, z }) => x <= 2542 && z === 3546 },
            { level: 0, lanes: [lane('barbarian_obstacle_net', [2538, 3545], [2539, 3546]), lane('barbarian_obstacle_net', [2538, 3545], [2539, 3545])], over: ({ level }) => level === 1 },
            { level: 1, lanes: [lane('balancing_ledge1', [2535, 3547], [2536, 3547])], over: ({ level, x }) => level === 1 && x <= 2532 },
            { level: 0, lanes: [lane('castlecrumbly1', [2536, 3553], [2535, 3553])], over: ({ x }) => x >= 2537 },
            { level: 0, lanes: [lane('castlecrumbly1', [2539, 3553], [2538, 3553])], over: ({ x }) => x >= 2540 },
            { level: 0, lanes: [lane('castlecrumbly1', [2542, 3553], [2541, 3553])], over: ({ x }) => x >= 2543 }
        ]
    },
    {
        name: 'wilderness course',
        level: 52,
        spot: spot('agility_wilderness'),
        food: 100,
        obstacles: [
            { level: 0, lanes: [lane('obstical_pipe2', [3004, 3938], [3004, 3937])], over: ({ z }) => z >= 3950 },
            { level: 0, lanes: [lane('obstical_ropeswing2', [3005, 3952], [3005, 3953])], over: ({ z }) => z >= 3957 && z < 6400 },
            { level: 0, lanes: [lane('wilderness_stepping_stone', [3001, 3960], [3002, 3960])], over: ({ x }) => x <= 2996 },
            { level: 0, lanes: [lane('wilderness_log_balance1', [3001, 3945], [3002, 3945])], over: ({ x, z }) => x <= 2995 && z < 6400 },
            { level: 0, lanes: [2993, 2994, 2995].map(x => lane('wilderness_rocks', [x, 3936], [x, 3937])), over: ({ z }) => z <= 3933 }
        ]
    }
];

const level = (bot: Bot) => bot.player.baseLevels[PlayerStat.AGILITY];

/** Only the brave go running around at level 50 wilderness, where nothing can be teleported away from. */
const dares = (bot: Bot, course: Course) => !course.spot.wilderness || (bot.persona.bravery > 0.55 && bot.player.baseLevels[PlayerStat.HITPOINTS] >= 50);

const coursesFor = (bot: Bot) => COURSES.filter(course => course.level <= level(bot) && (course.open?.(bot) ?? true)).reverse();

/** Where each bot is running, to be able to tell people. */
const running: WeakMap<Bot, { course: Course; laps: number }> = new WeakMap();

const agility: Activity = {
    name: 'agility',
    tags: ['skilling', 'calm'],
    skill: PlayerStat.AGILITY,

    targets: bot => (Environment.node.members ? coursesFor(bot).map(course => course.name) : []),
    appeal(bot) {
        if (!Environment.node.members) {
            return 0;
        }
        // all of it is in the far west, and it does not make a coin
        return bot.player.x < 2760 ? 0.8 : 0.35;
    },
    describe(bot) {
        const now = running.get(bot);
        return !now ? 'on your way to do some agility' : `running laps on the ${now.course.name}${now.laps > 0 ? `, ${now.laps} so far` : ''}`;
    },

    *run(bot, session) {
        const { order } = session;
        if (!Environment.node.members) {
            return session.fail('agility is only for members');
        }

        const options = coursesFor(bot);
        const wish = order.target ? findTarget(COURSES, course => course.name, order.target) : null;
        if (wish && wish.level > level(bot)) {
            return session.fail(`you need level ${wish.level} agility for the ${wish.name} and have ${level(bot)}`);
        }
        if (wish && !options.includes(wish)) {
            return session.fail(`the guards do not let you in at the ${wish.name} before you have done the barcrawl`);
        }
        const near = placesFor(
            order,
            options.map(course => course.spot)
        );
        const course = wish ?? options.find(option => near.includes(option.spot) && (order.place || dares(bot, option)));
        if (!course) {
            return session.fail(`there is no agility course for you near ${order.place?.name ?? 'here'}`);
        }

        running.set(bot, { course, laps: 0 });
        if (course.food > 0) {
            yield* packFood(bot, course.food);
        }

        const { obstacles } = course;
        let laps = 0;
        let index = 0;
        /** Whether we came past the start, so that finishing counts as a lap. */
        let started = false;
        let misfortune = 0;

        while (session.going && laps < (order.amount ?? Infinity)) {
            if (health(bot) < 0.35) {
                yield* eatUp(bot, 0.6);
            }

            index = whereToGoOn(bot, obstacles, index);
            const [way] = obstacles[index].lanes;
            if (!bot.eyes.at({ x: way.stand[0], z: way.stand[1], level: obstacles[index].level }, 20) && !(yield* bot.legs.goTo({ x: way.stand[0], z: way.stand[1], level: obstacles[index].level }, { radius: 3, unless: () => !session.going }))) {
                running.delete(bot);
                return session.going ? session.fail(`you could not get to the ${course.name}`) : undefined;
            }

            const outcome = yield* take(bot, obstacles[index]);
            if (outcome === 'over') {
                misfortune = 0;
                started ||= index === 0;
                index++;
                if (index === obstacles.length) {
                    index = 0;
                    if (started) {
                        laps++;
                        running.set(bot, { course, laps });
                    }
                    started = false;
                }
            } else if (outcome === 'waiting' && ++misfortune > 25) {
                running.delete(bot);
                return session.fail(`you got stuck on the ${course.name}`);
            }
            // look where to go next, slower when we are only half there
            yield* rest(bot.chance(0.12 + bot.attention.absorption * 0.15) ? bot.between(2, 6) : 1);
        }

        running.delete(bot);
        session.enough(`you ran ${laps} ${laps === 1 ? 'lap' : 'laps'} on the ${course.name}`);
    }
};

/**
 * The obstacle to take next. Normally that is the one we were about to do. After a fall it is the last one before it
 * that we can still walk to: back to the net when we fell off the ledge upstairs.
 */
function whereToGoOn(bot: Bot, obstacles: Obstacle[], index: number): number {
    const reachable = (i: number) => {
        const [{ stand }] = obstacles[i].lanes;
        return bot.legs.canReach({ x: stand[0], z: stand[1], level: obstacles[i].level });
    };
    for (let i = index; i >= 0; i--) {
        if (reachable(i)) {
            return i;
        }
    }
    for (let i = index + 1; i < obstacles.length; i++) {
        if (obstacles[i].level === bot.player.level && reachable(i)) {
            return i;
        }
    }
    return 0;
}

/** Takes one obstacle. 'waiting' means that somebody else is on it, or that nothing happened. */
function* take(bot: Bot, obstacle: Obstacle): Flow<'over' | 'fell' | 'waiting'> {
    const { hands, eyes, legs, player } = bot;
    // people take the nearest one, unless there is a queue
    const way = bot.chance(0.75) ? obstacle.lanes.reduce((best, next) => (eyes.distanceTo(tile(next)) < eyes.distanceTo(tile(best)) ? next : best)) : bot.pick(obstacle.lanes);
    if (!(yield* legs.goTo({ ...tile(way), level: obstacle.level }, { timeout: 80 }))) {
        return 'waiting';
    }

    yield* hands.free();
    const loc = eyes.loc((candidate: Loc) => candidate.x === way.at[0] && candidate.z === way.at[1] && locDebugName(candidate.type) === way.loc, 8);
    if (!loc || !hands.useLoc(loc, 1)) {
        yield* rest(2);
        return 'waiting';
    }

    // the body is not ours until we are on the other side, or in the pit below
    const { x, z } = legs.here;
    let still = 0;
    for (let ticks = 0; ticks < 50 && still < 2; ticks++) {
        yield* rest(1);
        still = player.delayed || player.target !== null || player.hasWaypoints() ? 0 : still + 1;
    }
    if (obstacle.over(legs.here)) {
        return 'over';
    }
    return Math.max(Math.abs(player.x - x), Math.abs(player.z - z)) > 1 ? 'fell' : 'waiting';
}

const tile = (way: Lane) => ({ x: way.stand[0], z: way.stand[1] });

export default [agility];
