import { clock } from '#/bots/clock.js';
import { read, write } from '#/bots/files.js';

/**
 * Knows which of our players a human knows. The world is a lot bigger than who is online at any moment, and people want
 * to see the same faces again: whoever they talked to yesterday has to be there today.
 */
export default class Circle {
    private static readonly MAX_HUMANS: number = 500;
    private static readonly MAX_FRIENDS: number = 20;

    /** By username of the human: who they met, and when they last did. Most recent last. */
    private readonly bonds: Map<string, Map<string, number>> = new Map();
    private dirty: boolean = false;

    constructor(private readonly file: string) {
        read(file, (data: Record<string, Record<string, number>>) => {
            // the order in the file is not to be trusted: names that are a number always come first
            const bonds = Object.entries(data).map(([human, friends]) => [human, Object.entries(friends).sort((a, b) => a[1] - b[1])] as const);
            for (const [human, friends] of bonds.sort((a, b) => (a[1].at(-1)?.[1] ?? 0) - (b[1].at(-1)?.[1] ?? 0))) {
                this.bonds.set(human, new Map(friends));
            }
        });
    }

    /** A human spent some time with one of our players. */
    add(human: string, bot: string): void {
        const friends = this.bonds.get(human) ?? new Map<string, number>();
        friends.delete(bot);
        friends.set(bot, clock.now());
        this.bonds.delete(human);
        this.bonds.set(human, friends);
        trim(friends, Circle.MAX_FRIENDS);
        trim(this.bonds, Circle.MAX_HUMANS);
        this.dirty = true;
    }

    /** Usernames of the players that a human saw last, most recent first. */
    of(human: string, count: number): string[] {
        return [...(this.bonds.get(human)?.keys() ?? [])].reverse().slice(0, count);
    }

    /** The humans who were here last, most recent first. */
    recent(count: number): string[] {
        return [...this.bonds.keys()].reverse().slice(0, count);
    }

    save(): void {
        if (this.dirty && write(this.file, JSON.stringify(Object.fromEntries([...this.bonds].map(([human, friends]) => [human, Object.fromEntries(friends)]))))) {
            this.dirty = false;
        }
    }
}

/** Forgets the oldest ones. */
function trim(map: Map<string, unknown>, size: number): void {
    for (const key of map.keys()) {
        if (map.size <= size) {
            return;
        }
        map.delete(key);
    }
}
