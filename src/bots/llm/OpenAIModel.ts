import Model, { callsInText, MAX_OUTPUT_TOKENS, ModelError, Prompt, Thought, ToolCall } from '#/bots/llm/Model.js';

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
 * Anything that speaks the OpenAI chat completions protocol. That is most of the world: Ollama, LM Studio, llama.cpp
 * and vLLM at home, and OpenAI, OpenRouter, Gemini, Mistral, Groq and DeepSeek elsewhere.
 */
export default class OpenAIModel implements Model {
    /** Newer OpenAI models only accept the new name of this parameter, most others only know the old one. */
    private limitName: 'max_tokens' | 'max_completion_tokens' = 'max_tokens';

    constructor(private readonly options: OpenAIOptions) {}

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
            const fatal = [400, 401, 403, 404, 422].includes(response.status);
            throw new ModelError(`${response.status}: ${explain(await response.text())}`, fatal, Number(response.headers.get('retry-after')) || 0);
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
        const response = await this.send('/models', { signal });
        if (!response.ok) {
            throw new ModelError(`${response.status}: ${explain(await response.text())}`, true);
        }
        const { data } = (await response.json()) as { data?: { id?: string }[] };
        return (data ?? []).flatMap(model => model.id ?? []);
    }

    private post(prompt: Prompt, signal: AbortSignal): Promise<Response> {
        return this.send('/chat/completions', {
            method: 'POST',
            signal,
            body: JSON.stringify({
                model: this.options.model,
                [this.limitName]: MAX_OUTPUT_TOKENS,
                messages: [
                    { role: 'system', content: prompt.system },
                    { role: 'user', content: `${prompt.character}\n\n${prompt.situation}` }
                ],
                tools: prompt.tools.map(({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } })),
                ...this.options.extra
            })
        });
    }

    private async send(path: string, request: RequestInit): Promise<Response> {
        const { baseUrl, apiKey } = this.options;
        try {
            return await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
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

function explain(body: string): string {
    try {
        const { error } = JSON.parse(body) as Completion;
        return (typeof error === 'string' ? error : error?.message) ?? body.slice(0, 300);
    } catch {
        return body.slice(0, 300);
    }
}
