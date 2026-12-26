import { ago, clock } from '#/bots/clock.js';

export interface Entry {
    text: string;
    at: number;
    /** How often the same thing happened in a row. */
    times: number;
}

/** Short-term memory: what happened lately, in words. This is all the language model knows about the recent past. */
export default class Journal {
    private static readonly CAPACITY: number = 30;
    private static readonly MINUTE: number = 60_000;

    private entries: Entry[] = [];

    /** Remembers something. Written to the bot: "you caught 200 lobsters", "Bob says: hi". */
    add(text: string): void {
        const last = this.entries[this.entries.length - 1];
        if (last?.text === text) {
            last.at = clock.now();
            last.times++;
            return;
        }
        this.entries.push({ text, at: clock.now(), times: 1 });
        if (this.entries.length > Journal.CAPACITY) {
            this.entries.shift();
        }
    }

    /** Whether exactly this happened only a moment ago. */
    recalls(text: string, maxAge: number = Journal.MINUTE): boolean {
        return this.entries.some(entry => entry.text === text && clock.now() - entry.at <= maxAge);
    }

    /** The last things that happened, oldest first. Forgets what is too long ago to matter. */
    recent(count: number = 16, maxAge: number = 15 * Journal.MINUTE): readonly Entry[] {
        const now = clock.now();
        return this.entries.filter(entry => now - entry.at <= maxAge).slice(-count);
    }

    /** The same in words. */
    read(count?: number, maxAge?: number): string[] {
        return this.recent(count, maxAge).map(entry => `${ago(entry.at)}: ${entry.text}${entry.times > 1 ? ` (${entry.times} times)` : ''}`);
    }

    /** Goes on where another one ended. */
    restore(entries: readonly Entry[]): void {
        this.entries = entries.slice(-Journal.CAPACITY);
    }

    clear(): void {
        this.entries = [];
    }

    toJSON(): Entry[] {
        return this.entries;
    }
}
