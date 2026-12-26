import type Bot from '#/bots/Bot.js';
import { PlayerOption } from '#/bots/body/Hands.js';
import { ItemRef } from '#/bots/body/Pack.js';
import { invId, objId, varpId } from '#/bots/ids.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import ObjType from '#/cache/config/ObjType.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

export interface Stack {
    id: number;
    count: number;
}

export interface Deal {
    /** What we put on the table: exactly this, whether it is carried as bank notes or not. May change while the window is open. */
    give: { item: ItemRef; count: number }[];
    /** Whether we are happy with what the other side has put on the table. Checked again right before the final click. */
    fair: (theirs: Stack[]) => boolean;
    /** Ticks to wait for the other side before giving up. Starts again whenever they change something. */
    patience?: number;
    /** Called once when the windows open, and whenever the other side changes its offer. Good moment to say something. */
    onOffer?: (theirs: Stack[]) => void;
    /** Called every tick in which nothing changes, with how long that has been going on and whether they have pressed accept. */
    onWait?: (theirs: Stack[], ticks: number, theyAccept: boolean) => void;
}

/** 'short': we do not have what we promised. 'full': no room for what they give. */
export type TradeResult = 'done' | 'declined' | 'ignored' | 'unfair' | 'short' | 'full';

/** Values of the variable the game keeps the progress of a trade in. */
const ASKED = 1;
const ACCEPTED = 2;
const CONFIRMED = 4;

/** Ticks after which we ask again when somebody does not respond. People miss it, or were in the middle of something. */
const ASK_AGAIN = 22;

const idOf = (item: ItemRef) => (typeof item === 'string' ? objId(item) : item);

/** An item without its bank note. */
export function plainOf(id: number): number {
    const type = ObjType.get(id);
    return type.certtemplate !== -1 ? type.certlink : id;
}

/** The bank note of an item, or the item itself when there is none. */
export function noteOf(id: number): number {
    const type = ObjType.get(id);
    return type.certtemplate === -1 && type.certlink !== -1 ? type.certlink : id;
}

const windowOpen = (bot: Bot) => bot.hands.isOpen('trademain');
const confirmOpen = (bot: Bot) => bot.hands.isOpen('tradeconfirm');

const statusOf = (player: Player) => player.getVar(varpId('tradestatus')) as number;

/** Whether somebody has pressed accept, on either screen. */
export const hasAccepted = (player: Player) => statusOf(player) >= ACCEPTED;

/** The player we are in a trade with. */
export function tradePartner(bot: Bot): Player | null {
    if (!windowOpen(bot) && !confirmOpen(bot)) {
        return null;
    }
    return World.getPlayerByUid(bot.player.getVar(varpId('tradepartner')) as number);
}

/** Whoever asked us to trade and is still waiting for an answer. */
export function tradeRequests(bot: Bot): Player[] {
    if (statusOf(bot.player) !== ASKED || windowOpen(bot) || confirmOpen(bot)) {
        return [];
    }
    // variables are signed
    return bot.eyes.players(other => other.getVar(varpId('tradepartner')) === (bot.player.uid | 0) && !other.containsModalInterface());
}

/** What somebody has put on the table. */
export function offerOf(player: Player | null): Stack[] {
    const offer = player?.getInventory(invId('tradeoffer'));
    return offer ? offer.items.filter(item => item !== null).map(item => ({ id: item.id, count: item.count })) : [];
}

/** How much of each thing there is in a list, with bank notes counted as what they stand for. */
export function tally(stacks: readonly Stack[]): Map<number, number> {
    const totals: Map<number, number> = new Map();
    for (const { id, count } of stacks) {
        const plain = plainOf(id);
        totals.set(plain, (totals.get(plain) ?? 0) + count);
    }
    return totals;
}

/** The same thing on both lists, never mind bank notes. */
function sameGoods(a: ReadonlyMap<number, number>, b: ReadonlyMap<number, number>): boolean {
    return a.size === b.size && [...a].every(([id, count]) => b.get(id) === count);
}

