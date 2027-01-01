import assert from 'node:assert/strict';

import { resembles, vary } from '#/bots/cortex/echo.js';
import { fallbackFor } from '#/bots/cortex/fallback.js';
import { isBusiness, wishIn } from '#/bots/cortex/hints.js';
import { mentions } from '#/bots/cortex/people.js';
import { nonsenseIn } from '#/bots/cortex/sense.js';
import { toolbox } from '#/bots/cortex/tools/index.js';
import { linesIn } from '#/bots/cortex/tools/speech.js';
import { objId } from '#/bots/ids.js';
import { messagesOf, readAnswer } from '#/bots/llm/Model.js';
import { guessCensored } from '#/bots/nervous/Senses.js';
import { NEWCOMER, type Scenario } from '#tools/bots/harness.js';

/*
 * What words mean, and which ones make sense. Every example is something that a player or a small model really could
 * write. The model decides what to say, so these are about what has to be refused, repaired or understood without it.
 */

/** Goes through a list of examples and shows everything that is wrong at once. */
function compare<T>(rows: readonly (readonly [text: string, expected: T])[], judge: (text: string) => T): void {
    const wrong = rows.filter(([text, expected]) => JSON.stringify(judge(text)) !== JSON.stringify(expected));
    assert.equal(wrong.length, 0, `\n${wrong.map(([text, expected]) => `  "${text}" gives ${JSON.stringify(judge(text))} and not ${JSON.stringify(expected)}`).join('\n')}`);
}

const all = <T>(expected: T, ...texts: string[]) => texts.map(text => [text, expected] as const);

