import type Bot from '#/bots/Bot.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { clock } from '#/bots/clock.js';
import { isBusiness, SHARE, wishIn } from '#/bots/cortex/hints.js';
import { isHuman } from '#/bots/cortex/people.js';
import { objId } from '#/bots/ids.js';
import Lexicon, { Goods } from '#/bots/lore/lexicon.js';
import { roundPrice, valueOf, worth, writePrice } from '#/bots/lore/prices.js';
import { withArticle } from '#/bots/life/events/odds.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { isMulti, nameOf, pursuers } from '#/bots/party/assist.js';
import { closeBank, deposit, openBank, withdraw } from '#/bots/skills/bank.js';
import { undress } from '#/bots/skills/gear.js';
import { presentFor } from '#/bots/skills/kit.js';
import { Deal, hasAccepted, noteOf, offerOf, plainOf, Stack, tally, trade, tradePartner, TradeResult } from '#/bots/skills/trade.js';
import ObjType from '#/cache/config/ObjType.js';
import Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

/** What two people have agreed on, or hope to. */
export interface Terms {
    give: Goods[];
    /** Empty when it does not matter: a gift from us, or whatever they feel like giving. */
    want: Goods[];
}

interface Session {
    /** Of the flow that carries it out. */
    name: string;
    partner: string;
    terms: Terms;
    /** What was on their side when we last looked. */
    theirs: Stack[];
    /** Situations we have thought about already. */
    considered: Set<string>;
    /** Whether they come to buy something, so that what they put up is not a present. */
    isSale: boolean;
    /** When they asked for a trade while we were at it already. */
    askedAt: number;
}

const sessions: WeakMap<Bot, Session> = new WeakMap();
/** By username: when we last made a deal with somebody. */
const history: WeakMap<Bot, Map<string, number>> = new WeakMap();

const PATIENCE = 100;
/** Ticks that somebody gets to answer a question before we ask again. */
const BREATH = 50;

/** The deal we are in the middle of, if any. */
function sessionOf(bot: Bot): Session | null {
    const session = sessions.get(bot);
    return session && bot.mind.has(session.name) ? session : null;
}

/** Username of the player we are doing business with, or on our way to. */
export function dealingWith(bot: Bot): string | null {
    return sessionOf(bot)?.partner ?? null;
}

/** When we last traded something with somebody. What they asked for before that is settled. */
export const lastDealWith = (bot: Bot, { username }: Player): number => history.get(bot)?.get(username) ?? 0;

/**
 * Offers a deal to somebody, or answers their request. While we are already trading with them this changes what we are
 * willing to do, which is how haggling works: the window stays open.
 */
export function propose(bot: Bot, partner: Player, terms: Terms, isSale: boolean = false): void {
    const session = sessionOf(bot);
    if (session?.partner === partner.username) {
        session.terms = terms;
        session.considered.clear();
        return;
    }
    const next: Session = { name: `trading with ${partner.displayName}`, partner: partner.username, terms, theirs: [], considered: new Set(), isSale, askedAt: 0 };
    sessions.set(bot, next);
    bot.mind.interrupt({
        name: next.name,
        priority: Priority.TRADE,
        // a fight or a trip to the bank goes first
        ttl: 1000,
        onExpire: () => callOff(bot, partner, `you did not get around to trading with ${partner.displayName}`),
        flow: () => dealing(bot, partner, next)
    });
}

/** Something came in between. They are waiting for us, so we should say something about it. */
function callOff({ cortex }: Bot, partner: Player, why: string): void {
    cortex.journal.add(why);
    cortex.ponder(`${why.charAt(0).toUpperCase()}${why.slice(1)}.`, isHuman(partner) ? Urgency.HUMAN : Urgency.BANTER, { about: partner.displayName });
}

/**
 * Deals with a request without thinking about it. True when there is nothing left to decide. A human who wants to trade
 * gets a trade window at once, like everybody does: it commits us to nothing, and what goes in it is something to think
 * about while it is open. When they asked for something that we can miss, we know already. Somebody who comes to a seller
 * wants to buy something.
 */
