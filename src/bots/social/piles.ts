import { distance, Place } from '#/bots/body/Eyes.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

/** How long things stay on the ground. */
const PILE_LIFE = 210;

/** Things on the ground that everybody can see the owner of: they died there, or a friend left it at their feet. */
interface Pile extends Place {
    owner: Player;
    at: number;
}

let piles: Pile[] = [];

/** Whoever dies on the run ends up a few steps from where they were hit. */
const isNear = (pile: Pile, place: Place): boolean => pile.level === place.level && distance(pile, place) <= 2;

/** Remembers that what is lying where somebody is now, is theirs. */
export function markPile(owner: Player): void {
    const now = World.currentTick;
    piles = piles.filter(pile => now - pile.at <= PILE_LIFE && !(pile.owner === owner && isNear(pile, owner)));
    piles.push({ owner, at: now, x: owner.x, z: owner.z, level: owner.level });
}

/** Whose things may be lying at a place. */
export function ownersAt(place: Place): Player[] {
    const now = World.currentTick;
    return piles.filter(pile => now - pile.at <= PILE_LIFE && isNear(pile, place)).map(pile => pile.owner);
}
