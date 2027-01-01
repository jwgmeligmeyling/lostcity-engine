import type Bot from '#/bots/Bot.js';
import { bonus, canWear, rate, Slot, weaponStyle } from '#/bots/lore/equipment.js';
import { odds } from '#/bots/lore/odds.js';
import { rations } from '#/bots/skills/fight.js';
import { styleOf } from '#/bots/skills/gear.js';
import InvType from '#/cache/config/InvType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import Npc from '#/engine/entity/Npc.js';
import { NpcStat } from '#/engine/entity/NpcStat.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

export interface Chances {
    /** How much longer we would last than they would: 1 is a coin flip, 3 is comfortable, 0.5 is suicide. */
    ratio: number;
    /** Hitpoints they take from us per tick. */
    pain: number;
    /** Ticks we need to finish them. */
    time: number;
}

/** The best thing to hit somebody with that we have at hand, or null when what we are holding is fine. */
export function betterWeapon(bot: Bot): ObjType | null {
    const { pack, player } = bot;
    const held = pack.wornAt(Slot.WEAPON);
    if (held && weaponStyle(held) === 'ranged' && pack.wornAt(Slot.QUIVER)) {
        return null;
    }
    let best = held;
    for (const { type } of pack.items(type => type.wearpos === Slot.WEAPON && weaponStyle(type) === 'melee' && canWear(player, type))) {
        if (rate(type, 'melee') > (best ? rate(best, 'melee') : 0)) {
            best = type;
        }
    }
    return best === held ? null : best;
}

/** How a fight against somebody would go, as well as a player can tell. */
export function sizeUp(bot: Bot, foe: Npc | Player): Chances {
    bot.spend(5);
    return foe instanceof Npc ? sizeUpMonster(bot, foe) : sizeUpPlayer(bot, foe);
}

/** The same when there are more of them, who hit us all at once while we finish them one by one. */
export function sizeUpAll(bot: Bot, foes: readonly (Npc | Player)[]): number {
    let time = 0;
    let damage = 0;
    for (const chances of foes.map(foe => sizeUp(bot, foe)).sort((a, b) => a.time - b.time)) {
        time += chances.time;
        damage += chances.pain * time;
    }
    return endurance(bot, damage);
}

function sizeUpMonster(bot: Bot, npc: Npc): Chances {
    const type = NpcType.get(npc.type);
    const outfit = outfitOf(bot.player);
    const weapon = betterWeapon(bot);
    if (weapon) {
        outfit.set(Slot.WEAPON, weapon);
    }
    const { time, pain } = odds(bot, outfit, weapon ? 'melee' : styleOf(bot), type);
    if (bonus(type, 'max_dealt') < 5) {
        // insects are too small to hit, and plants hardly notice
        return { ratio: 0, pain, time: Infinity };
    }
    const needed = Math.max(1, (time * npc.levels[NpcStat.HITPOINTS]) / Math.max(1, type.stats[NpcStat.HITPOINTS]));
    return { ratio: endurance(bot, pain) / needed, pain, time: needed };
}

const endurance = (bot: Bot, pain: number): number => (bot.player.levels[PlayerStat.HITPOINTS] + rations(bot) * 0.8) / Math.max(0.01, pain);

function outfitOf(player: Player): Map<number, ObjType> {
    const outfit: Map<number, ObjType> = new Map();
    player.getInventory(InvType.WORN)?.items.forEach((item, slot) => {
        if (item) {
            outfit.set(slot, ObjType.get(item.id));
        }
    });
    return outfit;
}

// ---- other players

const roll = (level: number, gear: number): number => (level + 9) * (gear + 64);
const accuracy = (attack: number, defence: number): number => (attack > defence ? 1 - (defence + 2) / (2 * (attack + 1)) : attack / (2 * (defence + 1)));

interface Fighter {
    attack: number;
    defence: number;
    maxHit: number;
    pace: number;
}

/** Judges somebody by their clothes and, unless it is ourselves, by their combat level. */
function fighter(player: Player, own: boolean): Fighter {
    // an all-round fighter has every combat skill at about four fifths of the combat level
    const guess = Math.max(1, Math.round(player.combatLevel / 1.23));
    const level = (stat: PlayerStat) => (own ? player.levels[stat] : guess);
    const outfit = outfitOf(player);
    const total = (...names: string[]) => [...outfit.values()].reduce((sum, type) => sum + Math.max(...names.map(name => bonus(type, name))), 0);

    const weapon = outfit.get(Slot.WEAPON);
    const archer = weapon !== undefined && weaponStyle(weapon) === 'ranged';
    const power = archer ? roll(level(PlayerStat.RANGED), total('rangebonus')) : roll(level(PlayerStat.STRENGTH), total('strengthbonus'));
    return {
        attack: archer ? roll(level(PlayerStat.RANGED), total('rangeattack')) : roll(level(PlayerStat.ATTACK), total('stabattack', 'slashattack', 'crushattack')),
        defence: roll(level(PlayerStat.DEFENCE), total('slashdefence')),
        maxHit: Math.floor((power + 320) / 640),
        pace: Math.max(2, weapon ? bonus(weapon, 'attackrate') : 4)
    };
}

const output = (attacker: Fighter, defender: Fighter): number => (accuracy(attacker.attack, defender.defence) * attacker.maxHit) / 2 / attacker.pace;

function sizeUpPlayer(bot: Bot, foe: Player): Chances {
    const we = fighter(bot.player, true);
    const they = fighter(foe, false);
    const pain = output(they, we);
    // their hitpoints show above their head, and they will have brought about as much food as they have health
    const shown = foe.levels[PlayerStat.HITPOINTS] / foe.baseLevels[PlayerStat.HITPOINTS];
    const hitpoints = Math.max(10, foe.combatLevel / 1.23) * (shown + 0.7);
    const time = Math.max(1, hitpoints / Math.max(0.01, output(we, they)));
    return { ratio: endurance(bot, pain) / time, pain, time };
}

/** "a goblin", "an iron sword". */
export const withArticle = (name: string): string => `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