export function answerRequest(bot: Bot, from: string, canThink: boolean, isSeller: boolean = false): boolean {
    const partner = bot.eyes.player(from);
    if (!partner) {
        return false;
    }
    const session = sessionOf(bot);
    if (session?.partner === partner.username) {
        session.askedAt = World.currentTick;
        return true;
    }
    if (!isHuman(partner) || dealingWith(bot)) {
        return false;
    }
    const name = partner.displayName;
    const { give, isShare } = isSeller ? { give: [], isShare: false } : wishOf(bot, partner);
    if (accommodate(bot, partner, give, isSeller) && canThink) {
        const what = Lexicon.writeGoods(give);
        const text =
            give.length === 0
                ? `${name} asks for a trade and you accept it, to see what it is about. Ask what they want if you do not know`
                : `${name} asks for a trade and you give them ${isShare ? `their share: ${what}` : `${what}, which you do not need`}. Tell them`;
        bot.cortex.ponder(`${text}.`, Urgency.HUMAN, { delay: 1, answer: 'expected', about: name });
    }
    return true;
}

/** What they asked for lately, as far as we are willing to give it. */
function wishOf(bot: Bot, partner: Player): { give: Goods[]; isShare: boolean } {
    const lines = bot.cortex.lately(partner.displayName, lastDealWith(bot, partner));
    const share = lines.some(line => SHARE.test(line)) ? shareOf(bot, partner.username) : [];
    if (share.length > 0) {
        return { give: share, isShare: true };
    }
    // "got any spare gear" is over when they say "ill sell u my lobs" after that
    const last = lines.findLast(line => wishIn(line) !== null || isBusiness(line));
    const wish = last === undefined ? null : wishIn(last);
    return { give: wish ? presentFor(bot, partner, wish) : [], isShare: false };
}

/** Starts or changes a trade in which we give something. False when they have to wait for it, which we have told them then. */
function accommodate(bot: Bot, partner: Player, give: Goods[], isSale: boolean = false): boolean {
    propose(bot, partner, { give, want: [] }, isSale);
    if (carries(bot, give)) {
        return true;
    }
    // they see us walk away from a trade that they asked for, so this can not wait
    bot.mouth.say(bot.pick(FETCHING), { about: { name: partner.displayName, at: World.currentTick, after: null, overheard: null } });
    return false;
}

/** Somebody who we are trading with says something. When nothing is on the table yet and they ask for something, then that is what it is about. */
export function reconsider(bot: Bot, partner: Player): void {
    const session = sessionOf(bot);
    const isEmpty = session?.partner === partner.username && session.terms.give.length === 0 && session.terms.want.length === 0;
    // when they have put something up it is about that, and nothing to decide without a thought
    if (isEmpty && !session.isSale && offerOf(partner).length === 0) {
        const { give } = wishOf(bot, partner);
        if (give.length > 0) {
            accommodate(bot, partner, give);
        }
    }
}

/** What to say to somebody who has to wait for something. */
export const FETCHING: readonly string[] = ['sec, its in my bank', '1 sec, getting it from the bank', 'wait here, il get it from the bank', 'brb gotta get it from my bank'];

// ---- what is a good deal

/** Everything somebody owns, in coins. */
export function fortune(bot: Bot): number {
    const { inventory, worn, bank } = bot.pack;
    return [inventory, worn, bank].reduce((total, inv) => total + valueOf(inv.items.filter(item => item !== null)), 0);
}

const isClose = (bot: Bot, other: Player) => bot.party.isMember(other) || bot.memory.isFriend(other.displayName);

/**
 * How much we are willing to give away to somebody, or to nobody in particular. Even friends do not get everything, and
 * whoever goes around with us since a minute ago is not a friend yet. What they had before counts, so that nobody can
 * beg us out of everything bit by bit.
 */
export function allowance(bot: Bot, other: Player | null): number {
    const total = fortune(bot);
    let limit = Math.max(1000, total * 0.02);
    if (other && isClose(bot, other)) {
        limit = Math.max(5000, total * (bot.memory.isFriend(other.displayName) ? 0.5 : 0.05));
    }
    // they can always have what is theirs, however much they got before
    return Math.max(0, limit - bot.memory.given(other?.username ?? '')) + (other ? bot.memory.haul.dueTo(other.username) : 0);
}

