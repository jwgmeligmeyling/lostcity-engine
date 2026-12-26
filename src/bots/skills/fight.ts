import type Bot from '#/bots/Bot.js';
import { npcDebugName, objDebugName } from '#/bots/ids.js';
import { foods } from '#/bots/Lore.js';
import { worth } from '#/bots/lore/prices.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { opponentOf as targetOf } from '#/bots/party/assist.js';
import { devotion, pray, Prayer, stopPraying } from '#/bots/skills/boosts.js';
import { canSpecial, isWarCry, pressSpecial } from '#/bots/skills/gear.js';
import { isPresentOf } from '#/bots/social/piles.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import Npc from '#/engine/entity/Npc.js';
import { NpcStat } from '#/engine/entity/NpcStat.js';
import Obj from '#/engine/entity/Obj.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

export type FightResult =
    /** It is dead. */
    | 'won'
    /** Somebody else got to it first, or something else is already fighting us. */
    | 'taken'
    /** It is gone, or we can not get to it. */
    | 'lost'
    /** We stopped because the caller wanted to. */
    | 'stopped';

export interface FightOptions {
    /** Stop fighting when this becomes true. */
    unless?: () => unknown;
    /** Spell to cast by hand for every hit, for example `magic:fire_strike`. */
    spell?: string;
    /** Give up when nothing happens for this many ticks. */
    patience?: number;
    /** Prayers to use for as long as it takes. */
    prayers?: readonly Prayer[];
    /** Leave those on afterwards, because the next one is waiting. */
    keepPraying?: boolean;
    /** Whether to use the special attack of our weapon when there is energy for it. On by default for anything that can take it. */
    special?: boolean;
}

/** Monsters with fewer hitpoints than this are not worth a special attack. */
const WORTHY = 25;

/** Hitpoints as a fraction of the maximum. */
export function health(bot: Bot): number {
    const { levels, baseLevels } = bot.player;
    return levels[PlayerStat.HITPOINTS] / baseLevels[PlayerStat.HITPOINTS];
}

/** Hitpoints worth of food we carry. */
export function rations(bot: Bot): number {
    return bot.pack.items(type => foods.has(type.id)).reduce((total, item) => total + foods.get(item.id)! * item.count, 0);
}

export function isInCombat(bot: Bot): boolean {
    return World.currentTick - bot.senses.lastHurt < 10;
}

/** What is hitting us right now. People who walk along with us, or want to trade, are watching us as well. */
export function attackers(bot: Bot): (Npc | Player)[] {
    if (!isInCombat(bot)) {
        return [];
    }
    return bot.senses.watching().filter(other => (other instanceof Npc ? bot.eyes.isAlive(other) && other.target === bot.player : targetOf(other) === bot.player));
}

/** Whether another player is already busy with a monster, which makes it off limits where only one can fight. */
export function isTaken(bot: Bot, npc: Npc): boolean {
    if (World.gameMap.isMulti(CoordGrid.packCoord(npc.level, npc.x, npc.z))) {
        return false;
    }
    if (npc.target instanceof Player && npc.target !== bot.player) {
        return true;
    }
    return bot.eyes.players(other => other.target === npc).length > 0;
}

/** Whether somebody else is fighting it, which is no problem where everybody can hit everything, but not very nice either. */
export function isBusy(bot: Bot, npc: Npc): boolean {
    return (npc.target instanceof Player && npc.target !== bot.player) || bot.eyes.players(other => other.target === npc).length > 0;
}

/** Nearest monster of one of these types that is free to fight. */
export function findPrey(bot: Bot, names: readonly string[] | ((npc: Npc) => boolean), radius: number = 15, center: { x: number; z: number } = bot.player): Npc | null {
    const { eyes } = bot;
    const match = typeof names === 'function' ? names : (npc: Npc) => names.includes(npcDebugName(npc.type));

    // finish what somebody else started with us
    const aggressor = attackers(bot).find(other => other instanceof Npc && match(other));
    if (aggressor) {
        return aggressor as Npc;
    }

    const prey = eyes.npcs(npc => match(npc) && eyes.isAlive(npc) && Math.max(Math.abs(npc.x - center.x), Math.abs(npc.z - center.z)) <= radius && NpcType.get(npc.type).op?.[1] === 'Attack');
    const near = prey.sort((a, b) => eyes.distanceTo(a) - eyes.distanceTo(b)).slice(0, 8);
    const free = near.filter(npc => !isTaken(bot, npc));
    const visible = free.filter(npc => eyes.canSee(npc));
    return visible.find(npc => !isBusy(bot, npc)) ?? visible[0] ?? free[0] ?? null;
}

