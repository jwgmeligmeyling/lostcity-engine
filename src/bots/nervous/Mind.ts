import Bot from '#/bots/Bot.js';
import { Flow, Thread } from '#/bots/nervous/Flow.js';
import World from '#/engine/World.js';
import { printException } from '#/util/Logger.js';

/**
 * How badly something wants the body. A flow is suspended when something with a higher priority comes up and resumed
 * when that is done.
 */
export const Priority = {
    /** What the bot was doing anyway: skilling, fighting, shopping. */
    LIFE: 10,
    /** Walking along with somebody. Leaves room for a trade or a chat, see `Party` for what does not. */
    COMPANY: 20,
    /** Something caught its eye: a dropped item, a level up to celebrate, an interesting player. */
    CURIOSITY: 30,
    /** Somebody wants something: come here, show me, hold this. */
    SOCIAL: 45,
    /** Trades and duels, where walking away halfway would be rude. */
    TRADE: 55,
    /** Doing things together with other players. */
    PARTY: 65,
    /** The game demands attention: random events, dialogues that appear out of nowhere. */
    EVENT: 80,
    /** Run! */
    DANGER: 90,
    /** Dying and getting back on your feet. */
    DEATH: 100
} as const;

export interface Interruption {
    name: string;
    priority: number;
    flow: () => Flow<unknown>;
    /** Give up when it did not get a turn within this many ticks. */
    ttl?: number;
    /** Called when that happens. */
    onExpire?: () => void;
}

interface Pending extends Interruption {
    expires: number;
}

/**
 * The central nervous system: a stack of flows of which only the most important one has control over the body.
 *
 * At the bottom is the bot's life, which never ends. Anything noteworthy that needs the body is put on top of it with
 * {@link interrupt}. Speech, reflexes and looking around do not go through here, they work in parallel.
 */
export default class Mind {
    private threads: Thread[] = [];
    private pending: Pending[] = [];
    private current: Thread | null = null;

    constructor(
        private readonly bot: Bot,
        /** Creates the flow that runs when nothing else is going on. */
        private readonly life: () => Flow<unknown>
    ) {}

    /** What the body is currently busy with. */
    get focus(): Thread | null {
        return this.current;
    }

    /** Priority of whatever is in control right now. */
    get rank(): number {
        return this.current?.rank ?? 0;
    }

    /** Whether something with this name is running, suspended or waiting for its turn. */
    has(name: string): boolean {
        return this.threads.some(thread => thread.name === name) || this.pending.some(pending => pending.name === name);
    }

    /**
     * Asks for the body. Takes effect at the next opportunity: immediately if it is more important than what the body
     * is doing now, otherwise when that has finished. Ignored if something with the same name is already going on.
     */
    interrupt(interruption: Interruption): boolean {
        if (this.has(interruption.name)) {
            return false;
        }
        this.pending.push({ ...interruption, expires: World.currentTick + (interruption.ttl ?? 100) });
        return true;
    }

    /** Stops something by name, whether it is running or not. */
    cancel(name: string): void {
        this.pending = this.pending.filter(pending => pending.name !== name);
        for (const thread of this.threads.filter(thread => thread.name === name)) {
            this.finish(thread, true);
        }
    }

    /** Tells the flow in control that the body was used by something else, so it should take another look. */
    disturb(): void {
        if (this.current) {
            this.current.disturbed = true;
        }
    }

    /** Drops everything, for example after a logout. */
    clear(): void {
        this.pending = [];
        for (const thread of [...this.threads]) {
            this.finish(thread, true);
        }
        this.current = null;
    }

    /** Protects a flow against interruptions below a certain priority, for the few seconds where stopping makes no sense. */
    *shielded<T>(priority: number, flow: Flow<T>): Flow<T> {
        const thread = this.current;
        const before = thread?.shield ?? 0;
        if (thread) {
            thread.shield = Math.max(before, priority);
        }
        try {
            return yield* flow;
        } finally {
            if (thread) {
                thread.shield = before;
            }
        }
    }

    step(): void {
        const now = World.currentTick;

        this.admit(now);
        if (this.threads.length === 0) {
            this.threads.push(new Thread('life', Priority.LIFE, now, this.life()));
        }

        const next = this.threads.reduce((best, thread) => (thread.rank > best.rank ? thread : best));
        if (next !== this.current) {
            if (this.current && this.threads.includes(this.current)) {
                this.current.suspendedAt = now;
                this.current.disturbed = true;
            }
            this.current = next;
            this.bot.trace('focus', next.name);
        }

        try {
            if (next.step(now)) {
                this.finish(next, false);
            }
        } catch (err) {
            printException(`[Bots] ${this.bot.name} got confused during '${next.name}'`, err);
            Bot.mishaps++;
            this.finish(next, true);
        }

        next.suspendedAt = -1;
    }

    private admit(now: number): void {
        const rank = this.threads.reduce((highest, thread) => Math.max(highest, thread.rank), 0);

        const late = this.pending.filter(pending => pending.expires < now);
        this.pending = this.pending.filter(pending => pending.expires >= now);
        for (const { onExpire } of late) {
            onExpire?.();
        }
        const candidate = this.pending.reduce<Pending | null>((best, pending) => (pending.priority > (best?.priority ?? rank) ? pending : best), null);
        if (candidate) {
            this.pending.splice(this.pending.indexOf(candidate), 1);
            this.threads.push(new Thread(candidate.name, candidate.priority, now, candidate.flow()));
        }
    }

    private finish(thread: Thread, abandoned: boolean): void {
        const index = this.threads.indexOf(thread);
        if (index === -1) {
            return;
        }
        this.threads.splice(index, 1);
        if (this.current === thread) {
            this.current = null;
        }
        if (abandoned) {
            try {
                thread.abort();
            } catch (err) {
                printException(`[Bots] ${this.bot.name} could not drop '${thread.name}'`, err);
            }
        }
    }
}