/** What to hand over when somebody asks for their share of what we got together. */
export function shareOf(bot: Bot, username: string): Goods[] {
    const { haul } = bot.memory;
    const coins = objId('coins');
    const share = haul.shareOf(username, id => ownedOf(bot, id));
    const change = share.at(-1);
    if (share.length < 2 || change?.id !== coins || change.count <= bot.pack.count(coins) || change.count > haul.dueTo(username) / 10) {
        return share;
    }
    // nobody goes to the bank for the last few coins
    return [...share.slice(0, -1), { ...change, count: bot.pack.count(coins) }].filter(({ count }) => count > 0);
}

/** What somebody still has coming after we give them something, and why that is not a part of it. Written to the bot. Null when they had about everything. */
export function describeDebt(bot: Bot, username: string, given: readonly Goods[] = []): string | null {
    const { haul } = bot.memory;
    const due = haul.dueTo(username);
    const rest = due - valueOf(given);
    if (rest < 1 || (given.length > 0 && rest <= due / 10)) {
        return null;
    }
    const loot = haul.left(id => ownedOf(bot, id)).filter(({ id }) => worth(id) > rest);
    const debt = `you still owe them about ${writePrice(roundPrice(rest))} for what you got together`;
    return loot.length > 0
        ? `${debt}, but ${Lexicon.writeGoods(loot)} can not be divided and you do not have the coins to make up for it. Sell it first, or give it to them and ask the difference in coins`
        : `${debt}, but you have neither that nor the coins anymore`;
}

/** Why a deal is a bad idea, written to the bot, or null when it is fine. */
export function objection(bot: Bot, partner: Player, { give, want }: Terms): string | null {
    const gives = valueOf(give);
    const gets = valueOf(want);
    if (want.length > 0 && gives > 0 && gets > gives * 3 && gets - gives > 3000) {
        return `${Lexicon.writeGoods(give)} is only worth about ${writePrice(roundPrice(gives))}, so asking ${Lexicon.writeGoods(want)} for it would be ripping ${partner.displayName} off`;
    }
    if (gives <= gets || (want.length > 0 && gets >= gives / 2) || gives - gets <= allowance(bot, partner)) {
        return null;
    }
    const share = shareOf(bot, partner.username);
    const value = `${Lexicon.writeGoods(give)} is worth about ${writePrice(roundPrice(gives))}${share.length > 0 ? ` and their fair share of the loot is ${Lexicon.writeGoods(share)}` : ''}`;
    if (want.length > 0) {
        return `that is a terrible deal: ${value} and you would get ${Lexicon.writeGoods(want)}, worth about ${writePrice(roundPrice(gets))}. Ask for something close to the going price, or say no`;
    }
    return isClose(bot, partner) ? `${value}, which is more than you can miss, even for a friend` : `${value}, which is too much to give away to somebody you hardly know. Ask for something in return, give less, or say no`;
}

// ---- getting the goods

/** How many of something we have with us, as bank notes or not, and what we have put on the table so far. */
export const carriedOf = (bot: Bot, id: number) => bot.pack.count(plainOf(id)) + (noteOf(id) !== plainOf(id) ? bot.pack.count(noteOf(plainOf(id))) : 0) + (tradePartner(bot) ? (tally(offerOf(bot.player)).get(plainOf(id)) ?? 0) : 0);

/** How many of something we could trade away: carried, worn and banked, as bank notes or not. */
export const ownedOf = (bot: Bot, id: number) => carriedOf(bot, id) + bot.pack.worn.getItemCount(plainOf(id)) + bot.pack.banked(plainOf(id));

const lacks = (bot: Bot, goods: readonly Goods[]) => goods.filter(({ id, count }) => carriedOf(bot, id) < count);

/** Whether we have everything with us. */
export const carries = (bot: Bot, goods: readonly Goods[]) => lacks(bot, goods).length === 0;

/** Puts things in the bank until there is room. What there is a lot of goes first, because that is not a tool. Needs an open bank. */
export function* makeRoom(bot: Bot, slots: number, keep: readonly number[]): Flow<boolean> {
    const { pack } = bot;
    for (let guard = 0; guard < 28 && pack.free < slots && bot.hands.isOpen('bank_main'); guard++) {
        const spare = pack
            .items(type => !keep.includes(plainOf(type.id)) && type.debugname !== 'coins')
            .map(item => ({ ...item, slots: item.type.stackable ? 1 : pack.count(item.id) }))
            .sort((a, b) => b.slots - a.slots)[0];
        if (!spare) {
            return false;
        }
        yield* deposit(bot, spare.id);
    }
    return pack.free >= slots;
}

