import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { locDebugName, locId } from '#/bots/ids.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import CategoryType from '#/cache/config/CategoryType.js';
import LocType from '#/cache/config/LocType.js';
import { ParamHelper } from '#/cache/config/ParamHelper.js';
import ParamType from '#/cache/config/ParamType.js';
import type Loc from '#/engine/entity/Loc.js';
import type Player from '#/engine/entity/Player.js';
import { canTravel, reachedLoc } from '#/engine/GameMap.js';
import { CollisionType } from '#/engine/routefinder/index.js';
import World from '#/engine/World.js';

const WEST = 45 << 6;
const SOUTH = 71 << 6;
const SIZE = 64;
/** West, north, east and south, in the order of the angles of a wall. */
const DIRS = [
    [-1, 0],
    [0, 1],
    [1, 0],
    [0, -1]
];

export const isInMaze = (player: Player): boolean => player.x >> 6 === 45 && player.z >> 6 === 71;

/** A step through the maze, by a door or not. */
interface Step {
    x: number;
    z: number;
    door: Loc | null;
}

const indexOf = (x: number, z: number): number => x - WEST + (z - SOUTH) * SIZE;

/** Doors between two tiles, by where you come from and which way you go. Some of them only open from one side. */
function doorsOfMaze(): Map<string, Loc> {
    const doors: Map<string, Loc> = new Map();
    const side = ParamType.getByName('approach_direction');
    for (let x = WEST; x < WEST + SIZE; x += 8) {
        for (let z = SOUTH; z < SOUTH + SIZE; z += 8) {
            for (const loc of World.gameMap.getZone(x, z, 0).getAllLocsSafe()) {
                const type = LocType.get(loc.type);
                if (CategoryType.get(type.category)?.debugname !== 'macro_maze_wall_door') {
                    continue;
                }
                const way = side ? ParamHelper.getIntParam(side.id, type, side.defaultInt) : 0;
                const [dx, dz] = DIRS[loc.angle];
                if (way !== 2) {
                    doors.set(`${loc.x},${loc.z},${loc.angle}`, loc);
                }
                if (way !== 1) {
                    doors.set(`${loc.x + dx},${loc.z + dz},${(loc.angle + 2) % 4}`, loc);
                }
            }
        }
    }
    return doors;
}

/** The way to the shrine in the middle. This is what the maps on fan sites are for. */
function wayToShrine(from: { x: number; z: number }, shrine: Loc): Step[] | null {
    const doors = doorsOfMaze();
    const cameFrom: Map<number, { previous: number; step: Step }> = new Map();
    const start = indexOf(from.x, from.z);
    const queue: Step[] = [{ x: from.x, z: from.z, door: null }];
    const seen: Set<number> = new Set([start]);

    for (let head = 0; head < queue.length; head++) {
        const { x, z } = queue[head];
        if (reachedLoc(0, x, z, shrine.x, shrine.z, shrine.width, shrine.length, 1, shrine.angle, shrine.shape, 0)) {
            const steps: Step[] = [];
            for (let at = indexOf(x, z); at !== start; at = cameFrom.get(at)!.previous) {
                steps.push(cameFrom.get(at)!.step);
            }
            return steps.reverse();
        }
        DIRS.forEach(([dx, dz], dir) => {
            const next = indexOf(x + dx, z + dz);
            if (seen.has(next) || x + dx < WEST || x + dx >= WEST + SIZE || z + dz < SOUTH || z + dz >= SOUTH + SIZE) {
                return;
            }
            const door = doors.get(`${x},${z},${dir}`) ?? null;
            if (door || canTravel(0, x, z, dx, dz, 1, 0, CollisionType.NORMAL)) {
                seen.add(next);
                const step = { x: x + dx, z: z + dz, door };
                cameFrom.set(next, { previous: indexOf(x, z), step });
                queue.push(step);
            }
        });
    }
    return null;
}

/** Finds the shrine in the middle of the maze and touches it. */
export function* solveMaze(bot: Bot): Flow<void> {
    const { player, hands, eyes, cortex } = bot;
    cortex.journal.add('a mysterious old man put you in a maze, you have to find the shrine in the middle');
    yield* until(() => hands.canContinue, 5);
    yield* talk(bot);

    const shrineType = locId('macro_maze_complete');
    const deadline = World.currentTick + 1500;
    while (isInMaze(player) && World.currentTick < deadline) {
        yield* hands.free();
        if (hands.canContinue) {
            // "I don't think that's the right way."
            yield* talk(bot, [], 10);
            continue;
        }
        bot.spend(50);
        const shrine = shrineAt(shrineType);
        const way = shrine && wayToShrine(player, shrine);
        if (!way) {
            // in the middle of a wall or a door, or everything has changed
            hands.walk(player.x + bot.between(-1, 1), player.z + bot.between(-1, 1));
            yield* rest(3);
            continue;
        }

        const next = way.findIndex(step => step.door !== null);
        if (next === -1) {
            if (hands.useLoc(shrine, 'touch')) {
                yield* until(() => !isInMaze(player), way.length + 20);
            }
            yield* rest(1);
            continue;
        }
        const before = next === 0 ? player : way[next - 1];
        if (next > 0 && !(player.x === before.x && player.z === before.z)) {
            hands.walk(before.x, before.z);
            yield* until(() => player.x === before.x && player.z === before.z, next + 6);
            if (player.x !== before.x || player.z !== before.z) {
                continue;
            }
        }
        if (bot.chance(0.25)) {
            // which way was it again?
            yield* rest(bot.between(1, 4));
        }
        const { door, x, z } = way[next];
        if (door && eyes.stillThere(door, door.type) && hands.useLoc(door, 'open')) {
            yield* until(() => (player.x === x && player.z === z && !player.delayed) || hands.canContinue, 8);
        }
        yield* rest(1);
    }
    if (!isInMaze(player)) {
        cortex.journal.add('you found the middle of the maze and were sent back with a reward');
        bot.trace('event', 'out of the maze');
    }
}

function shrineAt(type: number): Loc | null {
    const x = 2911;
    const z = 4575;
    for (const loc of World.gameMap.getZone(x, z, 0).getAllLocsSafe()) {
        if (loc.type === type) {
            return loc;
        }
    }
    throw new Error(`There is no ${locDebugName(type)} in the maze`);
}
