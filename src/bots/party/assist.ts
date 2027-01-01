import type Bot from '#/bots/Bot.js';
import { PlayerOption } from '#/bots/body/Hands.js';
import { isHuman } from '#/bots/cortex/people.js';
import { npcName, varpId } from '#/bots/ids.js';
import { breathesFire, odds } from '#/bots/lore/odds.js';
import { isWilderness } from '#/bots/nav/WorldNav.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { isInCombat, isTaken, rations } from '#/bots/skills/fight.js';
import { styleOf } from '#/bots/skills/gear.js';
import { DRAGON_SHIELD } from '#/bots/skills/shield.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import Npc from '#/engine/entity/Npc.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import ServerTriggerType from '#/engine/script/ServerTriggerType.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';

export type Foe = Npc | Player;

const ON_NPC: ReadonlySet<number> = new Set([ServerTriggerType.APNPC2, ServerTriggerType.OPNPC2, ServerTriggerType.APNPCT, ServerTriggerType.OPNPCT]);
const ON_PLAYER: ReadonlySet<number> = new Set([ServerTriggerType.APPLAYER2, ServerTriggerType.OPPLAYER2, ServerTriggerType.APPLAYERT, ServerTriggerType.OPPLAYERT]);

export const isDown = (player: Player): boolean => player.levels[PlayerStat.HITPOINTS] === 0;
/** Hitpoints as a fraction of the maximum. */
export const healthOf = (player: Player): number => player.levels[PlayerStat.HITPOINTS] / player.baseLevels[PlayerStat.HITPOINTS];
export const nameOf = (foe: Foe): string => (foe instanceof Player ? foe.displayName : npcName(foe.type).toLowerCase());
export const isMulti = (at: { x: number; z: number; level: number }): boolean => World.gameMap.isMulti(CoordGrid.packCoord(at.level, at.x, at.z));
export const canBeFought = (npc: Npc): boolean => NpcType.get(npc.type).op?.[1] === 'Attack';

/** What somebody is fighting, or null when they are doing something else. */
export function opponentOf(player: Player): Foe | null {
    const { target, targetOp } = player;
    if (target instanceof Npc) {
        return ON_NPC.has(targetOp) && canBeFought(target) ? target : null;
    }
    return target instanceof Player && ON_PLAYER.has(targetOp) ? target : null;
}

/** How deep in the wilderness a place is, 0 when it is safe. */
export function wildernessLevel(at: { x: number; z: number }): number {
    return isWilderness(at.x, at.z) ? Math.floor((at.z - (at.z >= 6400 ? 9920 : 3520)) / 8) + 1 : 0;
}

/** Whether somebody has a skull above their head, which is what you get for attacking people who did nothing to you. */
export const isSkulled = (player: Player): boolean => (player.getVar(varpId('pk_skull')) as number) > 0;

/** Whether somebody asks for it: they attack us, or went after one of our friends instead of the other way around. */
function isAggressor(bot: Bot, other: Player): boolean {
    const victim = opponentOf(other);
    return victim instanceof Player && (victim === bot.player || (bot.party.isMember(victim) && isSkulled(other)));
}

/** Why we do not want to fight another player, or can not, written to the bot. Null when there is nothing against it. */
export function objection(bot: Bot, other: Player): string | null {
    return obstacle(bot, other) ?? (!Environment.bots.pvp && isHuman(other) && !isAggressor(bot, other) ? `you leave ${other.displayName} alone` : null);
}

/** Why we can not fight another player. */
function obstacle(bot: Bot, other: Player): string | null {
    if (bot.party.isMember(other)) {
        return `${other.displayName} is on your team`;
    }
    const depth = Math.min(wildernessLevel(bot.player), wildernessLevel(other));
    if (depth === 0) {
        return 'players can only be attacked in the wilderness';
    }
    if (Math.abs(bot.player.combatLevel - other.combatLevel) > depth) {
        return `the difference in level with ${other.displayName} is too big for level ${depth} wilderness, you would have to go deeper`;
    }
    return null;
}

/** What we are wearing, by slot. */
function outfit(bot: Bot): Map<number, ObjType> {
    const worn: Map<number, ObjType> = new Map();
    for (const item of bot.pack.worn.items) {
        if (item) {
            const type = ObjType.get(item.id);
            worn.set(type.wearpos, type);
        }
    }
    return worn;
}

