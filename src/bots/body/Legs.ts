import type Bot from '#/bots/Bot.js';
import { Place, distance } from '#/bots/body/Eyes.js';
import DoorMap, { DIRS, Door } from '#/bots/nav/DoorMap.js';
import { useLink } from '#/bots/nav/useLink.js';
import WorldNav, { Leg, Traveller } from '#/bots/nav/WorldNav.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import { canTravel } from '#/engine/GameMap.js';
import type Npc from '#/engine/entity/Npc.js';
import PathingEntity from '#/engine/entity/PathingEntity.js';
import type Player from '#/engine/entity/Player.js';
import { CollisionType } from '#/engine/routefinder/index.js';
import World from '#/engine/World.js';

export interface TravelOptions {
    /** Stop when this close to the destination. Zero means exactly there. */
    radius?: number;
    /** Give up after this many ticks. */
    timeout?: number;
    /** Stop early when this becomes true. */
    unless?: () => unknown;
}

/** Areas to work out in detail at a time. */
const LOOKAHEAD = 6;

/** Gets the bot from A to B, wherever those are. */
export default class Legs {
    private plan: { goal: string; legs: Leg[]; index: number } | null = null;

    constructor(private readonly bot: Bot) {}

    private journeys: number = 0;

    private get traveller(): Traveller {
        const { bot } = this;
        return {
            combatLevel: bot.player.combatLevel,
            canUse: link => !link.when || link.when(bot),
            fearless: false
        };
    }

    get here(): Place {
        const { x, z, level } = this.bot.player;
        return { x, z, level };
    }

    /** Whether there is a way to get somewhere, and roughly how many tiles it is. */
    distanceTo(place: Place): number {
        const plan = WorldNav.plan(this.here, place, this.traveller);
        return plan ? WorldNav.length(plan) : Infinity;
    }

    canReach(place: Place): boolean {
        return this.distanceTo(place) !== Infinity;
    }

    /**
     * Walks to a place, however far, opening doors and climbing ladders along the way. Returns whether it got there.
     * Safe to interrupt: it simply finds a new way from wherever it ends up.
     */
    *goTo(place: Place, options: TravelOptions = {}): Flow<boolean> {
        this.journeys++;
        try {
            return yield* this.travel(place, options);
        } finally {
            this.journeys--;
        }
    }

    /** Whether we bumped into something on our way to whoever we clicked on. The game follows people and monsters in a straight line. */
    get isBlocked(): boolean {
        const { player } = this.bot;
        // we think before we move, and by then the steps of the previous tick are no longer counted
        const hasMoved = player.lastMovement >= World.currentTick;
        return player.target instanceof PathingEntity && player.hasWaypoints() && !hasMoved && !player.delayed;
    }

    /**
     * Gets around the corner that is between us and somebody. Clicking on them again is not enough, because then the game
     * goes back to its straight line for the last step.
     */
    *goAround(other: Npc | Player): Flow<void> {
        const { hands, eyes, player } = this.bot;
        hands.approachEntity(other, false);
        yield* until(() => !player.hasWaypoints() || eyes.beside(other), 5);
    }

    /** Whether we are on our way to somewhere, as opposed to busy at a place. */
    get isTravelling(): boolean {
        return this.journeys > 0;
    }

    private *travel(place: Place, options: TravelOptions): Flow<boolean> {
        const { bot } = this;
        const radius = options.radius ?? 0;
        const deadline = World.currentTick + (options.timeout ?? 3000);
        let stuck = 0;

        while (World.currentTick < deadline) {
            if (options.unless?.()) {
                return false;
            }
            if (this.arrived(place, radius)) {
                return true;
            }
            if (bot.player.delayed || bot.player.levels[3] === 0) {
                yield* rest(1);
                continue;
            }

            const before = this.here;
            const progress = yield* this.advance(place, radius, options.unless);
            const moved = before.x !== bot.player.x || before.z !== bot.player.z || before.level !== bot.player.level;

            if (progress === 'lost') {
                return false;
            } else if (progress === 'blocked' && !moved) {
                stuck++;
                this.plan = null;
                if (stuck > 6) {
                    bot.trace('nav', `gave up going to ${place.x},${place.z},${place.level} from ${bot.player.x},${bot.player.z},${bot.player.level}`);
                    return false;
                }
                // shuffle around a bit and look again
                bot.hands.walk(bot.player.x + bot.between(-2, 2), bot.player.z + bot.between(-2, 2));
                yield* rest(bot.between(2, 4));
            } else if (moved) {
                stuck = 0;
            }
        }
        return false;
    }

    private arrived(place: Place, radius: number): boolean {
        const { eyes, player } = this.bot;
        if (!eyes.at(place, radius)) {
            return false;
        }
        if (radius === 0 || (player.x === place.x && player.z === place.z)) {
            return true;
        }
        // standing on the other side of a wall does not count
        const here = WorldNav.nodeAt(player.x, player.z, player.level);
        const there = WorldNav.nodeAt(place.x, place.z, place.level);
        return here === -1 || there === -1 || here === there || eyes.canSee({ ...place, width: 1, length: 1 } as never) || WorldNav.surroundings([here]).has(there);
    }

