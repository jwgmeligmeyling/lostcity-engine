import { SYSTEM } from '#/bots/cortex/prompt.js';
import { apiKeyFor, createModel } from '#/bots/llm/createModel.js';
import type { Prompt, Turn } from '#/bots/llm/Model.js';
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

/** Somebody like everybody else, with one of the tools that players have. */
const PLAYER: Omit<Prompt, 'talk'> = {
    system: SYSTEM,
    character: 'Your name is Mithblade. You are a fighter who likes to help new players. You use few words.',
    situation: [
        '# You',
        'You are at the goblins east of Lumbridge bridge, fighting goblins.',
        'Combat level 53, 45 of 45 hitpoints. Wearing: adamant scimitar, mithril chainbody. Carrying: 5 lobster.',
        '',
        '# Around you',
        '- Bob, combat level 3, 2 steps away, wearing nothing.',
        'Characters of the game itself: 4x goblin (level 2, no danger to you at all, but a fair fight for Bob).',
        '',
        'From here on you read what Bob types, and you write what you type back.'
    ].join('\n'),
    partner: 'Bob',
    tools: [{ name: 'follow', description: 'Walk along with a player.', parameters: { type: 'object', properties: { player: { type: 'string', description: 'Their name.' } }, required: ['player'] } }]
};

/** What it takes to feel like a conversation, in seconds per answer. */
const VERDICTS: [limit: number, verdict: string][] = [
    [3, 'That is fast enough for a real conversation.'],
    [10, 'That is a bit slow, so players take a moment to answer.'],
    [Infinity, 'That is too slow for a real conversation. Use a smaller model, a graphics card or an online service.']
];

/** Has a short conversation with the model, the way players do, to see if it works and how long people have to wait for an answer. When there is a world running, `hold` keeps its players away from the model for a while. */
export async function testLanguageModel(llm: Settings, hold: (milliseconds: number) => void = () => {}): Promise<{ ok: boolean; message: string }> {
    try {
        const model = await connect(llm);
        if (!model || !llm.model) {
            return { ok: false, message: 'Enter the name of a model first.' };
        }
        // the players may be using the same one, and a test in between their thoughts says nothing about a conversation
        hold(120_000);
        const signal = AbortSignal.timeout(120_000);
        const talk: Turn[] = [];
        let seconds = 0;
        for (const text of ['Hey mithblade how are u', 'Are those goblins dangerous?']) {
            talk.push({ mine: false, text });
            const started = Date.now();
            const { text: written, calls } = await model.think({ ...PLAYER, talk }, signal);
            // the first time it has to be loaded and to read everything, which says nothing about the rest
            seconds = (Date.now() - started) / 1000;
            const said = calls.find(({ name }) => name === 'say')?.input.text;
            const answer = (written || (typeof said === 'string' ? said : '')).trim().slice(0, 200);
            if (!answer) {
                return { ok: false, message: `It works, but it had nothing to say to "${text}". Choose another model.` };
            }
            talk.push({ mine: true, text: answer });
        }
        const chat = talk.map(({ mine, text }) => `${mine ? 'Player' : 'You'}: ${text}`).join(' / ');
        return { ok: true, message: `It works, and the last answer took ${seconds.toFixed(1)} seconds. ${VERDICTS.find(([limit]) => seconds <= limit)![1]} ${chat}` };
    } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
    } finally {
        hold(0);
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