/** Gets what we need for a deal out of the bank, and leaves the rest of what we carry alone as far as possible. */
export function* fetchGoods(bot: Bot, goods: readonly Goods[]): Flow<boolean> {
    const { pack } = bot;
    for (let attempt = 0; attempt < 4 && !carries(bot, goods); attempt++) {
        for (const { id, count } of lacks(bot, goods)) {
            const slot = pack.worn.items.findIndex(item => item?.id === plainOf(id));
            if (slot !== -1 && carriedOf(bot, id) + pack.banked(plainOf(id)) < count && !pack.isFull) {
                yield* undress(bot, slot);
            }
        }
        const missing = lacks(bot, goods);
        if (missing.length === 0) {
            break;
        }
        if (missing.some(({ id, count }) => ownedOf(bot, id) < count) || !(yield* openBank(bot))) {
            return false;
        }
        yield* rest(1);
        for (const { id, count, noted } of missing) {
            const plain = plainOf(id);
            const lacking = count - carriedOf(bot, id);
            const loose = ObjType.get(plain).stackable || noteOf(plain) === plain;
            // nobody drags a hundred lobsters along when there are bank notes
            const asNote = !loose && (noted || lacking > 10);
            yield* makeRoom(
                bot,
                asNote || ObjType.get(plain).stackable ? 1 : lacking,
                goods.map(other => plainOf(other.id))
            );
            yield* withdraw(bot, plain, lacking, asNote);
        }
        yield* closeBank(bot);
    }
    return carries(bot, goods);
}

/** Walks up to somebody, also when they are walking around themselves. */
function* walkUpTo(bot: Bot, partner: Player): Flow<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
        if (partner.slot === -1) {
            return false;
        }
        if (bot.eyes.sees(partner) && bot.eyes.distanceTo(partner) <= 3) {
            return true;
        }
        yield* bot.legs.goTo({ x: partner.x, z: partner.z, level: partner.level }, { radius: 1, timeout: 300 });
    }
    return bot.eyes.sees(partner);
}

// ---- the trade itself

/** Whether everything we want is on their side of the table, never mind bank notes. */
export const enough = (theirs: readonly Stack[], want: readonly Goods[]) => {
    const offered = tally(theirs);
    return [...tally(want)].every(([id, count]) => (offered.get(id) ?? 0) >= count);
};

/** Whether they press accept while we give nothing: then it must be a present. */
const isPresent = (partner: Player, theirs: readonly Stack[]) => hasAccepted(partner) && theirs.length > 0;

function dealOf(bot: Bot, partner: Player, session: Session): Deal {
    return {
        get give() {
            return session.terms.give.map(({ id, count }) => ({ item: id, count }));
        },
        fair: theirs => {
            session.theirs = theirs;
            const { give, want } = session.terms;
            return want.length > 0 ? enough(theirs, want) : give.length > 0 || (!session.isSale && isPresent(partner, theirs));
        },
        patience: PATIENCE,
        onWait: (theirs, ticks, theyAccept) => consider(bot, partner, session, theirs, ticks, theyAccept)
    };
}