const describe = (offer: Stack[]) =>
    offer
        .map(item => `${item.id}x${item.count}`)
        .sort()
        .join();

/** What is on the table, in words for the bot. Null when we are not trading. */
export function describeTable(bot: Bot): string | null {
    const partner = tradePartner(bot);
    if (!partner) {
        return null;
    }
    const accepted = hasAccepted(partner) ? ` ${partner.displayName} has pressed accept.` : '';
    return `You have a trade window open with ${partner.displayName}. On your side: ${Lexicon.writeGoods(offerOf(bot.player))}. On the other side: ${Lexicon.writeGoods(offerOf(partner))}.${accepted}`;
}

/** Whether we could carry all this. */
export function hasRoomFor(bot: Bot, stacks: readonly Stack[]): boolean {
    const slots = [...new Set(stacks.map(({ id }) => id))].reduce((total, id) => {
        const count = stacks.filter(stack => stack.id === id).reduce((sum, stack) => sum + stack.count, 0);
        return total + (ObjType.get(id).stackable ? (bot.pack.has(id) ? 0 : 1) : count);
    }, 0);
    return slots <= bot.pack.free;
}

const wanted = (deal: Deal) => tally(deal.give.filter(({ count }) => count > 0).map(({ item, count }) => ({ id: idOf(item), count })));

/** Sits down with somebody: sends a request or accepts theirs. */
function* open(bot: Bot, partner: Player, patience: number): Flow<boolean> {
    const deadline = World.currentTick + patience;
    let refused = 0;
    while (!windowOpen(bot)) {
        if (World.currentTick >= deadline || !bot.eyes.sees(partner) || refused > 5) {
            return false;
        }
        if (bot.hands.usePlayer(partner, PlayerOption.TRADE)) {
            yield* until(() => windowOpen(bot), Math.min(ASK_AGAIN + bot.between(0, 8), deadline - World.currentTick));
        } else {
            refused++;
            yield* rest(2);
        }
    }
    return tradePartner(bot) === partner;
}

/** Moves a number of items from or to the table. */
function* move(bot: Bot, from: 'tradeside:inv' | 'trademain:inv', slot: number, count: number, all: boolean): Flow<void> {
    const { hands } = bot;
    const before = describe(offerOf(bot.player));
    const button = all ? 4 : [1, 5, 10].indexOf(count) + 1;
    if (button > 0) {
        hands.pressItem(from, slot, button);
    } else {
        hands.pressItem(from, slot, 5);
        yield* until(() => hands.canCount || !windowOpen(bot), 3);
        yield* rest(1);
        hands.enterAmount(count);
    }
    yield* until(() => describe(offerOf(bot.player)) !== before || !windowOpen(bot), 3);
}

/** Does one thing to make our side of the table right. */
function* arrange(bot: Bot, deal: Deal): Flow<'right' | 'busy' | 'short'> {
    const { pack } = bot;
    const should = wanted(deal);
    const is = tally(offerOf(bot.player));

    for (const [id, count] of is) {
        const surplus = count - (should.get(id) ?? 0);
        if (surplus > 0) {
            const table = bot.player.getInventory(invId('tradeoffer'))!;
            const slot = [id, noteOf(id)].map(form => table.getItemIndex(form)).find(index => index !== -1)!;
            const there = table.getItemCount(table.get(slot)!.id);
            yield* move(bot, 'trademain:inv', slot, Math.min(surplus, there), surplus >= there);
            yield* rest(bot.between(1, 2));
            return 'busy';
        }
    }
    for (const [id, count] of should) {
        const missing = count - (is.get(id) ?? 0);
        if (missing <= 0) {
            continue;
        }
        const asked = deal.give.map(({ item }) => idOf(item)).find(item => plainOf(item) === id) ?? id;
        const forms = [...new Set([asked, id, noteOf(id)])].filter(form => pack.has(form));
        if (forms.reduce((total, form) => total + pack.count(form), 0) < missing) {
            return 'short';
        }
        const have = pack.count(forms[0]);
        yield* move(bot, 'tradeside:inv', pack.slot(forms[0]), Math.min(missing, have), missing >= have);
        yield* rest(bot.between(1, 2));
        return 'busy';
    }
    return 'right';
}

