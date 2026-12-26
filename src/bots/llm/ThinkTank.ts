import Bot from '#/bots/Bot.js';
import { read, write } from '#/bots/files.js';
import Model, { ModelError, Prompt, Thought } from '#/bots/llm/Model.js';
import { printError, printException, printInfo } from '#/util/Logger.js';

/** A thought that wants to be thought. */
export interface Request {
    /** Who is thinking. Everybody has one thought at a time. */
    who: string;
    /** Higher goes first. */
    urgency: number;
    /** Epoch milliseconds after which nobody cares anymore. */
    expires: number;
    /** Called when it is our turn, so that the model sees the world as it is at that moment. Null when it is no longer needed. */
    prompt: () => Prompt | null;
    /** Called with the answer, or with null when there is none. That is a failure when the model had its turn and nothing came of it. */
    done: (thought: Thought | null, isFailure?: boolean) => void;
}

interface Running {
    request: Request;
    controller: AbortController;
}

/**
 * Shares one language model between all players.
 *
 * There are hundreds of them and a model is slow, costs money, or both. Requests wait here for their turn: a human who
 * is talking to somebody goes first, players that nobody is looking at go last. The body of a player never waits for
 * any of this.
 */
export default class ThinkTank {
    /** Milliseconds after which we stop waiting for an answer, unless the model turns out to need more. */
    private static readonly PATIENCE: number = 90_000;
    /** After this nobody remembers what the question was. */
    private static readonly MAX_PATIENCE: number = 240_000;
    /** How much more urgent something has to be to drop a thought that is under way for it. */
    private static readonly MUCH: number = 40;
    /** From here on a human is waiting for the answer. Everything below that makes way at once. */
    static readonly PRESSING: number = 90;
    /** The same as {@link PATIENCE} for the very first one, for which a model on somebody's own computer has to be loaded and read all the rules. */
    private static readonly FIRST_PATIENCE: number = 300_000;
    private static readonly RETRY: number = 30_000;
    /** Milliseconds per thought from which reading everything about somebody else in between costs the next answer too much. */
    private static readonly SLOW: number = 2_000;
    /** How long a slow model stays with somebody who is talking to a human, in milliseconds. */
    private static readonly ATTENTION: number = 60_000;

    private readonly queue: Request[] = [];
    private readonly running: Map<string, Running> = new Map();
    private readonly starts: number[] = [];
    private patience: number = ThinkTank.PATIENCE;
    private pausedUntil: number = 0;
    private failures: number = 0;
    /** Everybody who was refused a thought since the last one that worked. */
    private readonly refused: Set<string> = new Set();
    private broken: boolean = false;
    private asleep: boolean = false;
    /** Who is talking to a human, and until when the others leave the model to them. */
    private engaged: { who: string; until: number } = { who: '', until: 0 };
    /** Epoch milliseconds of the last answer. */
    private lastAnswer: number = Date.now();
    private tab: { day: string; tokens: number } = { day: '', tokens: 0 };
    private warnedAboutLimit: boolean = false;

    readonly stats = { thoughts: 0, failures: 0, expired: 0, dropped: 0, input: 0, cached: 0, output: 0, milliseconds: 0 };

    constructor(
        readonly model: Model | null,
        private readonly limits: { callsPerMinute: number; concurrency: number; dailyTokens: number } = { callsPerMinute: 60, concurrency: 1, dailyTokens: 0 },
        /** File that remembers what was used today, for when the world restarts. */
        private readonly ledger: string | null = null
    ) {
        this.tab = (ledger && read(ledger, (tab: { day: string; tokens: number }) => tab)) || this.tab;
    }

    /** Whether there is any point in asking. */
    get isAvailable(): boolean {
        return this.model !== null && !this.asleep && !this.broken && !this.isSpent;
    }

    /** Milliseconds since anybody had a thought. */
    get idle(): number {
        return Date.now() - this.lastAnswer;
    }

    /**
     * Whether it helps to read ahead now: the model is slow, remembers what it read last, and has nothing else to do.
     * The first answer of a conversation takes seconds then, where it would have been half a minute.
     */
    get canRehearse(): boolean {
        const isFree = this.running.size === 0 && this.queue.length === 0 && Date.now() >= this.engaged.until;
        return isFree && this.isAvailable && !!this.model!.readsAhead && this.limits.concurrency === 1 && this.limits.dailyTokens === 0 && this.pace >= ThinkTank.SLOW;
    }

    private get tokensToday(): number {
        const day = new Date().toDateString();
        if (day !== this.tab.day) {
            this.tab = { day, tokens: 0 };
            this.warnedAboutLimit = false;
        }
        return this.tab.tokens;
    }

