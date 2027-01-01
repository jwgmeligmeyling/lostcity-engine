import Crowd from '#/bots/atlas/Crowd.js';
import type Bot from '#/bots/Bot.js';
import { Activity, Order, Session } from '#/bots/life/Activity.js';
import { activities } from '#/bots/life/activities/index.js';
import Faculty from '#/bots/nervous/Faculty.js';
import { asLongAs, Flow, rest, until } from '#/bots/nervous/Flow.js';
import { slipAway } from '#/bots/persona/departure.js';
import World from '#/engine/World.js';

interface Plan {
    activity: Activity;
    order: Order;
    /** Thought up by the bot, as opposed to something it does to pass the time. */
    chosen: boolean;
}

/** What it takes to go on with an activity after the server was down. */
export interface LifeContext {
    activity: string;
    order: Order;
}

/**
 * What the bot does with its day. The cortex decides what that is with {@link start}. When it has no opinion, takes too
 * long or there is no language model, the bot does what it feels like.
 */
export default class Life implements Faculty {
    private current: Plan | null = null;
    private next: Plan | null = null;
    private session: { until: number; done: boolean } | null = null;
    private readonly recent: string[] = [];

    /** Tick at which the current activity started. */
    since: number = 0;
    /** Only do this. Used by the lab. */
    forced: { activity: Activity; order: Order } | null = null;

    constructor(private readonly bot: Bot) {}

    /** What the bot is busy with. */
    get activity(): Activity | null {
        return this.current?.activity ?? null;
    }

    /** What the bot is busy with, to follow "you are". */
    get doing(): string {
        return this.current?.activity.describe(this.bot) ?? 'not doing anything in particular';
    }

    begin(): void {
        this.current = null;
        this.next = null;
        this.session = null;
    }

    reset(): void {
        this.begin();
    }

    snapshot(): LifeContext | null {
        const plan = this.next ?? this.current;
        return plan && { activity: plan.activity.name, order: plan.order };
    }

    /** Goes on with what we were doing when we were last here. Returns what that is, if it still exists. */
    resume({ activity, order }: LifeContext): Activity | null {
        const known = activities.find(({ name }) => name === activity) ?? null;
        if (known) {
            this.start(known, order);
        }
        return known;
    }

    /** Wraps up the current activity and starts this one. */
    start(activity: Activity, order: Order = {}): void {
        this.next = { activity, order, chosen: true };
        this.stop();
    }

    /** Wraps up whatever the bot is doing. */
    stop(): void {
        if (this.session) {
            this.session.done = true;
        }
    }

    /** Things this bot could do right now, most appealing first. */
    options(): { activity: Activity; weight: number }[] {
        const { bot } = this;
        const options: { activity: Activity; weight: number }[] = [];
        for (const activity of activities) {
            let weight = activity.appeal(bot);
            if (weight <= 0) {
                continue;
            }
            for (const key of [activity.name, ...activity.tags]) {
                weight *= bot.persona.tastes[key] ?? 1;
            }
            // variety is the spice of life
            const last = this.recent.lastIndexOf(activity.name);
            if (last !== -1) {
                weight *= last === this.recent.length - 1 ? 0.15 : 0.6;
            }
            options.push({ activity, weight });
        }
        return options.sort((a, b) => b.weight - a.weight);
    }

    /** The flow at the bottom of the mind. Never ends. */
    *live(): Flow<void> {
        const { bot } = this;
        yield* rest(bot.between(2, 8));

        while (true) {
            if (World.currentTick >= bot.bedtime) {
                yield* slipAway(bot);
                bot.player.requestLogout = true;
                yield* rest(20);
                continue;
            }

            if (!this.next && bot.cortex.inConversation) {
                // it would be rude to walk away now
                yield* until(() => this.next || !bot.cortex.inConversation, 150);
            }
            if (!this.next && !this.forced) {
                // stand around for a moment while making up our mind
                bot.cortex.wonder();
                yield* until(() => this.next || !bot.cortex.isWondering, 30);
            }
            const plan = this.next ?? this.whatever();
            this.next = null;
            if (!plan) {
                yield* rest(20);
                continue;
            }
            yield* this.spendTimeOn(plan);
        }
    }

    private *spendTimeOn(plan: Plan): Flow<void> {
        const { bot } = this;
        const { activity, order } = plan;
        this.current = plan;
        this.since = World.currentTick;
        this.recent.push(activity.name);
        if (this.recent.length > 4) {
            this.recent.shift();
        }

        const minutes = Math.max(activity.minutes ?? 0, 8 + 45 * bot.persona.patience * (0.4 + bot.random()));
        const state = { until: Math.min(World.currentTick + Math.round(minutes * 100), bot.bedtime), done: false };
        this.session = state;
        let outcome: string | null = null;
        const session: Session = {
            order,
            get until() {
                return state.until;
            },
            get going() {
                return !state.done && World.currentTick < state.until;
            },
            enough(summary) {
                state.done = true;
                outcome ??= summary ?? null;
            },
            fail(reason) {
                state.done = true;
                outcome = `${activity.name} did not work out: ${reason}`;
            }
        };

        bot.trace('activity', `${activity.name} ${JSON.stringify(order)}`);
        // finishing what you are doing is one thing, crossing half the world when it is time for bed another
        yield* asLongAs(() => World.currentTick < bot.bedtime + 500, activity.run(bot, session));
        Crowd.leave(bot.player.username);
        bot.trace('activity', `done with ${activity.name}: ${outcome ?? 'enough'}`);

        if (outcome !== null || !this.next) {
            bot.cortex.journal.add(outcome ?? `you are done with ${activity.name} for now`);
        }
        this.current = null;
        this.session = null;
        if (World.currentTick - this.since < 25) {
            // that did not work out, take a breath before trying something else
            yield* rest(bot.between(5, 15));
        }
    }

    /** Something to do for somebody who has no plan. */
    private whatever(): Plan | null {
        if (this.forced) {
            return { ...this.forced, chosen: false };
        }
        const options = this.options();
        let roll = this.bot.random() * options.reduce((total, option) => total + option.weight, 0);
        for (const { activity, weight } of options) {
            roll -= weight;
            if (roll <= 0) {
                return { activity, order: {}, chosen: false };
            }
        }
        return options.length > 0 ? { activity: options[0].activity, order: {}, chosen: false } : null;
    }
}
