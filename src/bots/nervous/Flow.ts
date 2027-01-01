/**
 * Flows are the coroutines a bot's behaviour is written in.
 *
 * A flow is a generator that yields a {@link Pause} whenever it wants to wait for the world. It is resumed at most
 * once per game tick, so a flow can be written as if it were a script ("click the tree, wait for logs, repeat") while
 * the bot's mind stays free to suspend it at any `yield`, do something more important, and pick it up again.
 *
 * Whenever something else has used the body in the meantime, the pending wait resolves to `'disturbed'`. A flow should
 * treat that as "look around again before you continue": you may be standing somewhere else, holding other items.
 */
export type Wake = 'ready' | 'timeout' | 'disturbed';

export interface Pause {
    /** Wake up as soon as this holds. Checked once per tick. */
    until?: () => unknown;
    /** Wake up after this many ticks no matter what. */
    ticks: number;
}

export type Flow<T = void> = Generator<Pause, T, Wake>;

/** Do nothing for a number of ticks. */
export function* rest(ticks: number = 1): Flow<Wake> {
    return yield { ticks: Math.max(1, Math.round(ticks)) };
}

/** Wait for something to become true, for at most `timeout` ticks. */
export function* until(condition: () => unknown, timeout: number): Flow<Wake> {
    return yield { until: condition, ticks: Math.max(1, Math.round(timeout)) };
}

/** Runs a flow for as long as something holds, which is checked every tick. Returns null when it was cut short. */
export function* asLongAs<T>(condition: () => unknown, flow: Flow<T>): Flow<T | null> {
    try {
        let step = flow.next('ready');
        while (!step.done) {
            const pause = step.value;
            let over = false;
            const wake = yield { ticks: pause.ticks, until: () => (over = !condition()) || pause.until?.() };
            if (over) {
                return null;
            }
            // an ordinary rest does not time out
            step = flow.next(wake === 'timeout' && !pause.until ? 'ready' : wake);
        }
        return step.value;
    } finally {
        flow.return(undefined as T);
    }
}

/** A running flow together with the bookkeeping needed to suspend and resume it. */
export class Thread {
    /** Something else used the body since this thread last ran. */
    disturbed: boolean = false;
    /** While set, the thread can only be interrupted by something at least this important. */
    shield: number = 0;
    /** Tick at which the thread was put on hold, or -1 while it is in control. */
    suspendedAt: number = -1;

    private pause: Pause | null = null;
    private dueAt: number = 0;

    constructor(
        readonly name: string,
        readonly priority: number,
        readonly bornAt: number,
        private readonly flow: Flow<unknown>
    ) {}

    get rank(): number {
        return Math.max(this.priority, this.shield);
    }

    /** Runs the thread for one tick. Returns true once it has finished. */
    step(now: number): boolean {
        let wake: Wake = 'ready';

        if (this.pause) {
            if (this.disturbed) {
                wake = 'disturbed';
            } else if (this.pause.until?.()) {
                wake = 'ready';
            } else if (now >= this.dueAt) {
                wake = this.pause.until ? 'timeout' : 'ready';
            } else {
                return false;
            }
        }

        this.disturbed = false;

        const result = this.flow.next(wake);
        if (result.done) {
            return true;
        }

        this.pause = result.value;
        this.dueAt = now + result.value.ticks;
        return false;
    }

    /** Abandons the thread, running its `finally` blocks. */
    abort(): void {
        this.flow.return(undefined);
    }
}