    private get isSpent(): boolean {
        const spent = this.limits.dailyTokens > 0 && this.tokensToday >= this.limits.dailyTokens;
        if (spent && !this.warnedAboutLimit) {
            this.warnedAboutLimit = true;
            printInfo(`[Bots] Used ${this.tokensToday} tokens today, which is the limit. Players will be quiet until tomorrow.`);
        }
        return spent;
    }

    private spend(tokens: number): void {
        this.tab.tokens = this.tokensToday + tokens;
        if (this.ledger && this.limits.dailyTokens > 0) {
            write(this.ledger, JSON.stringify(this.tab));
        }
    }

    /** Share of the available thinking time that is in use, from 0 to 1 and beyond when there is a queue. */
    get pressure(): number {
        return Math.max((this.running.size + this.queue.length) / this.limits.concurrency, this.recent / this.limits.callsPerMinute);
    }

    private get recent(): number {
        const now = Date.now();
        while (this.starts.length > 0 && this.starts[0] < now - 60_000) {
            this.starts.shift();
        }
        return this.starts.length;
    }

    /**
     * Has the model read everything that all thoughts have in common, so that the first person who says something does not
     * have to wait for that. Until it answers nobody can think. Keeps trying, because it may be started after the world.
     */
    async wakeUp(prompt: Prompt): Promise<void> {
        const { model } = this;
        if (!model || this.isSpent) {
            return;
        }
        this.asleep = true;
        for (let attempt = 1; ; attempt++) {
            const started = Date.now();
            try {
                this.account(await model.think(prompt, AbortSignal.timeout(ThinkTank.FIRST_PATIENCE)), started);
                this.asleep = false;
                const took = Date.now() - started;
                this.patience = Math.min(ThinkTank.MAX_PATIENCE, Math.max(ThinkTank.PATIENCE, took * 2));
                printInfo(`[Bots] ${model.label} is awake, the first thought took ${(took / 1000).toFixed(1)} seconds`);
                return;
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (err instanceof ModelError && err.fatal) {
                    this.giveUp(model, message);
                    return;
                }
                if (attempt === 1) {
                    printError(`[Bots] ${model.label}: ${message}. Trying until it answers, players will not talk before that.`);
                }
                await new Promise(resolve => setTimeout(resolve, ThinkTank.RETRY).unref());
            }
        }
    }

    /** Whether somebody is thinking about something that matters about as much as this, or about to think about something that matters more, so that this has to wait. */
    isOccupied(who: string, urgency: number): boolean {
        const running = this.running.get(who);
        return (running !== undefined && !ThinkTank.goesBefore(urgency, running.request.urgency)) || this.queue.some(waiting => waiting.who === who && waiting.urgency > urgency);
    }

    /** Whether something is worth dropping a thought that is under way. */
    private static goesBefore(urgency: number, other: number): boolean {
        return urgency - other >= ThinkTank.MUCH || (urgency >= ThinkTank.PRESSING && other < ThinkTank.PRESSING);
    }

    /** Milliseconds that a thought takes on average, going by the ones so far. */
    get pace(): number {
        return this.stats.milliseconds / Math.max(1, this.stats.thoughts);
    }

    /** Keeps everybody who is not talking to a human away from the model for a while. */
    reserve(who: string, milliseconds: number = ThinkTank.ATTENTION): void {
        this.engaged = { who, until: Date.now() + milliseconds };
    }

    /** Puts a request in line. It takes the place of an older one of the same player. */
    ask(request: Request): boolean {
        if (!this.isAvailable || this.isOccupied(request.who, request.urgency)) {
            return false;
        }
        const running = this.running.get(request.who);
        if (running) {
            this.drop(running);
        }
        const waiting = this.queue.findIndex(other => other.who === request.who);
        if (waiting === -1) {
            this.queue.push(request);
        } else {
            const [replaced] = this.queue.splice(waiting, 1, request);
            replaced.done(null);
        }
        return true;
    }

    /** Starts as many thoughts as the limits allow. Called every tick. */
    tick(): void {
        const now = Date.now();
        for (let i = this.queue.length - 1; i >= 0; i--) {
            if (this.queue[i].expires < now) {
                const [request] = this.queue.splice(i, 1);
                this.stats.expired++;
                request.done(null);
            }
        }

        while (now >= this.pausedUntil && this.recent < this.limits.callsPerMinute && this.isAvailable) {
            const candidates = this.queue.filter(request => this.mayInterfere(request));
            if (candidates.length === 0) {
                break;
            }
            const next = candidates.reduce((best, request) => (request.urgency > best.urgency ? request : best));
            if (this.running.size >= this.limits.concurrency) {
                // somebody who is waiting for an answer goes before somebody who is just musing
                const least = [...this.running.values()].reduce((least, running) => (running.request.urgency < least.request.urgency ? running : least));
                if (!ThinkTank.goesBefore(next.urgency, least.request.urgency)) {
                    break;
                }
                this.drop(least);
            }
            this.queue.splice(this.queue.indexOf(next), 1);
            const prompt = this.put(next);
            if (prompt) {
                this.starts.push(now);
                void this.think(this.model!, next, prompt);
            } else {
                next.done(null);
            }
        }
    }