/** Finds a reason to think when a trade does not go the way we expected. */
function consider(bot: Bot, partner: Player, session: Session, theirs: Stack[], ticks: number, theyAccept: boolean): void {
    const { give, want } = session.terms;
    const name = partner.displayName;
    const offer = Lexicon.writeGoods(theirs);
    const open = give.length === 0 && want.length === 0;
    const think = (what: string, text: string) => {
        const key = `${what} ${offer}`;
        if (!session.considered.has(key)) {
            session.considered.add(key);
            bot.cortex.ponder(open && theirs.length === 0 ? text : `${text} To change what you give or want, call trade again: the window stays open. To call it off, use stop.`, isHuman(partner) ? Urgency.HUMAN : Urgency.BANTER, { about: name });
        }
    };

    if (theirs.length > 0 && want.length > 0 && !enough(theirs, want)) {
        // they may still be busy putting things up
        if (ticks >= 8 || (theyAccept && ticks >= 2)) {
            think(
                'short',
                `In the trade window ${name} offers ${offer} (worth about ${writePrice(roundPrice(valueOf(theirs)))})${theyAccept ? ' and has pressed accept' : ''}, but you agreed on ${Lexicon.writeGoods(want)} for your ${Lexicon.writeGoods(give)}. Tell ${name} what is missing, or haggle.`
            );
        }
    } else if (theirs.length === 0 && (want.length > 0 || open)) {
        const { cortex, mouth } = bot;
        // with a slow model it may take until now before we have asked them what they want
        const hasAsked = open && (cortex.isThinking || mouth.isBusy || World.currentTick - mouth.lastSaid < BREATH);
        if (!hasAsked && ticks >= (open && isHuman(partner) ? 12 : 25)) {
            think(
                `empty${Math.floor(ticks / 50)}`,
                open
                    ? `Your trade window with ${name} is open, but there is nothing in it yet. Ask what they want to have from you.`
                    : `You are in the trade window with ${name}, waiting for ${Lexicon.writeGoods(want)}, but nothing has been put up yet.`
            );
        }
    } else if (open && (session.isSale ? ticks >= 3 : !theyAccept && ticks >= 5)) {
        think('open', `In the trade window ${name} has put up ${offer} (worth about ${writePrice(roundPrice(valueOf(theirs)))}) and waits for you to put something up${session.isSale ? ', because you are selling' : ''}.`);
    } else if (!open && !theyAccept && ticks >= 35) {
        think('slow', `In the trade window with ${name} everything is as agreed and you have pressed accept, but ${name} has not.`);
    }
}

const MISHAPS: Record<Exclude<TradeResult, 'done'>, (name: string) => string> = {
    declined: name => `${name} closed the trade window, so nothing changed hands`,
    ignored: name => `the trade with ${name} did not happen, there was no response for a while`,
    unfair: name => `you closed the trade window with ${name}, because it was not what you had agreed on`,
    short: name => `the trade with ${name} did not happen, because you did not have the goods anymore`,
    full: name => `the trade with ${name} did not happen, because you have no room in your inventory for all that`
};

/** Who or what keeps closing the window, written to the bot. */
function nuisanceOf(bot: Bot, partner: Player): string | null {
    const [victim] = [partner, bot.player].filter(player => pursuers(bot, player).length > 0);
    if (!victim) {
        return null;
    }
    const [foe] = pursuers(bot, victim);
    return `${foe instanceof Player ? foe.displayName : withArticle(nameOf(foe))} keeps attacking ${victim === partner ? partner.displayName : 'you'}, and every hit closes the trade window`;
}

/** Tells somebody who is too busy with the trade to hit back. When it is up to us to do that there is nothing to say. */
function warn(bot: Bot, partner: Player): boolean {
    const [foe] = pursuers(bot, partner);
    if (!foe || (bot.party.isMember(partner) && isMulti(foe))) {
        return false;
    }
    const text = `${nuisanceOf(bot, partner)}${isMulti(foe) ? '' : '. You can not help them, because it is one against one here'}`;
    // also when they say something else in the meantime, which goes first
    bot.cortex.journal.add(text);
    bot.cortex.ponder(`You want to trade with ${partner.displayName}, but ${text}. Tell them to get rid of it first.`, isHuman(partner) ? Urgency.HUMAN : Urgency.BANTER, { about: partner.displayName });
    return true;
}

