import type Bot from '#/bots/Bot.js';
import { Place } from '#/bots/body/Eyes.js';
import { ItemRef } from '#/bots/body/Pack.js';
import { locId, objId } from '#/bots/ids.js';
import { Flow, until } from '#/bots/nervous/Flow.js';
import DbRowType from '#/cache/config/DbRowType.js';
import LocType from '#/cache/config/LocType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import { canTravel, isIndoors, isMapBlocked, isZoneAllocated } from '#/engine/GameMap.js';
import { CollisionType } from '#/engine/routefinder/index.js';
import World from '#/engine/World.js';

/** Tiles in a line on which fires can be lit, from the eastern end to the west: that is the way you step back from one. */
interface Row extends Place {
    length: number;
}

/** Shorter than this and you are walking more than lighting. */
const SHORTEST = 5;

/** Rows by neighbourhood. The map does not change, so this only has to be worked out once. */
const rows: Map<string, Row[]> = new Map();
let banks: { from: CoordGrid; to: CoordGrid }[] | null = null;

/** Bank employees do not like fire. */
function isInBank(x: number, z: number, level: number): boolean {
    if (!banks) {
        const corners = (DbRowType.getByName('bank_zones')?.columnValues[0] ?? []) as number[];
        banks = [];
        for (let i = 0; i + 1 < corners.length; i += 2) {
            banks.push({ from: CoordGrid.unpackCoord(corners[i]), to: CoordGrid.unpackCoord(corners[i + 1]) });
        }
    }
    return banks.some(({ from, to }) => x >= from.x && x <= to.x && z >= from.z && z <= to.z && level >= from.level && level <= to.level);
}

/** Tiles with something on it, other than a fire that will burn out. */
function occupied({ x, z, level }: Place, radius: number): Set<number> {
    const fire = locId('fire');
    const taken: Set<number> = new Set();
    for (let zx = (x - radius - 8) >> 3; zx <= (x + radius) >> 3; zx++) {
        for (let zz = (z - radius - 8) >> 3; zz <= (z + radius) >> 3; zz++) {
            for (const loc of World.gameMap.getZone(zx << 3, zz << 3, level).getAllLocsUnsafe()) {
                if (loc.type === fire || (LocType.get(loc.type).active !== 1 && LocType.get(loc.type2).active !== 1)) {
                    continue;
                }
                const sideways = (loc.angle & 1) === 1;
                for (let dx = 0; dx < (sideways ? loc.length : loc.width); dx++) {
                    for (let dz = 0; dz < (sideways ? loc.width : loc.length); dz++) {
                        taken.add(CoordGrid.packCoord(level, loc.x + dx, loc.z + dz));
                    }
                }
            }
        }
    }
    return taken;
}

function rowsAround(center: Place, radius: number): Row[] {
    const key = `${center.x},${center.z},${center.level},${radius}`;
    const known = rows.get(key);
    if (known) {
        return known;
    }

    const { x: cx, z: cz, level } = center;
    const taken = occupied(center, radius);
    const isFree = (x: number, z: number) => isZoneAllocated(level, x, z) && !isMapBlocked(x, z, level) && !isIndoors(x, z, level) && !taken.has(CoordGrid.packCoord(level, x, z)) && !isInBank(x, z, level);
    const found: Row[] = [];
    for (let z = cz - radius; z <= cz + radius; z++) {
        let row: Row | null = null;
        for (let x = cx + radius; x >= cx - radius; x--) {
            if (!isFree(x, z)) {
                row = null;
                continue;
            }
            if (row && canTravel(level, x + 1, z, -1, 0, 1, 0, CollisionType.NORMAL)) {
                row.length++;
            } else {
                row = { x, z, level, length: 1 };
                found.push(row);
            }
        }
    }
    const usable = found.filter(row => row.length >= SHORTEST);
    if (rows.size > 200) {
        rows.clear();
    }
    rows.set(key, usable);
    return usable;
}

const isBurning = ({ x, z, level }: Place) => World.getLoc(x, z, level, locId('fire')) !== null;

/**
 * Finds a good place to light a line of fires: long enough, not too far from the middle of things, and without fires on
 * it yet. Returns the tile to start on. From there every fire moves you one step to the west.
 */
export function findRow(bot: Bot, center: Place, fires: number, radius: number = 24): Place | null {
    const { eyes, legs } = bot;
    const candidates: { start: Place; score: number }[] = [];
    for (const { x, z, level, length } of rowsAround(center, radius)) {
        const needed = Math.min(fires, length);
        // rows can be longer than we need, start close to where we are
        const start = { x: Math.max(x - length + needed, Math.min(x, bot.player.x + Math.floor(needed / 2))), z, level };
        candidates.push({ start, score: needed - eyes.distanceTo(start) * 0.3 + bot.random() * 5 });
    }

    let tried = 0;
    for (const { start } of candidates.sort((a, b) => b.score - a.score)) {
        const burning = [0, 1, 2, 3, 4].some(step => isBurning({ ...start, x: start.x - step }));
        if (!burning && ++tried && legs.canReach(start)) {
            return start;
        }
        if (tried >= 6) {
            break;
        }
    }
    return null;
}

/** Whether a fire can be lit right where we are standing. */
export function canLightHere(bot: Bot): boolean {
    const { x, z, level } = bot.player;
    return !isInBank(x, z, level) && !isMapBlocked(x, z, level) && !occupied({ x, z, level }, 0).has(CoordGrid.packCoord(level, x, z)) && !isBurning({ x, z, level });
}

/**
 * Lights one of the logs that we carry on the spot, however many attempts that takes. Afterwards we are standing next to
 * the fire, normally on the west side.
 */
export function* lightFire(bot: Bot, log: ItemRef): Flow<'lit' | 'blocked' | 'failed'> {
    const { hands, pack, player, senses } = bot;
    yield* hands.free();
    if (!canLightHere(bot)) {
        return 'blocked';
    }
    const before = player.stats[PlayerStat.FIREMAKING];
    const isLit = () => player.stats[PlayerStat.FIREMAKING] > before;
    if (!hands.combine(pack.slot(objId('tinderbox')), pack.slot(log))) {
        return 'failed';
    }
    // it takes a beginner many attempts, and we keep trying by ourselves
    const deadline = World.currentTick + 150;
    let idle = 0;
    while (!isLit() && idle <= 3 && World.currentTick < deadline) {
        yield* until(() => {
            idle = player.target === null && !player.delayed ? idle + 1 : 0;
            return isLit() || idle > 3;
        }, 150);
    }
    if (!isLit()) {
        return senses.wasTold("can't light a fire here", 6) ? 'blocked' : 'failed';
    }
    yield* hands.free();
    return 'lit';
}
