import { apiKeyFor, createModel } from '#/bots/llm/createModel.js';
import Environment from '#/util/Environment.js';
import { loadWorldConfig, type WorldConfig } from '#/util/WorldConfig.js';

type Settings = WorldConfig['bots']['llm'];

/** Stands in for an api key that is stored, so that the page can show that there is one without knowing it. */
const HIDDEN = '********';

const sameService = (a: Settings, b: Settings) => a.provider === b.provider && a.baseUrl === b.baseUrl;

/** The setup page is not protected by a password, so the key never leaves the server. */
export function hideApiKey(config: WorldConfig): WorldConfig {
    return { ...config, bots: { ...config.bots, llm: { ...config.bots.llm, apiKey: config.bots.llm.apiKey ? HIDDEN : '' } } };
}

/** Puts the stored key back, but only to use it with the service that it was entered for. */
export function restoreApiKey(config: WorldConfig): WorldConfig {
    const { llm } = config.bots;
    if (llm.apiKey === HIDDEN) {
        const stored = loadWorldConfig().bots.llm;
        llm.apiKey = sameService(stored, llm) ? stored.apiKey : '';
    }
    return config;
}

/** A key in the environment is for the service that we were started with. Whatever has been saved since then may come from anybody who can open the page. */
function connect(llm: Settings) {
    const initial = Environment.bots.llm;
    return createModel(llm, llm.apiKey || (sameService(initial, llm) ? apiKeyFor(initial) : ''));
}

/** Has a word with the model, to see if it works and knows how to use tools. */
export async function testLanguageModel(llm: Settings): Promise<{ ok: boolean; message: string }> {
    try {
        const model = await connect(llm);
        if (!model || !llm.model) {
            return { ok: false, message: 'Enter the name of a model first.' };
        }
        const started = Date.now();
        const { calls } = await model.think(
            {
                system: 'You are a player in RuneScape in 2005. You can only act by calling tools.',
                character: 'Your name is Zezima.',
                situation: 'Another player says to you: "hey wats ur favourite skill?" Answer with the say tool, in a few words.',
                tools: [{ name: 'say', description: 'Say something to the players around you.', parameters: { type: 'object', properties: { text: { type: 'string', description: 'What you say.' } }, required: ['text'] } }]
            },
            AbortSignal.timeout(90_000)
        );
        const seconds = ((Date.now() - started) / 1000).toFixed(1);
        const line = calls.find(call => call.name === 'say')?.input.text;
        return typeof line === 'string' && line
            ? { ok: true, message: `It works. After ${seconds} seconds it said: ${line.slice(0, 200)}` }
            : { ok: false, message: 'It answered, but without using the tool it was given. Choose a model that supports tool calling.' };
    } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
}

export async function listLanguageModels(llm: Settings): Promise<{ models: string[]; message?: string }> {
    try {
        const model = await connect({ ...llm, extra: '' });
        return { models: ((await model?.alternatives?.(AbortSignal.timeout(15_000))) ?? []).sort() };
    } catch (err) {
        return { models: [], message: err instanceof Error ? err.message : String(err) };
    }
}