    /**
     * A slow model on somebody's own computer remembers what it read last. As long as that is a conversation the next
     * answer takes seconds, but after a thought of somebody else it has to read everything again. So musings wait.
     */
    private mayInterfere({ who, urgency }: Request): boolean {
        return urgency >= ThinkTank.PRESSING || who === this.engaged.who || Date.now() >= this.engaged.until || this.limits.concurrency > 1 || this.pace < ThinkTank.SLOW;
    }

    /** Has somebody put in words what they want to think about. */
    private put(request: Request): Prompt | null {
        try {
            return request.prompt();
        } catch (err) {
            // the others are waiting for their turn
            Bot.mishaps++;
            printException(`[Bots] ${request.who} could not put it in words`, err);
            return null;
        }
    }

    private async think(model: Model, request: Request, prompt: Prompt): Promise<void> {
        const running: Running = { request, controller: new AbortController() };
        const signal = AbortSignal.any([running.controller.signal, AbortSignal.timeout(this.patience)]);
        this.running.set(request.who, running);
        const started = Date.now();
        let thought: Thought | null = null;
        try {
            thought = await model.think(prompt, signal);
            if (prompt.isRehearsal) {
                this.lastAnswer = Date.now();
            } else {
                this.account(thought, started);
            }
            this.refused.clear();
            if (this.failures > 0) {
                this.failures = 0;
                printInfo('[Bots] The language model is back');
            }
        } catch (err) {
            if (signal.aborted) {
                // what we do not wait for has been read all the same, and is on the bill
                this.spend(Math.round(this.stats.input / Math.max(1, this.stats.thoughts)));
            }
            if (!running.controller.signal.aborted) {
                this.fail(model, request.who, err);
            }
        }
        if (request.urgency >= ThinkTank.PRESSING) {
            this.reserve(request.who);
        }
        if (this.running.get(request.who) === running) {
            this.running.delete(request.who);
            request.done(thought, thought === null);
        }
    }

    private drop({ request, controller }: Running): void {
        this.running.delete(request.who);
        this.stats.dropped++;
        controller.abort();
        request.done(null);
    }

    private account({ usage }: Thought, started: number): void {
        const { stats } = this;
        this.lastAnswer = Date.now();
        stats.thoughts++;
        stats.milliseconds += this.lastAnswer - started;
        stats.input += usage.input;
        stats.cached += usage.cached;
        stats.output += usage.output;
        this.spend(usage.input + usage.output);
    }

    private giveUp(model: Model, message: string): void {
        if (!this.broken) {
            this.broken = true;
            printError(`[Bots] ${model.label} does not want to think: ${message}. Players will keep playing, but not talk. Check the language model settings and restart.`);
        }
    }

    private fail(model: Model, who: string, err: unknown): void {
        const message = err instanceof Error ? err.message : String(err);
        this.stats.failures++;
        if (err instanceof ModelError && err.fatal) {
            if (this.stats.thoughts === 0) {
                this.giveUp(model, message);
                return;
            }
            if (this.refused.size === 0) {
                printError(`[Bots] ${model.label} refused a thought of ${who}: ${message}`);
            }
            if (this.refused.add(who).size === 1) {
                // it may well be about what somebody said to them, and that is no reason for the others to stop thinking
                return;
            }
        }
        this.failures++;
        const seconds = Math.max(err instanceof ModelError ? err.retryAfter : 0, Math.min(300, 2 ** this.failures));
        this.pausedUntil = Date.now() + seconds * 1000;
        if (this.failures === 1 || this.failures % 10 === 0) {
            printError(`[Bots] ${model.label}: ${message}, trying again in ${seconds} seconds`);
        }
    }

    toString(): string {
        const { thoughts, failures, expired, dropped, input, cached, output, milliseconds } = this.stats;
        const average = (total: number) => Math.round(total / Math.max(1, thoughts));
        return `${thoughts} thoughts (${failures} failed, ${expired} too late, ${dropped} dropped for something better), ${average(milliseconds)} ms, ${average(input)} tokens in (${average(cached)} cached), ${average(output)} out on average`;
    }
}
