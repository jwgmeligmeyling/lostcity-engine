import type Bot from '#/bots/Bot.js';
import { deposit, withdraw } from '#/bots/skills/bank.js';
import { ammoFor, bonus, canWear, categoryName, CombatStyle, isTwoHanded, rate, Slot, weaponStyle } from '#/bots/lore/equipment.js';
import { castsLeft, COMBAT_SPELLS, CombatSpell, runesFor, stavesFor } from '#/bots/lore/spells.js';
import { ItemRef } from '#/bots/body/Pack.js';
import { objId, varpId } from '#/bots/ids.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** What to train while fighting. */
export type Aim = 'attack' | 'strength' | 'defence' | 'ranged' | 'magic';

/**
 * Buttons on the combat tab per kind of weapon, in the order accurate, aggressive, defensive. Bows and the like have
 * accurate, rapid, longrange.
 */
const TABS: Record<string, [tab: string, accurate: string, aggressive: string, defensive: string]> = {
    '': ['combat_unarmed', 'unarmed0', 'unarmed1', 'unarmed2'],
    weapon_stab: ['combat_stabsword', 'stab0', 'stab1', 'stab3'],
    weapon_slash: ['combat_hacksword', 'hack0', 'hack1', 'hack3'],
    weapon_2h_sword: ['combat_heavysword', 'heavy0', 'heavy1', 'heavy3'],
    weapon_axe: ['combat_axe', 'axe0', 'axe1', 'axe3'],
    weapon_spiked: ['combat_spiked', 'spiked0', 'spiked1', 'spiked3'],
    weapon_blunt: ['combat_blunt', 'blunt0', 'blunt1', 'blunt2'],
    weapon_pickaxe: ['combat_pickaxe', 'pickaxe0', 'pickaxe1', 'pickaxe3'],
    weapon_scythe: ['combat_scythe', 'scythe0', 'scythe1', 'scythe3'],
    // spears and halberds have no style that trains attack or strength alone
    weapon_spear: ['combat_spear', 'spear0', 'spear1', 'spear3'],
    weapon_polearm: ['combat_polearm', 'polearm0', 'polearm1', 'polearm2'],
    weapon_claws: ['combat_claw', 'claw0', 'claw1', 'claw3'],
    weapon_bow: ['combat_bow', 'bow0', 'bow1', 'bow2'],
    weapon_crossbow: ['combat_crossbow', 'crossbow0', 'crossbow1', 'crossbow2'],
    weapon_thrown: ['combat_thrown', 'thrown0', 'thrown1', 'thrown2'],
    weapon_javelin: ['combat_thrown', 'thrown0', 'thrown1', 'thrown2'],
    weapon_staff: ['combat_staff_2', 'staff2a', 'staff2b', 'staff2c']
};

/** Interface of the combat tab that belongs to the weapon in our hands. */
export function combatTab(bot: Bot): string {
    const weapon = bot.pack.wornAt(Slot.WEAPON);
    return (TABS[weapon ? categoryName(weapon) : ''] ?? TABS[''])[0];
}

/** Clicks the attack style that trains what we want to train. */
export function chooseStyle(bot: Bot, aim: Aim): boolean {
    const weapon = bot.pack.wornAt(Slot.WEAPON);
    const [tab, accurate, aggressive, defensive] = TABS[weapon ? categoryName(weapon) : ''] ?? TABS[''];
    const button = aim === 'defence' ? defensive : aim === 'attack' ? accurate : aim === 'strength' ? aggressive : aim === 'ranged' ? aggressive : accurate;
    return bot.hands.press(`${tab}:${button}`);
}

/** The melee stat that is lagging behind, which is what most people train next. */
export function weakestAim(bot: Bot): Aim {
    const { baseLevels } = bot.player;
    const attack = baseLevels[PlayerStat.ATTACK];
    const strength = baseLevels[PlayerStat.STRENGTH];
    const defence = baseLevels[PlayerStat.DEFENCE];
    // people like strength, and put off defence
    const scores: [Aim, number][] = [
        ['attack', attack],
        ['strength', strength - 4],
        ['defence', defence + 8]
    ];
    return scores.reduce((best, next) => (next[1] < best[1] ? next : best))[0];
}

export function styleOf(bot: Bot): CombatStyle {
    const weapon = bot.pack.wornAt(Slot.WEAPON);
    return (weapon && weaponStyle(weapon)) ?? 'melee';
}

