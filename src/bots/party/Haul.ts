import { clock } from '#/bots/clock.js';
import { objId } from '#/bots/ids.js';
import type { Goods } from '#/bots/lore/lexicon.js';
import { valueOf, worth } from '#/bots/lore/prices.js';

export interface HaulData {
    /** Things that have not been divided yet. */
    goods: [id: number, count: number][];
    /** By username: what somebody has coming in coins, and when that last changed. */
    owed: Record<string, { value: number; at: number }>;
}

/**
 * What we picked up from fights we were in together with others. Everything drops for one of us, so whoever has it owes
 * the rest a share. Everybody who is there when something is picked up gets an equal part of what it is worth: it does
 * not matter who joins later, who leaves first and what we do with our own part. We keep count of our own side of it,
 * what the others picked up is for them to bring up.
 */
export default class Haul {
    /** Milliseconds after which nobody asks for it anymore: two days. */
    private static readonly LASTS: number = 48 * 3600_000;

    private readonly goods: Map<number, number>;
    private readonly owed: Map<string, { value: number; at: number }>;

    constructor(data: HaulData = { goods: [], owed: {} }) {
        this.goods = new Map(data.goods);
        this.owed = new Map(Object.entries(data.owed));
    }

    /** We picked up something while these people were with us. */
    add(id: number, count: number, present: readonly string[]): void {
        this.closeBooks();
        this.goods.set(id, (this.goods.get(id) ?? 0) + count);
        for (const username of present) {
            this.owed.set(username, { value: this.dueTo(username) + worth(id, count) / (present.length + 1), at: clock.now() });
        }
    }

    /** What we still have of it, the most precious things first. */
    left(owned: (id: number) => number): Goods[] {
        return [...this.goods]
            .map(([id, count]) => ({ id, count: Math.min(count, owned(id)), noted: false }))
            .filter(({ id, count }) => count > 0 && worth(id) > 0)
            .sort((a, b) => worth(b.id) - worth(a.id));
    }

    /** Whether something came out of a fight and has not been divided yet. */
    has(id: number): boolean {
        return this.goods.has(id);
    }

    /** What somebody has coming, in coins. */
    dueTo(username: string): number {
        const debt = this.owed.get(username);
        return debt && clock.now() - debt.at < Haul.LASTS ? debt.value : 0;
    }

    /** What to hand over to somebody. Whatever can not be divided is made up for with our own money, as far as we have it. */
    shareOf(username: string, owned: (id: number) => number): Goods[] {
        const coins = objId('coins');
        // a third of something three times is all of it, whatever a computer thinks
        let due = Math.floor(this.dueTo(username) + 0.01);
        const share: Goods[] = [];
        for (const { id, count } of this.left(owned)) {
            const pieces = id === coins ? 0 : Math.min(count, Math.floor(due / worth(id)));
            if (pieces > 0) {
                share.push({ id, count: pieces, noted: false });
                due -= worth(id, pieces);
            }
        }
        const change = Math.min(due, owned(coins));
        return change > 0 ? [...share, { id: coins, count: change, noted: false }] : share;
    }

    /** Somebody got something from us, which counts for this many coins of their share. */
    handOver(username: string, goods: readonly Goods[], value: number): void {
        for (const { id, count } of goods) {
            this.take(id, count);
        }
        const rest = this.dueTo(username) - value;
        if (rest >= 1) {
            this.owed.set(username, { value: rest, at: clock.now() });
        } else {
            this.owed.delete(username);
        }
        this.closeBooks();
    }

    /** We lost some of our things, so there is less to divide. */
    writeOff(lost: Iterable<[id: number, count: number]>): void {
        const before = this.total;
        for (const [id, count] of lost) {
            this.take(id, count);
        }
        const kept = before > 0 ? this.total / before : 1;
        for (const [username, debt] of this.owed) {
            this.owed.set(username, { ...debt, value: debt.value * kept });
        }
        this.closeBooks();
    }

    private get total(): number {
        return valueOf([...this.goods].map(([id, count]) => ({ id, count })));
    }

    private take(id: number, count: number): void {
        const had = this.goods.get(id) ?? 0;
        if (had > count) {
            this.goods.set(id, had - count);
        } else {
            this.goods.delete(id);
        }
    }

    /** Once everybody had their part, the rest is ours to keep. */
    private closeBooks(): void {
        if (![...this.owed.keys()].some(username => this.dueTo(username) >= 1)) {
            this.goods.clear();
            this.owed.clear();
        }
    }

    toJSON(): HaulData {
        return { goods: [...this.goods], owed: Object.fromEntries(this.owed) };
    }
}
