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

/**
 * Everything the model gets to see. Ordered from what never changes to what always changes, so that providers can
 * cache the beginning.
 */
export interface Prompt {
    /** How the world works. The same for every player. */
    system: string;
    /** Who this player is. The same for every thought of a player. */
    character: string;
    /** What is going on right now. */
    situation: string;
    tools: readonly ToolSpec[];
}

export interface Usage {
    /** Tokens read, including the cached ones. */
    input: number;
    /** Tokens that came out of a cache. */
    cached: number;
    output: number;
}

export interface Thought {
    calls: ToolCall[];
    usage: Usage;
}

/** A language model, wherever it may live. */
interface Model {
    readonly label: string;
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

/**
 * Finds tool calls that a model wrote down as text. Smaller models regularly do this instead of calling the tool:
 * `<tool_call>{"name": "say", "arguments": {...}}</tool_call>`, the bare json, or just `say hello there`.
 */
export function callsInText(answer: string, tools: readonly ToolSpec[]): ToolCall[] {
    const text = answer.slice(-LAST_WORDS);
    const calls: ToolCall[] = [];
    for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
        const end = closingBrace(text, start);
        if (end === -1) {
            continue;
        }
        try {
            const value = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
            const name = value.name ?? value.tool ?? value.function;
            const input = value.arguments ?? value.parameters ?? value.input;
            if (typeof name === 'string' && tools.some(tool => tool.name === name) && typeof input === 'object' && input !== null) {
                calls.push({ name, input: input as Record<string, unknown> });
                start = end;
            }
        } catch {
            // just a brace
        }
    }
    const spoken = calls.length === 0 ? text.match(/^\s*say\b[\s:("']*(.*[^\s"')])/im) : null;
    if (spoken) {
        calls.push({ name: 'say', input: { text: spoken[1] } });
    }
    return calls;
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