/** Puts on something we carry. */
export function* wear(bot: Bot, item: ItemRef): Flow<boolean> {
    const id = typeof item === 'string' ? objId(item) : item;
    if (bot.pack.wears(id)) {
        return true;
    }
    yield* bot.hands.free();
    const slot = bot.pack.slot(id);
    if (slot === -1 || !bot.hands.useItem(slot, 2)) {
        return false;
    }
    yield* until(() => bot.pack.wears(id), 3);
    return bot.pack.wears(id);
}

/** Takes something off. */
export function* undress(bot: Bot, slot: number): Flow<boolean> {
    if (!bot.pack.wornAt(slot)) {
        return true;
    }
    bot.hands.pressItem('wornitems:wear', slot, 1);
    yield* until(() => !bot.pack.wornAt(slot), 3);
    return !bot.pack.wornAt(slot);
}

/**
 * The best things we own and are able to wear for a style of fighting, by slot. Things that `must` be part of it get
 * their slot when we have them, no matter what else there is: a shield against dragonfire, a certain staff. Whatever
 * is not `accept`ed stays where it is: too precious to take into the wilderness.
 */
export function bestOutfit(bot: Bot, style: CombatStyle, from: 'everything' | 'inventory' = 'everything', must: readonly string[] = [], accept: (type: ObjType) => boolean = () => true): Map<number, ObjType> {
    const { player, pack } = bot;
    const outfit: Map<number, ObjType> = new Map();
    const fixed = must.map(name => ObjType.get(objId(name))).filter(type => type && (from === 'everything' ? pack.owned(type.id) > 0 : pack.has(type.id) || pack.wears(type.id)) && canWear(player, type));
    const shielded = fixed.some(type => type.wearpos === Slot.SHIELD);

    const consider = (id: number) => {
        const type = ObjType.get(id);
        if (type.wearpos === -1 || type.wearpos === Slot.QUIVER || !canWear(player, type) || (shielded && isTwoHanded(type)) || !accept(type)) {
            return;
        }
        const value = rate(type, style);
        const rival = outfit.get(type.wearpos);
        if (value >= 0 && (!rival || value > rate(rival, style))) {
            outfit.set(type.wearpos, type);
        }
    };
    for (const inventory of from === 'everything' ? [pack.worn, pack.inventory, pack.bank] : [pack.worn, pack.inventory]) {
        for (const item of inventory.items) {
            if (item) {
                consider(item.id);
            }
        }
    }
    bot.spend(10);
    for (const type of fixed) {
        outfit.set(type.wearpos, type);
    }

    const weapon = outfit.get(Slot.WEAPON);
    if (weapon && isTwoHanded(weapon)) {
        outfit.delete(Slot.SHIELD);
    }
    if (weapon && style === 'ranged') {
        const ammo = ammoFor(weapon).find(name => pack.owned(name) > 0 && accept(ObjType.get(objId(name))));
        if (ammo) {
            outfit.set(Slot.QUIVER, ObjType.get(objId(ammo)));
        }
    }
    return outfit;
}

/**
 * Puts on the best outfit we own. With an open bank it is taken from there, and what we took off goes in.
 * Otherwise it makes do with the inventory.
 */
export function* dress(bot: Bot, style: CombatStyle, must: readonly string[] = [], accept?: (type: ObjType) => boolean): Flow<void> {
    const { pack, hands } = bot;
    const banking = hands.isOpen('bank_main');
    const outfit = bestOutfit(bot, style, banking ? 'everything' : 'inventory', must, accept);
    const missing = [...outfit.values()].filter(type => !pack.wears(type.id) || type.wearpos === Slot.QUIVER);
    if (missing.length === 0) {
        return;
    }

    if (banking) {
        for (const type of missing) {
            if (pack.count(type.id) === 0 && pack.bank.getItemCount(type.id) > 0) {
                yield* withdraw(bot, type.id, type.stackable ? 1000 : 1);
            }
        }
        // wearing something closes the bank
        hands.closeInterface();
        yield* rest(1);
    }

    for (const type of missing) {
        if (pack.count(type.id) > 0) {
            yield* wear(bot, type.id);
        }
    }
}

/** Bank everything that we could wear but are not wearing. Needs an open bank. */
export function* putAwaySpares(bot: Bot): Flow<void> {
    for (const item of bot.pack.items(type => type.wearpos !== -1)) {
        yield* deposit(bot, item.id);
    }
}