/** What a bot has picked a fight with, as opposed to what is bothering it. */
const opponents: WeakMap<Bot, Npc> = new WeakMap();

export function opponentOf(bot: Bot): Npc | null {
    return opponents.get(bot) ?? null;
}

/**
 * Fights a monster until one of us is gone. Eating happens by reflex; whenever that interrupts the fight we simply
 * attack again.
 */
export function* fight(bot: Bot, npc: Npc, options: FightOptions = {}): Flow<FightResult> {
    const before = opponents.get(bot);
    opponents.set(bot, npc);
    try {
        return yield* slugItOut(bot, npc, options);
    } finally {
        if (before) {
            opponents.set(bot, before);
        } else {
            opponents.delete(bot);
        }
    }
}

function* slugItOut(bot: Bot, npc: Npc, options: FightOptions): Flow<FightResult> {
    const result = yield* struggle(bot, npc, options);
    if (options.prayers && !options.keepPraying) {
        yield* stopPraying(bot);
    }
    return result;
}

function* struggle(bot: Bot, npc: Npc, options: FightOptions): Flow<FightResult> {
    const { hands, eyes, legs, player, senses } = bot;
    const patience = options.patience ?? 30;
    let lastProgress = World.currentTick;
    let started = false;

    while (true) {
        if (!eyes.isAlive(npc)) {
            return 'won';
        }
        if (options.unless?.()) {
            return 'stopped';
        }
        if (player.levels[PlayerStat.HITPOINTS] === 0 || !eyes.sees(npc)) {
            return 'lost';
        }
        if (World.currentTick - lastProgress > patience) {
            return 'lost';
        }

        const close = eyes.distanceTo(npc) <= 8;
        if (options.prayers && close && devotion(bot) > 0) {
            yield* pray(bot, options.prayers);
        }
        if (options.special !== false && close && NpcType.get(npc.type).stats[NpcStat.HITPOINTS] >= WORTHY && (npc.levels[NpcStat.HITPOINTS] >= WORTHY / 2 || isWarCry(bot)) && canSpecial(bot)) {
            pressSpecial(bot);
        }

        if (!eyes.canSee(npc) && !player.delayed) {
            // clicking on it does not open the doors in between, so walk up to it first
            const met = () => eyes.canSee(npc) || !eyes.isAlive(npc) || isTaken(bot, npc) || options.unless?.();
            if (!(yield* bot.legs.goTo({ x: npc.x, z: npc.z, level: npc.level }, { timeout: 40, unless: met })) && !met()) {
                return 'lost';
            }
            if (isTaken(bot, npc)) {
                return 'taken';
            }
            if (!eyes.isAlive(npc)) {
                return started ? 'won' : 'taken';
            }
        }

        if (legs.isBlocked) {
            yield* legs.goAround(npc);
            continue;
        }

        const engaged = player.target === npc;
        if (!engaged && !player.delayed) {
            if (options.spell ? !hands.castOnNpc(options.spell, npc) : !hands.useNpc(npc, 2)) {
                yield* rest(1);
                if (!hands.useNpc(npc, 2)) {
                    return eyes.isAlive(npc) ? 'lost' : 'won';
                }
            }
        }

        const hitpoints = npc.levels[NpcStat.HITPOINTS];
        yield* until(() => !eyes.isAlive(npc) || player.target !== npc || legs.isBlocked || options.unless?.(), 6);
        if (npc.levels[NpcStat.HITPOINTS] !== hitpoints || senses.lastXp >= World.currentTick - 6) {
            lastProgress = World.currentTick;
            started = true;
        }

        if (senses.wasTold(/someone else is fighting|already under attack|not after you/i, 3)) {
            return 'taken';
        }
        if (senses.wasTold("can't reach that", 3)) {
            // behind a fence, or on the other side of the water
            if (started || !(yield* bot.legs.goTo({ x: npc.x, z: npc.z, level: npc.level }, { radius: 1, timeout: 40, unless: () => !eyes.isAlive(npc) || isTaken(bot, npc) }))) {
                return 'lost';
            }
        }
    }
}

