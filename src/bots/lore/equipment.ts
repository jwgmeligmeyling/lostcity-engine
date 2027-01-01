import { requirementOf } from '#/bots/lore/requirements.js';
import { varpId } from '#/bots/ids.js';
import ObjType from '#/cache/config/ObjType.js';
import { ParamHelper, ParamHolder } from '#/cache/config/ParamHelper.js';
import ParamType from '#/cache/config/ParamType.js';
import CategoryType from '#/cache/config/CategoryType.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

export type CombatStyle = 'melee' | 'ranged' | 'magic';

/** Where things are worn. */
export const Slot = {
    HAT: 0,
    BACK: 1,
    FRONT: 2,
    WEAPON: 3,
    BODY: 4,
    SHIELD: 5,
    LEGS: 7,
    HANDS: 9,
    FEET: 10,
    RING: 12,
    QUIVER: 13
} as const;

/** Progress at which a quest that unlocks equipment is finished. */
const QUESTS: Record<string, [varp: string, complete: number]> = {
    dragon_slayer: ['dragonquest', 10],
    heroes: ['heroquest', 15],
    legends: ['legendsquest', 75],
    zanaris: ['zanaris', 6],
    viking: ['viking', 10],
    regicide: ['regicide_quest', 15]
};

const params: Map<string, ParamType | null> = new Map();

/** A bonus of an item or a monster ("slashattack", "strengthbonus", "attackrate"), or the default when it does not say. */
export function bonus(type: ParamHolder, name: string): number {
    let param = params.get(name);
    if (param === undefined) {
        param = ParamType.getByName(name);
        params.set(name, param);
    }
    return param ? ParamHelper.getIntParam(param.id, type, Math.max(0, param.default as number)) : 0;
}

export function questDone(player: Player, quest: string): boolean {
    const known = QUESTS[quest];
    return !!known && (player.getVar(varpId(known[0])) as number) >= known[1];
}

/** Whether somebody has the levels and quests to put something on. */
export function canWear(player: Player, type: ObjType): boolean {
    if (type.wearpos === -1) {
        return false;
    }
    const needs = requirementOf(type.debugname ?? '');
    const levels = player.baseLevels;
    return (
        levels[PlayerStat.ATTACK] >= needs.attack &&
        levels[PlayerStat.DEFENCE] >= needs.defence &&
        levels[PlayerStat.STRENGTH] >= needs.strength &&
        levels[PlayerStat.RANGED] >= needs.ranged &&
        levels[PlayerStat.MAGIC] >= needs.magic &&
        (needs.quest === '' || questDone(player, needs.quest))
    );
}

export const categoryName = (type: ObjType): string => CategoryType.get(type.category)?.debugname ?? '';

export function isTwoHanded(type: ObjType): boolean {
    return type.wearpos === Slot.WEAPON && (type.wearpos2 === Slot.SHIELD || type.wearpos3 === Slot.SHIELD);
}

/** What a weapon is used for, or null when it is not a weapon. */
export function weaponStyle(type: ObjType): CombatStyle | null {
    if (type.wearpos !== Slot.WEAPON) {
        return null;
    }
    switch (categoryName(type)) {
        case 'weapon_bow':
        case 'weapon_crossbow':
        case 'weapon_thrown':
        case 'weapon_javelin':
            return 'ranged';
        case 'weapon_staff':
            return 'magic';
        default:
            return categoryName(type).startsWith('weapon_') ? 'melee' : null;
    }
}

/** How good something is for a style of fighting. Only comparable between items for the same slot. */
export function rate(type: ObjType, style: CombatStyle): number {
    const defence = bonus(type, 'stabdefence') + bonus(type, 'slashdefence') + bonus(type, 'crushdefence') + bonus(type, 'rangedefence');
    if (type.wearpos === Slot.WEAPON) {
        if (weaponStyle(type) !== style) {
            return -1;
        }
        const speed = 5 / Math.max(3, bonus(type, 'attackrate') || 4);
        if (style === 'melee') {
            const attack = Math.max(bonus(type, 'stabattack'), bonus(type, 'slashattack'), bonus(type, 'crushattack'));
            // a two-hander costs you your shield
            return (attack + bonus(type, 'strengthbonus') * 1.2 + 10) * speed * (isTwoHanded(type) ? 0.85 : 1);
        }
        if (style === 'ranged') {
            return (bonus(type, 'rangeattack') + 10) * speed;
        }
        return bonus(type, 'magicattack') + 10;
    }
    if (type.wearpos === Slot.QUIVER) {
        return style === 'ranged' ? bonus(type, 'rangebonus') + 1 : 0;
    }

    const attack = Math.max(bonus(type, 'stabattack'), bonus(type, 'slashattack'), bonus(type, 'crushattack')) + bonus(type, 'strengthbonus') * 2;
    switch (style) {
        case 'melee':
            return defence / 4 + attack * 2 + bonus(type, 'prayerbonus') * 0.5;
        case 'ranged':
            return defence / 8 + bonus(type, 'rangeattack') * 3;
        case 'magic':
            return defence / 10 + bonus(type, 'magicattack') * 3;
    }
}

/** Ammunition for a weapon, best first. Empty for weapons that do not need any. */
export function ammoFor(weapon: ObjType): string[] {
    const category = categoryName(weapon);
    if (category === 'weapon_crossbow') {
        return ['bolt'];
    }
    if (category !== 'weapon_bow') {
        return [];
    }
    const arrows = ['rune_arrow', 'adamant_arrow', 'mithril_arrow', 'steel_arrow', 'iron_arrow', 'bronze_arrow'];
    const name = weapon.debugname ?? '';
    const tier = name.startsWith('magic') ? 0 : name.startsWith('yew') ? 0 : name.startsWith('maple') ? 1 : name.startsWith('willow') ? 2 : name.startsWith('oak') ? 3 : 4;
    return arrows.slice(tier);
}
