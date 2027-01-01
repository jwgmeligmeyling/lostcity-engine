import Model from '#/bots/llm/Model.js';
import OllamaModel from '#/bots/llm/OllamaModel.js';
import OpenAIModel from '#/bots/llm/OpenAIModel.js';
import Environment from '#/util/Environment.js';

type Settings = typeof Environment.bots.llm;

const OLLAMA = 'http://localhost:11434/v1';

/** The key to use with these settings. One in the environment goes before the one in the settings file. */
export const apiKeyFor = (settings: Settings): string => process.env.BOTS_LLM_API_KEY || settings.apiKey;

/**
 * How many thoughts the model gets at the same time. One on somebody's own computer usually works on them one by one. It
 * is no use to hand it more than that: whatever is waiting over there can no longer be overtaken by something urgent.
 */
export function seatsFor({ concurrency, provider, baseUrl }: Settings): number {
    if (concurrency > 0) {
        return concurrency;
    }
    const isNearby = /^https?:\/\/(localhost|127\.[\d.]+|192\.168\.[\d.]+|10\.[\d.]+|\[::1\]|host\.docker\.internal)(:|\/|$)/i.test(baseUrl || (provider === 'openai' ? OLLAMA : ''));
    return isNearby ? 1 : 4;
}

/** Connects to a language model, or returns null when there is none. */
export async function createModel(settings: Settings = Environment.bots.llm, apiKey: string = apiKeyFor(settings)): Promise<Model | null> {
    const { provider, baseUrl, model } = settings;
    const extra = settings.extra.trim() ? (JSON.parse(settings.extra) as Record<string, unknown>) : {};

    if (provider === 'none') {
        return null;
    }
    if (provider === 'anthropic') {
        // only loaded when it is used
        const { default: AnthropicModel } = await import('#/bots/llm/AnthropicModel.js');
        return new AnthropicModel({ baseUrl, model, apiKey, extra });
    }
    const options = { baseUrl: baseUrl || OLLAMA, model, apiKey, extra };
    return OllamaModel.isAt(options.baseUrl) ? new OllamaModel(options) : new OpenAIModel(options);
}