/** Whether something on the ground is worth bending over for. */
export function wants(bot: Bot, obj: Obj, extra: ReadonlySet<string> = NOTHING): boolean {
    if (isPresentOf(bot.player, obj)) {
        return false;
    }
    const name = objDebugName(obj.type);
    if (extra.has(name)) {
        return true;
    }
    const threshold = Math.max(5, Math.min(2000, bot.pack.wealth * 0.002)) * (1.5 - bot.persona.greedy);
    return worth(obj.type, obj.count) >= threshold;
}

const NOTHING: ReadonlySet<string> = new Set();

/** Picks up one item from the ground. */
export function* take(bot: Bot, obj: Obj): Flow<boolean> {
    const { hands, pack } = bot;
    const before = pack.count(obj.type);
    const hasIt = () => pack.count(obj.type) > before;
    // a bite to eat on the way there is no reason to leave it
    for (let attempt = 0; attempt < 5 && obj.isActive; attempt++) {
        yield* hands.free();
        if (!hands.take(obj)) {
            break;
        }
        let idle = 0;
        const wake = yield* until(
            () => {
                const { player } = bot;
                idle = player.target === null && !player.hasWaypoints() && !player.delayed ? idle + 1 : 0;
                return hasIt() || idle > 1;
            },
            bot.eyes.distanceTo(obj) * 2 + 8
        );
        if (hasIt() || wake !== 'disturbed') {
            break;
        }
    }
    return hasIt();
}

export interface LootOptions {
    radius?: number;
    /** Things to take no matter what they are worth. */
    extra?: ReadonlySet<string>;
    /** Take exactly what this says, instead of what is valuable. */
    match?: (obj: Obj) => boolean;
    /** Wait for this one to finish dying first. */
    corpse?: Npc;
}

/** Picks up everything around us that is worth something. Returns how many items that were. */
export function* loot(bot: Bot, options: LootOptions = {}): Flow<number> {
    if (options.corpse) {
        const { corpse } = options;
        yield* until(() => !corpse.isActive, 10);
        yield* rest(1);
    }
    const refused: Set<Obj> = new Set();
    let taken = 0;
    for (let guard = 0; guard < 12; guard++) {
        const room = (obj: Obj) => !bot.pack.isFull || (bot.pack.has(obj.type) && isStackable(obj));
        const obj = bot.eyes.obj(candidate => !refused.has(candidate) && (room(candidate) || beatsLunch(bot, candidate)) && (options.match ? options.match(candidate) : wants(bot, candidate, options.extra)), options.radius ?? 6);
        if (!obj) {
            break;
        }
        if (!room(obj)) {
            yield* eatForRoom(bot);
        }
        const { type, count } = obj;
        if (yield* take(bot, obj)) {
            bot.party.gained(type, count);
            taken++;
        } else {
            refused.add(obj);
        }
    }
    return taken;
}

/** The least of the food we carry. */
function snack(bot: Bot): { slot: number; id: number } | undefined {
    return bot.pack.items(type => foods.has(type.id)).sort((a, b) => foods.get(a.id)! - foods.get(b.id)!)[0];
}

/** Whether something is worth eating without being hungry, to have a place to put it. */
function beatsLunch(bot: Bot, obj: Obj): boolean {
    const bite = snack(bot);
    return bite !== undefined && worth(obj.type, obj.count) > Math.max(200, worth(bite.id) * 3);
}

function* eatForRoom(bot: Bot): Flow<void> {
    const bite = snack(bot);
    if (bite) {
        yield* bot.hands.free();
        bot.hands.useItem(bite.slot, 'eat');
        yield* until(() => !bot.pack.isFull, 3);
    }
}

const isStackable = (obj: Obj) => ObjType.get(obj.type).stackable;

/** Buries the bones we carry, all of them unless told otherwise. */
export function* buryBones(bot: Bot, options: { limit?: number; unless?: () => unknown } = {}): Flow<number> {
    let buried = 0;
    while (true) {
        yield* bot.hands.free();
        if (buried >= (options.limit ?? Infinity) || options.unless?.()) {
            return buried;
        }
        const slot = bot.pack.find(type => type.iop[0] === 'Bury');
        if (slot === -1) {
            return buried;
        }
        const id = bot.pack.at(slot)!.id;
        const before = bot.pack.count(id);
        if (!bot.hands.useItem(slot, 'bury')) {
            return buried;
        }
        yield* until(() => bot.pack.count(id) < before, 5);
        if (bot.pack.count(id) === before) {
            return buried;
        }
        buried++;
        yield* rest(1);
    }
}
