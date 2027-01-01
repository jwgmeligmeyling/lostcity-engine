import { Bank, BANKS } from '#/bots/atlas/banks.js';
import type Bot from '#/bots/Bot.js';
import { readDialogue } from '#/bots/body/dialogue.js';
import { distance, optionNumber, Place } from '#/bots/body/Eyes.js';
import { PlayerOption } from '#/bots/body/Hands.js';
import { npcDebugName, npcName } from '#/bots/ids.js';
import { foods } from '#/bots/Lore.js';
import { canWear, categoryName, CombatStyle, Slot } from '#/bots/lore/equipment.js';
import { asLongAs, Flow, rest, until } from '#/bots/nervous/Flow.js';
import { closeBank, depositAll, nearestBank, openBank, withdraw } from '#/bots/skills/bank.js';
import { rations } from '#/bots/skills/fight.js';
import { bestOutfit, dress, styleOf } from '#/bots/skills/gear.js';
import { trade } from '#/bots/skills/trade.js';
import { markPile, markPresent } from '#/bots/social/piles.js';
import CategoryType from '#/cache/config/CategoryType.js';
import LocType from '#/cache/config/LocType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { isLineOfWalk } from '#/engine/GameMap.js';
import Loc from '#/engine/entity/Loc.js';
import Npc from '#/engine/entity/Npc.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import ServerTriggerType from '#/engine/script/ServerTriggerType.js';

// ---- keeping up

/**
 * Walks behind somebody we can see, with the option that players have for that. Returns false when it does not work,
 * because there is a wall or a door in between.
 */
export function* follow(bot: Bot, guide: Player, enough: () => unknown): Flow<boolean> {
    const { hands, eyes, player } = bot;
    let stuck = 0;
    while (!enough()) {
        if (!eyes.sees(guide)) {
            return false;
        }
        if (player.target !== guide && !player.delayed) {
            hands.usePlayer(guide, PlayerOption.FOLLOW);
        }
        const { x, z } = player;
        yield* rest(1);
        stuck = player.x !== x || player.z !== z || eyes.distanceTo(guide) <= 1 ? 0 : stuck + 1;
        if (stuck > 2) {
            return false;
        }
    }
    return true;
}

/** Goes to where somebody is, wherever that is, for as long as they are more or less there. Returns false when there is no way. */
export function* goAfter(bot: Bot, who: Player, closeEnough: () => unknown): Flow<boolean> {
    const goal = { x: who.x, z: who.z, level: who.level };
    const slack = () => Math.max(3, Math.min(20, bot.eyes.distanceTo(goal) / 4));
    const arrived = yield* asLongAs(() => !closeEnough() && who.level === goal.level && distance(who, goal) <= slack(), bot.legs.goTo(goal, { radius: 1 }));
    return arrived !== false;
}

/** Stands around without being on top of anybody. */
export function* linger(bot: Bot, near: Player): Flow<void> {
    const { eyes, hands, player } = bot;
    const others = eyes.players(other => distance(other, near) <= 4);
    const isFree = (x: number, z: number) => !others.some(other => other.x === x && other.z === z);
    if (!isFree(player.x, player.z) || bot.chance(0.03)) {
        const spots: Place[] = [];
        for (let x = near.x - 2; x <= near.x + 2; x++) {
            for (let z = near.z - 2; z <= near.z + 2; z++) {
                if (isFree(x, z) && (x !== near.x || z !== near.z) && isLineOfWalk(near.level, near.x, near.z, x, z)) {
                    spots.push({ x, z, level: near.level });
                }
            }
        }
        const spot = spots.length > 0 && bot.pick(spots);
        if (spot) {
            hands.walk(spot.x, spot.z);
        }
    }
    yield* rest(bot.between(2, 5));
}

// ---- doing the same thing

/** What somebody is doing to a piece of scenery or a fishing spot, so that we can do it as well. */
export interface Chore {
    /** To follow "you are": "cutting trees", "mining". */
    name: string;
    option: string;
    /** Whether something is the kind of thing they are working on. */
    fits: (thing: Loc | Npc) => boolean;
    /** The very thing they are using. Not everybody can have the same rock. */
    theirs: Loc | Npc;
    /** Whether several people can use the same one. */
    shared: boolean;
    /** Whether we have the tools for it. Null when we do. */
    lacks: (bot: Bot) => string | null;
}

