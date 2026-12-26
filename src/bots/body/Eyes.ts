import type Bot from '#/bots/Bot.js';
import { npcDebugName } from '#/bots/ids.js';
import LocType from '#/cache/config/LocType.js';
import NpcType from '#/cache/config/NpcType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import Entity from '#/engine/entity/Entity.js';
import Loc from '#/engine/entity/Loc.js';
import Npc from '#/engine/entity/Npc.js';
import { NpcStat } from '#/engine/entity/NpcStat.js';
import Obj from '#/engine/entity/Obj.js';
import Player from '#/engine/entity/Player.js';
import { isLineOfSight, reachedLoc } from '#/engine/GameMap.js';
import World from '#/engine/World.js';
import * as rsbuf from '#/network/rsbuf/index.js';

export interface Place {
    x: number;
    z: number;
    level: number;
}

type Match<T> = (entity: T) => unknown;

/** Chebyshev distance between two things, taking their size into account. */
export function distance(a: { x: number; z: number; width?: number; length?: number }, b: { x: number; z: number; width?: number; length?: number }): number {
    return CoordGrid.distanceTo({ x: a.x, z: a.z, width: a.width ?? 1, length: a.length ?? 1 }, { x: b.x, z: b.z, width: b.width ?? 1, length: b.length ?? 1 });
}

/**
 * Everything a bot can see. Players and npcs come from the same visibility list the client would draw, scenery and
 * ground items from the zones around it. Nothing here can look further than a human could.
 */
export default class Eyes {
    static readonly RANGE: number = 15;

    constructor(private readonly bot: Bot) {}

    private get me(): Player {
        return this.bot.player;
    }

    distanceTo(place: { x: number; z: number; width?: number; length?: number }): number {
        return distance(this.me, place);
    }

    /** Whether we are within `radius` tiles of a place, on the same floor. */
    at(place: Place, radius: number = 0): boolean {
        return this.me.level === place.level && this.distanceTo(place) <= radius;
    }

    canSee(entity: Entity): boolean {
        return entity.level === this.me.level && isLineOfSight(this.me.level, this.me.x, this.me.z, entity.x, entity.z);
    }

    // ---- players

    players(match?: Match<Player>): Player[] {
        this.bot.spend();
        const found: Player[] = [];
        for (const slot of rsbuf.visiblePlayers(this.me.slot)) {
            const player = World.getPlayer(slot);
            if (player && player !== this.me && player.isValid() && (!match || match(player))) {
                found.push(player);
            }
        }
        return found;
    }

    player(name: string): Player | null {
        const wanted = name.toLowerCase();
        return this.players(other => other.displayName.toLowerCase() === wanted || other.username === wanted)[0] ?? null;
    }

    sees(other: Player | Npc): boolean {
        return other instanceof Player ? rsbuf.hasPlayer(this.me.slot, other.slot) : rsbuf.hasNpc(this.me.slot, other.nid);
    }

    // ---- npcs

    npcs(match?: Match<Npc>): Npc[] {
        this.bot.spend();
        const found: Npc[] = [];
        for (const nid of rsbuf.visibleNpcs(this.me.slot)) {
            const npc = World.getNpc(nid);
            if (npc && npc.isActive && (!match || match(npc))) {
                found.push(npc);
            }
        }
        return found;
    }

    /** Nearest visible npc with one of these debug names (or matching a predicate). */
    npc(which: string | readonly string[] | Match<Npc>, radius: number = Eyes.RANGE): Npc | null {
        const match = typeof which === 'function' ? which : typeof which === 'string' ? (npc: Npc) => npcDebugName(npc.type) === which : (npc: Npc) => which.includes(npcDebugName(npc.type));
        return this.nearest(this.npcs(npc => this.distanceTo(npc) <= radius && match(npc)));
    }

    /** The number (1-5) of an npc's right-click option, or 0 if it does not have it. */
    npcOption(npc: Npc, option: string): number {
        return optionNumber(NpcType.get(npc.type).op, option);
    }

    isAlive(npc: Npc): boolean {
        return npc.isActive && npc.levels[NpcStat.HITPOINTS] > 0;
    }

    // ---- scenery

