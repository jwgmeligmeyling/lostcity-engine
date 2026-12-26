/** What we remember about somebody we met. */
export interface Acquaintance {
    name: string;
    /** From -1 (arch enemy) to 1 (best friend). */
    affinity: number;
    /** How many times we talked. */
    talks: number;
    firstMet: number;
    lastSeen: number;
    /** On our friends list. */
    friend: boolean;
    /** Small facts worth bringing up again ("is saving for a rune plate", "gave me a lobster"). */
    notes: string[];
}

/** The worth of something, and when that was. */
interface Gift {
    value: number;
    at: number;
}

export interface MemoryData {
    people: Acquaintance[];
    /** What others got from us for nothing, by username. */
    gifts: Record<string, Gift>;
    /** Things we did, most recent last. Used to have something to talk about. */
    events: { at: number; text: string }[];
    /** What the bot is working towards, in its own words. */
    goal: string | null;
}

/** Long-term memory. Survives logging out and restarting the server. */
export default class Memory {
    private static readonly MAX_PEOPLE: number = 150;
    private static readonly MAX_EVENTS: number = 30;
    private static readonly MAX_NOTES: number = 8;
    /** Milliseconds after which a gift only counts for half: three days. */
    private static readonly FADES: number = 3 * 24 * 3600_000;

    private readonly people: Map<string, Acquaintance> = new Map();
    private readonly gifts: Map<string, Gift>;
    private events: { at: number; text: string }[] = [];
    goal: string | null = null;

    constructor(data?: Partial<MemoryData>) {
        for (const person of data?.people ?? []) {
            this.people.set(person.name.toLowerCase(), person);
        }
        this.gifts = new Map(Object.entries(data?.gifts ?? {}));
        this.events = data?.events ?? [];
        this.goal = data?.goal ?? null;
    }

    /** What we know about somebody, or null if we never met. */
    recall(name: string): Acquaintance | null {
        return this.people.get(name.toLowerCase()) ?? null;
    }

    /** What we know about somebody, making their acquaintance if needed. */
    meet(name: string): Acquaintance {
        const key = name.toLowerCase();
        let person = this.people.get(key);
        if (!person) {
            person = { name, affinity: 0, talks: 0, firstMet: Date.now(), lastSeen: Date.now(), friend: false, notes: [] };
            this.people.set(key, person);
            this.prune();
        }
        person.lastSeen = Date.now();
        return person;
    }

    /** Changes how much we like somebody. */
    feel(name: string, change: number): void {
        const person = this.meet(name);
        person.affinity = Math.max(-1, Math.min(1, person.affinity + change));
    }

    note(name: string, text: string): void {
        const person = this.meet(name);
        if (!person.notes.includes(text)) {
            person.notes.push(text);
            if (person.notes.length > Memory.MAX_NOTES) {
                person.notes.shift();
            }
        }
    }

    affinity(name: string): number {
        return this.recall(name)?.affinity ?? 0;
    }

    isFriend(name: string): boolean {
        return this.recall(name)?.friend ?? false;
    }

    /** What somebody got from us for nothing so far, in coins. Fades over the days. */
    given(username: string): number {
        const gift = this.gifts.get(username);
        return gift ? gift.value * 0.5 ** ((Date.now() - gift.at) / Memory.FADES) : 0;
    }

    /** Keeps count of what we gave to somebody, or to nobody in particular when there is no name. */
    give(username: string, value: number): void {
        this.gifts.set(username, { value: this.given(username) + value, at: Date.now() });
    }

    get friends(): Acquaintance[] {
        return [...this.people.values()].filter(person => person.friend);
    }

    get everyone(): Acquaintance[] {
        return [...this.people.values()];
    }

    /** Remembers something that happened to us. */
    record(text: string): void {
        this.events.push({ at: Date.now(), text });
        if (this.events.length > Memory.MAX_EVENTS) {
            this.events.shift();
        }
    }

    /** The most recent things that happened to us, most recent first. */
    recentEvents(count: number = 5): string[] {
        return this.events
            .slice(-count)
            .reverse()
            .map(event => event.text);
    }

    private prune(): void {
        if (this.people.size <= Memory.MAX_PEOPLE) {
            return;
        }
        const strangers = this.everyone.filter(person => !person.friend).sort((a, b) => Math.abs(a.affinity) - Math.abs(b.affinity) || a.lastSeen - b.lastSeen);
        for (const person of strangers.slice(0, this.people.size - Memory.MAX_PEOPLE)) {
            this.people.delete(person.name.toLowerCase());
        }
    }

    toJSON(): MemoryData {
        return { people: this.everyone, gifts: Object.fromEntries(this.gifts), events: this.events, goal: this.goal };
    }
}