const stem = (debugname: string | null) => (debugname ?? '').replace(/\d+$/, '');
const carries = (bot: Bot, match: RegExp) => [...bot.pack.inventory.items, ...bot.pack.worn.items].some(item => item && match.test(ObjType.get(item.id).debugname ?? ''));

const FISHING: Record<string, [tool: RegExp, name: string, bait?: RegExp]> = {
    Net: [/^(big_)?net$/, 'net'],
    Bait: [/^(oily_)?fishing_rod$/, 'fishing rod', /^fishing_bait$/],
    Lure: [/^fly_fishing_rod$/, 'fly fishing rod', /^feather$/],
    Cage: [/^lobster_pot$/, 'lobster pot'],
    Harpoon: [/^harpoon$/, 'harpoon']
};

/** What somebody is working on, or null when it is nothing that we could do as well. */
export function choreOf(player: Player): Chore | null {
    const { target, targetOp } = player;
    if (target instanceof Loc) {
        const type = LocType.get(target.type);
        const same = (thing: Loc | Npc) => thing instanceof Loc && stem(LocType.get(thing.type).debugname) === stem(type.debugname);
        const chop = type.op?.find(option => /^chop/i.test(option ?? ''));
        if (chop) {
            return { name: 'cutting trees', option: chop, fits: same, theirs: target, shared: true, lacks: bot => (carries(bot, /_axe$/) ? null : 'axe') };
        }
        if (optionNumber(type.op, 'mine') > 0) {
            return { name: 'mining', option: 'mine', fits: same, theirs: target, shared: type.debugname === 'blankrunestone', lacks: bot => (carries(bot, /_pickaxe$/) ? null : 'pickaxe') };
        }
        const isStove = /^cooking_/.test(CategoryType.get(type.category)?.debugname ?? '');
        if (isStove && (targetOp === ServerTriggerType.APLOCU || targetOp === ServerTriggerType.OPLOCU)) {
            return { name: 'cooking', option: '', fits: thing => thing === target, theirs: target, shared: true, lacks: bot => (rawFood(bot) !== -1 ? null : 'raw food') };
        }
        return null;
    }
    if (target instanceof Npc && npcName(target.type) === 'Fishing spot') {
        const op = targetOp >= ServerTriggerType.OPNPC1 ? targetOp - ServerTriggerType.OPNPC1 + 1 : targetOp - ServerTriggerType.APNPC1 + 1;
        // the options for carrying on are hidden behind the ones to start with
        const option = NpcType.get(target.type).op?.[(op === 4 ? 1 : op === 5 ? 3 : op) - 1] ?? '';
        const gear = FISHING[option];
        if (!gear) {
            return null;
        }
        const [tool, toolName, bait] = gear;
        return {
            name: 'fishing',
            option,
            fits: thing => thing instanceof Npc && npcDebugName(thing.type) === npcDebugName(target.type),
            theirs: target,
            shared: true,
            lacks: bot => (!carries(bot, tool) ? toolName : bait && !carries(bot, bait) ? 'bait' : null)
        };
    }
    return null;
}

const rawFood = (bot: Bot) => bot.pack.find(type => type.debugname?.startsWith('raw_'));

