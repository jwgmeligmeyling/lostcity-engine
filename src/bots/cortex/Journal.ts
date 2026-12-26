import World from '#/engine/World.js';

interface Entry {
    text: string;
    at: number;
    /** How often the same thing happened in a row. */
    times: number;
}

/** Short-term memory: what happened lately, in words. This is all the language model knows about the recent past. */
export default class Journal {
    private static readonly CAPACITY: number = 30;

    private entries: Entry[] = [];

    /** Remembers something. Written to the bot: "you caught 200 lobsters", "Bob says: hi". */
    add(text: string): void {
        const last = this.entries[this.entries.length - 1];
        if (last?.text === text) {
            last.at = World.currentTick;
            last.times++;
            return;
        }
        this.entries.push({ text, at: World.currentTick, times: 1 });
        if (this.entries.length > Journal.CAPACITY) {
            this.entries.shift();
        }
    }

    /** Whether exactly this happened only a moment ago. */
    recalls(text: string, maxAge: number = 100): boolean {
        return this.entries.some(entry => entry.text === text && World.currentTick - entry.at <= maxAge);
    }

    /** The last things that happened, oldest first. Forgets what is too long ago to matter. */
    read(count: number = 16, maxAge: number = 1500): string[] {
        const now = World.currentTick;
        return this.entries
            .filter(entry => now - entry.at <= maxAge)
            .slice(-count)
            .map(entry => `${ago(now - entry.at)}: ${entry.text}${entry.times > 1 ? ` (${entry.times} times)` : ''}`);
    }

    clear(): void {
        this.entries = [];
    }
}

/** A duration in ticks the way people put it. */
export function ago(ticks: number): string {
    const seconds = Math.round(ticks * 0.6);
    if (seconds < 3) {
        return 'just now';
    }
    return seconds < 90 ? `${seconds} seconds ago` : `${Math.round(seconds / 60)} minutes ago`;
}
