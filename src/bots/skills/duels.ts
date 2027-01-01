import type Bot from '#/bots/Bot.js';
import { PlayerOption } from '#/bots/body/Hands.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { isHuman } from '#/bots/cortex/people.js';
import { comId, invId, objId, varpId } from '#/bots/ids.js';
import { EMOTES } from '#/bots/Lore.js';
import { isArena, isPit } from '#/bots/lore/arena.js';
import { Slot, weaponStyle } from '#/bots/lore/equipment.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { valueOf } from '#/bots/lore/prices.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { bout } from '#/bots/skills/bout.js';
import { health } from '#/bots/skills/fight.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

/** How far a duel has got, as the game keeps track of it for both sides. */
const Status = { NONE: 0, CHALLENGED: 1, ACCEPTED: 2, CONFIRMED: 4, AGREED: 5, FIGHTING: 6 } as const;

/** The rules that matter to us, by their place in the list. */
const Rule = { NO_WEAPONS: 2, NO_RANGED: 4, NO_MELEE: 5, NO_MAGIC: 6, NO_SPECIALS: 13 } as const;

const TERMS = 'duel_select_type';
const CONFIRMATION = 'duel_confirm';
const SPOILS = 'duel_win';

/** Ticks without any change on the screen after which we have had enough of waiting. */
const PATIENCE = 100;
/** Ticks we give somebody to put up as much as we did. */
const GRACE = 25;

export type DuelResult =
    | 'won'
    | 'lost'
    /** It ended without a winner. */
    | 'draw'
    /** There was no answer. */
    | 'ignored'
    /** They are not there anymore, or busy with somebody else. */
    | 'gone'
    /** One of us closed the screen, or took forever. */
    | 'declined'
    /** With these rules we would have nothing to fight with. */
    | 'unsuitable';

export interface Terms {
    /** Coins that we put up. Can be changed while the screen is open. */
    stake: number;
    /** When they put up more, we go along with that up to this many coins. */
    upTo?: number;
}

/** What happened on the way to a duel. */
interface Notes {
    /** Coins that we put up in the end. */
    stake: number;
    /** What they put up. */
    prize: { id: number; count: number }[];
    /** Situations we have thought about already. */
    considered: Set<string>;
}

/** A duel that we are busy with, or on our way to. */
export interface Duel extends Notes {
    /** Of the flow that carries it out. */
    name: string;
    opponent: Player;
    terms: Terms;
    result: DuelResult | null;
}

const duels: WeakMap<Bot, Duel> = new WeakMap();

// ---- who and where

const statusOf = (player: Player): number => player.getVar(varpId('duelstatus')) as number;
const isBound = (player: Player, rule: number): boolean => (((player.getVar(varpId('dueloptions')) as number) >> rule) & 1) === 1;
/** Whether somebody has their eyes on somebody else, as far as the game is concerned. The game remembers that in 32 bits, with a sign. */
const faces = (player: Player, other: Player): boolean => player.getVar(varpId('duel2accept')) === (other.uid | 0);

/** The one we are busy with. */
export function duellingWith(bot: Bot): Player | null {
    const duel = duels.get(bot);
    return duel && bot.mind.has(duel.name) ? duel.opponent : null;
}

/** The one we are in a pit with, whether or not we remember how we got there. */
export function adversary(bot: Bot): Player | null {
    const { player, eyes } = bot;
    return isPit(player) ? (eyes.players(other => isPit(other) && faces(player, other))[0] ?? null) : null;
}

/** People who have challenged us and are still waiting. */
export function challengers(bot: Bot): Player[] {
    const { player, eyes } = bot;
    return statusOf(player) === Status.CHALLENGED ? eyes.players(other => faces(other, player) && isArena(other)) : [];
}

/** What we would lose without losing any sleep over it. */
export function pocketMoney(bot: Bot): number {
    const { coins, wealth } = bot.pack;
    return Math.min(coins, Math.max(50, Math.floor(wealth * 0.02)));
}

// ---- making arrangements

/** Challenges somebody, or accepts their challenge. When we are already facing each other this only changes the terms. */
export function arrange(bot: Bot, opponent: Player, terms: Terms): Duel {
    const current = duels.get(bot);
    if (current && duellingWith(bot) === opponent) {
        // the flow is looking at the same object
        Object.assign(current.terms, { upTo: undefined }, terms);
        current.considered.clear();
        return current;
    }
    const next: Duel = { name: `duelling ${opponent.displayName}`, opponent, terms, stake: 0, prize: [], considered: new Set(), result: null };
    duels.set(bot, next);
    bot.mind.interrupt({ name: next.name, priority: Priority.TRADE, flow: () => carryOut(bot, next) });
    return next;
}

