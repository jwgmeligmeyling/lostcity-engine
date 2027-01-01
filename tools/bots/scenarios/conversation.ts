import assert from 'node:assert/strict';

import type BotType from '#/bots/Bot.js';
import { PlayerOption } from '#/bots/body/Hands.js';
import { fallbackFor, refusalsFor } from '#/bots/cortex/fallback.js';
import { nonsenseIn } from '#/bots/cortex/sense.js';
import { npcName, objId } from '#/bots/ids.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import type { Prompt } from '#/bots/llm/Model.js';
import ThinkTank from '#/bots/llm/ThinkTank.js';
import { describeMonsters } from '#/bots/lore/danger.js';
import { rest, until } from '#/bots/nervous/Flow.js';
import { trade, tradePartner } from '#/bots/skills/trade.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';
import { type Lab, NEWCOMER, type Scenario, type Setup } from '#tools/bots/harness.js';

/*
 * What it is like for a new player to talk to somebody who is busy: do they notice, do they answer, does it make sense,
 * and do they do what they say. The model is a script that only writes text, the way small ones do.
 */

const HUMAN = 'Grandpa Axe';
const GOBLINS: [number, number] = [3250, 3240];
const STRONG = { attack: 45, strength: 45, defence: 40, hitpoints: 45 };

const spawnNewcomer = (lab: Lab, setup: Setup = {}) => lab.spawn({ name: HUMAN, puppet: true, stats: NEWCOMER, inv: [], worn: [], bank: [], at: [GOBLINS[0] + 1, GOBLINS[1]], ...setup });
const spawnFighter = (lab: Lab, setup: Setup = {}) =>
    lab.spawn({ name: 'Mithblade9', archetype: 'fighter', stats: STRONG, inv: ['lobster:5'], worn: ['adamant_scimitar', 'mithril_chainbody', 'mithril_platelegs'], bank: [], at: GOBLINS, activity: 'hanging out', ...setup });

function* stayPut() {
    while (true) {
        yield { ticks: 5 };
    }
}

/** Whether somebody is turned towards somebody else. */
const isFacing = ({ player }: BotType, { player: other }: BotType) => player.faceAngleX === CoordGrid.fine(other.x, other.width) && player.faceAngleZ === CoordGrid.fine(other.z, other.length);

const xpOf = (bot: BotType) => bot.player.stats.reduce((sum, xp) => sum + xp, 0);

/** Lets the model write lines, in turn. After the last one it keeps saying that. Returns everything it was asked. */
function write(lab: Lab, ...lines: string[]): Prompt[] {
    const read: Prompt[] = [];
    lab.tune(prompt => {
        read.push(prompt);
        return lines[Math.min(read.length, lines.length) - 1];
    });
    return read;
}

/** Says something and waits for whatever comes back. */
async function ask(lab: Lab, human: BotType, bot: BotType, text: string, ticks: number = 60): Promise<string> {
    const before = bot.mouth.count;
    human.mouth.say(text);
    await lab.expect(`an answer to "${text}"`, () => bot.mouth.count > before && !bot.mouth.isBusy, ticks);
    return bot.mouth.recent.at(-1)!;
}