    /** All scenery within `radius` tiles that matches. Prefer {@link loc} when one is enough. */
    locs(match: Match<Loc>, radius: number = Eyes.RANGE, center: { x: number; z: number } = this.me): Loc[] {
        this.bot.spend(2);
        const level = this.me.level;
        const found: Loc[] = [];
        for (let zx = (center.x - radius) >> 3; zx <= (center.x + radius) >> 3; zx++) {
            for (let zz = (center.z - radius) >> 3; zz <= (center.z + radius) >> 3; zz++) {
                for (const loc of World.gameMap.getZone(zx << 3, zz << 3, level).getAllLocsSafe()) {
                    if (distance(center, loc) <= radius && match(loc)) {
                        found.push(loc);
                    }
                }
            }
        }
        return found;
    }

    /** Nearest scenery with one of these loc types (or matching a predicate). */
    loc(which: ReadonlySet<number> | Match<Loc>, radius: number = Eyes.RANGE, center: { x: number; z: number } = this.me): Loc | null {
        const match = typeof which === 'function' ? which : (loc: Loc) => which.has(loc.type);
        return this.nearest(this.locs(match, radius, center));
    }

    /** The number (1-5) of a piece of scenery's option, or 0 if it does not have it. Resolves multilocs. */
    locOption(loc: Loc, option: string): number {
        let type = LocType.get(loc.type);
        if (type.multivarbit !== -1) {
            const state = this.me.getVarBit(type.multivarbit) as number;
            if (state >= 0 && state < type.multiloc.length && type.multiloc[state] !== -1) {
                type = LocType.get(type.multiloc[state]);
            }
        }
        return optionNumber(type.op, option);
    }

    /** Whether this exact piece of scenery is still there (trees fall, rocks deplete, doors open). */
    stillThere(loc: Loc, type: number): boolean {
        return loc.isValid() && loc.type === type;
    }

    /** Whether we are standing right next to a piece of scenery, in a spot from which it can be used. */
    besideLoc(loc: Loc): boolean {
        const approach = LocType.get(loc.type).forceapproach;
        return loc.level === this.me.level && reachedLoc(this.me.level, this.me.x, this.me.z, loc.x, loc.z, loc.width, loc.length, 1, loc.angle, loc.shape, approach);
    }

    /** Whether we are standing right next to somebody, in a spot from which they can be used. Diagonally does not count. */
    beside(other: Player | Npc): boolean {
        return this.me.inOperableDistance(other);
    }

    // ---- ground items

    /** Items on the ground that we are allowed to see. */
    objs(match?: Match<Obj>, radius: number = Eyes.RANGE): Obj[] {
        this.bot.spend();
        const found: Obj[] = [];
        for (let zx = (this.me.x - radius) >> 3; zx <= (this.me.x + radius) >> 3; zx++) {
            for (let zz = (this.me.z - radius) >> 3; zz <= (this.me.z + radius) >> 3; zz++) {
                const zone = World.gameMap.getZone(zx << 3, zz << 3, this.me.level);
                if (zone.totalObjs === 0) {
                    continue;
                }
                for (const obj of zone.getAllObjsSafe()) {
                    if ((obj.receiver64 === Obj.NO_RECEIVER || obj.receiver64 === this.me.hash64) && this.distanceTo(obj) <= radius && (!match || match(obj))) {
                        found.push(obj);
                    }
                }
            }
        }
        return found;
    }

    obj(match: Match<Obj>, radius: number = Eyes.RANGE): Obj | null {
        return this.nearest(this.objs(match, radius));
    }

    // ----

    nearest<T extends { x: number; z: number; width?: number; length?: number }>(things: T[]): T | null {
        let best: T | null = null;
        let bestDistance = Infinity;
        for (const thing of things) {
            // straight-line distance breaks ties between things on the same ring, like the eye would
            const d = this.distanceTo(thing) + (Math.abs(this.me.x - thing.x) + Math.abs(this.me.z - thing.z)) / 1000;
            if (d < bestDistance) {
                best = thing;
                bestDistance = d;
            }
        }
        return best;
    }
}

export function optionNumber(options: (string | null)[] | null, option: string): number {
    if (!options) {
        return 0;
    }
    const wanted = option.toLowerCase();
    return options.findIndex(op => op !== null && op.toLowerCase() === wanted) + 1;
}