function* dealing(bot: Bot, partner: Player, session: Session): Flow<void> {
    const { journal } = bot.cortex;
    const name = partner.displayName;
    const giveUp = (why: string) => callOff(bot, partner, why);
    const isDisturbed = () => [bot.player, partner].some(player => pursuers(bot, player).length > 0);
    // whoever gets hit is out of the window, whether they want to or not
    const hadToFight = (since: number) => isDisturbed() || Math.max(bot.senses.lastHurt, bot.party.foughtAt) >= since;

    let result: TradeResult = 'ignored';
    let nuisance: string | null = null;
    let hasWarned = false;
    for (let attempt = 0; attempt < 3; attempt++) {
        if (!carries(bot, session.terms.give) && !(yield* fetchGoods(bot, session.terms.give))) {
            return giveUp(`you could not get ${Lexicon.writeGoods(session.terms.give)} for ${name}`);
        }
        if (!(yield* walkUpTo(bot, partner))) {
            return giveUp(`${name} is gone, so the trade is off`);
        }
        const { hands } = bot;
        const other = tradePartner(bot);
        if (other && other !== partner) {
            hands.closeInterface();
            yield* rest(1);
        }
        session.theirs = [];
        const began = World.currentTick;
        result = yield* trade(bot, partner, dealOf(bot, partner, session));
        if (result === 'done') {
            return conclude(bot, partner, session);
        }
        // things can be put right with a trip to the bank
        if (result === 'full' && attempt === 0) {
            journal.add(`you have no room for what ${name} gives you, so you put some things in the bank first`);
            if (yield* openBank(bot)) {
                yield* makeRoom(
                    bot,
                    Math.min(
                        28,
                        session.theirs.reduce((total, { id, count }) => total + (ObjType.get(id).stackable ? 1 : count), 0)
                    ),
                    session.terms.give.map(({ id }) => plainOf(id))
                );
                yield* closeBank(bot);
            }
        } else if ((result === 'declined' || result === 'ignored') && hadToFight(began)) {
            const closed = World.currentTick;
            nuisance = nuisanceOf(bot, partner) ?? nuisance;
            hasWarned ||= warn(bot, partner);
            // when they ask again they want to try, whatever is after us
            yield* until(() => !isDisturbed() || session.askedAt > closed, 60);
        } else if (result !== 'short') {
            break;
        }
    }
    if (nuisance === null || result === 'short') {
        return giveUp(MISHAPS[result](name));
    }
    const why = `the trade with ${name} did not happen, because ${nuisance}`;
    if (hasWarned) {
        // they know
        journal.add(why);
    } else {
        giveUp(why);
    }
}

/** Remembers what was exchanged, and what that says about somebody. */
function conclude(bot: Bot, partner: Player, session: Session): void {
    const { memory, cortex } = bot;
    const name = partner.displayName;
    const { give, want } = session.terms;
    const gave = Lexicon.writeGoods(give);
    const got = Lexicon.writeGoods(session.theirs);
    const loss = valueOf(give) - valueOf(session.theirs);
    const due = memory.haul.dueTo(partner.username);
    memory.meet(name);
    history.set(bot, (history.get(bot) ?? new Map<string, number>()).set(partner.username, clock.now()));
    // what they had coming is settled first, whatever they gave us of their own accord, and only the rest is a present.
    // A good price for something else has nothing to do with it
    const isPresent = want.length === 0;
    const settled = isPresent || give.some(({ id }) => memory.haul.has(id)) ? Math.min(due, isPresent ? valueOf(give) : Math.max(0, loss)) : 0;
    if (settled > 0) {
        memory.haul.handOver(partner.username, give, settled);
    }
    if (loss > settled && (isPresent || loss > valueOf(give) / 2)) {
        memory.give(partner.username, loss - settled);
    }

    if (session.theirs.length === 0) {
        memory.note(name, settled >= 1 ? `you gave them ${gave} as ${memory.haul.dueTo(partner.username) >= 1 ? 'a part of ' : ''}their share of what you got together` : `you gave them ${gave}`);
        memory.feel(name, 0.05);
        cortex.journal.add(`you gave ${name} ${gave}`);
    } else if (give.length === 0) {
        memory.note(name, `gave you ${got}`);
        memory.feel(name, 0.15);
        cortex.journal.add(`${name} gave you ${got}`);
    } else {
        memory.note(name, `traded your ${gave} for their ${got}`);
        memory.feel(name, 0.1);
        cortex.journal.add(`you traded with ${name}: you gave ${gave} and got ${got}`);
    }
    cortex.ponder(`The trade with ${name} went through: you gave ${gave} and got ${got}.`, isHuman(partner) ? Urgency.OVERHEARD : Urgency.MUSING, { delay: 1, about: name });
    if (isHuman(partner)) {
        // after a power cut, either both of us know about this or nobody does
        World.savePlayer(bot.player);
        World.savePlayer(partner);
    }
}
