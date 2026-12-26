import type Bot from '#/bots/Bot.js';
import { ToolSpec } from '#/bots/llm/Model.js';

/** How using a tool went. */
export interface Outcome {
    ok: boolean;
    /** What the bot remembers of it, written to the bot: "you went to Varrock", "you can not see anybody called Bob". Empty when there is nothing to tell. */
    text: string;
    /** The bot needs to know this before it can carry on, so let it think again right away. */
    more?: boolean;
    /** Only about what it wanted to say, which never happened. Good to know for the next attempt and nothing to remember. */
    unsaid?: boolean;
    /** What to say about it, one of these, in place of what we meant to say before we knew how it would turn out. */
    words?: readonly string[];
}

export const did = (text: string = ''): Outcome => ({ ok: true, text });
/** It is not possible. Written to the bot, with the reason, so that it can try something else. */
export const didNot = (text: string): Outcome => ({ ok: false, text, more: true });
/** A line that should not be said, with the reason. */
export const unsaid = (text: string): Outcome => ({ ok: false, text, more: true, unsaid: true });
/** Something that somebody else has to know at once. */
export const didSaying = (text: string, words: readonly string[]): Outcome => ({ ok: true, text, words });
export const learned = (text: string): Outcome => ({ ok: true, text, more: true });

/**
 * The arguments of a tool call. They come from a language model, so anything can be missing, misspelled or of the wrong
 * type.
 */
export class Input {
    /** More than anybody needs to name something or to say a line. Small models can get stuck and repeat a word for pages. */
    private static readonly LONGEST: number = 200;

    constructor(private readonly values: Record<string, unknown>) {}

    /** A piece of text, or an empty string. */
    text(name: string): string {
        const value = this.values[name];
        return typeof value === 'string' ? value.trim().slice(0, Input.LONGEST) : typeof value === 'number' ? String(value) : '';
    }

    /** A whole number, or null. */
    number(name: string): number | null {
        const value = this.values[name];
        const parsed = typeof value === 'number' ? value : typeof value === 'string' ? parseInt(value.replace(/[, ]/g, '')) : NaN;
        return Number.isFinite(parsed) ? Math.floor(parsed) : null;
    }
}

/** Something the language model can do. Runs within a tick, whatever takes longer goes to {@link Mind.interrupt} or {@link Life.start}. */
export interface Tool extends ToolSpec {
    /** Left out of what we tell the model, because there is a simpler way to do the same. It still works for models that think of it themselves. */
    hidden?: boolean;
    run(bot: Bot, input: Input): Outcome;
}

export const text = (description: string, values?: string[]) => ({ type: 'string' as const, description, ...(values ? { enum: values } : {}) });
export const integer = (description: string) => ({ type: 'integer' as const, description });
/** What every tool has: people type while they do things. */
export const SAY = { say: text('What you type while you do it.') };
/** Whoever we are talking with, unless it says something else. */
export const PLAYER = { player: text('Only if you mean somebody else.') };
export const parameters = (properties: Tool['parameters']['properties'], ...required: string[]): Tool['parameters'] => ({ type: 'object', properties, required });
