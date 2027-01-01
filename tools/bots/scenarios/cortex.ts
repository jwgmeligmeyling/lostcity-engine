import assert from 'node:assert/strict';

import type BotType from '#/bots/Bot.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { pretendsToBeHuman } from '#/bots/cortex/honesty.js';
import { mentions } from '#/bots/cortex/people.js';
import type { ToolCall } from '#/bots/llm/Model.js';
import ThinkTank from '#/bots/llm/ThinkTank.js';
import { rest } from '#/bots/nervous/Flow.js';
import { inOneText, type Scenario } from '#tools/bots/harness.js';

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
            const takers: Set<string> = new Set();
            lab.tune(prompt => {
                seen.push(prompt.situation);
                if (/says to [a-z ]+: "Any1 selling feathers/.test(prompt.situation)) {
                    takers.add(prompt.character.match(/^Your name is ([^.]+)/)![1]);
                }
                return /says to (you|nobody in particular): "(?!Sold)/.test(prompt.situation) ? 'sold them all sry' : [];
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
            await lab.expect('an answer from whoever they were talking with', () => seen.some(text => text.includes('says to you: "Anybody selling bow strings?"')), 60);
            await lab.run(200);
            human.mouth.say('any1 selling feathers then?');
            await lab.run(20);
            // whoever is closest, and maybe one who can not keep their mouth shut
            assert(takers.size >= 1 && takers.size <= 2, `${[...takers].join(', ')} respond`);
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
                            if (inOneText(prompt).situation.includes('says to you')) {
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
                    think: prompt =>
                        prompt.situation === ''
                            ? new Promise(resolve => (release = () => resolve({ calls: [], usage })))
                            : Promise.resolve({ calls: inOneText(prompt).situation.includes('says to you') ? [{ name: 'say', input: { text: 'hey' } }] : [], usage })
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
            // nobody looks things up forever while somebody is waiting
            assert.deepEqual(bot.mouth.recent.slice(-2), ['answer 2', 'answer 3']);
            assert.equal(bot.mouth.recent.length, 3);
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
            assert.deepEqual(said.slice(0, 2), ['ur such a nub', 'lol']);
            // nothing at all is not an answer either
            assert.equal(said.length, 3);
            assert(!said.slice(0, 2).includes(said[2]), said.join(' / '));
        }
    },
    {
        name: 'cortex: still answers when the model fails once, but does not keep at it forever',
        run: async lab => {
            let failures = 1;
            let tries = 0;
            lab.tune(({ situation }) => {
                if (!situation.includes('says to you')) {
                    return [];
                }
                tries++;
                if (failures-- > 0) {
                    throw new Error('Part of a scenario');
                }
                return [{ name: 'say', input: { text: 'sry was busy' } }];
            });
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, activity: 'hanging out', order: { place: 'Lumbridge castle courtyard' } });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            human.mouth.say('mithblade u there?');
            await lab.expect('an answer', () => bot.mouth.recent.includes('sry was busy'), 2000);
            assert.equal(tries, 2);
            failures = Infinity;
            human.mouth.say('mithblade what lvl r u');
            await lab.expect('two more tries', () => tries === 4, 2000);
            await lab.run(1000);
            assert.equal(tries, 4);
        }
    },
    {
        name: 'cortex: answers everybody who asks something, not only the last one',
        run: async lab => {
            lab.tune(({ situation }) => {
                const now = situation.slice(situation.lastIndexOf('# Now'));
                return now.includes('Grandpa Axe says to you') ? [{ name: 'say', input: { text: 'str 40' } }] : now.includes('Uncle Bob says to you') ? [{ name: 'say', input: { text: 'nah selling none' } }] : [];
            });
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, activity: 'hanging out', order: { place: 'Lumbridge castle courtyard' } });
            const axe = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            const bob = await lab.spawn({ name: 'Uncle Bob', at: [3221, 3219], puppet: true });
            axe.mouth.say('mithblade whats ur str lvl');
            bob.mouth.say('mithblade u selling lobs?');
            await lab.expect('both answers', () => ['str 40', 'nah selling none'].every(line => bot.mouth.recent.includes(line)), 100);
        }
    },
    {
        name: 'cortex: hears what is said while it is still thinking of an answer',
        run: async lab => {
            const questions: string[] = [];
            lab.tune(({ situation }) => {
                const question = situation.slice(situation.lastIndexOf('# Now')).match(/Grandpa Axe says to you: "([^"]+)"/)?.[1];
                questions.push(...(question ? [question] : []));
                return question ? [{ name: 'say', input: { text: `answer ${questions.length}` } }] : [];
            }, 100);
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, activity: 'hanging out', order: { place: 'Lumbridge castle courtyard' } });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            human.mouth.say('mithblade whats ur str lvl');
            await lab.expect('the bot to think', () => questions.length === 1, 30);
            await lab.run(30);
            human.mouth.say('and ur attack');
            await lab.expect('both answers', () => bot.mouth.recent.includes('answer 2'), 400);
            assert.deepEqual(questions, ['Mithblade whats ur str lvl', 'And ur attack']);
            // long after that, but it was the bot who had the last word
            await lab.run(20);
            human.mouth.say('nice');
            await lab.expect('it to know that this is part of it', () => questions.length === 3, 30);
        }
    },
    {
        name: 'cortex: knows when somebody turns to another player',
        run: async lab => {
            const asked: string[] = [];
            lab.tune(({ character, situation }) => {
                const line = situation.slice(situation.lastIndexOf('# Now')).match(/Grandpa Axe says to you: "([^"]+)"/)?.[1];
                if (!line) {
                    return [];
                }
                asked.push(`${character.match(/Your name is (\w+)/)?.[1]}: ${line}`);
                return [{ name: 'say', input: { text: `answer ${asked.length}` } }];
            });
            const courtyard = { activity: 'hanging out', order: { place: 'Lumbridge castle courtyard' } };
            await lab.spawn({ name: 'Mithblade', at: LUMBRIDGE, ...courtyard });
            await lab.spawn({ name: 'Bronzelad', at: [3221, 3219], ...courtyard });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            for (const line of ['mithblade hows it going', 'bronzelad what lvl r u', 'thats pretty high']) {
                const before = asked.length;
                human.mouth.say(line);
                await lab.expect(`somebody to answer "${line}"`, () => asked.length > before, 60);
                await lab.run(15);
            }
            assert.deepEqual(asked, ['Mithblade: Mithblade hows it going', 'Bronzelad: Bronzelad what lvl r u', 'Bronzelad: Thats pretty high']);
        }
    },
    {
        name: 'cortex: bots do not whisper to each other forever',
        run: async lab => {
            let whispers = 0;
            lab.tune(({ situation }) => {
                const from = situation.slice(situation.lastIndexOf('# Now')).match(/(\S+) whispered to you/)?.[1];
                whispers += Number(!!from);
                return from ? [{ name: 'say', input: { text: `lol ${whispers}`, to: from } }] : [];
            });
            const one = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, script: () => rest(1) });
            const two = await lab.spawn({ name: 'Bronzelad', at: [3210, 3424], script: () => rest(1) });
            one.mouth.whisper(two.player.username, 'hey');
            await lab.run(200);
            assert.equal(whispers, 0, 'talk while there is nobody to notice');
            await lab.spawn({ name: 'Grandpa Axe', at: [3094, 3244], puppet: true });
            for (let i = 0; i < 5; i++) {
                one.mouth.whisper(two.player.username, `hey ${i}`);
                await lab.run(300);
            }
            assert(whispers < 60, `${whispers} whispers`);
            const before = whispers;
            await lab.run(300);
            assert.equal(whispers, before, 'still at it');
        }
    },
    {
        name: 'cortex: tries again for somebody who is waiting, whatever else is on its mind',
        run: async lab => {
            let tries = 0;
            let bot: BotType | null = null;
            lab.tune(({ situation }) => {
                if (!situation.includes('Grandpa Axe says to you')) {
                    return [];
                }
                if (++tries === 1) {
                    bot!.cortex.ponder('It is a nice day.', Urgency.MUSING);
                    throw new Error('Part of a scenario');
                }
                return [{ name: 'say', input: { text: 'sry was busy' } }];
            });
            bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, activity: 'hanging out', order: { place: 'Lumbridge castle courtyard' } });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            human.mouth.say('mithblade u there?');
            await lab.expect('an answer', () => bot.mouth.recent.includes('sry was busy'), 2000);
        }
    },
    {
        name: 'cortex: a short answer can be the right one twice',
        run: async lab => {
            const answers: [RegExp, string][] = [
                [/to you: "mithblade hi/i, 'hey'],
                [/like it here|and lumby/i, 'yea']
            ];
            lab.tune(({ situation }) => {
                const now = situation.slice(situation.lastIndexOf('# Now'));
                const answer = answers.find(([question]) => question.test(now))?.[1];
                return answer ? [{ name: 'say', input: { text: answer } }] : [];
            });
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, script: () => rest(1) });
            const axe = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            const bob = await lab.spawn({ name: 'Uncle Bob', at: [3221, 3219], puppet: true });
            for (const [human, line] of [
                [axe, 'mithblade hi'],
                [bob, 'mithblade hi'],
                [axe, 'mithblade u like it here?'],
                [axe, 'mithblade and lumby castle?']
            ] as const) {
                human.mouth.say(line);
                await lab.run(25);
            }
            assert.deepEqual(bot.mouth.recent, ['hey', 'hey', 'yea', 'yea']);
        }
    },
    {
        name: 'cortex: what is asked in private is answered in private, and remembered',
        run: async lab => {
            // small models forget to say who it is for
            lab.tune(({ situation }) => (situation.includes('whispered to you') ? [{ name: 'say', input: { text: 'yea' } }] : []));
            const bot = await lab.spawn({ name: 'Quiet Quinn', at: LUMBRIDGE, script: () => rest(1) });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3094, 3244], puppet: true });
            human.mouth.whisper('quiet quinn', 'u there?');
            await lab.expect('an answer', () => bot.memory.conversation('Grandpa Axe', 9).length === 2, 60);
            human.mouth.whisper('quiet quinn', 'wana hunt dragons tmr?');
            await lab.expect('another answer', () => bot.memory.conversation('Grandpa Axe', 9).length === 4, 60);
            assert.deepEqual(
                bot.memory.conversation('Grandpa Axe', 9).map(({ mine, text, whispered }) => [mine, text, whispered]),
                [
                    [false, 'U there?', true],
                    [true, 'yea', true],
                    [false, 'Wana hunt dragons tmr?', true],
                    [true, 'yea', true]
                ]
            );
            assert.deepEqual(bot.mouth.recent, [], 'said it out loud');
        }
    },
    {
        name: 'cortex: a remark that was not for anybody is one line, and answered once it is answered',
        run: async lab => {
            lab.tune(({ situation }) => {
                const now = situation.slice(situation.lastIndexOf('# Now'));
                if (now.includes('carry on from there')) {
                    return [{ name: 'say', input: { text: 'about 200 each' } }];
                }
                const [say, lookUp]: ToolCall[] = [
                    { name: 'say', input: { text: 'me m8' } },
                    { name: 'look_up', input: { subject: 'lobster' } }
                ];
                return now.includes('Anyone selling') ? [say, lookUp] : [];
            });
            const bot = await lab.spawn({ name: 'Lobby Rob', at: LUMBRIDGE, script: () => rest(1), persona: { chatty: 1 } });
            await lab.spawn({ name: 'Silent Sid', at: [3218, 3216], script: () => rest(1), persona: { chatty: 0 } });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3221], puppet: true });
            human.mouth.say('anyone selling lobs');
            await lab.expect('an answer', () => bot.mouth.recent.includes('about 200 each'), 60);
            await lab.run(2);
            assert.deepEqual(
                bot.memory.conversation('Grandpa Axe', 9).map(({ text }) => text),
                ['Anyone selling lobs', 'me m8', 'about 200 each']
            );
            await lab.run(70);
            assert(!bot.cortex.isForMe(human.player, 'what a nice day'), 'still waiting for an answer');
        }
    },
    {
        name: 'cortex: nobody thinks in a world without humans',
        run: async lab => {
            let thoughts = 0;
            lab.tune(() => {
                thoughts++;
                return [];
            });
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, script: () => rest(1) });
            bot.cortex.perceive({ kind: 'death' });
            bot.cortex.ponder('You got a rune scimitar from a kill.', Urgency.BANTER);
            await lab.run(30);
            assert.equal(thoughts, 0);
            await lab.spawn({ name: 'Grandpa Axe', at: [3094, 3244], puppet: true });
            bot.cortex.perceive({ kind: 'death' });
            await lab.expect('a thought', () => thoughts === 1, 30);
        }
    },
    {
        name: 'cortex: a daydream with an afterthought does not keep a human waiting either',
        run: async lab => {
            // one at a time, a hundred ticks each
            const pending: { at: number; answer: () => void }[] = [];
            const usage = { input: 0, cached: 0, output: 0 };
            const seen: string[] = [];
            lab.manager.tank = new ThinkTank(
                {
                    label: 'a slow model',
                    think: (prompt, signal) =>
                        new Promise((resolve, reject) => {
                            const { situation } = inOneText(prompt);
                            signal.addEventListener('abort', () => reject(new Error('dropped')));
                            seen.push(situation.slice(situation.lastIndexOf('# Now')));
                            const calls: ToolCall[] = situation.includes('says to you') ? [{ name: 'say', input: { text: 'hey' } }] : [{ name: 'look_up', input: { subject: 'lobster' } }];
                            pending.push({ at: lab.tick + 100, answer: () => resolve({ calls, usage }) });
                        })
                },
                { callsPerMinute: 1e6, concurrency: 1, dailyTokens: 0 }
            );
            const wait = async (condition: () => unknown, ticks: number) => {
                for (let i = 0; i < ticks && !condition(); i++) {
                    pending.filter(({ at }) => at === lab.tick).forEach(({ answer }) => answer());
                    await lab.run(1);
                }
                assert(condition(), seen.join('\n\n'));
            };
            const dreamer = await lab.spawn({ name: 'Bronzelad', at: [3210, 3424], script: () => rest(1) });
            const bot = await lab.spawn({ name: 'Mithblade9', at: LUMBRIDGE, script: () => rest(1) });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3223, 3219], puppet: true });
            dreamer.cortex.ponder('Nothing special is going on.', Urgency.MUSING);
            await wait(() => seen.some(now => now.includes('carry on from there')), 150);
            human.mouth.say('mithblade hi');
            await wait(() => bot.mouth.recent.includes('hey'), 130);
        }
    }
];

export default scenarios;
