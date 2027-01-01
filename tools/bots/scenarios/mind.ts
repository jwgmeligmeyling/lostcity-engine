import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { createModel, seatsFor } from '#/bots/llm/createModel.js';
import Model, { callsInText, ModelError, Prompt, Thought } from '#/bots/llm/Model.js';
import OllamaModel from '#/bots/llm/OllamaModel.js';
import OpenAIModel from '#/bots/llm/OpenAIModel.js';
import ThinkTank from '#/bots/llm/ThinkTank.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { Input } from '#/bots/cortex/Tool.js';
import { objId } from '#/bots/ids.js';
import { listLanguageModels } from '#/server/setup/LanguageModel.js';
import Environment from '#/util/Environment.js';
import { Bot, Scenario } from '#tools/bots/harness.js';

const PROMPT: Prompt = {
    system: '',
    character: '',
    situation: '',
    tools: [{ name: 'say', description: '', parameters: { type: 'object', properties: { text: { type: 'string', description: '' } }, required: ['text'] } }]
};
const LIMITS = { callsPerMinute: 1e6, concurrency: 100, dailyTokens: 0 };
const THOUGHT: Thought = { calls: [], usage: { input: 1000, cached: 0, output: 10 } };

const model = (think: Model['think']): Model => ({ label: 'a test', think });

/** Has somebody think, and returns whether anything came of it. Undefined when it is not their turn. */
async function wonder(tank: ThinkTank, who: string, prompt: () => Prompt = () => ({ ...PROMPT, character: who })): Promise<boolean | undefined> {
    let answer: boolean | undefined;
    tank.ask({ who, urgency: 100, expires: Infinity, prompt, done: thought => (answer = thought !== null) });
    tank.tick();
    await new Promise(setImmediate);
    return answer;
}

/** Turns the clock forward. */
async function later(milliseconds: number, run: () => Promise<void>): Promise<void> {
    const { now } = Date;
    Date.now = () => now() + milliseconds;
    try {
        await run();
    } finally {
        Date.now = now;
    }
}

interface Received {
    headers: http.IncomingHttpHeaders;
    url: string;
    body: string;
}

/** A service that keeps what is sent to it and always gives the same answer. */
async function service(answer: unknown, use: (url: string, received: Received[]) => Promise<void>): Promise<void> {
    const received: Received[] = [];
    const server = http.createServer((request, response) => {
        const { headers, url = '' } = request;
        const parts: string[] = [];
        request.setEncoding('utf8').on('data', part => parts.push(part));
        request.on('end', () => {
            received.push({ headers, url, body: parts.join('') });
            response.setHeader('content-type', 'application/json');
            response.end(JSON.stringify(answer));
        });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, received);
    } finally {
        server.closeAllConnections();
        server.close();
    }
}

async function withEnvironment(values: Record<string, string>, run: () => Promise<void>): Promise<void> {
    const before = Object.keys(values).map(name => [name, process.env[name]] as const);
    Object.assign(process.env, values);
    try {
        await run();
    } finally {
        for (const [name, value] of before) {
            if (value === undefined) {
                delete process.env[name];
            } else {
                process.env[name] = value;
            }
        }
    }
}

