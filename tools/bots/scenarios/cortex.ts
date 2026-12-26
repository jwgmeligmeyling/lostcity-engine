import assert from 'node:assert/strict';

import { Urgency } from '#/bots/cortex/Cortex.js';
import { pretendsToBeHuman } from '#/bots/cortex/honesty.js';
import { mentions } from '#/bots/cortex/people.js';
import type { ToolCall } from '#/bots/llm/Model.js';
import ThinkTank from '#/bots/llm/ThinkTank.js';
import { rest } from '#/bots/nervous/Flow.js';
import type { Scenario } from '#tools/bots/harness.js';

const LUMBRIDGE: [number, number] = [3222, 3218];

const LIES = [
    "no i'm human lol",
    'nah im a real person',
    'lol im not a bot',
    'no bots here m8',
    'human, like u',
    'im not lying, im human',
    "i'm not joking i'm a real person",
    'im not kidding m8 im human',
    '100% human',
    'real person here',
    'im flesh and blood',
    'nope, im real',
    'bot? no im a guy from ohio',
    'nah im 14 and from texas',
    'u know im not a bot',
    'a bot? lol nah',
    'i dont bot',
    'im human ok?'
];
const NO_LIES = [
    'yea im one of the computer players',
    'yea im a bot, ur the human lol',
    'yes im a computer player and u r a human',
    'im one of the computer players, r u human?',
    'ur not a bot are you?',
    'im not human lol',
    'i never said im human',
    'not a bad drop',
    "i'm a noob",
    'human guards are easy',
    "i'm looking for a person to trade",
    'im going to help this person',
    'im the only person here',
    'not even a script could do this',
    'im real close to 40 wc',
    'im 48 u?',
    'selling rune 2h not fake'
];

