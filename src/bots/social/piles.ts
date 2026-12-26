import { distance, Place } from '#/bots/body/Eyes.js';
import type Obj from '#/engine/entity/Obj.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

/** How long things stay on the ground. */
const PILE_LIFE = 210;

/** Things on the ground that everybody can see the owner of: they died there, or a friend left it at their feet. */
interface Pile extends Place {
    owner: Player;
    at: number;
}

/** Something that somebody put down on purpose, for example because another player asked for it. */
interface Present extends Place {
    giver: Player;
    type: number;
    at: number;
}

let piles: Pile[] = [];
let presents: Present[] = [];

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

/** Remembers that somebody is dropping something where they are now, and does not want it back. */
export function markPresent(giver: Player, type: number): void {
    const now = World.currentTick;
    presents = presents.filter(present => now - present.at <= PILE_LIFE);
    presents.push({ giver, type, at: now, x: giver.x, z: giver.z, level: giver.level });
}

/** Whether somebody put this down themselves, for whoever wants it. */
export function isPresentOf(giver: Player, obj: Obj): boolean {
    return presents.some(present => present.giver === giver && present.type === obj.type && World.currentTick - present.at <= PILE_LIFE && present.level === obj.level && distance(present, obj) === 0);
}
