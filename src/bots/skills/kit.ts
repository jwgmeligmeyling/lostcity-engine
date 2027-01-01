import type Bot from '#/bots/Bot.js';
import type { Wish } from '#/bots/cortex/hints.js';
import { isHuman } from '#/bots/cortex/people.js';
import { objId } from '#/bots/ids.js';
import { foods } from '#/bots/Lore.js';
import { canWear, categoryName, CombatStyle, rate, Slot } from '#/bots/lore/equipment.js';
import Lexicon, { type Goods } from '#/bots/lore/lexicon.js';
import { valueOf, worth } from '#/bots/lore/prices.js';
import { nearestBank } from '#/bots/skills/bank.js';
import { allowance, carries } from '#/bots/skills/deals.js';
import { bestOutfit } from '#/bots/skills/gear.js';
import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import type Player from '#/engine/entity/Player.js';

/** What somebody without much needs first. */
const SLOTS = [Slot.WEAPON, Slot.BODY, Slot.LEGS, Slot.SHIELD, Slot.HAT];
const STYLES: CombatStyle[] = ['melee', 'ranged', 'magic'];
/** Somebody has to need it before we go and look for it. */
const NEWCOMER = 40;

/** Whether somebody looks like they could use a hand: a low level, and a good deal lower than ours. */
export const isNewcomer = (bot: Bot, other: Player): boolean => other.combatLevel < NEWCOMER && other.combatLevel <= bot.player.combatLevel * 0.7;

/** Nearly everybody likes to help somebody who just started. */
export const isHelpful = (bot: Bot, other: Player): boolean => isHuman(other) && isNewcomer(bot, other) && bot.persona.friendly >= 0.2;

/** Nobody runs across the world for a present. */
const WORTH_THE_WALK = 200;

/** Whether there is a bank close enough to get something from it for somebody who is waiting. */
function isBankClose(bot: Bot): boolean {
    const bank = nearestBank(bot);
    return bank !== null && bot.legs.distanceTo(bank) <= WORTH_THE_WALK;
}

/** What to give to somebody who asks for something: what we have with us, or else what is in the bank. */
export function presentFor(bot: Bot, other: Player, wish: Wish): Goods[] {
    const now = spareFor(bot, other, { wish, isNow: true });
    const isRight = wish === 'gear' ? now.some(({ id }) => ObjType.get(id).wearpos !== -1) : now.length > 0;
    return isRight ? now : ([spareFor(bot, other, { wish }), now].find(kit => kit.length > 0) ?? []);
}

/**
 * What we could miss and somebody else could use: better than what they are wearing, not a part of our own best outfits,
 * and not worth more than we would give away. Then some food, and a little money for whoever we have no gear for. Whoever
 * asks for food or money gets just that. From the bank as well, unless it is far away or they want it now.
 */
export function spareFor(bot: Bot, other: Player, { wish = 'gear', isNow = false }: { wish?: Wish; isNow?: boolean } = {}): Goods[] {
    const { pack } = bot;
    const hasBank = !isNow && isBankClose(bot);
    // not counting what we wear ourselves
    const loose = (id: number) => pack.count(id) + (hasBank ? pack.banked(id) : 0);
    const ours = new Set(STYLES.flatMap(style => [...bestOutfit(bot, style).values()].map(type => type.id)));
    const best: Map<number, { type: ObjType; value: number }> = new Map();
    const worn = other.getInventory(InvType.WORN);
    const theirs = (slot: number) => {
        const item = worn?.get(slot);
        return item ? rate(ObjType.get(item.id), 'melee') : -1;
    };
    let budget = allowance(bot, other);
    for (const item of [...pack.inventory.items, ...(hasBank ? pack.bank.items : [])]) {
        const type = item && ObjType.get(item.id);
        if (!type || type.certtemplate !== -1 || !SLOTS.includes(type.wearpos as (typeof SLOTS)[number]) || !type.tradeable || !canWear(other, type)) {
            continue;
        }
        // an axe is a tool, and one of everything stays with us as long as it is the best that we have
        if (/axe$/.test(type.debugname ?? '') || (ours.has(type.id) && pack.count(type.id) + pack.banked(type.id) < 2) || worth(type.id) > budget) {
            continue;
        }
        const value = rate(type, 'melee');
        const rival = best.get(type.wearpos);
        if (value > 0 && value > theirs(type.wearpos) && (!rival || value > rival.value) && (type.wearpos !== Slot.WEAPON || categoryName(type) !== 'weapon_staff')) {
            best.set(type.wearpos, { type, value });
        }
    }
    bot.spend(10);

    const kit: Goods[] = [];
    const add = (id: number, count: number) => {
        const cost = valueOf([{ id, count }]);
        if (count > 0 && cost <= budget) {
            budget -= cost;
            kit.push({ id, count, noted: false });
        }
    };
    for (const slot of SLOTS) {
        const found = best.get(slot);
        if (found && kit.length < 4 && wish === 'gear') {
            add(found.type.id, 1);
        }
    }
    // whatever we have most of, and never so much that we run out ourselves
    const food = [...foods.keys()].map(id => ({ id, count: loose(id) })).sort((a, b) => b.count - a.count)[0];
    if (food && food.count >= 4 && wish !== 'money') {
        add(food.id, Math.min(10, Math.floor(food.count / 3)));
    }
    const coins = objId('coins');
    const rich = hasBank ? pack.wealth : pack.coins;
    if ((wish === 'money' || (wish === 'gear' && kit.length < 2)) && rich >= 5000) {
        add(coins, Math.min(2000, Math.floor(rich / 1000) * 100, Math.floor(budget / 100) * 100));
    }
    return kit;
}

/** The same in words, for the language model: what there is, and whether we have it with us. Empty when there is nothing. */
export function describeSpare(bot: Bot, kit: readonly Goods[]): string {
    return kit.length === 0 ? '' : `${Lexicon.writeGoods(kit)}${carries(bot, kit) ? '' : ' (you get it from the bank first)'}`;
}
