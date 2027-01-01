import type Bot from '#/bots/Bot.js';
import { BANKS, Bank } from '#/bots/atlas/banks.js';
import { ItemRef } from '#/bots/body/Pack.js';
import { talk } from '#/bots/body/dialogue.js';
import { locId, npcDebugName, objId } from '#/bots/ids.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** Something to have in the inventory when leaving the bank. */
export interface Load {
    item: ItemRef;
    /** How many, or 'fill' for as many as fit in what is left of the inventory. */
    amount: number | 'fill';
    /** Take it as a bank note. */
    noted?: boolean;
    /** Leaving without it is fine. */
    optional?: boolean;
}

/** Underground places live 6400 tiles north of the surface. */
const surface = (z: number) => (z >= 6400 ? z - 6400 : z);

export function canUseBank(bot: Bot, bank: Bank): boolean {
    if (bank.closed === 'fishing') {
        return bot.player.baseLevels[PlayerStat.FISHING] >= 68;
    }
    return !bank.closed;
}

/** The bank that is the shortest walk from here, or from somewhere else. */
export function nearestBank(bot: Bot, from: { x: number; z: number } = bot.player): Bank | null {
    const guess = (bank: Bank) => Math.max(Math.abs(bank.x - from.x), Math.abs(bank.z - surface(from.z)));
    const candidates = BANKS.filter(bank => canUseBank(bot, bank))
        .sort((a, b) => guess(a) - guess(b))
        .slice(0, 4);
    let best: Bank | null = null;
    let bestDistance = Infinity;
    for (const bank of candidates) {
        const distance = from === bot.player ? bot.legs.distanceTo(bank) : guess(bank);
        if (distance < bestDistance) {
            best = bank;
            bestDistance = distance;
        }
    }
    return best;
}

export function bankById(id: string): Bank | null {
    return BANKS.find(bank => bank.id === id) ?? null;
}

/** Walks to a bank and opens it. */
export function* openBank(bot: Bot, bank: Bank | null = nearestBank(bot)): Flow<boolean> {
    if (!bank) {
        return false;
    }
    const { hands, eyes } = bot;

    for (let attempt = 0; attempt < 8; attempt++) {
        if (hands.isOpen('bank_main')) {
            return true;
        }

        const [x, z] = bot.pick(bank.tiles);
        if (!eyes.at({ x, z, level: bank.level }, 3) && !(yield* bot.legs.goTo({ x, z, level: bank.level }))) {
            return false;
        }

        let clicked = false;
        if (bank.use.loc) {
            const type = locId(bank.use.loc);
            const booths = eyes.locs(loc => loc.type === type, 6);
            const booth = eyes.nearest(booths.filter(loc => eyes.besideLoc(loc))) ?? eyes.nearest(booths);
            clicked = !!booth && hands.useLoc(booth, bank.use.option);
        } else {
            const banker = eyes.npc(npc => bank.use.npc!.includes(npcDebugName(npc.type)), 8);
            clicked = !!banker && hands.useNpc(banker, bank.use.option);
        }

        if (clicked) {
            yield* until(() => hands.isOpen('bank_main') || hands.canContinue, 8);
            if (hands.canContinue && !hands.isOpen('bank_main')) {
                yield* talk(bot, ['access my bank', 'bank'], 20);
                yield* until(() => hands.isOpen('bank_main'), 3);
            }
        } else {
            yield* bot.legs.goTo({ x, z, level: bank.level });
            yield* rest(2);
        }
    }
    return hands.isOpen('bank_main');
}

export function* closeBank(bot: Bot): Flow<void> {
    if (bot.hands.isOpen('bank_main')) {
        bot.hands.closeInterface();
        yield* until(() => !bot.hands.isOpen('bank_main'), 3);
    }
}

const idOf = (item: ItemRef) => (typeof item === 'string' ? objId(item) : item);