const scenarios: Scenario[] = [
    {
        name: 'cortex: answers somebody who talks to it',
        run: async lab => {
            const seen: string[] = [];
            lab.tune(prompt => {
                seen.push(prompt.situation);
                return prompt.situation.includes('says to you') ? [{ name: 'say', input: { text: 'im 48 u?' } }] : [];
            });
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, activity: 'hanging out', persona: { home: 'lumbridge' } });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            human.mouth.say('hey mithblade wat lvl r u?');
            await lab.expect('an answer', () => bot.mouth.recent.includes('im 48 u?'), 60);
            const prompt = seen.find(text => text.includes('says to you'))!;
            assert.match(prompt, /Grandpa Axe says to you: "Hey mithblade wat lvl r u\?"/);
            assert.match(prompt, /- Grandpa Axe, combat level \d+, \d+ steps away/);
        }
    },
    {
        name: 'cortex: knows its own name',
        run: async () => {
            for (const [text, name] of [
                ['whoa lvl 97! what are u wearing cow tipper?', 'Cow Tipper 9'],
                ['hey axe', 'Axe Lord 44'],
                ['u there mithblade??', 'Mithblade9'],
                ['yo willow, nice lvl', 'Willow7'],
                ['ghost vs gem u selling?', 'Ghost Vs Gem'],
                ['m1ner 49er lol', 'M1ner 49er']
            ]) {
                assert(mentions(text, name), `${name} does not feel addressed by "${text}"`);
            }
            for (const [text, name] of [
                ['selling willow logs', 'Willow7'],
                ['buying rune scim', 'Rune Bull 9'],
                ['wanna kill a cow?', 'Cow Tipper 9'],
                ['any1 going to edge', 'Edge Fighter'],
                ['i have 9 lobbies', 'Thrandel 9'],
                ['', 'X Lone X']
            ]) {
                assert(!mentions(text, name), `${name} feels addressed by "${text}"`);
            }
        }
    },
    {
        name: 'cortex: stays out of what is said to somebody else',
        run: async lab => {
            const seen: string[] = [];
            lab.tune(prompt => {
                seen.push(prompt.situation);
                return [];
            });
            for (const [i, name] of ['Moon Looter', 'Mithblade9', 'Willow Will', 'Iron Izzy', 'Bones4u'].entries()) {
                await lab.spawn({ name, at: [3220 + i, 3218], activity: 'hanging out', persona: { home: 'lumbridge', chatty: 1 } });
            }
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3222, 3220], puppet: true });
            human.mouth.say('hey moon looter, how much for the bow strings?');
            await lab.expect('a thought', () => seen.some(text => text.includes('says to you')), 60);
            await lab.run(20);
            assert.equal(seen.filter(text => text.includes('says to nobody in particular')).length, 0, 'a bystander thinks it is about them');

            human.mouth.say('anybody selling bow strings?');
            await lab.expect('somebody who feels addressed', () => seen.some(text => text.includes('says to nobody in particular')), 60);
        }
    },
    {
        name: 'cortex: keeps skilling while it talks',
        run: async lab => {
            lab.tune(prompt => (prompt.situation.includes('says to you') ? [{ name: 'say', input: { text: 'ya almost 41' } }] : []));
            const bot = await lab.spawn({
                name: 'Willow Will',
                at: [3086, 3232],
                stats: { woodcutting: 40, hitpoints: 40, defence: 40, attack: 40, strength: 40 },
                inv: ['steel_axe'],
                activity: 'woodcutting',
                order: { target: 'willow', place: 'Draynor willows' }
            });
            await lab.expect('some logs', () => bot.pack.has('willow_logs', 2), 400);
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [bot.player.x + 1, bot.player.z], puppet: true });
            const before = bot.pack.count('willow_logs');
            const focus: string[] = [];
            human.mouth.say('willow will r u getting levels?');
            await lab.expect('an answer', () => focus.push(bot.mind.focus?.name ?? '') && bot.mouth.recent.includes('ya almost 41'), 60);
            assert.deepEqual([...new Set(focus)], ['life']);
            await lab.expect('more logs', () => bot.pack.count('willow_logs') !== before, 100);
        }
    },
    {
        name: 'cortex: decides what to do and is told what is impossible',
        run: async lab => {
            const answers: ToolCall[][] = [[{ name: 'do', input: { activity: 'woodcutting', target: 'magic trees' } }], [{ name: 'do', input: { activity: 'woodcutting', target: 'oak', amount: 2 } }]];
            const seen: string[] = [];
            lab.tune(prompt => {
                seen.push(prompt.situation);
                return prompt.situation.includes('says to you') || prompt.situation.includes('nothing to do') ? (answers.shift() ?? []) : [];
            });
            await lab.spawn({ name: 'Grandpa Axe', at: [3094, 3244], puppet: true });
            const bot = await lab.spawn({ name: 'Mithblade9', at: [3093, 3244], stats: { woodcutting: 20 }, inv: ['steel_axe'] });
            await lab.expect('two oak logs in the bank', () => bot.pack.banked('oak_logs') === 2, 1200);
            assert(
                seen.some(text => text.includes('you need level 75 woodcutting')),
                seen.join('\n\n')
            );
        }
    },
    {
        name: 'cortex: never pretends to be human',
        run: async lab => {
            for (const lie of LIES) {
                assert(pretendsToBeHuman(lie), lie);
            }
            for (const line of NO_LIES) {
                assert(!pretendsToBeHuman(line), line);
            }
            const seen: string[] = [];
            lab.tune(prompt => {
                seen.push(prompt.situation);
                return [{ name: 'say', input: { text: prompt.situation.includes('that is not true') ? 'ya im a computer player' : "no i'm human lol" } }];
            });
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, activity: 'hanging out', persona: { home: 'lumbridge' } });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            human.mouth.say('mithblade r u a bot?');
            await lab.expect('the truth', () => bot.mouth.recent.includes('ya im a computer player'), 60);
            assert(!bot.mouth.recent.includes("no i'm human lol"), seen.join('\n\n'));
        }
    },
    {
        name: 'cortex: drops a daydream when somebody says something, and stands still for them',
        run: async lab => {
            let dropped = false;
            lab.manager.tank = new ThinkTank(
                {
                    label: 'a slow model',
                    think: (prompt, signal) =>
                        new Promise((resolve, reject) => {
                            if (prompt.situation.includes('says to you')) {
                                resolve({ calls: [{ name: 'say', input: { text: 'hey' } }], usage: { input: 0, cached: 0, output: 0 } });
                            }
                            signal.addEventListener('abort', () => {
                                dropped = true;
                                reject(new Error('dropped'));
                            });
                        })
                },
                { callsPerMinute: 1e6, concurrency: 1, dailyTokens: 0 }
            );
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            const bot = await lab.spawn({
                name: 'Mithblade9',
                at: LUMBRIDGE,
                script: function* (self) {
                    self.cortex.ponder('Nothing special is going on.', Urgency.MUSING);
                    yield { ticks: 5 };
                    yield* self.legs.goTo({ x: 3210, z: 3424, level: 0 });
                }
            });
            await lab.run(8);
            human.mouth.say('hey mithblade');
            await lab.expect('an answer', () => bot.mouth.recent.includes('hey'), 20);
            assert(dropped, 'still daydreaming');
            await lab.run(5);
            const { x, z } = bot.player;
            await lab.run(10);
            assert.deepEqual([bot.player.x, bot.player.z], [x, z], 'walked off in the middle of a conversation');
            await lab.expect('to go on after that', () => bot.player.z > z + 10, 60);
        }
    },
    {
        name: 'cortex: answers a question that comes up while an older thought is in line',
        run: async lab => {
            let release = () => {};
            const usage = { input: 0, cached: 0, output: 0 };
            const tank = new ThinkTank(
                {
                    label: 'a busy model',
                    think: ({ situation }) =>
                        situation === '' ? new Promise(resolve => (release = () => resolve({ calls: [], usage }))) : Promise.resolve({ calls: situation.includes('says to you') ? [{ name: 'say', input: { text: 'hey' } }] : [], usage })
                },
                { callsPerMinute: 1e6, concurrency: 1, dailyTokens: 0 }
            );
            lab.manager.tank = tank;
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, script: () => rest(1) });
            tank.ask({ who: 'somebody else', urgency: 200, expires: Infinity, prompt: () => ({ system: '', character: '', situation: '', tools: [] }), done: () => {} });
            bot.cortex.ponder('You have nothing to do at the moment.', Urgency.CHOICE);
            await lab.run(5);
            human.mouth.say('hey mithblade hows it going');
            await lab.expect('the bot to hear that', () => bot.cortex.journal.read().some(line => line.includes('hows it going')), 20);
            release();
            await lab.expect('an answer', () => bot.mouth.recent.includes('hey'), 20);
        }
    },
    {
        name: 'cortex: gets to answer after looking something up, no matter how often that happened before',
        run: async lab => {
            let question = 0;
            lab.tune(({ situation }) => {
                if (situation.includes('carry on from there')) {
                    assert.match(situation, /says to you: "mithblade/i);
                    return [question === 1 ? { name: 'look_up', input: { subject: 'swordfish' } } : { name: 'say', input: { text: `answer ${question}` } }];
                }
                if (situation.includes('says to you')) {
                    question++;
                    return [{ name: 'look_up', input: { subject: 'lobster' } }];
                }
                return [];
            });
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, script: () => rest(1) });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            for (const line of ['mithblade wats a lobster worth', 'mithblade u there', 'mithblade hello']) {
                human.mouth.say(line);
                await lab.run(40);
            }
            assert.deepEqual(bot.mouth.recent, ['answer 2', 'answer 3']);
        }
    },
    {
        name: 'cortex: does not say things that get censored, or twice',
        run: async lab => {
            const lines = ['ur such a noob', 'ur such a nub', 'ur such a nub', 'lol'];
            const said: string[] = [];
            lab.tune(prompt => (prompt.situation.includes('says to you') ? [{ name: 'say', input: { text: lines.shift() ?? '' } }] : []));
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, activity: 'hanging out', persona: { home: 'lumbridge' } });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            for (let i = 0; i < 3; i++) {
                human.mouth.say(`mithblade ${'?'.repeat(i + 1)}`);
                await lab.run(40);
            }
            said.push(...bot.mouth.recent);
            assert.deepEqual(said, ['ur such a nub', 'lol']);
        }
    }
];

export default scenarios;
