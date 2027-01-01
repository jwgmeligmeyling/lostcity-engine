import { objId, invId, varpId } from '#/bots/ids.js';
import Crowd from '#/bots/atlas/Crowd.js';
import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { worth } from '#/bots/lore/prices.js';
import { TOWNS } from '#/bots/nav/places.js';
import WorldNav from '#/bots/nav/WorldNav.js';
import { chooseArchetype, rollCharacter } from '#/bots/persona/archetypes.js';
import { Belongings, rollMeans } from '#/bots/persona/belongings.js';
import { chance, draw, pick } from '#/bots/persona/dice.js';
import { chooseGoal } from '#/bots/persona/goals.js';
import { giveLevels } from '#/bots/persona/levels.js';
import { genderOf, inventName } from '#/bots/persona/names.js';
import { Archetype, Persona } from '#/bots/persona/Persona.js';
import { writeStory } from '#/bots/persona/story.js';
import { itemType } from '#/bots/persona/things.js';
import { describeVoice } from '#/bots/persona/voice.js';
import { chooseLooks, chooseStyle, Outfitter } from '#/bots/persona/wardrobe.js';
import { chooseScene, Scene, tileAt, tileNear } from '#/bots/persona/whereabouts.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

/** Things that were handed out once and never again, and how many people there are for every one that is left. */
const TREASURES: [items: string[], rarity: number][] = [
    [['blue_partyhat', 'red_partyhat', 'white_partyhat', 'green_partyhat', 'yellow_partyhat', 'purple_partyhat'], 180],
    [['christmas_cracker'], 500],
    [['halloweenmask_red', 'halloweenmask_blue', 'halloweenmask_green'], 100],
    [['santa_hat'], 70],
    [['robinhoodhat'], 120]
];
const COLLECTORS: Partial<Record<Archetype, number>> = { legend: 0.6, veteran: 0.3, merchant: 0.2, pker: 0.04, quester: 0.03, casual: 0.01, skiller: 0.02, fighter: 0.02 };

/** Decides whether somebody owns something special, going by how many of those there are already. */
function chooseTreasure(archetype: Archetype, others: Persona[]): string | undefined {
    if (!chance(COLLECTORS[archetype] ?? 0)) {
        return undefined;
    }
    const left = TREASURES.filter(([items, rarity]) => others.filter(({ treasure }) => treasure && items.includes(treasure)).length < (others.length + 60) / rarity);
    const found = draw(left, ([, rarity]) => 1 / Math.sqrt(rarity));
    return found ? pick(found[0]) : undefined;
}

/**
 * Thinks up a new player. The people who are already there decide what kind of player is missing, and whether there is
 * room for another rarity.
 */
export function createPersona(isFree: (username: string) => boolean, archetype?: Archetype, name?: string, others: Persona[] = []): Persona {
    const kind = archetype ?? chooseArchetype(others);
    const known = name ?? inventName(isFree);
    const { passions, ...character } = rollCharacter(kind);
    const treasure = chooseTreasure(kind, others);
    const called = treasure ? itemType(treasure)?.name?.toLowerCase() : undefined;
    return {
        name: known,
        archetype: kind,
        gender: genderOf(known) ?? (chance(0.8) ? 0 : 1),
        story: writeStory({ archetype: kind, passions, home: character.home, friendly: character.friendly, chatty: character.chatty, treasure: called && `a ${called}` }),
        voice: describeVoice(kind, character.chatty, character.friendly),
        ...character,
        ...(treasure ? { treasure } : {})
    };
}

/** Makes a brand new account look like it just left the tutorial. */
export function prepare(player: Player, persona: Persona): void {
    player.vars[varpId('tutorial')] = 1000;
    // Femi has been helped with her boxes, or she would stop everybody at the gate of the gnome stronghold
    player.vars[varpId('femi_help')] = 1;
    chooseLooks(player, persona);
    player.x = 3222;
    player.z = 3222;
    player.level = 0;
    player.invAdd(invId('inv'), objId('bronze_axe'), 1);
    player.invAdd(invId('bank'), objId('coins'), 25);
}

/**
 * Gives somebody with a new account a past: the levels, quests and belongings of somebody who has been playing for a
 * while. Returns what they are in the middle of, or null when they have only just arrived.
 */
export function liveThrough(bot: Bot): Scene | null {
    const { player, persona } = bot;
    player.getInventory(invId('inv'))!.removeAll();
    player.getInventory(invId('bank'))!.removeAll();

    giveLevels(player, persona);
    const means = rollMeans(persona);
    const outfitter = new Outfitter(player, persona, means);
    outfitter.dress(chooseStyle(player, persona));
    const belongings = new Belongings(player, persona, Math.max(means * 0.4, means - outfitter.spent));
    belongings.bank();
    const scene = chooseScene(bot);
    belongings.pocket(scene);
    if (persona.treasure) {
        belongings.showOff(persona.treasure, scene);
    }

    const place = findRoom(scene, persona);
    if (scene && place) {
        Crowd.join(scene.spot.id, player.username);
    }
    ({ x: player.x, z: player.z, level: player.level } = place ?? player);
    player.runenergy = Math.floor(2000 + Math.random() * 8000);
    // the higher you get, the longer it takes
    const levels = player.baseLevels.reduce((total, level) => total + level, 0);
    player.playtime = Math.floor(levels ** 2 * (4 + Math.random() * 6));
    bot.memory.goal = chooseGoal(player, persona, means + (persona.treasure ? worth(objId(persona.treasure)) : 0));
    return place ? scene : null;
}

/** A tile that nobody stands on or looks at, where somebody should be or close to it, or else in the town they call home. */
function findRoom(scene: Scene | null, persona: Persona): Place | null {
    const isTaken = (place: Place) => {
        for (const other of [...World.playerLoop.all(), ...World.newPlayers]) {
            if (other.x === place.x && other.z === place.z && other.level === place.level) {
                return true;
            }
        }
        return Crowd.inSight(place);
    };
    const place = scene && (tileAt(scene.spot, isTaken) ?? tileNear(scene.spot, isTaken));
    if (place) {
        return place;
    }
    for (const { hangouts } of [TOWNS[persona.home] ?? TOWNS.varrock, TOWNS.lumbridge, TOWNS.falador]) {
        for (let attempt = 0; attempt < 8; attempt++) {
            const centre = pick(hangouts);
            const tile = { x: centre.x + Math.floor(Math.random() * 13) - 6, z: centre.z + Math.floor(Math.random() * 13) - 6, level: centre.level };
            if (distance(tile, centre) <= 6 && WorldNav.canStand(tile.x, tile.z, tile.level) && !isTaken(tile)) {
                return tile;
            }
        }
    }
    return null;
}
