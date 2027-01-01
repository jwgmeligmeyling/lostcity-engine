import type Bot from '#/bots/Bot.js';
import { Slot } from '#/bots/lore/equipment.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** Something from the standard spellbook. */
export interface Spell {
    /** Name of the button in the magic tab. */
    name: string;
    level: number;
    /** Runes per cast. */
    runes: Record<string, number>;
    /** Base experience. */
    xp: number;
}

/** A spell that a staff can cast by itself. */
export interface CombatSpell extends Spell {
    /** Hardest hit. */
    hit: number;
}

const spell = (name: string, level: number, xp: number, hit: number, runes: Record<string, number>): CombatSpell => ({ name, level, xp, hit, runes });

/** Spells for autocasting, in the order of the buttons on the staff's spell list. */
export const COMBAT_SPELLS: CombatSpell[] = [
    spell('wind_strike', 1, 5.5, 2, { mindrune: 1, airrune: 1 }),
    spell('water_strike', 5, 7.5, 4, { mindrune: 1, waterrune: 1, airrune: 1 }),
    spell('earth_strike', 9, 9.5, 6, { mindrune: 1, earthrune: 2, airrune: 1 }),
    spell('fire_strike', 13, 11.5, 8, { mindrune: 1, firerune: 3, airrune: 2 }),
    spell('wind_bolt', 17, 13.5, 9, { chaosrune: 1, airrune: 2 }),
    spell('water_bolt', 23, 16.5, 10, { chaosrune: 1, waterrune: 2, airrune: 2 }),
    spell('earth_bolt', 29, 19.5, 11, { chaosrune: 1, earthrune: 3, airrune: 2 }),
    spell('fire_bolt', 35, 22.5, 12, { chaosrune: 1, firerune: 4, airrune: 3 }),
    spell('wind_blast', 41, 25.5, 13, { deathrune: 1, airrune: 3 }),
    spell('water_blast', 47, 28.5, 14, { deathrune: 1, waterrune: 3, airrune: 3 }),
    spell('earth_blast', 53, 31.5, 15, { deathrune: 1, earthrune: 4, airrune: 3 }),
    spell('fire_blast', 59, 34.5, 16, { deathrune: 1, firerune: 5, airrune: 4 }),
    spell('wind_wave', 62, 36, 17, { bloodrune: 1, airrune: 5 }),
    spell('water_wave', 65, 37.5, 18, { bloodrune: 1, waterrune: 7, airrune: 5 }),
    spell('earth_wave', 70, 40, 19, { bloodrune: 1, earthrune: 7, airrune: 5 }),
    spell('fire_wave', 75, 42.5, 20, { bloodrune: 1, firerune: 7, airrune: 5 })
];

export const HIGH_ALCHEMY: Spell = { name: 'highlvl_alchemy', level: 55, xp: 65, runes: { naturerune: 1, firerune: 5 } };
export const LOW_ALCHEMY: Spell = { name: 'lowlvl_alchemy', level: 21, xp: 31, runes: { naturerune: 1, firerune: 3 } };

/** Teleports that need no quest, and where they put you. */
export const TELEPORTS: (Spell & { to: { x: number; z: number; level: number }; members?: boolean })[] = [
    { name: 'varrock_teleport', level: 25, xp: 35, runes: { lawrune: 1, airrune: 3, firerune: 1 }, to: { x: 3213, z: 3424, level: 0 } },
    { name: 'lumbridge_teleport', level: 31, xp: 41, runes: { lawrune: 1, airrune: 3, earthrune: 1 }, to: { x: 3221, z: 3218, level: 0 } },
    { name: 'falador_teleport', level: 37, xp: 48, runes: { lawrune: 1, airrune: 3, waterrune: 1 }, to: { x: 2965, z: 3378, level: 0 } },
    { name: 'camelot_teleport', level: 45, xp: 55.5, runes: { lawrune: 1, airrune: 5 }, to: { x: 2757, z: 3478, level: 0 }, members: true }
];

/** Runes that a staff provides for free. */
const STAVES: Record<string, string[]> = {
    staff_of_air: ['airrune'],
    staff_of_water: ['waterrune'],
    staff_of_earth: ['earthrune'],
    staff_of_fire: ['firerune'],
    air_battlestaff: ['airrune'],
    water_battlestaff: ['waterrune'],
    earth_battlestaff: ['earthrune'],
    fire_battlestaff: ['firerune'],
    lava_battlestaff: ['earthrune', 'firerune'],
    mystic_air_staff: ['airrune'],
    mystic_water_staff: ['waterrune'],
    mystic_earth_staff: ['earthrune'],
    mystic_fire_staff: ['firerune'],
    mystic_lava_staff: ['earthrune', 'firerune']
};

/** Staves that spare us a kind of rune, best first. */
export function stavesFor(rune: string): string[] {
    return Object.keys(STAVES)
        .filter(staff => STAVES[staff].includes(rune))
        .reverse();
}

/** Runes it takes to cast something a number of times while holding a certain staff. */
export function runesFor(what: Spell, casts: number, staff: string | null): Record<string, number> {
    const free = (staff && STAVES[staff]) || [];
    const needed: Record<string, number> = {};
    for (const [rune, amount] of Object.entries(what.runes)) {
        if (!free.includes(rune)) {
            needed[rune] = amount * casts;
        }
    }
    return needed;
}

/** How many times we could cast something with the runes we carry, or with everything we own. */
export function castsLeft(bot: Bot, what: Spell, from: 'inventory' | 'everything' = 'inventory', staff: string | null = bot.pack.wornAt(Slot.WEAPON)?.debugname ?? null): number {
    const { pack } = bot;
    let casts = Infinity;
    for (const [rune, amount] of Object.entries(runesFor(what, 1, staff))) {
        casts = Math.min(casts, Math.floor((from === 'inventory' ? pack.count(rune) : pack.owned(rune)) / amount));
    }
    return casts;
}

export function canCast(bot: Bot, what: Spell): boolean {
    return bot.player.levels[PlayerStat.MAGIC] >= what.level && castsLeft(bot, what) > 0;
}
