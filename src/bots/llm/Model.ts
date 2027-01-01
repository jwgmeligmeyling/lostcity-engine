/** A json schema for the parameters of a tool. Kept to the subset that every provider understands. */
export interface ToolParameters {
    type: 'object';
    properties: Record<string, { type: 'string' | 'integer' | 'boolean'; description: string; enum?: string[] }>;
    required: string[];
}

/** Something the model can decide to do. */
export interface ToolSpec {
    name: string;
    description: string;
    parameters: ToolParameters;
}

export interface ToolCall {
    name: string;
    input: Record<string, unknown>;
}

/** Something that was said in a conversation, or that happened in the meantime. */
export interface Turn {
    /** Whether we said it ourselves. */
    mine: boolean;
    text: string;
}

/**
 * Everything the model gets to see. Ordered from what never changes to what always changes, so that providers can
 * cache the beginning.
 */
export interface Prompt {
    /** How the world works. The same for every player. */
    system: string;
    /** Who this player is. The same for every thought of a player. */
    character: string;
    /** What is going on right now. In a conversation this stays the same for as long as possible: what changes is a part of the talk. */
    situation: string;
    /** What was said and what happened since, oldest first. The model responds to the last one. */
    talk?: readonly Turn[];
    /** Name of the player who we are talking with. */
    partner?: string;
    tools: readonly ToolSpec[];
    /** Only read it, so that it does not take any time when the question comes. There is no need for an answer. */
    isRehearsal?: boolean;
}

export interface Usage {
    /** Tokens read, including the cached ones. */
    input: number;
    /** Tokens that came out of a cache. */
    cached: number;
    output: number;
}

export interface Thought {
    /** What it wrote besides the tools it called. For a player that is what they say. */
    text?: string;
    calls: ToolCall[];
    usage: Usage;
}

/** A language model, wherever it may live. */
interface Model {
    readonly label: string;
    /** Whether it keeps what it read last at hand and nobody pays for that, so that it can read ahead. */
    readonly readsAhead?: boolean;
    think(prompt: Prompt, signal: AbortSignal): Promise<Thought>;
    /** Names of the models that the same provider has to offer. */
    alternatives?(signal: AbortSignal): Promise<string[]>;
}

export default Model;

/** The model could not be reached or refused to work. */
export class ModelError extends Error {
    constructor(
        message: string,
        /** Asking the same thing again will not help. */
        readonly fatal: boolean = false,
        /** Seconds the provider asked us to wait. */
        readonly retryAfter: number = 0
    ) {
        super(message);
        this.name = 'ModelError';
    }
}

/** Longest answer we need: a few decisions and a line or two of chat, plus room for models that reason first. */
export const MAX_OUTPUT_TOKENS = 2048;

/** Tokens a model has to be able to handle at once: everything we tell it and its answer. */
export const CONTEXT = 8192;

/** Characters at the end of an answer in which we look for tool calls. Whatever comes before that is a model that thinks out loud or got stuck. */
const LAST_WORDS = 4000;

interface Message {
    role: 'user' | 'assistant';
    content: string;
}

/** A conversation the way every chat protocol wants it: the user begins, and after that they take turns. */
export function messagesOf({ character, situation, talk = [] }: Prompt): Message[] {
    const messages: Message[] = [{ role: 'user', content: `${character}\n\n${situation}` }];
    if (talk.length > 0 && !talk[0].mine) {
        // without this the first line would be a part of the description, and small models respond to all of that
        messages.push({ role: 'assistant', content: 'ok' });
    }
    for (const { mine, text } of talk) {
        const role = mine ? 'assistant' : 'user';
        const last = messages[messages.length - 1];
        // the description is not a part of what they say
        if (last.role === role && messages.length > 1) {
            last.content += `\n${text}`;
        } else {
            messages.push({ role, content: text });
        }
    }
    return messages;
}

/** What models put around the part in which they think out loud. */
const THOUGHTS = 'think|thinking|thought|thoughts|reasoning|reflection|analysis';
const END_OF_THOUGHTS = new RegExp(`^[^]*</(?:${THOUGHTS})>`, 'i');
const UNFINISHED_THOUGHTS = new RegExp(`<(?:${THOUGHTS})>[^]*$`, 'i');

/** Takes an answer apart. Some models think out loud first, and small ones regularly write down the tools they want to use. */
export function readAnswer(answer: string, called: ToolCall[], tools: readonly ToolSpec[]): { text: string; calls: ToolCall[] } {
    const text = answer.replace(END_OF_THOUGHTS, '').replace(UNFINISHED_THOUGHTS, '').trim();
    if (called.length > 0) {
        return { text, calls: called };
    }
    // what they only considered is not what they decided
    const calls = callsInText(text, tools);
    // whatever stands around a tool that was written down is an explanation, and not something to say
    return { text: calls.length > 0 ? '' : text, calls };
}

/**
 * Finds tool calls that a model wrote down as text. Smaller models regularly do this instead of calling the tool:
 * `<tool_call>{"name": "say", "arguments": {...}}</tool_call>`, the bare json, `<function=say>{...}</function>`,
 * `say(text="hello there")` or just `say hello there`.
 */
export function callsInText(answer: string, tools: readonly ToolSpec[]): ToolCall[] {
    const text = answer.slice(-LAST_WORDS);
    const calls: ToolCall[] = [];
    const add = (name: unknown, input: unknown): boolean => {
        const values = typeof input === 'string' ? parse(input) : input;
        // also when it does not exist: that is not something to say either
        const isCall = typeof name === 'string' && /^\w+$/.test(name) && typeof values === 'object' && values !== null;
        if (isCall) {
            calls.push({ name, input: values as Record<string, unknown> });
        }
        return isCall;
    };
    for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
        const end = closingBrace(text, start);
        if (end === -1) {
            continue;
        }
        const value = parse(text.slice(start, end + 1));
        if (value && (add(value.name ?? value.tool ?? value.function, value.arguments ?? value.parameters ?? value.input) || add(text.slice(0, start).match(/<function=(\w+)>\s*$/)?.[1], value))) {
            start = end;
        }
    }
    if (calls.length === 0) {
        for (const [, name, input] of text.matchAll(/^\W*(\w+)\(((?:\s*\w+\s*=\s*(?:"[^"\n]*"|'[^'\n]*'|[\w.]+)\s*,?)*)\)/gm)) {
            if (name === 'say' || tools.some(tool => tool.name === name)) {
                add(name, Object.fromEntries([...input.matchAll(/(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([\w.]+))/g)].map(([, key, ...values]) => [key, values.find(value => value !== undefined)])));
            }
        }
    }
    const spoken = calls.length === 0 ? text.match(/^\s*say\b[\s:("']*(.*[^\s"')])/im) : null;
    if (spoken) {
        calls.push({ name: 'say', input: { text: spoken[1] } });
    }
    return calls;
}

function parse(json: string): Record<string, unknown> | null {
    try {
        return JSON.parse(json) as Record<string, unknown>;
    } catch {
        // just a brace
        return null;
    }
}

function closingBrace(text: string, start: number): number {
    let depth = 0;
    let quoted = false;
    for (let i = start; i < text.length; i++) {
        const char = text[i];
        if (quoted) {
            if (char === '\\') {
                i++;
            } else if (char === '"') {
                quoted = false;
            }
        } else if (char === '"') {
            quoted = true;
        } else if (char === '{') {
            depth++;
        } else if (char === '}' && --depth === 0) {
            return i;
        }
    }
    return -1;
}