const scenarios: Scenario[] = [
    {
        name: 'conversation: goes back and forth without saying a name every time',
        run: async lab => {
            const read = write(lab, 'pretty good, just trainin', 'nah there only lvl 2', 'cya');
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            await ask(lab, human, bot, 'hey whats up');
            await ask(lab, human, bot, 'are those goblins dangerous');
            await ask(lab, human, bot, 'k gotta go bye');
            assert.deepEqual(bot.mouth.recent, ['pretty good, just trainin', 'nah there only lvl 2', 'cya']);
            const talk = read.at(-1)!.talk!.filter(({ text }) => !text.startsWith('('));
            assert.deepEqual(
                talk.map(({ mine, text }) => [mine, text.toLowerCase()]),
                [
                    [false, 'hey whats up'],
                    [true, 'pretty good, just trainin'],
                    [false, 'are those goblins dangerous'],
                    [true, 'nah there only lvl 2'],
                    [false, 'k gotta go bye']
                ]
            );
        }
    },
    {
        name: 'conversation: the model only has to read what is new',
        run: async lab => {
            const read = write(lab, 'not much', 'im 53', 'since a few weeks');
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            await ask(lab, human, bot, 'hey whats up');
            await ask(lab, human, bot, 'what level are u');
            await ask(lab, human, bot, 'how long have u been playing');
            const texts = read.map(({ character, situation, talk = [] }) => [character, situation.slice(0, situation.indexOf('you write what you type back')), ...talk.map(({ text }) => text)].join('\n'));
            for (let i = 1; i < texts.length; i++) {
                assert(texts[i].startsWith(texts[i - 1]), `thought ${i} rewrites the past:\n${texts[i - 1]}\n\n${texts[i]}`);
            }
        }
    },
    {
        name: 'conversation: one of the crowd answers, not nobody and not everybody',
        run: async lab => {
            lab.tune(({ situation }) => (/sell stuff"?\s*$/i.test(situation) ? 'over at the bank' : ''));
            const human = await spawnNewcomer(lab);
            const crowd = [await spawnFighter(lab)];
            for (const [i, name] of ['Moon Looter', 'Iron Izzy', 'Willow Will'].entries()) {
                crowd.push(await spawnFighter(lab, { name, at: [GOBLINS[0] - 1 - i, GOBLINS[1] + 1] }));
            }
            human.mouth.say('where can i sell stuff');
            await lab.run(60);
            const answers = crowd.filter(bot => bot.mouth.recent.includes('over at the bank'));
            assert.equal(answers.length, 1, `${answers.length} of them answered`);
        }
    },
    {
        name: 'conversation: turns to whoever talks, and carries on afterwards',
        run: async lab => {
            write(lab, 'hey, just killin goblins');
            const bot = await spawnFighter(lab, { activity: 'training', order: { target: 'goblins', place: 'Goblins east of Lumbridge bridge' } });
            const human = await spawnNewcomer(lab);
            await lab.run(20);
            human.mouth.say('hey mithblade');
            // whoever is in a fight looks at that
            await lab.expect('eye contact', () => bot.player.target !== null || isFacing(bot, human), 20);
            await lab.expect('an answer', () => bot.mouth.count > 0, 60);
            const before = xpOf(bot);
            await lab.expect('the hunt to go on', () => xpOf(bot) > before, 400);
        }
    },
    {
        name: 'conversation: looks at whoever talks, also when they walk around',
        run: async lab => {
            write(lab, 'just chillin');
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, { script: stayPut });
            await lab.run(5);
            human.mouth.say('hey mithblade');
            await lab.expect('eye contact', () => isFacing(bot, human), 12);
            human.hands.walk(GOBLINS[0], GOBLINS[1] + 3);
            await lab.expect('the human to be on the other side', () => human.player.z === GOBLINS[1] + 3, 10);
            await lab.run(2);
            assert(isFacing(bot, human), 'they look the other way');
        }
    },
    {
        name: 'conversation: a second trade request is not ignored, whatever is after them',
        run: async lab => {
            write(lab, 'wat do u need');
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, { script: stayPut });
            const goblin = bot.eyes.npcs(npc => npcName(npc.type) === 'Goblin')[0];
            assert(goblin, 'there is no goblin around');
            let windows = 0;
            human.mind.interrupt({
                name: 'trading',
                priority: 200,
                *flow() {
                    for (; windows < 2; windows++) {
                        human.hands.usePlayer(bot.player, PlayerOption.TRADE);
                        yield* until(() => tradePartner(human) === bot.player, 15);
                        if (!tradePartner(human)) {
                            return;
                        }
                        // it comes after the bot, which is the end of this trade
                        Object.defineProperty(goblin, 'target', { configurable: true, get: () => bot.player, set: () => {} });
                        bot.senses.lastHurt = World.currentTick + 1;
                        human.hands.closeInterface();
                        yield* rest(5);
                    }
                }
            });
            try {
                await lab.expect('two trade windows', () => windows === 2, 60);
            } finally {
                Reflect.deleteProperty(goblin, 'target');
                goblin.target = null;
            }
        }
    },
    {
        name: 'conversation: says something true when the model has nothing to say',
        run: async lab => {
            write(lab, '');
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            const answer = await ask(lab, human, bot, 'where do i get a pickaxe?');
            assert(
                fallbackFor(bot, 'where do i get a pickaxe?').some(line => line === answer),
                answer
            );
            const confession = await ask(lab, human, bot, 'are u a bot?');
            assert(/computer player/.test(confession), confession);
        }
    },
    {
        name: 'conversation: never chants, whatever the model comes up with',
        run: async lab => {
            const lines = ['w00t goblins are gonna kill us', 'w00t the goblins r gonna kill us!!', 'w00t bro goblins gonna kill us lol'];
            let thoughts = 0;
            lab.tune(() => lines[thoughts++ % lines.length]);
            await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, { activity: 'training', order: { target: 'goblins', place: 'Goblins east of Lumbridge bridge' } });
            for (let i = 0; i < 30; i++) {
                bot.cortex['wondering'] = true;
                await lab.run(50);
            }
            assert(bot.mouth.count <= 1, bot.mouth.recent.join(' / '));
        }
    },
    {
        name: 'conversation: knows what is dangerous, and for whom',
        run: async lab => {
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            const monsters = describeMonsters(bot, human.player).join('\n');
            assert(/goblin \(level [^)]*no danger to you at all/.test(monsters), monsters);
            assert(nonsenseIn(bot, 'omg the goblins are gonna kill us', human.player));
            assert(nonsenseIn(bot, 'im level 99 attack', human.player));
            for (const fine of ['careful, goblins can kill u at ur lvl', 'goblins are easy m8', 'im level 45 attack', 'dragons would kill us', 'haha a goblin killed me once when i was new']) {
                assert.equal(nonsenseIn(bot, fine, human.player), null, fine);
            }
        }
    },
    {
        name: 'conversation: does not say what makes no sense, and thinks again',
        run: async lab => {
            const read = write(lab, 'omg run the goblins will kill us', 'nah there lvl 2, easy');
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            assert.equal(await ask(lab, human, bot, 'are those goblins dangerous'), 'nah there lvl 2, easy');
            assert.equal(read.length, 2);
        }
    },
    {
        name: 'conversation: whoever says that they will help does it',
        run: async lab => {
            const read: Prompt[] = [];
            lab.tune(
                prompt => {
                    read.push(prompt);
                    const question = prompt.talk?.at(-1)?.text ?? '';
                    return question.match(/^\s*(\d+)[.):] .*\b(?:team|along|together)\b/im)?.[1] ?? 'sure il help u';
                },
                0,
                { followsUp: true }
            );
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            await ask(lab, human, bot, 'can u help me out? im a noob');
            await lab.expect('a team', () => bot.party.members.size > 0, 60);
        }
    },
    {
        name: 'conversation: gives a new player gear, and accepts their trade',
        run: async lab => {
            write(lab, 'sure trade me');
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, { inv: ['lobster:6', 'iron_scimitar', 'bronze_med_helm'] });
            await ask(lab, human, bot, 'got any spare gear for a noob?');
            let result = '';
            human.mind.interrupt({
                name: 'trading',
                priority: 200,
                *flow() {
                    result = yield* trade(human, bot.player, { give: [], fair: theirs => theirs.some(({ id }) => id === objId('iron_scimitar')), patience: 60 });
                }
            });
            await lab.expect('the end of the trade', () => result !== '', 120);
            assert.equal(result, 'done');
            assert(human.pack.has('iron_scimitar'), 'no scimitar');
            assert(!human.pack.has('adamant_scimitar') && bot.player.slot !== -1);
        }
    },
    {
        name: 'conversation: gets gear from the bank for a new player, whatever is in the way',
        run: async lab => {
            write(lab, 'sure, got some stuff in my bank');
            const bot = await spawnFighter(lab, {
                inv: ['lobster:20'],
                worn: ['adamant_scimitar', 'mithril_chainbody', 'mithril_platelegs', 'mithril_full_helm', 'mithril_sq_shield'],
                bank: ['iron_scimitar', 'lobster:60'],
                activity: 'training',
                order: { target: 'goblins', place: 'Goblins east of Lumbridge bridge' }
            });
            const before = xpOf(bot);
            await lab.expect('a fight', () => xpOf(bot) > before, 200);
            // healthy enough to survive the goblins, and nobody who they gave something before
            const human = await spawnNewcomer(lab, { name: `Noob${World.currentTick}`, stats: { hitpoints: 40 }, at: [bot.player.x + 1, bot.player.z] });
            await lab.run(3);
            human.mouth.say('mithblade got any spare gear for a noob?');
            await lab.run(10);
            // what goblins leave behind would do as a present as well
            for (const { id, count } of bot.pack.items(type => type.debugname !== 'lobster')) {
                bot.pack.inventory.remove(id, count);
            }
            let result = '';
            human.mind.interrupt({
                name: 'trading',
                priority: 200,
                *flow() {
                    // they walk off to the bank and come back
                    while (result !== 'done') {
                        result = yield* trade(human, bot.player, { give: [], fair: theirs => theirs.some(({ id }) => id === objId('iron_scimitar')), patience: 60 });
                        yield* rest(5);
                    }
                }
            });
            await lab.expect('a present', () => result === 'done', 400);
            assert(human.pack.has('iron_scimitar'));
            assert(
                bot.mouth.recent.some(line => /bank/.test(line)),
                bot.mouth.recent.join(' / ')
            );
        }
    },
    {
        name: 'conversation: a question in the middle of a trade gets gear and an answer',
        run: async lab => {
            lab.tune(prompt => (/together/i.test(prompt.talk?.at(-1)?.text ?? '') ? 'sure lets do it' : 'wat u need'));
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, { bank: ['iron_scimitar', 'lobster:60'] });
            human.mind.interrupt({
                name: 'trading',
                priority: 200,
                *flow() {
                    while (true) {
                        yield* trade(human, bot.player, { give: [], fair: () => false, patience: 60 });
                        yield* rest(5);
                    }
                }
            });
            await lab.expect('a trade window', () => human.hands.isOpen('trademain'), 40);
            human.mouth.say('got any spare gear? then we can kill goblins together');
            await lab.expect('to hear about the bank', () => bot.mouth.recent.some(line => line.includes('bank')), 30);
            await lab.expect('an answer', () => bot.mouth.recent.includes('sure lets do it'), 60);
        }
    },
    {
        name: 'conversation: accepts a trade at once, also out of the blue',
        run: async lab => {
            write(lab, 'wat u need');
            const human = await spawnNewcomer(lab);
            await spawnFighter(lab, { activity: 'training', order: { target: 'goblins', place: 'Goblins east of Lumbridge bridge' } }).then(async bot => {
                await lab.run(10);
                human.mind.interrupt({
                    name: 'trading',
                    priority: 200,
                    *flow() {
                        yield* trade(human, bot.player, { give: [], fair: () => false, patience: 40 });
                    }
                });
                await lab.expect('a trade window', () => human.hands.isOpen('trademain'), 40);
                await lab.expect('a word about it', () => bot.mouth.recent.includes('wat u need'), 40);
            });
        }
    },
    {
        name: 'conversation: a slow model asks once what a trade is about',
        run: async lab => {
            const waiting: (() => void)[] = [];
            let thoughts = 0;
            const usage = { input: 0, cached: 0, output: 0 };
            lab.manager.tank = new ThinkTank(
                { label: 'a slow model', think: () => new Promise(resolve => waiting.push(() => resolve({ text: thoughts++ ? 'got any lobs?' : 'wat u need', calls: [], usage }))) },
                { callsPerMinute: 1e6, concurrency: 1, dailyTokens: 0 }
            );
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, { script: stayPut });
            human.mind.interrupt({
                name: 'trading',
                priority: 200,
                *flow() {
                    yield* trade(human, bot.player, { give: [], fair: () => false, patience: 200 });
                }
            });
            await lab.expect('a trade window', () => human.hands.isOpen('trademain'), 40);
            await lab.run(30);
            waiting.shift()?.();
            await lab.expect('a question', () => bot.mouth.count === 1, 20);
            for (let i = 0; i < 20; i++) {
                waiting.shift()?.();
                await lab.run(1);
            }
            assert.deepEqual(bot.mouth.recent, ['wat u need']);
        }
    },
    {
        name: 'conversation: says hi once to somebody who stops next to them, and knows that afterwards',
        run: async lab => {
            const read: Prompt[] = [];
            lab.tune(prompt => {
                read.push(prompt);
                return /never talked/.test(prompt.talk?.at(-1)?.text ?? '') ? 'yo wats up' : 'just chillin';
            });
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, { name: `Greeter${World.currentTick}`, persona: { chatty: 1, friendly: 1 }, script: stayPut });
            bot.chance = () => true;
            await lab.expect('a greeting', () => bot.mouth.recent.includes('yo wats up'), 80);
            await lab.run(150);
            assert.equal(bot.mouth.count, 1, bot.mouth.recent.join(' / '));
            await ask(lab, human, bot, 'nm, u?');
            assert.equal(bot.mouth.recent.at(-1), 'just chillin');
            assert(
                read.at(-1)!.talk!.some(({ mine, text }) => mine && text === 'yo wats up'),
                JSON.stringify(read.at(-1)!.talk)
            );
        }
    },
    {
        name: 'conversation: whoever only speaks when spoken to has no remarks to make',
        run: async lab => {
            // the last one is about a fight with a human, which is as urgent as an answer to one
            const happenings: [RegExp, string, (bot: BotType) => void][] = [
                [/reached level 46/, 'finally, 46 attack', bot => bot.cortex.perceive({ kind: 'level', stat: PlayerStat.ATTACK, level: 46 })],
                [/a nice one/, 'omg a rune scimmy', bot => bot.cortex.ponder('You just got a rune scimitar. That is a nice one.', Urgency.BANTER)],
                [/walks past/, 'look at that cow go', bot => bot.cortex.ponder('A cow walks past. You could say something about that.', Urgency.MUSING)],
                [/just died/, 'noo my stuff', bot => bot.cortex.perceive({ kind: 'death' })],
                [/killed Moon Looter/, 'gf moon looter', bot => bot.cortex.ponder('You killed Moon Looter in the wilderness.', Urgency.HUMAN)]
            ];
            const asked: string[] = [];
            lab.tune(({ talk }) => {
                const text = talk?.at(-1)?.text ?? '';
                asked.push(text);
                return happenings.find(([pattern]) => pattern.test(text))?.[1] ?? (/what is new/i.test(text) ? 'not a lot' : '');
            });
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, { name: `Silent${World.currentTick}`, persona: { chatty: 1, friendly: 1 }, script: stayPut });
            bot.chance = () => true;
            const remarks = async (list: typeof happenings, reaction: string = '') => {
                const before = bot.mouth.count;
                for (const [, , happen] of list) {
                    if (reaction) {
                        human.mouth.say(reaction);
                    }
                    // nobody makes one remark right after the other
                    await lab.run(60);
                    happen(bot);
                    await lab.run(30);
                }
                return bot.mouth.recent.slice(bot.mouth.recent.length - (bot.mouth.count - before));
            };
            const { chattiness } = Environment.bots;
            try {
                Environment.bots.chattiness = 0;
                assert.deepEqual(await remarks(happenings), []);
                assert.deepEqual(asked, [], 'thinks about things that it is not going to say');
                assert(
                    bot.cortex.journal.recent().some(({ text }) => text.includes('you reached level 46 attack')),
                    'does not know what happened'
                );
                assert.equal(await ask(lab, human, bot, 'what is new'), 'not a lot');

                // friends want to know
                bot.party.join(human.player);
                assert.deepEqual(await remarks(happenings.slice(1, 2)), ['omg a rune scimmy']);
                bot.party.leave();

                // somebody who gets no reaction takes the hint
                Environment.bots.chattiness = chattiness;
                const said = await remarks([happenings[0], ...happenings.slice(2)], 'lol');
                for (const line of ['finally, 46 attack', 'look at that cow go', 'noo my stuff', 'gf moon looter']) {
                    assert(said.includes(line), `did not say "${line}": ${said.join(' / ')}`);
                }
            } finally {
                Environment.bots.chattiness = chattiness;
            }
        }
    },
    {
        name: 'conversation: a slow model reads ahead when somebody stops next to them',
        run: async lab => {
            const read: Prompt[] = [];
            const tank = new ThinkTank(
                {
                    label: 'a slow model',
                    readsAhead: true,
                    think: async prompt => {
                        read.push(prompt);
                        return { text: prompt.isRehearsal ? '' : 'not much', calls: [], usage: { input: 0, cached: 0, output: 0 } };
                    }
                },
                { callsPerMinute: 1e6, concurrency: 1, dailyTokens: 0 }
            );
            Object.assign(tank.stats, { thoughts: 100, milliseconds: 900_000 });
            lab.manager.tank = tank;
            const bot = await spawnFighter(lab, { script: stayPut });
            await spawnFighter(lab, { name: 'Iron Izzy', at: [GOBLINS[0] - 4, GOBLINS[1]], script: stayPut });
            await lab.run(20);
            assert.equal(read.filter(({ isRehearsal }) => isRehearsal).length, 0, 'nobody is there');
            const human = await spawnNewcomer(lab);
            await lab.run(20);
            const rehearsals = read.filter(({ isRehearsal }) => isRehearsal);
            assert.equal(rehearsals.length, 1, `${rehearsals.length} of them read ahead`);
            assert(rehearsals[0].character.includes('Mithblade9'), rehearsals[0].character);
            await ask(lab, human, bot, 'hey whats up');
            const { character, situation, talk } = read.at(-1)!;
            assert.deepEqual([character, situation], [rehearsals[0].character, rehearsals[0].situation]);
            assert(talk!.at(-1)!.text.endsWith('Hey whats up'));
        }
    },
    {
        name: 'conversation: a question is not forgotten when something else comes up',
        run: async lab => {
            // the event says that there is no need to talk, but the question is still there
            lab.tune(prompt => (/worth saying/.test(prompt.talk?.at(-1)?.text ?? '') ? 'nothing' : 'im 41'), 10);
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            human.mouth.say('what lvl are u');
            await lab.expect('them to hear it', () => bot.cortex['reasons'].some(({ about }) => about === HUMAN), 20);
            bot.cortex.ponder(`${HUMAN} closed the trade window.`, Urgency.HUMAN, { about: HUMAN });
            await lab.expect('an answer', () => bot.mouth.recent.includes('im 41'), 60);
        }
    },
    {
        name: 'conversation: a tool that fails does not cost them the answer',
        run: async lab => {
            const read: Prompt[] = [];
            const tank = new ThinkTank(
                {
                    label: 'a script',
                    think: async prompt => {
                        read.push(prompt);
                        const isFollowUp = prompt.talk?.at(-1)?.text.startsWith('(What do you do now?') ?? false;
                        return { text: isFollowUp ? '1' : 'im 41', calls: isFollowUp ? [] : [{ name: 'look_up', input: { subject: 'zzqx' } }], usage: { input: 0, cached: 0, output: 0 } };
                    }
                },
                { callsPerMinute: 1e6, concurrency: 1, dailyTokens: 0 }
            );
            lab.manager.tank = tank;
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            assert.equal(await ask(lab, human, bot, 'what lvl are u'), 'im 41');
            await lab.run(20);
            assert.equal(read.length, 1, `${read.length} thoughts`);
        }
    },
    {
        name: 'conversation: says so when it does not work out',
        run: async lab => {
            // it keeps trying the same thing and has nothing to say
            lab.tune(() => [{ name: 'follow', input: { player: 'Zezima' } }]);
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            const answer = await ask(lab, human, bot, 'pls go with zezima');
            assert(refusalsFor(bot).includes(answer), answer);
        }
    },
    {
        name: 'conversation: says something when the model breaks down',
        run: async lab => {
            let thoughts = 0;
            lab.manager.tank = new ThinkTank(
                {
                    label: 'a broken model',
                    think: async () => {
                        thoughts++;
                        throw new Error('no');
                    }
                },
                { callsPerMinute: 1e6, concurrency: 1, dailyTokens: 0 }
            );
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            human.mouth.say('mithblade where do i get a pickaxe?');
            await lab.expect('a first attempt', () => thoughts > 0, 60);
            // this is in seconds, and time goes faster here
            lab.manager.tank['pausedUntil'] = 0;
            await lab.expect('anything', () => bot.mouth.recent.length > 0, 60);
            assert.equal(thoughts, 2);
            assert(fallbackFor(bot, 'where do i get a pickaxe?').includes(bot.mouth.recent[0]), bot.mouth.recent[0]);
        }
    },
    {
        name: 'conversation: does what it says, also when the model failed the first time',
        run: async lab => {
            let thoughts = 0;
            lab.manager.tank = new ThinkTank(
                {
                    label: 'a model with a hiccup',
                    think: async prompt => {
                        if (++thoughts === 1) {
                            throw new Error('no');
                        }
                        const question = prompt.talk?.at(-1)?.text ?? '';
                        return { text: question.match(/^\s*(\d+)[.):] .*\b(?:team|along|together)\b/im)?.[1] ?? 'sure il help u', calls: [], usage: { input: 0, cached: 0, output: 0 } };
                    }
                },
                { callsPerMinute: 1e6, concurrency: 1, dailyTokens: 0 }
            );
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            human.mouth.say('mithblade can u help me out? im a noob');
            await lab.expect('a first attempt', () => thoughts > 0, 60);
            lab.manager.tank['pausedUntil'] = 0;
            await lab.expect('a team', () => bot.party.members.size > 0, 100);
        }
    },
    {
        name: 'conversation: answers what was said while the model was still loading',
        run: async lab => {
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            lab.tune(() => 'hey, just woke up');
            lab.manager.tank['asleep'] = true;
            await lab.run(5);
            human.mouth.say('hey mithblade');
            await lab.run(20);
            assert.equal(bot.mouth.count, 0);
            lab.manager.tank['asleep'] = false;
            await lab.expect('an answer', () => bot.mouth.recent.includes('hey, just woke up'), 60);
        }
    },
    {
        name: 'conversation: knows what it is doing for them',
        run: async lab => {
            const read: Prompt[] = [];
            lab.tune(
                prompt => {
                    read.push(prompt);
                    const last = prompt.talk?.at(-1)?.text ?? '';
                    return last.match(/^\s*(\d+)[.):] .*\bVarrock\b/im)?.[1] ?? (/coming/.test(last) ? 'yea omw' : 'k');
                },
                0,
                { followsUp: true }
            );
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab);
            await ask(lab, human, bot, 'meet me at varrock bank');
            await lab.expect('them to leave', () => bot.cortex.journal.recent(20).some(({ text }) => /on your way to .*varrock/i.test(text)), 60);
            human.mouth.whisper('mithblade9', 'u coming?');
            await lab.expect('an answer', () => bot.memory.conversation(HUMAN, 9).some(({ text }) => text === 'yea omw'), 60);
            const known = JSON.stringify(read.findLast(({ talk }) => /coming/.test(talk?.at(-1)?.text ?? '')));
            assert(/on your way to .*varrock/i.test(known), known);
        }
    },
    {
        name: 'conversation: gives once, not again for every thank you',
        run: async lab => {
            write(lab, 'np');
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, { inv: ['lobster:6', 'iron_scimitar', 'bronze_med_helm', 'bronze_sword'] });
            await ask(lab, human, bot, 'got any spare gear for a noob?');
            const barter = async (wants: string | null) => {
                let result = '';
                human.mind.interrupt({
                    name: 'trading',
                    priority: 200,
                    *flow() {
                        result = yield* trade(human, bot.player, { give: [], fair: theirs => wants !== null && theirs.some(({ id }) => id === objId(wants)), patience: 30 });
                    }
                });
                await lab.expect('the end of the trade', () => result !== '', 160);
                return result;
            };
            assert.equal(await barter('iron_scimitar'), 'done');
            await ask(lab, human, bot, 'omg thx ur the best');
            const before = bot.pack.count('lobster') + bot.pack.count('bronze_sword');
            assert.notEqual(await barter('lobster'), 'done');
            assert.equal(bot.pack.count('lobster') + bot.pack.count('bronze_sword'), before);
        }
    },
    {
        name: 'conversation: a talk after a long silence begins with how things are now',
        run: async lab => {
            const read = write(lab, 'not much', 'just chillin');
            const human = await spawnNewcomer(lab);
            const bot = await spawnFighter(lab, {
                script: stayPut
            });
            await ask(lab, human, bot, 'hey whats up');
            await lab.run(320);
            bot.pack.inventory.add(objId('rune_scimitar'), 1);
            await ask(lab, human, bot, 'mithblade whats up now');
            assert(!/rune scimitar/i.test(read[0].situation), read[0].situation);
            assert(/rune scimitar/i.test(read.at(-1)!.situation), read.at(-1)!.situation);
        }
    }
];

export default scenarios;