/**
 * Deals with a challenge without thinking about it. True when there is nothing left to decide: we were waiting for one,
 * or there is no language model, in which case we are always in for a friendly match.
 */
export function answerChallenge(bot: Bot, from: string, canThink: boolean): boolean {
    const challenger = bot.eyes.player(from);
    if (!challenger) {
        return false;
    }
    const current = duellingWith(bot);
    if (current === challenger || (!isHuman(challenger) && bot.life.activity?.name === 'duelling')) {
        return true;
    }
    if (current || canThink || !isHuman(challenger)) {
        return false;
    }
    arrange(bot, challenger, { stake: 0, upTo: pocketMoney(bot) });
    return true;
}

const OUTCOMES: Record<DuelResult, (name: string) => string> = {
    won: name => `you won the duel against ${name}`,
    lost: name => `you lost the duel against ${name}`,
    draw: name => `the duel against ${name} ended without a winner`,
    ignored: name => `${name} did not answer your challenge`,
    gone: name => `there was no duel with ${name}, who is busy or gone`,
    declined: name => `the duel with ${name} is off, because one of you closed the screen or took too long`,
    unsuitable: name => `you turned down the duel with ${name}, because with those rules you have nothing to fight with`
};

function* carryOut(bot: Bot, arrangement: Duel): Flow<void> {
    const { cortex, memory } = bot;
    const { opponent } = arrangement;
    const name = opponent.displayName;
    const result = yield* duel(bot, opponent, arrangement.terms, arrangement);
    arrangement.result = result;
    bot.trace('duel', OUTCOMES[result](name));

    const fought = result === 'won' || result === 'lost';
    const money = result === 'won' && arrangement.prize.length > 0 ? ` and got ${Lexicon.writeGoods(arrangement.prize)}` : result === 'lost' && arrangement.stake > 0 ? `, which cost you ${arrangement.stake} coins` : '';
    const text = `${OUTCOMES[result](name)}${money}`;
    cortex.journal.add(text);
    if (fought) {
        memory.meet(name);
        memory.note(name, `${result === 'won' ? 'you beat them' : 'they beat you'} in a duel`);
        memory.record(text.replace(/^you /, ''));
    }
    if (fought && isHuman(opponent) && arrangement.stake + arrangement.prize.length > 0) {
        // the winner has it when they close the screen that shows it
        yield* wait(() => !opponent.containsModalInterface() || opponent.slot === -1, 20);
        // after a power cut, either both of us know about this or nobody does
        World.savePlayer(bot.player);
        World.savePlayer(opponent);
    }
    cortex.ponder(`${text.charAt(0).toUpperCase()}${text.slice(1)}.`, isHuman(opponent) ? Urgency.HUMAN : Urgency.BANTER, { delay: 1, about: opponent.displayName });
}

// ---- the duel itself

/**
 * Fights somebody at the duel arena: asks them or accepts their challenge, agrees on the terms, fights, and takes the
 * prize. Losing costs nothing but the stake.
 */
export function* duel(bot: Bot, opponent: Player, terms: Terms, record: Notes = { stake: 0, prize: [], considered: new Set() }): Flow<DuelResult> {
    const { player, hands } = bot;
    if (statusOf(player) < Status.AGREED) {
        const refusal = yield* request(bot, opponent);
        if (refusal) {
            return refusal;
        }
        try {
            const problem = (yield* agree(bot, opponent, terms, record)) ?? (yield* confirm(bot, opponent));
            if (problem) {
                return problem;
            }
        } finally {
            if (hands.isOpen(TERMS) || hands.isOpen(CONFIRMATION)) {
                hands.closeInterface();
            }
        }
    }
    return yield* bot.mind.shielded(Priority.EVENT, combat(bot, opponent));
}