/** Clicks an amount of an item in one of the two halves of the bank screen. */
function* move(bot: Bot, component: string, slotOf: () => number, amount: number, available: number): Flow<boolean> {
    const { hands } = bot;
    const slot = slotOf();
    if (slot === -1 || amount <= 0 || !hands.isOpen('bank_main')) {
        return false;
    }

    const direct = amount >= available ? 4 : [1, 5, 10].indexOf(amount) + 1;
    if (direct > 0) {
        return hands.pressItem(component, slot, direct);
    }
    if (!hands.pressItem(component, slot, 5)) {
        return false;
    }
    yield* until(() => hands.canCount, 3);
    yield* rest(1);
    return hands.enterAmount(amount);
}

/** Puts an item in the bank. Needs an open bank. */
export function* deposit(bot: Bot, item: ItemRef, amount: number = Infinity): Flow<boolean> {
    const id = idOf(item);
    const have = bot.pack.count(id);
    const moved = yield* move(bot, 'bank_side:inv', () => bot.pack.slot(id), Math.min(amount, have), have);
    yield* rest(1);
    return moved;
}

/** Takes an item out of the bank. Needs an open bank. Returns how many we got. */
export function* withdraw(bot: Bot, item: ItemRef, amount: number, noted: boolean = false): Flow<number> {
    const { hands, pack } = bot;
    const id = idOf(item);
    const type = ObjType.get(id);
    const received = noted && type.certlink !== -1 ? type.certlink : id;
    const available = pack.bank.getItemCount(id);
    if (available === 0) {
        return 0;
    }

    const wanted = Math.min(amount, available);
    const before = pack.count(received);
    if (noted) {
        hands.press('bank_main:com_93');
        yield* rest(1);
    }
    yield* move(bot, 'bank_main:inv', () => pack.bank.getItemIndex(id), wanted, available);
    yield* until(() => pack.count(received) > before, 3);
    if (noted) {
        hands.press('bank_main:com_94');
        yield* rest(1);
    }
    return pack.count(received) - before;
}

/** Puts away everything except for the given items. */
export function* depositAll(bot: Bot, keep: (id: number) => boolean = () => false): Flow<void> {
    for (let guard = 0; guard < 28; guard++) {
        const item = bot.pack.items(type => !keep(type.id))[0];
        if (!item || !bot.hands.isOpen('bank_main')) {
            return;
        }
        if (!(yield* deposit(bot, item.id))) {
            yield* rest(1);
        }
    }
}

/**
 * The classic: walk to the bank, dump everything that is not part of the plan, take what is missing, and leave.
 * Returns false when something that is not optional could not be had.
 */
export function* restock(bot: Bot, loads: Load[], bank?: Bank | null): Flow<boolean> {
    const { pack, hands } = bot;

    for (let attempt = 0; attempt < 3; attempt++) {
        if (!(yield* openBank(bot, bank ?? nearestBank(bot)))) {
            return false;
        }
        yield* rest(1);

        const wanted = new Map(loads.map(load => [carried(load), load]));
        yield* depositAll(bot, id => wanted.has(id));
        for (const [id, load] of wanted) {
            const surplus = typeof load.amount === 'number' ? pack.count(id) - load.amount : 0;
            if (surplus > 0) {
                yield* deposit(bot, id, surplus);
            }
        }

        for (const load of loads) {
            const missing = load.amount === 'fill' ? Infinity : load.amount - pack.count(carried(load));
            if (missing > 0 && !pack.isFull) {
                yield* withdraw(bot, load.item, missing, load.noted);
            }
        }

        if (hands.isOpen('bank_main')) {
            yield* closeBank(bot);
            return loads.every(load => load.optional || pack.count(carried(load)) >= (load.amount === 'fill' ? 1 : load.amount));
        }
        // somebody interrupted us, start again
        yield* rest(2);
    }
    return false;
}

function carried(load: Load): number {
    const id = idOf(load.item);
    const link = ObjType.get(id).certlink;
    return load.noted && link !== -1 ? link : id;
}

/** Whether we own enough to fill a list of things to bring, counting what we carry. */
export function owns(bot: Bot, loads: Load[]): boolean {
    return loads.every(load => load.optional || bot.pack.owned(load.item) >= (load.amount === 'fill' ? 1 : load.amount));
}
