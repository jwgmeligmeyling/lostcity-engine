import { distance, Place } from '#/bots/body/Eyes.js';
import { isHuman } from '#/bots/cortex/people.js';
import World from '#/engine/World.js';

/** Bots drift towards places within this many tiles of a human. */
const NEIGHBOURHOOD = 100;
/** How close somebody has to be to count as company: a short walk. */
const NEXT_DOOR = 40;
/** How much more popular a place gets when there is a human all alone. */
const ATTRACTION = 9;
/** What a human can see, with some room for them to take a few steps. */
const SIGHT = 20;
/** The company one human attracts at most, as a part of everybody and in heads. The rest of the world has to live too. */
const FAIR_SHARE = 0.15;
const BUSY = 32;

/** The dungeons are drawn far north of the map, below what they are under. */
const onMap = (z: number): number => z % 6400;

interface Human {
    x: number;
    z: number;
    level: number;
    /** From 1 when there is nobody around to 0 when it can not get any busier. */
    room: number;
}

/**
 * Knows where everybody is, to keep the world lively where it matters. A few hundred players spread evenly over the
 * map would still make for empty streets, so popular places attract more people, places near humans even more, and a
 * place that is full attracts nobody.
 */
class Crowd {
    private humans: Human[] = [];
    private readonly claims: Map<string, Set<string>> = new Map();
    private readonly whereabouts: Map<string, string> = new Map();
    private updatedAt: number = -1000;

    private refresh(): void {
        if (World.currentTick - this.updatedAt < 50 && World.currentTick >= this.updatedAt) {
            return;
        }
        this.updatedAt = World.currentTick;
        this.humans = [];
        const others: { x: number; z: number }[] = [];
        for (const player of World.playerLoop.all()) {
            if (isHuman(player)) {
                this.humans.push({ x: player.x, z: onMap(player.z), level: player.level, room: 1 });
            } else {
                others.push({ x: player.x, z: onMap(player.z) });
            }
        }
        const enough = Math.min(BUSY, others.length * FAIR_SHARE);
        for (const human of this.humans) {
            const company = others.filter(other => distance(human, other) <= NEXT_DOOR).length;
            human.room = enough < 1 ? 1 : Math.max(0, 1 - company / enough);
        }
    }

    /** How much closer to the action somewhere is, from 1 (nobody around) to 10 (right next to a lonely human). */
    pull(place: Place): number {
        this.refresh();
        let pull = 1;
        for (const human of this.humans) {
            const away = distance(human, { x: place.x, z: onMap(place.z) });
            if (away < NEIGHBOURHOOD) {
                pull = Math.max(pull, 1 + ATTRACTION * (1 - away / NEIGHBOURHOOD) ** 2 * human.room);
            }
        }
        return pull;
    }

    /** Whether a human would notice somebody coming or going here. Looks at this very moment, because it matters. */
    inSight(place: Place, margin: number = SIGHT): boolean {
        for (const player of World.playerLoop.all()) {
            if (isHuman(player) && player.level === place.level && distance(player, place) <= margin) {
                return true;
            }
        }
        return false;
    }

    /** How many bots are busy at a place. */
    at(id: string): number {
        return this.claims.get(id)?.size ?? 0;
    }

    /** Announces that somebody is going to be somewhere. */
    join(id: string, username: string): void {
        this.leave(username);
        const claim = this.claims.get(id) ?? new Set();
        claim.add(username);
        this.claims.set(id, claim);
        this.whereabouts.set(username, id);
    }

    leave(username: string): void {
        const id = this.whereabouts.get(username);
        if (id !== undefined) {
            this.claims.get(id)?.delete(username);
            this.whereabouts.delete(username);
        }
    }
}

export default new Crowd();