/** Gets us in front of the screen with the terms. Returns what went wrong, or null. */
function* request(bot: Bot, opponent: Player): Flow<DuelResult | null> {
    const { eyes, hands, legs, senses } = bot;
    const isOpen = () => hands.isOpen(TERMS);
    if (health(bot) < 0.7) {
        yield* seeNurse(bot);
    }
    let result: DuelResult = 'ignored';
    for (let attempt = 0; attempt < 3; attempt++) {
        if (!eyes.sees(opponent) || !isArena(opponent)) {
            return 'gone';
        }
        if (eyes.distanceTo(opponent) > 6) {
            yield* legs.goTo({ x: opponent.x, z: opponent.z, level: opponent.level }, { radius: 2, timeout: 40, unless: isOpen });
        }
        yield* hands.free();
        const clicked = World.currentTick;
        if (!isOpen() && !hands.usePlayer(opponent, PlayerOption.CHALLENGE)) {
            yield* rest(2);
            continue;
        }
        const refused = () => senses.wasTold(/busy at the moment|can't do that here|not in the duel challenge area/i, World.currentTick - clicked);
        const deadline = clicked + (isHuman(opponent) ? 35 : 14);
        while (World.currentTick < deadline && !isOpen() && !refused()) {
            yield* until(() => isOpen() || refused(), deadline - World.currentTick);
        }
        if (isOpen()) {
            return null;
        }
        result = refused() ? 'gone' : 'ignored';
        yield* rest(bot.between(2, 6));
    }
    return result;
}

const offerOf = (player: Player) => (player.getInventory(invId('dueloffer'))?.items ?? []).filter(item => item !== null);
/** Coins that somebody has put up. */
export const coinsUp = (player: Player) => player.getInventory(invId('dueloffer'))?.getItemCount(objId('coins')) ?? 0;

/** Whether the rules leave us something to fight with. */
function canFight(bot: Bot): boolean {
    const { player, pack } = bot;
    const weapon = isBound(player, Rule.NO_WEAPONS) ? null : pack.wornAt(Slot.WEAPON);
    const style = (weapon && weaponStyle(weapon)) ?? 'melee';
    return !isBound(player, style === 'melee' ? Rule.NO_MELEE : style === 'ranged' ? Rule.NO_RANGED : Rule.NO_MAGIC);
}

/** The first screen: rules and stakes. Every change by one of us means that both have to accept again. */
function* agree(bot: Bot, opponent: Player, terms: Terms, record: Notes): Flow<DuelResult | null> {
    const { player, hands, senses } = bot;
    const { displayName: name } = opponent;
    const situation = () => `${player.getVar(varpId('dueloptions'))} ${valueOf(offerOf(opponent))} ${coinsUp(player)} ${terms.stake}`;
    const think = (what: string, text: string) => {
        if (!record.considered.has(what)) {
            record.considered.add(what);
            bot.cortex.ponder(`${text} (To change your stake, call duel again; the screen stays open. To call it off, use stop.)`, isHuman(opponent) ? Urgency.HUMAN : Urgency.BANTER, { about: opponent.displayName });
        }
    };
    const canThink = isHuman(opponent) && (World.bots?.tank.isAvailable ?? false);

    let known = '';
    let since = World.currentTick;
    while (hands.isOpen(TERMS)) {
        const now = World.currentTick;
        if (situation() !== known) {
            known = situation();
            since = now;
        }
        const waited = now - since;
        const theirs = valueOf(offerOf(opponent));
        const stake = Math.min(Math.max(terms.stake, Math.min(theirs, terms.upTo ?? 0)), bot.pack.coins + coinsUp(player));
        record.prize = offerOf(opponent).map(({ id, count }) => ({ id, count }));
        record.stake = coinsUp(player);

        if (waited > PATIENCE || (statusOf(player) === Status.ACCEPTED && /enough space/.test(senses.texts.get(comId(`${TERMS}:status`)) ?? ''))) {
            return 'declined';
        }
        if (!canFight(bot)) {
            // maybe they are still clicking
            if (waited > 12) {
                return 'unsuitable';
            }
        } else if (coinsUp(player) !== stake) {
            yield* putUp(bot, stake);
            continue;
        } else if (theirs >= stake * 0.9) {
            if (theirs > stake * 1.1 && waited > 4) {
                think(`more ${theirs}`, `In the duel screen ${name} has put up ${Lexicon.writeGoods(offerOf(opponent))}, and you ${stake > 0 ? `only ${stake} coins` : 'nothing'}.`);
            }
            if (statusOf(player) < Status.ACCEPTED && waited > 1) {
                hands.press(`${TERMS}:accept`);
            }
        } else if (waited > GRACE) {
            if (canThink) {
                think(`less ${theirs}`, `In the duel screen you have put up ${stake} coins, but ${name} only ${theirs > 0 ? theirs : 'waits and has put up nothing'}. Tell ${name}, or change your stake.`);
            } else {
                // for the honour, then
                terms.stake = theirs;
                terms.upTo = 0;
            }
        }
        yield* until(() => !hands.isOpen(TERMS) || situation() !== known, 3);
    }
    return hands.isOpen(CONFIRMATION) ? null : 'declined';
}

/** Changes the number of coins that we put up. */
function* putUp(bot: Bot, amount: number): Flow<void> {
    const { player, hands, pack } = bot;
    const coins = objId('coins');
    const difference = amount - coinsUp(player);
    const slot = difference > 0 ? pack.slot(coins) : (player.getInventory(invId('dueloffer'))?.getItemIndex(coins) ?? -1);
    yield* rest(bot.between(1, 3));
    if (slot === -1 || !hands.pressItem(difference > 0 ? 'duel_side:inv' : `${TERMS}:inv`, slot, 5)) {
        yield* rest(1);
        return;
    }
    yield* until(() => hands.canCount, 3);
    yield* rest(1);
    hands.enterAmount(Math.abs(difference));
    yield* until(() => coinsUp(player) === amount, 3);
}

/** The second screen: are you sure? */
function* confirm(bot: Bot, opponent: Player): Flow<DuelResult | null> {
    const { player, hands } = bot;
    const deadline = World.currentTick + PATIENCE;
    yield* rest(bot.between(2, 4));
    while (hands.isOpen(CONFIRMATION) && World.currentTick < deadline) {
        if (statusOf(player) < Status.CONFIRMED) {
            hands.press(`${CONFIRMATION}:accept`);
        }
        yield* until(() => !hands.isOpen(CONFIRMATION), 5);
    }
    return statusOf(player) >= Status.AGREED && faces(player, opponent) ? null : 'declined';
}

/** From the walk into the pit to the prize. */
function* combat(bot: Bot, opponent: Player): Flow<DuelResult> {
    const { player, hands, legs, senses, eyes, persona } = bot;
    const status = () => statusOf(player);

    yield* wait(() => isPit(player) || status() === Status.NONE, 12);
    if (isPit(player) && status() < Status.FIGHTING && bot.chance(0.2 + persona.friendly * 0.6)) {
        yield* rest(bot.between(1, 3));
        hands.press(EMOTES.bow);
    }
    yield* wait(() => status() >= Status.FIGHTING || status() === Status.NONE, 30);
    if (status() === Status.NONE) {
        return 'declined';
    }

    const started = World.currentTick;
    const told = (what: RegExp) => senses.wasTold(what, World.currentTick - started);
    while (status() === Status.FIGHTING) {
        if (!eyes.sees(opponent)) {
            // an arrow shows where they are, but we could start at opposite ends of the pit
            yield* legs.goTo({ x: opponent.x, z: opponent.z, level: opponent.level }, { radius: 3, timeout: 15, unless: () => eyes.sees(opponent) || status() !== Status.FIGHTING });
        }
        yield* bout(bot, opponent, { unless: () => status() !== Status.FIGHTING, special: !isBound(player, Rule.NO_SPECIALS), patience: 100 });
        yield* rest(1);
    }

    // both are carried off, and one of them gets to see the prize
    yield* wait(() => hands.isOpen(SPOILS) || (status() === Status.NONE && !isPit(player)), 30);
    if (hands.isOpen(SPOILS) || told(/^well done!/i)) {
        yield* rest(bot.between(2, 6));
        // that is when it is handed over
        hands.closeInterface();
        yield* rest(1);
        if (eyes.sees(opponent) && eyes.distanceTo(opponent) <= 14 && bot.chance(0.3 + persona.friendly * 0.6)) {
            hands.press(EMOTES.bow);
        }
        return 'won';
    }
    return told(/you are dead/i) ? 'lost' : 'draw';
}

/** Waits for something without getting distracted. */
function* wait(condition: () => unknown, ticks: number): Flow<void> {
    for (const deadline = World.currentTick + ticks; World.currentTick < deadline && !condition();) {
        yield* until(condition, deadline - World.currentTick);
    }
}

const NURSES = ['duel_nurse1', 'duel_nurse2', 'duel_nurse3', 'duel_jaraah'];

/** Lets the staff of the arena patch us up, which is free. */
export function* seeNurse(bot: Bot): Flow<void> {
    const { eyes, hands, player } = bot;
    const hitpoints = () => player.levels[PlayerStat.HITPOINTS];
    for (let attempt = 0; attempt < 12 && health(bot) < 1; attempt++) {
        const nurse = eyes.npc(NURSES);
        if (!nurse) {
            return;
        }
        yield* hands.free();
        const before = hitpoints();
        if (hands.useNpc(nurse, 'Heal')) {
            yield* until(() => hitpoints() > before, eyes.distanceTo(nurse) * 2 + 6);
        }
        yield* rest(bot.between(1, 2));
    }
}