/** Does what a friend is doing for a moment, next to them. Returns why that is not possible, if so. */
export function* workAlong(bot: Bot, friend: Player, chore: Chore): Flow<string | null> {
    const { eyes, hands, pack, player } = bot;
    if (chore.name === 'cooking') {
        const slot = rawFood(bot);
        const before = pack.at(slot);
        if (!before || !hands.useItemOnLoc(slot, chore.theirs as Loc)) {
            yield* rest(2);
            return null;
        }
        yield* until(() => pack.at(slot)?.id !== before.id || hands.canContinue, eyes.distanceTo(chore.theirs) + 6);
        yield* rest(bot.between(1, 2));
        return refusal(bot);
    }
    if (pack.isFull) {
        yield* rest(1);
        return 'your inventory is full';
    }

    const near = [...eyes.locs(loc => chore.fits(loc), 9, friend), ...eyes.npcs(npc => chore.fits(npc) && distance(npc, friend) <= 9)];
    const others = near.filter(thing => thing !== chore.theirs || !isStillThere(thing, chore));
    const thing = eyes.nearest(chore.shared ? near : others) ?? null;
    if (!thing) {
        // they have the only one
        yield* linger(bot, friend);
        return null;
    }
    const { type } = thing;
    const clicked = thing instanceof Loc ? hands.useLoc(thing, chore.option) : hands.useNpc(thing, chore.option);
    if (clicked) {
        yield* until(() => thing.type !== type || player.target !== thing || pack.isFull || hands.canContinue, 100);
    }
    const reason = refusal(bot);
    yield* rest(bot.between(1, 4));
    return reason;
}

const isStillThere = (thing: Loc | Npc, chore: Chore) => chore.fits(thing) && (thing instanceof Npc || thing.isValid());

