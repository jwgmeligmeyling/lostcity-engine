import Anthropic from '@anthropic-ai/sdk';

import Model, { MAX_OUTPUT_TOKENS, messagesOf, ModelError, Prompt, readAnswer, Thought, ToolCall } from '#/bots/llm/Model.js';

export interface AnthropicOptions {
    baseUrl: string;
    model: string;
    /** Left empty, the sdk looks for credentials in the environment. Only for the default address, because that is what those are for. */
    apiKey: string;
    extra: Record<string, unknown>;
}

/** The Anthropic messages api. */
export default class AnthropicModel implements Model {
    private readonly client: Anthropic;

    constructor(private readonly options: AnthropicOptions) {
        this.client = new Anthropic({
            ...(options.baseUrl ? { baseURL: options.baseUrl, apiKey: options.apiKey || 'none' } : options.apiKey ? { apiKey: options.apiKey } : {}),
            // the think tank decides whether something is still worth asking
            maxRetries: 0
        });
    }

    get label(): string {
        return `${this.options.model} at Anthropic`;
    }

    async think(prompt: Prompt, signal: AbortSignal): Promise<Thought> {
        try {
            const message = await this.client.messages.create(
                {
                    model: this.options.model,
                    max_tokens: MAX_OUTPUT_TOKENS,
                    // tools and the rules of the world are the same for everybody
                    system: [{ type: 'text', text: prompt.system, cache_control: { type: 'ephemeral' } }],
                    // the next line of a conversation comes after everything that was said before
                    messages: messagesOf(prompt).map(({ role, content }, i, { length }) => ({
                        role,
                        content: i > 0 && i === length - 1 ? [{ type: 'text', text: content, cache_control: { type: 'ephemeral' } }] : content
                    })),
                    tools: prompt.tools.map(tool => ({ name: tool.name, description: tool.description, input_schema: { ...tool.parameters } })),
                    ...this.options.extra
                },
                { signal }
            );

            const { usage } = message;
            const cached = usage.cache_read_input_tokens ?? 0;
            const thought: Thought = { text: '', calls: [], usage: { input: usage.input_tokens + cached + (usage.cache_creation_input_tokens ?? 0), cached, output: usage.output_tokens } };
            if (message.stop_reason === 'tool_use' || message.stop_reason === 'end_turn') {
                const calls = message.content.filter(block => block.type === 'tool_use').map<ToolCall>(block => ({ name: block.name, input: block.input as Record<string, unknown> }));
                Object.assign(thought, readAnswer(message.content.map(block => (block.type === 'text' ? block.text : '')).join('\n'), calls, prompt.tools));
            }
            // anything else is an answer cut short or refused, which amounts to having nothing to say
            return thought;
        } catch (err) {
            throw this.explain(err, signal);
        }
    }

    async alternatives(signal: AbortSignal): Promise<string[]> {
        try {
            const models: string[] = [];
            for await (const model of this.client.models.list({}, { signal })) {
                models.push(model.id);
            }
            return models;
        } catch (err) {
            throw this.explain(err, signal);
        }
    }

    private explain(err: unknown, signal: AbortSignal): ModelError {
        if (signal.aborted) {
            return new ModelError('no answer in time');
        }
        if (err instanceof Anthropic.RateLimitError) {
            return new ModelError('429: too many requests', false, Number(err.headers?.get('retry-after')) || 0);
        }
        if (err instanceof Anthropic.APIConnectionError) {
            return new ModelError(`could not reach the api: ${err.message}`);
        }
        if (err instanceof Anthropic.APIError) {
            return new ModelError(err.message, err.status !== undefined && err.status >= 400 && err.status < 500);
        }
        // no credentials
        return new ModelError(err instanceof Error ? err.message : String(err), true);
    }
}