// ---- special attacks

/** Weapons whose special attack is no attack at all, but makes the one who holds them stronger. */
const WAR_CRIES = new Set(['dragon_battleaxe', 'excalibur']);

/** Whether the weapon in our hands has a special attack, enough energy for it, and is not about to use it already. */
export function canSpecial(bot: Bot): boolean {
    const { player, pack } = bot;
    const weapon = pack.wornAt(Slot.WEAPON);
    // a spear only pushes people around
    if (!weapon || bonus(weapon, 'specwep') !== 1 || weapon.debugname?.startsWith('dragon_spear')) {
        return false;
    }
    return (player.getVar(varpId('sa_energy')) as number) >= bonus(weapon, 'sa_energy') && player.getVar(varpId('sa_attack')) !== 1;
}

/** Clicks the special attack bar. The next blow is a special one, or for some weapons it works right away. */
export function pressSpecial(bot: Bot): boolean {
    return bot.hands.press(`${combatTab(bot)}:specbar`);
}

export const isWarCry = (bot: Bot): boolean => WAR_CRIES.has(bot.pack.wornAt(Slot.WEAPON)?.debugname ?? '');

// ---- magic

/** Whether the staff in our hands casts this spell by itself. */
export function isAutocasting(bot: Bot, spell: CombatSpell): boolean {
    // the game numbers them in the order of the list, except for the first one
    const number = COMBAT_SPELLS.indexOf(spell) || 51;
    return bot.player.getVar(varpId('attackstyle_magic')) === 3 && bot.player.getVar(varpId('autocast_spell')) === number;
}

/** Sets up our staff to cast a spell by itself, so that attacking something means casting that at it. */
export function* autocast(bot: Bot, spell: CombatSpell): Flow<boolean> {
    const { hands, pack } = bot;
    const weapon = pack.wornAt(Slot.WEAPON);
    if (!weapon || categoryName(weapon) !== 'weapon_staff') {
        return false;
    }
    for (let attempt = 0; attempt < 3 && !isAutocasting(bot, spell); attempt++) {
        yield* hands.free();
        hands.press('combat_staff_2:staff2a');
        hands.press('combat_staff_2:auto_choose');
        yield* rest(bot.between(1, 2));
        hands.press(`staff_spells:ssb${COMBAT_SPELLS.indexOf(spell)}`);
        yield* rest(1);
        hands.press('combat_staff_2:auto_toggle');
        yield* until(() => isAutocasting(bot, spell), 2);
    }
    return isAutocasting(bot, spell);
}

// ---- getting ready for a fight

/** Something to fight with, and what it takes. */
export interface Kit {
    style: CombatStyle;
    outfit: Map<number, ObjType>;
    /** What to cast, for wizards. */
    spell: CombatSpell | null;
    /** Arrows and runes to carry, and the weapon when we have yet to buy it. Making do with `least` is fine. */
    supplies: { item: string; amount: number; least: number }[];
    /** Parts of the outfit that are not up for discussion. */
    must: string[];
}

/** Arrows or casts that make a trip worth it. */
const PLENTY = 60;
const BOWS = ['maple_shortbow', 'willow_shortbow', 'oak_shortbow', 'shortbow'];
const SWORDS = ['steel_scimitar', 'iron_scimitar', 'bronze_scimitar', 'bronze_sword'];

/**
 * What we would wear and carry to fight in a certain style, or null when we lack something that we can not buy either.
 * `canBuy` decides what is affordable; the caller does the shopping.
 */
export function kitFor(bot: Bot, style: CombatStyle, must: readonly string[], canBuy: (item: string, amount: number) => boolean): Kit | null {
    const kit: Kit = { style, outfit: bestOutfit(bot, style, 'everything', must), spell: null, supplies: [], must: [...must] };
    const ready = style === 'melee' ? melee(bot, kit, canBuy) : style === 'ranged' ? ranged(bot, kit, canBuy) : magic(bot, kit, canBuy);
    return ready ? kit : null;
}

/** Puts a weapon in the plans that we have yet to buy. */
function acquire(bot: Bot, kit: Kit, weapons: readonly string[], canBuy: (item: string, amount: number) => boolean): ObjType | null {
    const weapon = weapons.map(name => ObjType.get(objId(name))).find(type => type && canWear(bot.player, type) && canBuy(type.debugname!, 1));
    if (!weapon) {
        return null;
    }
    kit.outfit.set(Slot.WEAPON, weapon);
    kit.supplies.push({ item: weapon.debugname!, amount: 1, least: 1 });
    kit.must.push(weapon.debugname!);
    return weapon;
}