/** What the game has to say about it: "You need a Mining level of 30 to mine this rock." */
function refusal(bot: Bot): string | null {
    const text = readDialogue(bot);
    if (/^you (need|do not have|don't have|can't)/i.test(text)) {
        return `the game says: ${text}`;
    }
    return bot.senses.wasTold(/you (need a|do not have|don't have)/i, 3) ? 'you do not have the level or the tools for it' : null;
}

// ---- supplies

/** The bank somebody is standing at, if any. */
export function bankAt(player: Player): Bank | null {
    return BANKS.find(bank => !bank.closed && bank.level === player.level && distance(player, bank) <= 9) ?? null;
}

/** Things to hold on to when we clear out our inventory: food, tools, money, runes and what goes in our bow. */
function isUseful(id: number): boolean {
    const type = ObjType.get(id);
    return (
        foods.has(id) ||
        type.debugname === 'coins' ||
        type.debugname === 'tinderbox' ||
        type.debugname === 'knife' ||
        /(_axe|_pickaxe|net|_rod|lobster_pot|harpoon|fishing_bait|feather|hammer)$/.test(type.debugname ?? '') ||
        /rune$/.test(type.debugname ?? '') ||
        type.wearpos === Slot.QUIVER ||
        categoryName(type) === 'potion'
    );
}

/** Slots taken by things we would rather put in the bank. */
export const baggage = (bot: Bot): number => bot.pack.items(type => !isUseful(type.id)).length;

/** Hitpoints worth of food in the bank. */
export const bankedRations = (bot: Bot): number => bot.pack.bank.items.reduce((total, item) => total + (item ? (foods.get(item.id) ?? 0) * item.count : 0), 0);

/** Whether we have so little to eat that a fight is a gamble. */
export const isHungry = (bot: Bot): boolean => rations(bot) < bot.player.baseLevels[PlayerStat.HITPOINTS] * 0.5;

/** Takes the best food we have from an open bank, enough for a couple of fights. */
function* takeFood(bot: Bot): Flow<void> {
    const { pack } = bot;
    const enough = bot.player.baseLevels[PlayerStat.HITPOINTS] * 2;
    const refused: Set<number> = new Set();
    while (rations(bot) < enough && pack.free > 6 && bot.hands.isOpen('bank_main')) {
        const best = pack.bank.items.reduce<number>((top, item) => (item && foods.has(item.id) && !refused.has(item.id) && foods.get(item.id)! > (foods.get(top) ?? 0) ? item.id : top), -1);
        if (best === -1) {
            return;
        }
        const pieces = Math.min(pack.free - 6, Math.ceil((enough - rations(bot)) / foods.get(best)!));
        if ((yield* withdraw(bot, best, pieces)) === 0) {
            refused.add(best);
        }
    }
}

/** Whether we are not wearing a weapon while we own one. */
export function isUnarmed(bot: Bot): boolean {
    const { pack, player } = bot;
    return !pack.wornAt(Slot.WEAPON) && [...pack.inventory.items, ...pack.bank.items].some(item => item && ObjType.get(item.id).wearpos === Slot.WEAPON && canWear(player, ObjType.get(item.id)));
}

/** What we fight with, judging by what is in our hands or otherwise by who we are. */
const usualStyle = (bot: Bot) => (bot.pack.wornAt(Slot.WEAPON) || bot.persona.archetype !== 'ranger' ? styleOf(bot) : 'ranged');

/** The same, or the next best thing when what we `must` wear leaves no hand for that: nobody holds a shield and a bow. */
function styleWith(bot: Bot, from: 'everything' | 'inventory', must: readonly string[]): CombatStyle {
    const usual = usualStyle(bot);
    const styles: CombatStyle[] = [usual, 'melee', 'magic', 'ranged'];
    return (must.length > 0 && styles.find(style => bestOutfit(bot, style, from, must).has(Slot.WEAPON))) || usual;
}

/** Whether we own something to fight with that goes together with what we `must` wear. */
export const hasWeaponFor = (bot: Bot, must: readonly string[]): boolean => bestOutfit(bot, styleWith(bot, 'everything', must), 'everything', must).has(Slot.WEAPON);

/** Empties our pockets at a bank, puts on the best we have, and in any case what we `must`, and takes food along. */
export function* stockUp(bot: Bot, bank: Bank | null = nearestBank(bot), must: readonly string[] = []): Flow<boolean> {
    if (!(yield* openBank(bot, bank))) {
        return false;
    }
    yield* rest(bot.between(1, 2));
    const style = styleWith(bot, 'everything', must);
    const worthWearing = new Set([...bestOutfit(bot, style, 'everything', must).values()].map(type => type.id));
    yield* depositAll(bot, id => isUseful(id) || worthWearing.has(id));
    yield* takeFood(bot);
    // dressing up closes the bank, so that comes last
    yield* dress(bot, style, must);
    yield* closeBank(bot);
    return true;
}

/** Puts on what we carry, for somebody who was busy with something peaceful. See {@link stockUp}. */
export function* armUp(bot: Bot, must: readonly string[] = []): Flow<void> {
    yield* dress(bot, styleWith(bot, 'inventory', must), must);
}

// ---- sharing

/** What to give to somebody who is hurt: enough to get them going, but never more than half of what we have. */
export function portion(bot: Bot, friend: Player): { item: number; count: number }[] {
    let missing = friend.baseLevels[PlayerStat.HITPOINTS] - friend.levels[PlayerStat.HITPOINTS];
    const food = bot.pack.items(type => foods.has(type.id));
    let budget = Math.floor(food.length / 2);
    const gift: Map<number, number> = new Map();
    for (const { id } of food) {
        if (missing <= 0 || budget <= 0) {
            break;
        }
        gift.set(id, (gift.get(id) ?? 0) + 1);
        missing -= foods.get(id)!;
        budget--;
    }
    return [...gift].map(([item, count]) => ({ item, count }));
}

/** Gives something to a friend. When they do not take it, we leave it at their feet, where everybody can see whose it is. */
export function* handOver(bot: Bot, friend: Player, gift: { item: number; count: number }[]): Flow<'given' | 'dropped' | 'kept'> {
    const { hands, pack } = bot;
    const before = gift.map(({ item }) => pack.count(item));
    const gone = () => gift.some(({ item }, i) => pack.count(item) < before[i]);
    if ((yield* trade(bot, friend, { give: gift, fair: () => true, patience: 40 })) === 'done') {
        return 'given';
    }
    if (hands.isOpen('trademain') || hands.isOpen('tradeconfirm')) {
        hands.closeInterface();
        yield* rest(1);
    }
    if (!(yield* bot.legs.goTo({ x: friend.x, z: friend.z, level: friend.level }, { timeout: 20 }))) {
        return 'kept';
    }
    markPile(friend);
    for (const { item, count } of gift) {
        for (let i = 0; i < count; i++) {
            const slot = pack.slot(item);
            if (slot !== -1) {
                markPresent(bot.player, item);
                hands.useItem(slot, 'drop');
                yield* rest(1);
            }
        }
    }
    return gone() ? 'dropped' : 'kept';
}
