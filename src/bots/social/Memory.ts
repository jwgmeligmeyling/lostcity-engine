import type { Context } from '#/bots/Bot.js';
import { clock } from '#/bots/clock.js';
import Haul, { HaulData } from '#/bots/party/Haul.js';

/** Something that was said between us and somebody else. */
export interface Line {
    at: number;
    /** Whether we said it ourselves. */
    mine: boolean;
    text: string;
    /** Nobody else heard it. */
    whispered?: boolean;
}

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
    /** Somebody of flesh and blood. Only to decide what is worth remembering longest. */
    human?: boolean;
    /** The last things we said to each other, oldest first. */
    talk?: Line[];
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
    /** What we got together with others and have not divided yet. */
    haul: HaulData;
    /** What the bot was in the middle of when it was last seen, to go on with that. */
    context: Context | null;
}

/** Long-term memory. Survives logging out and restarting the server. */
export default class Memory {
    private static readonly MAX_PEOPLE: number = 150;
    private static readonly MAX_EVENTS: number = 30;
    private static readonly MAX_NOTES = { human: 16, bot: 8 };
    /** Lines of a conversation that we remember word for word. Of what bots tell each other nobody needs that much. */
    private static readonly MAX_LINES = { human: 40, bot: 6 };
    /** Milliseconds after which a gift only counts for half: three days. */
    private static readonly FADES: number = 3 * 24 * 3600_000;

    private readonly people: Map<string, Acquaintance> = new Map();
    private readonly gifts: Map<string, Gift>;
    private readonly events: { at: number; text: string }[];
    /** What we got together with others and have not divided yet. */
    readonly haul: Haul;
    goal: string | null;
    context: Context | null;
    /** What goes to disk about who got what from us. See {@link balance}. */
    private books: Pick<MemoryData, 'gifts' | 'haul'>;

    constructor(data?: Partial<MemoryData>) {
        for (const person of data?.people ?? []) {
            this.people.set(person.name.toLowerCase(), person);
        }
        this.gifts = new Map(Object.entries(data?.gifts ?? {}));
        this.events = data?.events ?? [];
        this.goal = data?.goal ?? null;
        this.haul = new Haul(data?.haul);
        this.context = data?.context ?? null;
        this.books = this.openBooks();
    }

    private openBooks(): Pick<MemoryData, 'gifts' | 'haul'> {
        return { gifts: Object.fromEntries(this.gifts), haul: this.haul.toJSON() };
    }

    /**
     * Everything we own has just been saved. What we remember is saved a lot more often, and somebody who has their
     * things back after a power cut should not believe that they gave them away.
     */
    balance(): void {
        this.books = this.openBooks();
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
            this.makeRoom();
            person = { name, affinity: 0, talks: 0, firstMet: clock.now(), lastSeen: clock.now(), friend: false, notes: [] };
            this.people.set(key, person);
        }
        person.lastSeen = clock.now();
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
            if (person.notes.length > (person.human ? Memory.MAX_NOTES.human : Memory.MAX_NOTES.bot)) {
                person.notes.shift();
            }
        }
    }

    /** Somebody said something to us, or we said something to them. */
    converse(name: string, text: string, { mine, human, whispered }: { mine: boolean; human: boolean; whispered: boolean }): void {
        const person = this.meet(name);
        person.human ||= human;
        const talk = (person.talk ??= []);
        talk.push({ at: clock.now(), mine, text, ...(whispered && { whispered }) });
        talk.splice(0, talk.length - (person.human ? Memory.MAX_LINES.human : Memory.MAX_LINES.bot));
    }

    /** The last things that were said between us and somebody else before a certain moment, oldest first. */
    conversation(name: string, count: number, before: number = Infinity): readonly Line[] {
        return (this.recall(name)?.talk ?? []).filter(line => line.at < before).slice(-count);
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
        return gift ? gift.value * 0.5 ** ((clock.now() - gift.at) / Memory.FADES) : 0;
    }

    /** Keeps count of what we gave to somebody, or to nobody in particular when there is no name. */
    give(username: string, value: number): void {
        this.gifts.set(username, { value: this.given(username) + value, at: clock.now() });
    }

    get friends(): Acquaintance[] {
        return [...this.people.values()].filter(person => person.friend);
    }

    get everyone(): Acquaintance[] {
        return [...this.people.values()];
    }

    /** Remembers something that happened to us. */
    record(text: string): void {
        this.events.push({ at: clock.now(), text });
        if (this.events.length > Memory.MAX_EVENTS) {
            this.events.shift();
        }
    }

    /** The last things that happened to us before a certain moment, oldest first. */
    recentEvents(count: number = 5, before: number = Infinity): readonly { at: number; text: string }[] {
        return this.events.filter(event => event.at < before).slice(-count);
    }

    /** Forgets those who mean the least to us when we know too many people: bots before humans, then whoever has been gone longest. */
    private makeRoom(): void {
        const surplus = this.people.size + 1 - Memory.MAX_PEOPLE;
        if (surplus <= 0) {
            return;
        }
        const weight = (person: Acquaintance) => (person.human ? 1 : Math.abs(person.affinity) * 0.9);
        const strangers = this.everyone.filter(person => !person.friend).sort((a, b) => weight(a) - weight(b) || a.lastSeen - b.lastSeen);
        for (const person of strangers.slice(0, surplus)) {
            this.people.delete(person.name.toLowerCase());
        }
    }

    toJSON(): MemoryData {
        return { people: this.everyone, events: this.events, goal: this.goal, context: this.context, ...this.books };
    }
}
