import type Bot from '#/bots/Bot.js';
import { Stimulus } from '#/bots/nervous/Stimulus.js';
import Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

interface Impression {
    stimulus: Stimulus;
    /** Tick at which it sinks in. */
    at: number;
}

/**
 * The gate between the senses and the mind.
 *
 * Nobody reads every line that scrolls by. How likely something is to get through depends on how relevant it is to us
 * and on how absorbed we are in what we are doing, and when it does get through it takes a moment to sink in. A bot
 * that has been chopping yews for twenty minutes will miss half of the small talk around it and take a few seconds to
 * respond to its own name; one that is standing around at the bank will not.
 */
export default class Attention {
    /** 0 = looking around, 1 = completely absorbed. */
    absorption: number = 0.2;
    /** Until this tick the bot is away from its keyboard: the character keeps going, nobody is watching the chat. */
    awayUntil: number = -1;

    private impressions: Impression[] = [];

    constructor(private readonly bot: Bot) {}

    get isAway(): boolean {
        return World.currentTick < this.awayUntil;
    }

    /** Lets the mind drift back into the flow, called once per tick. */
    settle(): void {
        const target = this.bot.persona.focus;
        this.absorption += (target - this.absorption) * 0.004;
    }

    /** Something snapped us out of it. */
    awaken(amount: number = 0.5): void {
        this.absorption *= 1 - amount;
    }

    /** Offers a stimulus. It will come out of {@link due} later, or never. */
    offer(stimulus: Stimulus): void {
        const now = World.currentTick;
        const relevance = this.relevance(stimulus);
        if (relevance <= 0) {
            return;
        }

        const chance = Math.min(1, relevance + (1 - this.absorption) * 0.5);
        if (this.bot.random() >= chance) {
            return;
        }

        let delay = 0;
        if (needsReading(stimulus)) {
            // reading takes a moment, more so when it is not aimed at us or we were not paying attention
            delay = 1 + Math.floor(this.bot.random() * (1 + 3 * this.absorption + 2 * (1 - relevance)));
            if (this.isAway) {
                delay += this.awayUntil - now;
            }
        }
        this.impressions.push({ stimulus, at: now + delay });

        if (relevance > 0.6) {
            this.awaken(0.6);
        }
    }

    /** Everything that sinks in this tick. */
    due(): Stimulus[] {
        if (this.impressions.length === 0) {
            return [];
        }
        const now = World.currentTick;
        const ready = this.impressions.filter(impression => impression.at <= now);
        this.impressions = this.impressions.filter(impression => impression.at > now);
        return ready.map(impression => impression.stimulus);
    }

    clear(): void {
        this.impressions = [];
        this.awayUntil = -1;
    }

    /** How much something concerns us, from 0 (background noise) to 1 (impossible to miss). */
    private relevance(stimulus: Stimulus): number {
        const { cortex, party, memory } = this.bot;
        switch (stimulus.kind) {
            case 'chat': {
                const { from, text, distance } = stimulus;
                // also when it turns out to be for somebody else, or we would think that the next line is for us
                if (cortex.isTalkingWith(from) || cortex.concernsMe(from, text)) {
                    return 1;
                }
                return party.isMember(from) ? 0.95 : memory.isFriend(from.displayName) ? 0.6 : 0.35 * (1 - distance / 20);
            }
            case 'whisper':
            case 'request':
            case 'hurt':
            case 'death':
            case 'message':
            case 'level':
                return 1;
            case 'attention':
                return stimulus.from instanceof Player ? 0.7 : 0.9;
            case 'sight':
                return stimulus.what === 'level' ? 0.6 : 0.4;
            case 'loot':
                return 0.8;
            case 'npc':
                return 0.7;
            case 'friend':
                return 0.6;
            case 'arrival':
                return 0.5;
            case 'xp':
            case 'departure':
                return 1;
        }
    }
}

function needsReading(stimulus: Stimulus): boolean {
    switch (stimulus.kind) {
        case 'chat':
        case 'whisper':
        case 'request':
        case 'sight':
        case 'friend':
        case 'loot':
        case 'attention':
            return true;
        default:
            return false;
    }
}
