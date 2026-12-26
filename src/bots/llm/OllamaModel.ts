import { CONTEXT, MAX_OUTPUT_TOKENS, ModelError, Prompt, readAnswer, Thought, ToolCall } from '#/bots/llm/Model.js';
import OpenAIModel, { OpenAIOptions, refusal } from '#/bots/llm/OpenAIModel.js';

/** The parts of the answer that we use. */
interface Answer {
    message?: {
        content?: string;
        tool_calls?: { function?: { name?: string; arguments?: Record<string, unknown> } }[];
    };
    prompt_eval_count?: number;
    prompt_eval_cached_count?: number;
    eval_count?: number;
    error?: string;
}

/** Its own names for the settings that people know from the protocol of OpenAI. What it does not know it ignores without a word. */
const OPTIONS: Record<string, string> = {
    max_tokens: 'num_predict',
    max_completion_tokens: 'num_predict',
    temperature: 'temperature',
    top_p: 'top_p',
    seed: 'seed',
    stop: 'stop',
    presence_penalty: 'presence_penalty',
    frequency_penalty: 'frequency_penalty'
};

/**
 * Ollama, in its own protocol. It speaks that of OpenAI as well, but there is no way to say how much a model should be
 * able to read at once in that one. Most computers get 4096 tokens then, which is not enough for everything somebody
 * remembers: depending on the version it is refused, or loses its beginning without a word.
 */
export default class OllamaModel extends OpenAIModel {
    static isAt(baseUrl: string): boolean {
        return URL.parse(baseUrl)?.port === '11434';
    }

    override readonly readsAhead: boolean = true;

    /** What is added to every request. */
    private readonly settings: Record<string, unknown> & { options: Record<string, unknown> };

    constructor(options: OpenAIOptions) {
        // people fill in the address with and without the last part
        super({ ...options, baseUrl: new URL('/v1', options.baseUrl).href });
        const { options: own, reasoning_effort: effort, ...rest } = options.extra;
        const isOption = ([name]: [string, unknown]) => name in OPTIONS;
        const known = Object.entries(rest)
            .filter(isOption)
            .map(([name, value]) => [OPTIONS[name], value]);
        this.settings = {
            // loading it again takes longer than most conversations can wait
            keep_alive: '1h',
            ...(effort !== undefined && { think: effort === 'none' ? false : effort }),
            ...Object.fromEntries(Object.entries(rest).filter(entry => !isOption(entry))),
            options: { num_ctx: CONTEXT, num_predict: MAX_OUTPUT_TOKENS, ...Object.fromEntries(known), ...(own as Record<string, unknown>) }
        };
    }

    override async think(prompt: Prompt, signal: AbortSignal): Promise<Thought> {
        const { settings } = this;
        const extra = prompt.isRehearsal ? { ...settings, options: { ...settings.options, num_predict: 1 } } : settings;
        const response = await this.send(new URL('/api/chat', this.options.baseUrl).href, {
            method: 'POST',
            signal,
            body: JSON.stringify({ ...this.question(prompt), stream: false, ...extra })
        });
        if (!response.ok) {
            throw await refusal(response);
        }
        const { message, error, ...usage } = (await response.json()) as Answer;
        if (error || !message) {
            throw new ModelError(error ?? 'an answer without a message');
        }
        const calls = (message.tool_calls ?? []).flatMap<ToolCall>(({ function: call }) => (call?.name ? { name: call.name, input: call.arguments ?? {} } : []));
        return {
            ...readAnswer(message.content ?? '', calls, prompt.tools),
            usage: { input: usage.prompt_eval_count ?? 0, cached: usage.prompt_eval_cached_count ?? 0, output: usage.eval_count ?? 0 }
        };
    }
}