/** The first screen: everything goes on the table until both sides are happy with it. */
function* negotiate(bot: Bot, partner: Player, deal: Deal, patience: number): Flow<{ agreed: string } | { failed: TradeResult }> {
    let seen: string | null = null;
    let agreed = '';
    let quietSince = World.currentTick;
    let clumsy = 0;

    while (windowOpen(bot)) {
        const theirs = offerOf(partner);
        const now = describe(theirs);
        if (now !== seen) {
            seen = now;
            quietSince = World.currentTick;
            deal.onOffer?.(theirs);
            yield* rest(bot.between(1, 3));
            continue;
        }
        const side = yield* arrange(bot, deal);
        if (side === 'short' || clumsy > 60) {
            return { failed: 'short' };
        }
        if (side === 'busy') {
            clumsy++;
            continue;
        }
        const quiet = World.currentTick - quietSince;
        if (quiet > patience) {
            return { failed: deal.fair(theirs) ? 'ignored' : 'unfair' };
        }
        if ((theirs.length > 0 || deal.give.length > 0) && deal.fair(theirs)) {
            if (!hasRoomFor(bot, theirs)) {
                return { failed: 'full' };
            }
            if (statusOf(bot.player) !== ACCEPTED) {
                agreed = now;
                bot.hands.press('trademain:accept');
            }
        }
        deal.onWait?.(theirs, quiet, hasAccepted(partner));
        yield* rest(1);
    }
    return { agreed };
}

/** The second screen: read it once more, because this is where people get cheated. */
function* confirm(bot: Bot, partner: Player, deal: Deal, agreed: string, patience: number): Flow<TradeResult> {
    const openedAt = World.currentTick;
    yield* rest(bot.between(2, 4));
    while (confirmOpen(bot)) {
        const theirs = offerOf(partner);
        if (tradePartner(bot) !== partner || describe(theirs) !== agreed || !deal.fair(theirs) || !sameGoods(tally(offerOf(bot.player)), wanted(deal))) {
            return 'unfair';
        }
        if (World.currentTick - openedAt > patience) {
            return 'ignored';
        }
        if (statusOf(bot.player) !== CONFIRMED) {
            bot.hands.press('tradeconfirm:accept');
        }
        yield* rest(1);
    }
    return bot.senses.wasTold('accepted trade', World.currentTick - openedAt + 1) ? 'done' : 'declined';
}

/**
 * Trades with somebody. Both sides have to ask each other, so this either sends a request or accepts theirs.
 * Never accepts before `fair` says so and our own side is exactly what we meant to give, and checks both again on the
 * second screen.
 */
export function* trade(bot: Bot, partner: Player, deal: Deal): Flow<TradeResult> {
    const patience = deal.patience ?? 80;
    bot.trace('trade', `asks ${partner.displayName}`);
    try {
        if (!(yield* open(bot, partner, patience))) {
            return 'ignored';
        }
        bot.trace('trade', `sits down with ${partner.displayName}`);
        yield* rest(bot.between(1, 2));
        const talks = yield* negotiate(bot, partner, deal, patience);
        if ('failed' in talks) {
            return talks.failed;
        }
        return confirmOpen(bot) ? yield* confirm(bot, partner, deal, talks.agreed, patience) : 'declined';
    } finally {
        // also when the trade is dropped halfway
        if (windowOpen(bot) || confirmOpen(bot)) {
            bot.hands.closeInterface();
        }
    }
}
