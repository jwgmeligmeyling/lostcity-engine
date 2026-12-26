import Model, { callsInText, CONTEXT, MAX_OUTPUT_TOKENS, ModelError, Prompt, Thought, ToolCall } from '#/bots/llm/Model.js';

/** The parts of the chat completions protocol that we use. */
interface Completion {
    choices?: {
        message?: {
            content?: string | null;
            tool_calls?: { function?: { name?: string; arguments?: string | Record<string, unknown> } }[];
        };
        error?: Failure | null;
    }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } | null };
    error?: Failure | null;
}

type Failure = { message?: string } | string;

export interface OpenAIOptions {
    baseUrl: string;
    model: string;
    apiKey: string;
    extra: Record<string, unknown>;
}

/**
 * Anything that speaks the OpenAI chat completions protocol. That is most of the world: LM Studio, llama.cpp and vLLM
 * at home, and OpenAI, OpenRouter, Gemini, Mistral, Groq and DeepSeek elsewhere.
 */
export default class OpenAIModel implements Model {
    /** Newer OpenAI models only accept the new name of this parameter, most others only know the old one. */
    private limitName: 'max_tokens' | 'max_completion_tokens' = 'max_tokens';

    constructor(protected readonly options: OpenAIOptions) {}

    get label(): string {
        return `${this.options.model} at ${new URL(this.options.baseUrl).host}`;
    }

    async think(prompt: Prompt, signal: AbortSignal): Promise<Thought> {
        let response = await this.post(prompt, signal);
        if (response.status === 400 && this.limitName === 'max_tokens') {
            const text = await response.text();
            if (!text.includes('max_completion_tokens')) {
                throw new ModelError(`400: ${explain(text)}`, true);
            }
            this.limitName = 'max_completion_tokens';
            response = await this.post(prompt, signal);
        }
        if (!response.ok) {
            throw await refusal(response);
        }

        const completion = (await response.json()) as Completion;
        const choice = completion.choices?.[0];
        const error = completion.error ?? choice?.error;
        if (error || !choice) {
            // services that pass requests on to others report a problem of those like this
            throw new ModelError(explain(JSON.stringify({ ...completion, error })));
        }
        const { message } = choice;
        const calls: ToolCall[] = [];
        for (const call of message?.tool_calls ?? []) {
            const input = readArguments(call.function?.arguments);
            if (call.function?.name && input) {
                calls.push({ name: call.function.name, input });
            }
        }
        return {
            calls: calls.length > 0 ? calls : callsInText(message?.content ?? '', prompt.tools),
            usage: {
                input: completion.usage?.prompt_tokens ?? 0,
                cached: completion.usage?.prompt_tokens_details?.cached_tokens ?? 0,
                output: completion.usage?.completion_tokens ?? 0
            }
        };
    }

    async alternatives(signal: AbortSignal): Promise<string[]> {
        const response = await this.send(this.path('/models'), { signal });
        if (!response.ok) {
            throw await refusal(response);
        }
        const { data } = (await response.json()) as { data?: { id?: string }[] };
        return (data ?? []).flatMap(model => model.id ?? []);
    }

    private post(prompt: Prompt, signal: AbortSignal): Promise<Response> {
        return this.send(this.path('/chat/completions'), {
            method: 'POST',
            signal,
            body: JSON.stringify({
                ...this.question(prompt),
                [this.limitName]: MAX_OUTPUT_TOKENS,
                ...this.options.extra
            })
        });
    }

    protected question({ system, character, situation, tools }: Prompt): Record<string, unknown> {
        return {
            model: this.options.model,
            messages: [
                { role: 'system', content: system },
                { role: 'user', content: `${character}\n\n${situation}` }
            ],
            tools: tools.map(({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } }))
        };
    }

    private path(path: string): string {
        return this.options.baseUrl.replace(/\/+$/, '') + path;
    }

    protected async send(url: string, request: RequestInit): Promise<Response> {
        const { baseUrl, apiKey } = this.options;
        try {
            return await fetch(url, {
                ...request,
                headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) }
            });
        } catch (err) {
            if (request.signal?.aborted) {
                throw new ModelError('no answer in time');
            }
            const cause = (err as { cause?: { code?: string } }).cause?.code;
            throw new ModelError(`could not reach ${baseUrl}${cause ? ` (${cause})` : ''}`);
        }
    }
}

function readArguments(value: string | Record<string, unknown> | undefined): Record<string, unknown> | null {
    if (typeof value === 'object') {
        return value;
    }
    try {
        const parsed: unknown = JSON.parse(value || '{}');
        return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

export async function refusal(response: Response): Promise<ModelError> {
    // anything else may well be different the next time, like a limit
    const fatal = [400, 401, 403, 404, 422].includes(response.status);
    return new ModelError(`${response.status}: ${explain(await response.text())}`, fatal, Number(response.headers.get('retry-after')) || 0);
}

function explain(body: string): string {
    let message = body.slice(0, 300);
    try {
        const { error } = JSON.parse(body) as Completion;
        message = (typeof error === 'string' ? error : error?.message) ?? message;
    } catch {
        // then it is not json
    }
    const isTooLong = /context (size|length|window)/i.test(message);
    return isTooLong ? `${message} (set the context length of the model to ${CONTEXT} or more in the program that runs it)` : message;
}