/** Why a monster is out of our league, written to the bot. Friends who are able to hit it as well make a difference. */
export function threat(bot: Bot, npc: Npc, friends: readonly Player[] = []): string | null {
    const { player, persona } = bot;
    const type = NpcType.get(npc.type);
    const name = nameOf(npc);
    if (breathesFire(type) && !bot.pack.wears(DRAGON_SHIELD)) {
        return `the ${name} breathes fire and you are not wearing a shield against that`;
    }
    const { time, pain, worst } = odds(bot, outfit(bot), styleOf(bot), type);
    const support = isMulti(npc) ? friends.reduce((total, friend) => total + friend.combatLevel, 0) / player.combatLevel : 0;
    // it can only hit one of us at a time
    const share = npc.target instanceof Player && friends.includes(npc.target) ? 0.3 : 1;
    const toll = (time / (1 + support)) * pain * share;
    const { levels, baseLevels } = player;
    const reserve = (levels[PlayerStat.HITPOINTS] + rations(bot)) * (0.7 + 0.5 * persona.bravery);
    if (toll > reserve || worst * 2 > baseLevels[PlayerStat.HITPOINTS] * (share < 1 ? 1.5 : 1)) {
        return `the ${name} is level ${type.vislevel}, that is too much for you`;
    }
    return null;
}

/** Everything that is after somebody. */
export function pursuers(bot: Bot, victim: Player): Foe[] {
    const { eyes } = bot;
    return [...eyes.npcs(npc => npc.target === victim && eyes.isAlive(npc) && canBeFought(npc)), ...eyes.players(other => other !== victim && opponentOf(other) === victim && !isDown(other))];
}

/** A free monster of the same kind as the one a friend is busy with, close to that friend. */
export function anotherOne(bot: Bot, kind: string, friend: Player, radius: number, refused: (npc: Npc) => boolean): Npc | null {
    const { eyes } = bot;
    const free = eyes.npcs(npc => nameOf(npc) === kind && eyes.isAlive(npc) && canBeFought(npc) && CoordGrid.distanceTo(npc, friend) <= radius && !refused(npc) && !isTaken(bot, npc));
    // whatever is already after us, then what we can see, then the rest
    return free.find(npc => npc.target === bot.player) ?? eyes.nearest(free.filter(npc => eyes.canSee(npc))) ?? eyes.nearest(free);
}

/** Whether a stranger got to this monster before us. Also where everybody can hit it, that would be stealing. */
export function isClaimed(bot: Bot, npc: Npc): boolean {
    const { eyes, party } = bot;
    return isTaken(bot, npc) || eyes.players(other => other.target === npc && opponentOf(other) === npc && !party.isMember(other)).length > 0;
}

/** Whether a player is fighting somebody else in a place where it is one against one. */
export function isOccupied(bot: Bot, foe: Player): boolean {
    const opponent = opponentOf(foe);
    return !isMulti(foe) && ((opponent !== null && opponent !== bot.player) || bot.eyes.players(other => other !== foe && opponentOf(other) === foe).length > 0);
}

/** Fights another player until one of us is gone. Whether we want that is up to the caller, see {@link objection}. */
export function* fightPlayer(bot: Bot, foe: Player, stop: () => unknown): Flow<'won' | 'lost' | 'stopped'> {
    const { hands, eyes, legs, player, senses } = bot;
    let quietSince = World.currentTick;
    while (true) {
        if (isDown(foe)) {
            return 'won';
        }
        if (stop()) {
            return 'stopped';
        }
        if (isDown(player) || !eyes.sees(foe) || obstacle(bot, foe) || World.currentTick - quietSince > 40) {
            return 'lost';
        }
        if (legs.isBlocked) {
            yield* legs.goAround(foe);
            continue;
        }
        if (player.target !== foe && !player.delayed && !hands.usePlayer(foe, PlayerOption.ATTACK)) {
            yield* rest(1);
            continue;
        }
        yield* until(() => isDown(foe) || player.target !== foe || legs.isBlocked || stop(), 5);
        if (senses.wasTold(/already under attack|already fighting your opponent|level difference is too|aren't in the wilderness/i, 2)) {
            return 'lost';
        }
        if (senses.lastXp >= World.currentTick - 6 || isInCombat(bot)) {
            quietSince = World.currentTick;
        }
    }
}