    /** Covers the next stretch of the journey. */
    private *advance(place: Place, radius: number, unless?: () => unknown): Flow<'moving' | 'blocked' | 'lost'> {
        const { bot } = this;
        const { player } = bot;

        const goal = `${place.x},${place.z},${place.level}`;
        const node = WorldNav.nodeAt(player.x, player.z, player.level);
        if (!this.plan || this.plan.goal !== goal || !this.plan.legs[this.plan.index].nodes.includes(node)) {
            const legs = WorldNav.plan(this.here, place, this.traveller);
            if (!legs) {
                bot.trace('nav', `no way from ${player.x},${player.z},${player.level} to ${goal}`);
                return 'lost';
            }
            this.plan = { goal, legs, index: 0 };
        }

        const leg = this.plan.legs[this.plan.index];
        const position = Math.max(0, leg.nodes.indexOf(node));
        const ahead = leg.nodes.slice(position, position + LOOKAHEAD + 1);
        const last = position + LOOKAHEAD >= leg.nodes.length - 1;
        const areas = WorldNav.surroundings(ahead);

        let isGoal: (x: number, z: number, area: number) => boolean;
        if (!last) {
            const target = ahead[ahead.length - 1];
            isGoal = (_x, _z, area) => area === target;
        } else if (leg.link) {
            const { link } = leg;
            const target = leg.nodes[leg.nodes.length - 1];
            const near = (x: number, z: number) => (link.stands ? link.stands.some(stand => stand.x === x && stand.z === z) : distance({ x, z }, link.from) <= 2);
            if (node === target && near(player.x, player.z)) {
                const used = yield* useLink(bot, link);
                if (used) {
                    this.plan.index = Math.min(this.plan.index + 1, this.plan.legs.length - 1);
                    return 'moving';
                }
                return 'blocked';
            }
            isGoal = (x, z, area) => area === target && near(x, z);
        } else {
            const target = leg.nodes[leg.nodes.length - 1];
            const slack = radius > 0 ? bot.between(0, radius) : 0;
            isGoal = (x, z, area) => (x === place.x && z === place.z) || (area === target && radius > 0 && distance({ x, z }, place) <= slack);
        }

        const trail = WorldNav.trail(this.here, areas, isGoal);
        if (!trail || trail.length === 0) {
            return 'blocked';
        }
        return yield* this.follow(trail, unless);
    }

    /** Walks a trail of tiles up to the first closed door, and opens that. */
    private *follow(trail: number[], unless?: () => unknown): Flow<'moving' | 'blocked'> {
        const { bot } = this;
        const { player, hands } = bot;

        // cut the trail at the first door that is shut
        let previous = { x: player.x, z: player.z };
        let door: { door: Door; dir: number; before: Place; after: Place } | null = null;
        let reach = trail.length;
        for (let i = 0; i < trail.length; i++) {
            const { x, z } = CoordGrid.unpackCoord(trail[i]);
            const dx = x - previous.x;
            const dz = z - previous.z;
            const dir = DIRS.findIndex(d => d[0] === dx && d[1] === dz);
            if (dir !== -1 && !canTravel(player.level, previous.x, previous.z, dx, dz, 1, 0, CollisionType.NORMAL)) {
                const found = DoorMap.at(previous.x, previous.z, player.level, dir);
                if (found) {
                    door = { door: found, dir, before: { ...previous, level: player.level }, after: { x, z, level: player.level } };
                    reach = i;
                    break;
                }
            }
            previous = { x, z };
        }

        if (reach > 0) {
            const corners = toCorners({ x: player.x, z: player.z }, trail.slice(0, reach));
            const target = CoordGrid.unpackCoord(corners[corners.length - 1]);
            if (!hands.walkPath(corners)) {
                return 'blocked';
            }

            // click again a little before we get there, like you do on the minimap
            const early = door || reach < 12 ? 0 : bot.between(2, 7);
            let idle = 0;
            let lastX = player.x;
            let lastZ = player.z;
            const wake = yield* until(() => {
                idle = player.x === lastX && player.z === lastZ ? idle + 1 : 0;
                lastX = player.x;
                lastZ = player.z;
                return distance(player, target) <= early || idle >= 3 || unless?.();
            }, reach + 10);
            if (wake === 'disturbed') {
                return 'moving';
            }
            if (distance(player, target) > early && idle >= 3) {
                return 'blocked';
            }
            if (!door || unless?.()) {
                return 'moving';
            }
        }

        return door ? yield* this.openDoor(door) : 'moving';
    }

    private *openDoor({ door, before, after }: { door: Door; before: Place; after: Place }): Flow<'moving' | 'blocked'> {
        const { bot } = this;
        const { player, hands } = bot;

        for (let attempt = 0; attempt < 4; attempt++) {
            const passable = () => canTravel(before.level, before.x, before.z, after.x - before.x, after.z - before.z, 1, 0, CollisionType.NORMAL);
            const through = () => player.x === after.x && player.z === after.z;
            if (passable() || through()) {
                return 'moving';
            }

            const loc = World.getLoc(door.x, door.z, door.level, door.type);
            if (!loc) {
                // somebody else is holding it, or it is in the middle of swinging
                yield* rest(1);
                continue;
            }

            hands.useLoc(loc, 1);
            const wake = yield* until(() => passable() || through(), 8);
            if (wake === 'disturbed') {
                return 'moving';
            }
            if (wake === 'ready') {
                return 'moving';
            }
        }
        return 'blocked';
    }
}

/** Reduces a trail to the tiles where it changes direction, which is all the server needs to know. */
function toCorners(from: { x: number; z: number }, trail: number[]): number[] {
    const corners: number[] = [];
    let { x: px, z: pz } = from;
    let pdx = 0;
    let pdz = 0;
    for (let i = 0; i < trail.length; i++) {
        const { x, z } = CoordGrid.unpackCoord(trail[i]);
        const dx = x - px;
        const dz = z - pz;
        if (i > 0 && (dx !== pdx || dz !== pdz)) {
            corners.push(trail[i - 1]);
            if (corners.length === 24) {
                return corners;
            }
        }
        pdx = dx;
        pdz = dz;
        px = x;
        pz = z;
    }
    corners.push(trail[trail.length - 1]);
    return corners;
}