const scenarios: Scenario[] = [
    {
        name: 'mind: pages of nonsense do not hold up the world',
        run: async () => {
            const took = (what: string, run: () => unknown) => {
                const started = performance.now();
                run();
                const time = performance.now() - started;
                assert(time < 500, `${what} took ${Math.round(time)} ms`);
            };
            for (const nonsense of ['a ', 'lobsterish swordfishy ', 'how do i get from lumbridge to the fishing guild and what level do i need for it ']) {
                const text = new Input({ subject: nonsense.repeat(500) }).text('subject');
                took(nonsense, () => [Lexicon.findItem(text), Lexicon.findMonster(text), Lexicon.findPlace(text), Lexicon.readGoods(text)]);
            }
            for (const nonsense of ['{', 'say")', '\n', '{"a":']) {
                took(nonsense, () => callsInText(nonsense.repeat(30_000), PROMPT.tools));
            }

            const thoughts = '{ hmm '.repeat(5000);
            assert.deepEqual(callsInText(`${thoughts}<tool_call>{"name": "say", "arguments": {"text": "hi :)"}}</tool_call>`, PROMPT.tools), [{ name: 'say', input: { text: 'hi :)' } }]);
            assert.deepEqual(callsInText('ok\nsay: "hello there"  \n', PROMPT.tools), [{ name: 'say', input: { text: 'hello there' } }]);
            for (const [written, item] of [
                ['swordfsh', 'swordfish'],
                ['sword fish', 'swordfish'],
                ['adamnat platebody', 'adamant_platebody'],
                ['bigbones', 'big_bones']
            ]) {
                assert.equal(Lexicon.findItem(written)?.value, objId(item), written);
            }
            assert(Lexicon.findMonster('gaint spider'), 'gaint spider');
        }
    },
    {
        name: 'mind: a thought that is refused does not stop the others, and nobody gives up for good',
        run: async () => {
            const poisoned = new Set<string>();
            const tank = new ThinkTank(
                model(async ({ character }) => {
                    if (poisoned.has(character)) {
                        throw new ModelError('400: that is not nice', true);
                    }
                    return THOUGHT;
                }),
                LIMITS
            );
            assert.equal(await wonder(tank, 'axe'), true);

            poisoned.add('axe');
            for (let i = 0; i < 10; i++) {
                assert.equal(await wonder(tank, 'axe'), false);
                assert.equal(await wonder(tank, 'will'), true, 'somebody else has to wait');
            }

            // out of credit, which looks the same from here
            poisoned.add('will');
            await wonder(tank, 'will');
            assert.equal(await wonder(tank, 'will'), false);
            assert.equal(await wonder(tank, 'axe'), false);
            assert.equal(await wonder(tank, 'axe'), undefined, 'keeps trying without a pause');
            for (let hour = 1; hour <= 10; hour++) {
                await later(hour * 3600_000, async () => void (await wonder(tank, 'axe')));
            }
            assert(tank.isAvailable, 'gave up');
            poisoned.clear();
            await later(11 * 3600_000, async () => assert.equal(await wonder(tank, 'axe'), true));
        }
    },
    {
        name: 'mind: a model that never worked is not asked again',
        run: async () => {
            const tank = new ThinkTank(
                model(async () => {
                    throw new ModelError('401: who are you?', true);
                }),
                LIMITS
            );
            await tank.wakeUp(PROMPT);
            assert(!tank.isAvailable);
        }
    },
    {
        name: 'mind: somebody who is lost for words does not hold up the others',
        run: async () => {
            const { mishaps } = Bot;
            const tank = new ThinkTank(
                model(async () => THOUGHT),
                LIMITS
            );
            const failed = wonder(tank, 'axe', () => {
                throw new Error('this belongs to the test');
            });
            assert.equal(await failed, false, 'axe is still thinking');
            assert.equal(await wonder(tank, 'will'), true);
            assert.equal(Bot.mishaps, mishaps + 1, 'nobody noticed');
            Bot.mishaps = mishaps;
        }
    },
    {
        name: 'mind: the limit of a day holds after a restart, and for thoughts that were dropped',
        run: async ({ dir }) => {
            const ledger = path.join(dir, 'tokens.json');
            fs.rmSync(ledger, { force: true });
            let hangs = false;
            const open = () =>
                new ThinkTank(
                    model((_, signal) => (hangs ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(new ModelError('dropped')))) : Promise.resolve(THOUGHT))),
                    { ...LIMITS, dailyTokens: 3000 },
                    ledger
                );
            const first = open();
            assert.equal(await wonder(first, 'axe'), true);
            hangs = true;
            for (const urgency of [0, 100]) {
                first.ask({ who: 'axe', urgency, expires: Infinity, prompt: () => PROMPT, done: () => {} });
                first.tick();
            }
            await new Promise(setImmediate);
            assert.equal(JSON.parse(fs.readFileSync(ledger, 'utf8')).tokens, 2010);

            hangs = false;
            const second = open();
            assert(second.isAvailable);
            assert.equal(await wonder(second, 'axe'), true);
            assert(!second.isAvailable, 'has more tokens than allowed');
            const third = open();
            await third.wakeUp(PROMPT);
            assert.equal(third.stats.thoughts, 0, 'a restart costs tokens');

            fs.writeFileSync(ledger, JSON.stringify({ day: 'yesterday', tokens: 3020 }));
            assert(open().isAvailable, 'still quiet the next day');
        }
    },
    {
        name: 'mind: keys only go to the service that they are for',
        run: () =>
            withEnvironment({ BOTS_LLM_API_KEY: 'OURS', ANTHROPIC_API_KEY: 'OURS', ANTHROPIC_AUTH_TOKEN: 'OURS' }, () =>
                service({ data: [{ id: 'some-model' }], has_more: false }, async (baseUrl, received) => {
                    const settings = { ...Environment.bots.llm, baseUrl, model: 'some-model', apiKey: '' };
                    for (const provider of ['openai', 'anthropic']) {
                        assert.deepEqual((await listLanguageModels({ ...settings, provider })).models, ['some-model']);
                    }
                    assert.equal(received.length, 2);
                    assert(!JSON.stringify(received).includes('OURS'), JSON.stringify(received));

                    // somebody who enters a key gets to use it
                    await listLanguageModels({ ...settings, provider: 'anthropic', apiKey: 'THEIRS' });
                    assert(JSON.stringify(received[2]).includes('THEIRS'), JSON.stringify(received[2]));

                    // and so does the world itself
                    const { llm } = Environment.bots;
                    Environment.bots.llm = { ...settings, provider: 'openai' };
                    try {
                        await listLanguageModels({ ...settings, provider: 'openai' });
                    } finally {
                        Environment.bots.llm = llm;
                    }
                    assert.equal(received[3].headers.authorization, 'Bearer OURS');
                })
            )
    },
    {
        name: 'mind: a model on your own computer gets one thought at a time',
        run: async () => {
            const seats = (provider: string, baseUrl: string, concurrency: number = 0) => seatsFor({ ...Environment.bots.llm, provider, baseUrl, concurrency });
            assert.equal(seats('openai', ''), 1);
            assert.equal(seats('openai', 'http://localhost:1234/v1'), 1);
            assert.equal(seats('openai', 'http://192.168.1.20:11434/v1'), 1);
            assert.equal(seats('openai', 'https://localhost.example.com/v1', 0), 4);
            assert.equal(seats('anthropic', ''), 4);
            assert.equal(seats('openai', 'http://localhost:1234/v1', 3), 3);
        }
    },
    {
        name: 'mind: a slow model stays with whoever is talking to a human',
        run: async () => {
            const order: string[] = [];
            const model = { label: 'a slow model', think: async (prompt: Prompt) => (order.push(prompt.situation), { calls: [], usage: { input: 0, cached: 0, output: 0 } }) };
            for (const [concurrency, pace, expected] of [
                [1, 9000, ['talk', 'more talk', 'another talk']],
                [1, 300, ['talk', 'musing', 'more talk', 'another talk']],
                [4, 9000, ['talk', 'musing', 'more talk', 'another talk']]
            ] as const) {
                order.length = 0;
                const tank = new ThinkTank(model, { callsPerMinute: 1e6, concurrency, dailyTokens: 0 });
                Object.assign(tank.stats, { thoughts: 100, milliseconds: pace * 100 });
                const ask = async (who: string, urgency: number, situation: string) => {
                    tank.ask({ who, urgency, expires: Infinity, prompt: () => ({ ...PROMPT, situation }), done: () => {} });
                    tank.tick();
                    await new Promise(resolve => setTimeout(resolve, 1));
                };
                await ask('a', ThinkTank.PRESSING, 'talk');
                await ask('b', 30, 'musing');
                await ask('a', ThinkTank.PRESSING - 40, 'more talk');
                await ask('c', ThinkTank.PRESSING, 'another talk');
                assert.deepEqual(order, expected, `${concurrency} at a time, ${pace} ms`);
            }
        }
    },
    {
        name: 'mind: an answer with an error in it is not an answer',
        run: async () => {
            const ask = (answer: unknown) => {
                let result: Promise<Thought> | undefined;
                return service(answer, async baseUrl => {
                    result = new OpenAIModel({ baseUrl, model: 'some-model', apiKey: '', extra: {} }).think(PROMPT, AbortSignal.timeout(5000));
                    await result.catch(() => {});
                }).then(() => result!);
            };
            await assert.rejects(ask({ error: { code: 502, message: 'Provider returned error' } }), /^ModelError: Provider returned error$/);
            await assert.rejects(ask({ choices: [{ error: { message: 'Overloaded' }, finish_reason: 'error', message: { content: '' } }] }), /^ModelError: Overloaded$/);
            await assert.rejects(ask({ object: 'nothing' }), /^ModelError: {"object":"nothing"}$/);
            assert.deepEqual((await ask({ error: null, choices: [{ message: { content: 'say hi' } }] })).calls, [{ name: 'say', input: { text: 'hi' } }]);
            await assert.rejects(ask({ error: { message: 'the request exceeds the available context size (4096 tokens)' } }), /set the context length of the model to 8192 or more/);
        }
    },
    {
        name: 'mind: Ollama makes room for everything somebody remembers',
        run: async () => {
            const create = (baseUrl: string) => createModel({ ...Environment.bots.llm, provider: 'openai', baseUrl, model: 'some-model' });
            for (const address of ['', 'http://localhost:11434/v1', 'http://host.docker.internal:11434/v1/']) {
                assert((await create(address)) instanceof OllamaModel, address);
            }
            for (const address of ['http://localhost:1234/v1', 'https://openrouter.ai/api/v1', 'not an address']) {
                assert(!((await create(address)) instanceof OllamaModel), address);
            }

            const answer = { message: { content: '', tool_calls: [{ function: { name: 'say', arguments: { text: 'hi' } } }] }, prompt_eval_count: 4500, prompt_eval_cached_count: 3500, eval_count: 20 };
            await service(answer, async (baseUrl, received) => {
                const ollama = new OllamaModel({ baseUrl: `${baseUrl}/v1`, model: 'some-model', apiKey: '', extra: { think: false, options: { temperature: 1 } } });
                assert.deepEqual(await ollama.think(PROMPT, AbortSignal.timeout(5000)), { text: '', calls: [{ name: 'say', input: { text: 'hi' } }], usage: { input: 4500, cached: 3500, output: 20 } });
                const [{ url, body }] = received;
                assert.equal(url, '/api/chat');
                const { think, options, tools } = JSON.parse(body);
                assert.deepEqual([think, options.num_ctx, options.temperature, tools.length], [false, 8192, 1, 1]);

                // settings by the names that every other service has for them, and an address without the end
                const other = new OllamaModel({ baseUrl, model: 'some-model', apiKey: '', extra: { reasoning_effort: 'none', max_tokens: 300, temperature: 0.5 } });
                await other.think(PROMPT, AbortSignal.timeout(5000));
                const second = JSON.parse(received[1].body);
                assert.deepEqual([second.think, second.options.num_predict, second.options.temperature, second.max_tokens], [false, 300, 0.5, undefined]);
                await other.alternatives(AbortSignal.timeout(5000));
                assert.deepEqual(
                    received.slice(1).map(({ url }) => url),
                    ['/api/chat', '/v1/models']
                );
            });
        }
    },
    {
        name: 'mind: knows which problems go away by themselves',
        run: async () => {
            const { refusal } = await import('#/bots/llm/OpenAIModel.js');
            for (const status of [400, 401, 403, 404, 422]) {
                assert((await refusal(new Response('no', { status }))).fatal, `${status}`);
            }
            for (const status of [408, 429, 500, 503]) {
                assert(!(await refusal(new Response('no', { status }))).fatal, `${status}`);
            }
            assert.equal((await refusal(new Response('later', { status: 429, headers: { 'retry-after': '30' } }))).retryAfter, 30);
        }
    }
];

export default scenarios;
