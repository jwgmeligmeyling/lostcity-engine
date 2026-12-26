import type Bot from '#/bots/Bot.js';
import { bonus, categoryName, CombatStyle, Slot } from '#/bots/lore/equipment.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { NpcStat } from '#/engine/entity/NpcStat.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** How a fight is expected to go. */
export interface Odds {
    /** Ticks it takes to kill it. */
    time: number;
    /** Hitpoints it costs us per tick. */
    pain: number;
    /** The part of that which is the fire of a dragon. No prayer helps against it. */
    fire: number;
    /** Hardest hit it can land. */
    worst: number;
    /** Hitpoints of the monster. */
    hitpoints: number;
}

/** What kind of blow the usual way of using a weapon deals. */
const BLOWS: Record<string, string> = {
    weapon_stab: 'stab',
    weapon_pickaxe: 'stab',
    weapon_scythe: 'stab',
    weapon_slash: 'slash',
    weapon_2h_sword: 'slash',
    weapon_axe: 'slash',
    weapon_spear: 'slash',
    weapon_polearm: 'slash',
    weapon_claws: 'slash'
};

/** Monsters that use spells, with the hardest hit of those. */
const CASTERS: Record<string, number> = { young_dark_wizard: 4, bearded_dark_wizard: 6 };

/** By the `damagetype` of a monster. */
const NPC_BLOWS = ['stab', 'slash', 'crush', 'range'];

/** Whether a monster breathes fire, which nobody survives for long without the right shield. */
export function breathesFire(type: NpcType): boolean {
    const name = type.debugname ?? '';
    return /dragon$/.test(name) && !name.startsWith('baby');
}

/** The hardest blow a monster can land with claws, sword or club. */
export function maxHitOf(type: NpcType): number {
    const strength = (type.stats[NpcStat.STRENGTH] + 9) * (bonus(type, 'strengthbonus') + 64);
    return Math.max(CASTERS[type.debugname ?? ''] ?? 0, Math.floor((strength + 320) / 640));
}

/** Chance that a roll of one side beats a roll of the other. */
function chance(attack: number, defence: number): number {
    return attack > defence ? 1 - (defence + 2) / (2 * (attack + 1)) : attack / (2 * (defence + 1));
}

/**
 * Compares our levels and an outfit with a monster, by the same formulas that decide the real fight. `might` is what
 * potions and prayers do to our attack and strength: 1.15 for fifteen percent more.
 */
export function odds(bot: Bot, outfit: ReadonlyMap<number, ObjType>, style: CombatStyle, monster: NpcType, spellHit: number = 0, might: number = 1): Odds {
    const { baseLevels } = bot.player;
    const total = (name: string) => [...outfit.values()].reduce((sum, type) => sum + bonus(type, name), 0);
    const weapon = outfit.get(Slot.WEAPON);
    const blow = style === 'melee' ? ((weapon && BLOWS[categoryName(weapon)]) ?? 'crush') : style === 'ranged' ? 'range' : 'magic';

    const level = baseLevels[style === 'melee' ? PlayerStat.ATTACK : style === 'ranged' ? PlayerStat.RANGED : PlayerStat.MAGIC];
    const guard = style === 'magic' ? monster.stats[NpcStat.MAGIC] : monster.stats[NpcStat.DEFENCE];
    const accuracy = chance((level * might + 8) * (total(`${blow}attack`) + 64), (guard + 9) * (bonus(monster, `${blow}defence`) + 64));

    let hit = spellHit;
    if (style === 'melee') {
        hit = Math.floor(((baseLevels[PlayerStat.STRENGTH] * might + 11) * (total('strengthbonus') + 64) + 320) / 640);
    } else if (style === 'ranged') {
        hit = Math.floor(((level + 8) * (total('rangebonus') + 64) + 320) / 640);
    }
    const pace = style === 'magic' ? 5 : Math.max(2, (weapon ? bonus(weapon, 'attackrate') : 4) - (style === 'ranged' ? 1 : 0));
    const hitpoints = Math.max(1, monster.stats[NpcStat.HITPOINTS]);
    const time = (hitpoints / Math.max(0.01, (accuracy * hit) / 2)) * pace;

    const worst = maxHitOf(monster);
    const caster = CASTERS[monster.debugname ?? ''] !== undefined;
    const theirs = caster ? 'magic' : (NPC_BLOWS[bonus(monster, 'damagetype')] ?? 'crush');
    const skill = monster.stats[caster ? NpcStat.MAGIC : NpcStat.ATTACK];
    const danger = chance((skill + 9) * (bonus(monster, 'attackbonus') + 64), (baseLevels[PlayerStat.DEFENCE] + 8) * (total(`${theirs}defence`) + 64));
    let pain = (danger * worst) / 2;
    let fire = 0;
    let dread = worst;
    if (breathesFire(monster)) {
        const shielded = outfit.get(Slot.SHIELD)?.debugname === 'antidragonbreathshield';
        fire = (shielded ? 2.5 : 25) * 0.25;
        pain = pain * 0.75 + fire;
        dread = Math.max(worst, shielded ? 5 : 50);
    }
    const rate = Math.max(1, bonus(monster, 'attackrate'));
    return { time, pain: pain / rate, fire: fire / rate, worst: dread, hitpoints };
}