function melee(bot: Bot, kit: Kit, canBuy: (item: string, amount: number) => boolean): boolean {
    if (!kit.outfit.has(Slot.WEAPON)) {
        // fists will do for a chicken
        acquire(bot, kit, SWORDS, canBuy);
    }
    return true;
}

function ranged(bot: Bot, kit: Kit, canBuy: (item: string, amount: number) => boolean): boolean {
    const weapon = kit.outfit.get(Slot.WEAPON) ?? acquire(bot, kit, BOWS, canBuy);
    if (!weapon) {
        return false;
    }
    const types = ammoFor(weapon);
    if (types.length === 0) {
        // throwing the weapon itself
        return bot.pack.owned(weapon.id) >= PLENTY / 2;
    }
    const owned = types.find(name => bot.pack.owned(name) >= PLENTY) ?? null;
    const ammo = owned ?? types.find(name => canBuy(name, 200));
    if (!ammo) {
        return false;
    }
    kit.outfit.set(Slot.QUIVER, ObjType.get(objId(ammo)));
    if (!owned) {
        kit.supplies.push({ item: ammo, amount: 200, least: PLENTY });
    }
    return true;
}

function magic(bot: Bot, kit: Kit, canBuy: (item: string, amount: number) => boolean): boolean {
    const { player, pack } = bot;
    const staves = (rune: string) => stavesFor(rune).find(name => pack.owned(name) > 0 && canWear(player, ObjType.get(objId(name))));
    const spells = COMBAT_SPELLS.filter(spell => spell.level <= player.baseLevels[PlayerStat.MAGIC]).reverse();
    const any = kit.outfit.get(Slot.WEAPON)?.debugname ?? null;

    for (const shopping of [false, true]) {
        for (const spell of spells) {
            // the staff that saves us the most runes
            const staff =
                Object.entries(spell.runes)
                    .sort((a, b) => b[1] - a[1])
                    .map(([rune]) => staves(rune))
                    .find(name => name) ?? any;
            const owned = castsLeft(bot, spell, 'everything', staff);
            const casts = shopping ? 200 : Math.min(500, owned);
            const runes = Object.entries(runesFor(spell, casts, staff));
            if (shopping ? !runes.every(([rune, amount]) => pack.owned(rune) >= amount || canBuy(rune, amount)) : owned < PLENTY) {
                continue;
            }
            if (!staff && !acquire(bot, kit, ['staff_of_air', 'plainstaff'], canBuy)) {
                return false;
            }
            if (staff) {
                kit.outfit.set(Slot.WEAPON, ObjType.get(objId(staff)));
                kit.must.push(staff);
            }
            kit.spell = spell;
            kit.supplies.push(...runes.map(([item, amount]) => ({ item, amount, least: Math.ceil((amount / casts) * PLENTY) })));
            return true;
        }
    }
    return false;
}

/** Puts the arrows that we picked up back in the quiver. */
export function* fillQuiver(bot: Bot): Flow<void> {
    const { pack } = bot;
    const ammo = pack.wornAt(Slot.QUIVER);
    const weapon = pack.wornAt(Slot.WEAPON);
    if (!weapon || styleOf(bot) !== 'ranged') {
        return;
    }
    const next = ammo && pack.has(ammo.id) ? ammo.id : ammo ? null : ammoFor(weapon).find(name => pack.has(name));
    if (next) {
        yield* bot.hands.free();
        const slot = pack.slot(next);
        if (bot.hands.useItem(slot, 2)) {
            yield* rest(1);
        }
    }
}

/** Arrows we have left, in the quiver and in our pockets. Infinite for weapons that do not need any. */
export function ammoLeft(bot: Bot): number {
    const { pack } = bot;
    const weapon = pack.wornAt(Slot.WEAPON);
    if (!weapon || styleOf(bot) !== 'ranged') {
        return Infinity;
    }
    const types = ammoFor(weapon);
    if (types.length === 0) {
        return pack.worn.getItemCount(weapon.id);
    }
    return types.reduce((total, name) => total + pack.count(name) + pack.worn.getItemCount(objId(name)), 0);
}