const scenarios: Scenario[] = [
    {
        name: 'wording: knows what somebody asks for, and what is for sale',
        run: async () => {
            compare(
                [
                    ...all(
                        'gear' as const,
                        'can i have some armour pls',
                        'can i have a sword',
                        'got any swords?',
                        'got any spare gear?',
                        'can u give me some gear',
                        'i need armour',
                        'i got nothing, got any spare armour?',
                        'got any spare gear for a noob?'
                    ),
                    ...all('food' as const, 'could i have some food', 'got any food?', 'i want some food'),
                    ...all('money' as const, 'i have no money can u spare some', 'can u give me some money', 'can u spare 100gp'),
                    ...all(null, 'ill sell u my lobs 200 each', 'i have some spare armour for u', 'i want 10k gp for this scim', 'need 100 lobs, got 15k gp', 'i want the scimitar, how much?', 'want some food?', 'want some free armour?'),
                    ...all(null, 'u can have my old armour', 'i dont need any money lol', 'whats new', 'here u go', 'mining gold today', 'can u help me with something', 'selling lobs 200 each', 'nice scimmy')
                ],
                wishIn
            );
            compare([...all(true, 'ill sell u my lobs 200 each', 'need 100 lobs, got 15k gp'), ...all(false, 'got any spare gear?', 'thx')], isBusiness);
        }
    },
    {
        name: 'wording: refuses fear of weak monsters and invented levels, and nothing else',
        run: async lab => {
            const stats = { attack: 50, strength: 50, defence: 50, hitpoints: 50, mining: 62, fishing: 45 };
            const bot = await lab.spawn({ name: 'Mithblade9', at: [3250, 3240], stats, activity: 'hanging out' });
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3251, 3240], stats: NEWCOMER, puppet: true });
            const isNonsense = (text: string) => nonsenseIn(bot, text, human.player) !== null;
            compare(
                [
                    ...all(
                        true,
                        'goblins were going to kill us',
                        'the goblins are gonna kill us',
                        'oh no the goblins are gonna kill us',
                        'lol the goblins will kill us',
                        'goblins r gonna kill us, run?',
                        'these goblins are going to kill us, can u help?'
                    ),
                    ...all(true, 'goblins are too strong for us', 'goblins might kill us', 'goblins want to kill us', 'no! goblins will kill us', 'im scared of goblins'),
                    ...all(true, 'im lvl 99', 'i have 70 str', 'my mining is 80', 'i got 70 attack', 'just got 99 str'),
                    ...all(
                        false,
                        'im gonna get u some gear from the bank',
                        'i will get you some lobs',
                        'gonna kill all these goblins lol',
                        'im gonna kill u in the wildy',
                        'goblins cant kill us',
                        'nah goblins arent dangerous',
                        'not really, theyre not dangerous'
                    ),
                    ...all(false, 'go north but watch out for the dark wizards', 'wildy is too dangerous for me', 'ok watch out for pkers', 'lesser demons are dangerous', 'kbd would kill us', 'black dragons will kill us', 'goblins can kill u'),
                    ...all(false, 'are goblins dangerous?', 'are u scared?', 'i almost died there once lol'),
                    ...all(false, 'gz u got 40 mining', 'wow u got 60 str nice', 'yea i got 12 fish on me', 'i have 3 str pots', 'got 2 prayer pots', 'i got 200 magic logs in bank', 'cant wait til im lvl 99', 'once im level 99 i can use rune'),
                    ...all(false, `im lvl ${bot.player.combatLevel}`, 'my mining is 62', 'im mining 10 coal', 'i have 50 str')
                ],
                isNonsense
            );
            // a short answer is about whatever the question was about
            const isWrongAnswer = (question: string) => (answer: string) => nonsenseIn(bot, answer, human.player, question) !== null;
            compare(all(false, 'yea very dangerous', 'yea its dangerous, bring food', 'u r gonna die if u go there', 'careful its deadly in there'), isWrongAnswer('is the wilderness dangerous?'));
            compare(all(false, 'yea very dangerous', 'they would kill us'), isWrongAnswer('are black dragons dangerous?'));
            compare(all(true, 'omg they will kill us'), isWrongAnswer('are those goblins dangerous?'));
        }
    },
    {
        name: 'wording: types smileys, and no stage directions or code',
        run: async () => {
            compare<string[]>(
                [
                    ...['noo :( i died', 'aw :( lost my rune axe there', 'sry =( got no food left', 'hey (: wanna train?', 'aw that stinks :(', ':( i died', '<3 ty', 'lets go (bank)'].map((text): [string, string[]] => [text, [text]]),
                    ['hey bob (You are at Lumbridge now, walking.)', ['hey bob']],
                    ['hey bob (You are at Lumbri', ['hey bob']],
                    ['sad :( but (You walk to the bank now.) ok :)', ['sad :( but ok :)']],
                    ['{"name":"x","arguments":"y"}', []],
                    ['<tool_call>\n{"name": "fly", "arg', []],
                    ['team_up', []],
                    ['not for me, Noob =P', ['not for me, nub =P']],
                    ['aw that sucks', ['aw that stinks']],
                    ['```json\n{"a":1}\n```\nhey', ['hey']]
                ],
                text => linesIn(text, 'Mithblade9')
            );
        }
    },
    {
        name: 'wording: varies how a line begins, but not what it says',
        run: async () => {
            const rows: [before: string, text: string, expected: string][] = [
                ['lol ok', 'lol nice one', 'nice one'],
                ['nah im busy', 'nah thx', 'nah thx'],
                ['so what now', 'so do i', 'so do i'],
                ['so what now', 'so far so good', 'so far so good'],
                ['well done', 'well done m8', 'well done m8'],
                ['oh ok', 'oh no i died', 'oh no i died'],
                ['gr8 =P', 'not for me =P', 'not for me'],
                ['gr8 =P', 'not for me :)', 'not for me :)'],
                ['ok lol', 'lol', 'lol'],
                ['ok :)', 'meet me at the bank:)', 'meet me at the bank:)']
            ];
            for (const [before, text, expected] of rows) {
                assert.equal(vary(text, [before]), expected);
            }
        }
    },
    {
        name: 'wording: an echo is about the same thing, an answer is not',
        run: async () => {
            assert(resembles('w00t bro lets hunt cows together!!!', 'lets hunt cows together'));
            assert(resembles('just fightin goblins east of the bridge', 'fightin goblins east of bridge lol'));
            assert(!resembles('im 53', 'im 53, almost 54'));
            assert(!resembles('fightin goblins at lumby, u?', 'pretty good, fightin goblins here', true));
            assert(resembles('fightin goblins', 'fightin the goblins lol', true));
        }
    },
    {
        name: 'wording: reads through the censor when there is only one word that it can be',
        run: async () => {
            compare(
                [
                    ['im a ****', 'im a noob'],
                    ['help a **** out', 'help a noob out'],
                    ['we r new ****s', 'we r new noobs'],
                    ...['what the **** are you saying', 'shut the **** up', 'boring as ****', 'dont give a ****'].map(text => [text, text] as const)
                ],
                guessCensored
            );
        }
    },
    {
        name: 'wording: a word is only a name when it is used like one',
        run: async () => {
            for (const [text, name] of [
                ['can you help me out, im a noob', 'Out of arrow'],
                ['got any spare gear for a noob?', 'Got lobs'],
                ['who are you', 'Who took it'],
                ['is the wildy dangerous', 'Wildy ghost'],
                ['whats ur str lvl', 'Str monkey']
            ]) {
                assert(!mentions(text, name), `"${text}" is not about ${name}`);
            }
            assert(mentions('hey mithblade', 'Mithblade9'));
            assert(mentions('nice one, out of arrow', 'Out of arrow'));
            assert(mentions('hey wildy', 'Wildy ghost'));
        }
    },
    {
        name: 'wording: the last resort fits what they said',
        run: async lab => {
            const bot = await lab.spawn({ name: 'Lastword Lou', archetype: 'fighter', stats: { attack: 45, strength: 45, defence: 40, hitpoints: 45 }, at: [3250, 3240], worn: ['adamant_scimitar'], inv: [], bank: [], activity: 'hanging out' });
            const about = (text: string) => fallbackFor(bot, text).join(' / ');
            for (const text of ['are u a bot', 'bot?', 'r u real', 'u a bot or what', 'is he an npc', 'are you a computer player']) {
                assert(/computer player/.test(about(text)), `${text}: ${about(text)}`);
            }
            for (const text of ['which npc sells runes', 'what does the computer in the bank do', 'pls give me a sword', 'hi', 'help me pls']) {
                assert(!/computer player/.test(about(text)), `${text}: ${about(text)}`);
            }
            for (const text of ['pls give me a sword', 'help me pls', 'can u take me to varrock']) {
                assert(!/yea|ok\b|true|i see/.test(about(text)), `${text}: ${about(text)}`);
            }
            assert(/hey/.test(about('hi')), about('hi'));
            // somebody who just started gets help
            const human = await lab.spawn({ name: 'Grandpa Axe', at: [3251, 3240], stats: NEWCOMER, worn: [], puppet: true });
            bot.persona.friendly = 0.5;
            assert(/sure/.test(fallbackFor(bot, 'can u help me out? im a noob', human.player).join()));
            assert(!/trade me/.test(fallbackFor(bot, 'got any spare gear?', human.player).join()), 'there is nothing to give');
            bot.pack.inventory.add(objId('iron_scimitar'), 1);
            assert(/trade me/.test(fallbackFor(bot, 'got any spare gear?', human.player).join()));
        }
    },
    {
        name: 'wording: finds a tool in whatever a small model writes, and never says it out loud',
        run: async () => {
            const read = (answer: string) => {
                const { text, calls } = readAnswer(answer, [], toolbox());
                return [text, ...calls.map(({ name, input }) => `${name} ${JSON.stringify(input)}`)];
            };
            compare<string[]>(
                [
                    ['{"name":"follow","arguments":"{\\"player\\":\\"Bob\\"}"}', ['', 'follow {"player":"Bob"}']],
                    ['<tool_call>{"name":"say","arguments":{"text":"hey bob"}}</tool_call>', ['', 'say {"text":"hey bob"}']],
                    ['<function=follow>{"player": "Bob"}</function>', ['', 'follow {"player":"Bob"}']],
                    ['team_up(say="sure lets go", player="Bob")', ['', 'team_up {"say":"sure lets go","player":"Bob"}']],
                    ['say hello there', ['', 'say {"text":"hello there"}']],
                    ['<thought>he is nice</thought>hey bob', ['hey bob']],
                    ['<think>\nBob greets me. I could\nsay something about the goblins.\n</think>\nhey bob, killin gobs u?', ['hey bob, killin gobs u?']],
                    ['<think>Should I call {"name":"team_up","arguments":{"player":"Bob"}}? No.</think>hey bob', ['hey bob']],
                    ['lets go (bank)', ['lets go (bank)']]
                ],
                read
            );
        }
    },
    {
        name: 'wording: the two of them take turns in what a model gets to read',
        run: async () => {
            const prompt = { system: '', character: 'who we are', situation: 'what is going on', tools: [] };
            for (const talk of [
                [
                    { mine: true, text: 'gz' },
                    { mine: false, text: 'thx' },
                    { mine: false, text: 'hi' }
                ],
                [
                    { mine: false, text: 'hi' },
                    { mine: true, text: 'yo' },
                    { mine: true, text: 'whats up' },
                    { mine: false, text: 'nm' }
                ],
                []
            ]) {
                const messages = messagesOf({ ...prompt, talk });
                assert.equal(messages[0].role, 'user');
                assert.equal(messages.at(-1)!.role, 'user');
                messages.forEach(({ role }, i) => assert(i === 0 || role !== messages[i - 1].role, JSON.stringify(messages)));
            }
        }
    }
];

export default scenarios;
