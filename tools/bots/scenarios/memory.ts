import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

import type BotType from '#/bots/Bot.js';
import { invId, objId } from '#/bots/ids.js';
import type { ToolCall } from '#/bots/llm/Model.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { trade } from '#/bots/skills/trade.js';
import { type Lab, type Scenario, type Setup, World } from '#tools/bots/harness.js';

const HUMAN = 'Grandpa Axe';
const LUMBRIDGE: [number, number] = [3222, 3218];
const FIGHTER = { attack: 40, strength: 40, defence: 40, hitpoints: 40, woodcutting: 30 };

const call = (name: string, input: Record<string, unknown> = {}): ToolCall => ({ name, input });
const say = (text: string) => call('say', { text });

/** Answers with these tools once it reads something in what is going on right now. Returns everything it got to read. */
function respond(lab: Lab, answers: [when: RegExp, calls: () => ToolCall[]][], ticks: number = 0): string[] {
    const read: string[] = [];
    lab.tune(({ situation }) => {
        read.push(situation);
        const now = situation.slice(situation.lastIndexOf('# Now'));
        return answers.find(([when]) => when.test(now))?.[1]() ?? [];
    }, ticks);
    return read;
}

const spawnHuman = (lab: Lab, setup: Setup = {}) => lab.spawn({ name: HUMAN, puppet: true, stats: FIGHTER, inv: [], worn: [], bank: [], at: LUMBRIDGE, ...setup });
/** Stays around, or else it may be out of earshot halfway through a conversation. */
const spawnFriend = (lab: Lab, name: string, setup: Setup = {}) =>
    lab.spawn({ name, stats: FIGHTER, inv: ['bronze_axe'], worn: [], bank: [], at: [3223, 3219], ...setup, ...(setup.activity === 'hanging out' && { order: { place: 'Lumbridge castle courtyard' } }) });

/** Says something and waits for the answer. */
async function chat(lab: Lab, human: BotType, bot: BotType, text: string, answer: string): Promise<void> {
    human.mouth.say(text);
    await lab.expect(`"${answer}" for an answer`, () => bot.mouth.recent.includes(answer), 100);
}

/** What a bot was told about somebody the last time that it had to think about something they said. */
function bond(read: string[], about: string): string {
    const situation = read.findLast(text => text.includes(about)) ?? '';
    const start = situation.indexOf(`# You and ${HUMAN}`);
    assert(start !== -1, `nothing about ${HUMAN} in: ${situation}`);
    return situation.slice(start, situation.indexOf('\n\n', start));
}

const scenarios: Scenario[] = [
    {
        name: 'memory: knows what it was talking about, no matter what happened since',
        run: async lab => {
            const read = respond(lab, [
                [/what was i/, () => [say('ur rune plate lol')]],
                [/saving for/, () => [say('nice, how much u got so far')]]
            ]);
            const human = await spawnHuman(lab);
            const bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            await chat(lab, human, bot, 'mithblade im saving for a rune plate', 'nice, how much u got so far');
            for (let i = 0; i < 40; i++) {
                bot.cortex.journal.add(`Noisy Nick says: selling lobbies ${i}`);
            }
            await lab.run(10);
            await chat(lab, human, bot, 'mithblade what was i saving for', 'ur rune plate lol');
            const known = read.findLast(text => text.includes('what was i saving for')) ?? '';
            assert(known.includes(`${HUMAN} says to you: "Mithblade im saving for a rune plate"`) && known.includes('you: nice, how much u got so far'), known);
        }
    },
    {
        name: 'memory: a restart of the server does not end a conversation',
        run: async lab => {
            const read = respond(lab, [
                [/what was i/, () => [say('ur rune plate lol')]],
                [/saving for/, () => [say('nice, how much u got so far')]]
            ]);
            let human = await spawnHuman(lab);
            let bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            await chat(lab, human, bot, 'mithblade im saving for a rune plate', 'nice, how much u got so far');
            const xp = [...bot.player.stats];

            await lab.restart(180);
            human = await lab.welcomeBack(HUMAN, { puppet: true });
            bot = await lab.welcomeBack('Mithblade9');
            assert.deepEqual([...bot.player.stats], xp, 'lost levels');
            assert(bot.cortex.journal.read().includes('just now: you logged in again, you left 3 hours ago'), bot.cortex.journal.read().join('\n'));
            bot.life.stop();
            await chat(lab, human, bot, 'mithblade what was i saving for', 'ur rune plate lol');
            const known = bond(read, 'what was i saving for');
            assert(known.includes('3 hours ago:') && known.includes(`${HUMAN}: Mithblade im saving for a rune plate`) && known.includes('you: nice, how much u got so far'), known);
        }
    },
    {
        name: 'memory: a team goes on after a restart, with the plan and everything',
        run: async lab => {
            const read = respond(lab, [[/lets kill/, () => [call('team_up', { player: HUMAN, plan: 'kill cows' }), say('sure lets go')]]]);
            let human = await spawnHuman(lab);
            let bot = await spawnFriend(lab, 'Mithblade9');
            const { activities } = await import('#/bots/life/activities/index.js');
            bot.life.start(
                activities.find(({ name }) => name === 'woodcutting')!,
                { target: 'oak' }
            );
            await lab.expect('the bot to cut wood', () => bot.life.activity?.name === 'woodcutting', 60);
            await chat(lab, human, bot, 'mithblade lets kill cows', 'sure lets go');
            assert(bot.party.isMember(human.player));

            await lab.restart();
            bot = await lab.welcomeBack('Mithblade9');
            assert(bot.party.members.has('grandpa_axe') && bot.party.isFollowing, 'forgot about the team');
            await lab.run(100);
            // back a minute later, and somewhere else
            human = await lab.welcomeBack(HUMAN, { puppet: true });
            human.player.teleJump(3233, 3230, 0);
            await lab.expect('the bot to go to the human', () => bot.eyes.sees(human.player) && bot.eyes.distanceTo(human.player) <= 3, 100);
            assert(
                read.some(text => text.includes('is back in the game, and you were going to kill cows together')),
                read.at(-1)
            );
            assert(read.at(-1)?.includes('What you agreed to do together: kill cows.'), read.at(-1));
            bot.party.leave();
            await lab.expect('the bot to go on with its trees', () => bot.life.activity?.name === 'woodcutting', 60);
        }
    },
    {
        name: 'memory: does not wait forever for somebody who stays away after a restart',
        run: async lab => {
            const human = await spawnHuman(lab);
            let bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            bot.party.join(human.player, { plan: 'kill cows' });
            await lab.run(600);
            await lab.restart();
            bot = await lab.welcomeBack('Mithblade9');
            await lab.run(600);
            assert.equal(bot.party.members.size, 1);
            await lab.expect('the bot to carry on', () => bot.party.members.size === 0, 1200);
            assert(bot.memory.recall(HUMAN)?.notes.includes('you teamed up with them before, to kill cows'), JSON.stringify(bot.memory.recall(HUMAN)));
        }
    },
    {
        name: 'memory: a good night is the end of a team, not of a friendship',
        run: async lab => {
            const human = await spawnHuman(lab);
            let bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            bot.party.join(human.player);
            bot.memory.note(HUMAN, 'likes cheese');
            bot.player.requestLogout = true;
            await lab.expect('the bot to leave', () => !lab.manager.bots.includes(bot), 50);
            await lab.run(3);
            bot = await lab.welcomeBack('Mithblade9');
            assert.equal(bot.party.members.size, 0);
            assert(bot.memory.recall(HUMAN)?.notes.includes('likes cheese'));
        }
    },
    {
        name: 'memory: whoever knows a human is there first after a restart',
        run: async lab => {
            const human = await spawnHuman(lab);
            const names = ['Mithblade9', 'Oaky Oscar', 'Fishy Fred'];
            for (const name of names) {
                const bot = await spawnFriend(lab, name, { activity: 'hanging out' });
                bot.party.join(human.player);
            }
            for (let i = 0; i < 12; i++) {
                await lab.spawn({ activity: 'hanging out' });
            }
            await lab.restart();
            lab.manager.target = 6;
            await lab.expect('all of them', () => names.every(name => lab.manager.find(name)), 100);
        }
    },
    {
        name: 'memory: keeps what is worth keeping of a conversation',
        run: async lab => {
            const read = respond(lab, [
                [/says to you/, () => [say('lol')]],
                [/is over for now/, () => [call('remember', { player: HUMAN, note: 'wants to do the dragon quest on saturday' }), say('nobody should hear this')]]
            ]);
            const human = await spawnHuman(lab);
            const bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            for (const text of ['hey mithblade', 'mithblade i want to do the dragon quest', 'mithblade saturday ok?']) {
                human.mouth.say(text);
                await lab.run(25);
            }
            await lab.expect('a note', () => bot.memory.recall(HUMAN)?.notes.includes('wants to do the dragon quest on saturday'), 300);
            await lab.run(20);
            assert(!bot.mouth.recent.includes('nobody should hear this'), 'thinks out loud');
            assert.equal(read.filter(text => text.includes('is over for now')).length, 1);
        }
    },
    {
        name: 'memory: a power cut does not take a conversation with it',
        run: async lab => {
            respond(lab, [[/says to you/, () => [say('nice m8')]]]);
            const human = await spawnHuman(lab);
            const bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            await chat(lab, human, bot, 'mithblade i got 99 cooking today', 'nice m8');
            await lab.run(26);
            const saved = JSON.parse(fs.readFileSync(path.join(lab.dir, 'accounts', 'mithblade9.json'), 'utf8'));
            const { talk } = saved.people.find(({ name }: { name: string }) => name === HUMAN);
            assert.deepEqual(
                talk.slice(-2).map(({ text }: { text: string }) => text),
                ['Mithblade i got 99 cooking today', 'nice m8']
            );
        }
    },
    {
        name: 'memory: shares the loot when asked, once',
        run: async lab => {
            const read = respond(lab, [
                [/did not work/, () => [say('u had ur share m8')]],
                [/share of the loot/, () => [call('trade', { player: HUMAN, give: 'share' }), say('sure here u go')]]
            ]);
            const human = await spawnHuman(lab);
            const bot = await spawnFriend(lab, 'Lootin Lou', { inv: ['rune_scimitar', 'coins:30000', 'big_bones:10'], activity: 'hanging out' });
            bot.party.join(human.player);
            await lab.run(3);
            for (const [item, count] of [
                ['coins', 2000],
                ['rune_scimitar', 1],
                ['big_bones', 10]
            ] as const) {
                bot.party.gained(objId(item), count);
            }
            const sitDown = () => {
                const outcome: { result?: string } = {};
                human.mind.interrupt({
                    name: 'trading',
                    priority: Priority.TRADE,
                    *flow() {
                        outcome.result = yield* trade(human, bot.player, { give: [], fair: theirs => theirs.length > 0, patience: 100 });
                    }
                });
                return outcome;
            };
            let outcome = sitDown();
            await chat(lab, human, bot, 'mithblade please trade me for ur share of the loot', 'sure here u go');
            await lab.expect('the share to change hands', () => outcome.result === 'done', 200);
            await lab.run(3);
            const { worth } = await import('#/bots/lore/prices.js');
            const items = human.player.getInventory(invId('inv'))!.items.filter(item => item !== null);
            const got = items.reduce((sum, item) => sum + worth(item.id, item.count), 0);
            const half = (worth(objId('rune_scimitar')) + 2000 + worth(objId('big_bones'), 10)) / 2;
            assert(Math.abs(got - half) < 500, `got ${got} instead of ${half}`);
            assert(bot.pack.has('rune_scimitar'), 'gave away what can not be divided');
            // the server can stop at any moment, and nobody should have their share twice or not at all
            const { default: Memory } = await import('#/bots/social/Memory.js');
            const saved = new Memory(JSON.parse(fs.readFileSync(path.join(lab.dir, 'accounts', 'lootin_lou.json'), 'utf8')));
            assert(saved.haul.dueTo('grandpa_axe') < 1, 'the trade was not saved');
            assert(
                read.some(text => text.includes('Loot that you picked up with others')),
                read.at(-1)
            );

            outcome = sitDown();
            await chat(lab, human, bot, 'where is my share of the loot', 'u had ur share m8');
            await lab.run(20);
            assert.notEqual(outcome.result, 'done');
            assert(
                bot.cortex.journal.read().some(line => line.includes('had their part already')),
                bot.cortex.journal.read().join('\n')
            );
        }
    },
    {
        name: 'memory: remembers both sides of what was whispered, and that it was',
        run: async lab => {
            const read = respond(lab, [
                [/what did u say/i, () => [say('ask me later')]],
                [/whispered to you/, () => [call('say', { text: 'sure m8 tomorrow it is', to: HUMAN })]]
            ]);
            const human = await spawnHuman(lab);
            const bot = await spawnFriend(lab, 'Whisper Wes', { activity: 'hanging out' });
            human.mouth.whisper('whisper_wes', 'wanna do dragons tomorrow');
            await lab.expect('an answer', () => bot.memory.conversation(HUMAN, 9).length === 2, 100);
            assert.equal(bot.memory.recall('grandpa_axe'), null, 'thinks that they are two people');
            bot.cortex.journal.clear();
            await lab.run(120);
            human.mouth.whisper('whisper_wes', 'what did u say about it');
            await lab.expect('an answer', () => bot.memory.conversation(HUMAN, 9).at(-1)?.text === 'ask me later', 100);
            assert(!bot.mouth.recent.includes('ask me later'), 'said it out loud');
            const known = read.findLast(text => text.includes('hat did u say about it')) ?? '';
            assert(known.includes(`${HUMAN} whispered to you: "Wanna do dragons tomorrow"`) && known.includes('you: sure m8 tomorrow it is'), known);
        }
    },
    {
        name: 'memory: knows who a promise was made to',
        run: async lab => {
            respond(lab, [
                [/omg this lag/, () => []],
                [/borrow 5k/, () => [say('ok i will give u 5k')]]
            ]);
            const human = await spawnHuman(lab);
            const other = await spawnHuman(lab, { name: 'Uncle Bob', at: [3221, 3219] });
            const bot = await spawnFriend(lab, 'Promise Pat', { activity: 'hanging out', persona: { chatty: 1 } });
            await chat(lab, human, bot, 'promise can i borrow 5k', 'ok i will give u 5k');
            const said = bot.memory.conversation(HUMAN, 9).length;
            other.mouth.say('omg this lag');
            await lab.run(20);
            bot.mouth.recent.length = 0;
            await chat(lab, human, bot, 'promise so can i borrow 5k or not', 'ok i will give u 5k');
            await lab.run(5);
            assert(bot.memory.conversation(HUMAN, 9).length > said);
            assert(!bot.memory.conversation('Uncle Bob', 9).some(line => line.mine), JSON.stringify(bot.memory.recall('Uncle Bob')));
            assert(!bot.cortex.isForMe(other.player, 'anyway gtg cook'), 'thinks that everything Bob says is for him');
        }
    },
    {
        name: 'memory: a slow model does not make it forget its own answers',
        run: async lab => {
            respond(
                lab,
                [
                    [/what lvl r u/, () => [say('45 str lol')]],
                    [/Whats ur name again/, () => [say('its slowpoke m8')]]
                ],
                120
            );
            const human = await spawnHuman(lab);
            const bot = await spawnFriend(lab, 'Slowpoke Sue', { activity: 'hanging out' });
            // with somebody else around, it is not obvious who the human is talking to
            await spawnHuman(lab, { name: 'Uncle Bob', at: [3221, 3219] });
            human.mouth.say('slowpoke what lvl r u');
            await lab.expect('an answer', () => bot.mouth.recent.includes('45 str lol'), 200);
            await lab.run(20);
            human.mouth.say('whats ur name again');
            await lab.expect('another answer', () => bot.mouth.recent.includes('its slowpoke m8'), 200);
            assert.deepEqual(
                bot.memory.conversation(HUMAN, 9).map(({ mine, text }) => `${mine ? 'me' : 'them'}: ${text}`),
                ['them: Slowpoke what lvl r u', 'me: 45 str lol', 'them: Whats ur name again', 'me: its slowpoke m8']
            );
        }
    },
    {
        name: 'memory: shouting about lobsters does not wipe out a conversation',
        run: async lab => {
            respond(lab, [[/saving for/, () => [say('gl with that')]]]);
            const human = await spawnHuman(lab);
            const bot = await spawnFriend(lab, 'Shouty Shane', { activity: 'hanging out' });
            await chat(lab, human, bot, 'shouty im saving for a rune plate', 'gl with that');
            for (let i = 0; i < 5; i++) {
                bot.mouth.say(`selling lobs ${i}`, { isAdvert: true });
                await lab.run(12);
            }
            assert.deepEqual(
                bot.memory.conversation(HUMAN, 9).map(({ text }) => text),
                ['Shouty im saving for a rune plate', 'gl with that']
            );
        }
    },
    {
        name: 'memory: thinks about a conversation later when something else got in the way',
        run: async lab => {
            let tries = 0;
            const human = await spawnHuman(lab);
            const bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            await spawnHuman(lab, { name: 'Grandpa Axel', at: [3221, 3217] });
            lab.tune(({ situation }) => {
                if (situation.includes('is over for now') && ++tries < 2) {
                    throw new Error('something more important came up');
                }
                return situation.includes('is over for now') ? [call('remember', { note: 'likes dragons' })] : [];
            });
            for (const text of ['hey mithblade', 'mithblade i like dragons', 'mithblade u there?']) {
                human.mouth.say(text);
                await lab.run(15);
            }
            const { goal } = bot.memory;
            await lab.expect('a note', () => bot.memory.recall(HUMAN)?.notes.includes('likes dragons'), 1000);
            assert.equal(bot.memory.goal, goal, 'takes it for a goal of its own');
            assert.equal(tries, 2);
        }
    },
    {
        name: 'memory: always has room for somebody new',
        run: async () => {
            const { default: Memory } = await import('#/bots/social/Memory.js');
            const memory = new Memory();
            for (let i = 0; i < 200; i++) {
                memory.converse(`Human ${i}`, 'hello', { mine: false, human: true, whispered: false });
            }
            assert.equal(memory.conversation('Human 199', 9).length, 1, 'forgot who it is talking to');
            assert.equal(memory.recall('Human 0'), null);
            assert.equal(memory.everyone.length, 150);
        }
    },
    {
        name: 'memory: does not believe that it gave away what it still has after a power cut',
        run: async () => {
            const { default: Memory } = await import('#/bots/social/Memory.js');
            const memory = new Memory();
            const reload = () => new Memory(JSON.parse(JSON.stringify(memory)));
            const coins = objId('coins');
            memory.haul.add(coins, 20000, ['grandpa_axe']);
            memory.balance();
            memory.haul.handOver('grandpa_axe', [{ id: coins, count: 10000, noted: false }], 10000);
            memory.give('grandpa_axe', 500);
            memory.note(HUMAN, 'likes cheese');
            assert.equal(reload().haul.dueTo('grandpa_axe'), 10000);
            assert.equal(reload().given('grandpa_axe'), 0);
            assert.deepEqual(reload().recall(HUMAN)?.notes, ['likes cheese']);
            memory.balance();
            assert.equal(reload().haul.dueTo('grandpa_axe'), 0);

            memory.haul.add(coins, 20000, ['grandpa_axe']);
            memory.balance();
            memory.haul.writeOff([[coins, 40000]]);
            assert.equal(memory.haul.dueTo('grandpa_axe'), 0);
            assert.equal(reload().haul.dueTo('grandpa_axe'), 10000, 'forgot what it owes, but it did not lose anything');
        }
    },
    {
        name: 'memory: three of them find each other again after a restart',
        run: async lab => {
            let human = await spawnHuman(lab);
            let bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            let friend = await spawnFriend(lab, 'Oaky Oscar', { activity: 'hanging out' });
            bot.party.join(human.player, { plan: 'kill cows' });
            friend.party.join(bot.player);
            await lab.run(5);
            await lab.restart();
            friend = await lab.welcomeBack('Oaky Oscar');
            await lab.run(20);
            bot = await lab.welcomeBack('Mithblade9');
            await lab.run(600);
            assert.equal(bot.party.members.size, 2, bot.cortex.journal.read().join('\n'));
            human = await lab.welcomeBack(HUMAN, { puppet: true });
            await lab.run(5);
            assert(bot.party.isLeader(human.player) && friend.party.isMember(human.player));
        }
    },
    {
        name: 'memory: finishes what it was doing for the team after a restart',
        run: async lab => {
            const human = await spawnHuman(lab);
            let bot = await spawnFriend(lab, 'Errand Ed', { activity: 'hanging out' });
            const { activities } = await import('#/bots/life/activities/index.js');
            bot.party.join(human.player);
            await lab.run(5);
            const chopping = activities.find(({ name }) => name === 'woodcutting')!;
            bot.life.forced = null;
            bot.life.start(chopping, { target: 'oak', amount: 2 });
            bot.party.goOnErrand(chopping);
            await lab.expect('the bot to start', () => bot.life.activity === chopping, 100);
            await lab.restart();
            bot = await lab.welcomeBack('Errand Ed');
            await lab.welcomeBack(HUMAN, { puppet: true });
            await lab.expect('the bot to go on', () => bot.life.activity === chopping && !bot.party.isFollowing, 100);
            await lab.expect('the bot to come back with it', () => bot.party.isFollowing && bot.pack.owned('oak_logs') >= 2, 900);
        }
    },
    {
        name: 'memory: does not wait at the same spot forever because of a restart',
        run: async lab => {
            let human = await spawnHuman(lab);
            let bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            bot.party.join(human.player);
            await lab.run(5);
            bot.party['settle']({ ...bot.legs.here, name: 'here', meet: true }, 100);
            await lab.restart();
            bot = await lab.welcomeBack('Mithblade9');
            human = await lab.welcomeBack(HUMAN, { puppet: true });
            human.player.teleJump(3245, 3225, 0);
            await lab.run(30);
            assert(bot.party.doing?.startsWith('waiting for'), bot.party.doing ?? 'nothing');
            await lab.expect('the bot to go after the human', () => bot.eyes.sees(human.player) && bot.eyes.distanceTo(human.player) <= 4, 300);
        }
    },
    {
        name: 'memory: friends stay up when there is only room for a few',
        run: async lab => {
            const human = await spawnHuman(lab);
            const names = ['Mithblade9', 'Oaky Oscar', 'Fishy Fred'];
            for (const name of names) {
                (await spawnFriend(lab, name, { activity: 'hanging out' })).party.join(human.player);
            }
            for (let i = 0; i < 12; i++) {
                await lab.spawn({ activity: 'hanging out' });
            }
            await lab.restart();
            lab.manager.target = 4;
            await lab.expect('all of them', () => names.every(name => lab.manager.find(name)), 200);
            await lab.run(300);
            assert(
                names.every(name => (lab.manager.find(name)?.bedtime ?? 0) > lab.tick),
                'somebody went to bed again'
            );
        }
    },
    {
        name: 'memory: after a restart the same people are around',
        run: async lab => {
            lab.manager['accounts'].clear();
            lab.manager.target = 40;
            await lab.expect('a crowd', () => lab.manager.bots.length === 40, 300);
            const early = lab.manager.bots.slice(0, 10);
            for (const bot of early) {
                bot.bedtime = lab.tick;
            }
            await lab.expect('some to go to bed', () => early.every(bot => !lab.manager.bots.includes(bot)), 2000);
            await lab.run(100);
            const names = () => lab.manager.bots.map(bot => bot.name).sort();
            const before = names();
            await lab.restart(60, before.length);
            await lab.expect('everybody', () => lab.manager.bots.length === before.length, 300);
            assert.deepEqual(names(), before);
        }
    },
    {
        name: 'memory: a crash of the server is not the end of a team',
        run: async lab => {
            const human = await spawnHuman(lab);
            const bot = await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            bot.party.join(human.player, { plan: 'kill cows' });
            await lab.run(5);
            const { exit } = process;
            const { shutdownTick } = World;
            let crashed = false;
            process.exit = (() => {
                crashed = true;
                World.shutdownTick = shutdownTick;
                // the world of the other scenarios has to go on
                setImmediate(() => World.cycle());
            }) as typeof exit;
            World['processCleanup'] = () => {
                delete (World as unknown as Record<string, unknown>)['processCleanup'];
                throw new Error('This is what a crash looks like, part of a scenario');
            };
            try {
                await lab.expect('a crash', () => crashed, 5);
            } finally {
                process.exit = exit;
            }
            const { context } = JSON.parse(fs.readFileSync(path.join(lab.dir, 'accounts', 'mithblade9.json'), 'utf8'));
            assert.equal(context.team?.plan, 'kill cows');
        }
    },
    {
        name: 'memory: knows who was here last, whatever they are called',
        run: async lab => {
            const { default: Circle } = await import('#/bots/social/Circle.js');
            const file = path.join(lab.dir, 'circle-test.json');
            const circle = new Circle(file);
            for (const name of ['a', 'b', '1337']) {
                circle.add(name, 'mithblade9');
                await lab.run(1);
            }
            circle.save();
            assert.deepEqual(new Circle(file).recent(3), ['1337', 'b', 'a']);
        }
    },
    {
        name: 'memory: somebody new is saved before anybody can meet them',
        run: async lab => {
            const bot = await lab.spawn({ name: 'Early Bird' });
            await lab.run(2);
            for (const extension of ['sav', 'json']) {
                assert(fs.existsSync(path.join(lab.dir, 'accounts', `early_bird.${extension}`)), `no .${extension}`);
            }
            const roster: { persona: { name: string } }[] = JSON.parse(fs.readFileSync(path.join(lab.dir, 'roster.json'), 'utf8'));
            assert(roster.some(({ persona }) => persona.name === bot.persona.name));
        }
    },
    {
        name: 'memory: thinks about a conversation that the server did not let it finish',
        run: async lab => {
            const human = await spawnHuman(lab);
            respond(lab, []);
            await spawnFriend(lab, 'Mithblade9', { activity: 'hanging out' });
            for (const text of ['hey mithblade', 'mithblade i like dragons', 'mithblade u there?']) {
                human.mouth.say(text);
                await lab.run(15);
            }
            await lab.restart(60);
            respond(lab, [[/is over for now/, () => [call('remember', { note: 'likes dragons' })]]]);
            const bot = await lab.welcomeBack('Mithblade9');
            await lab.expect('a note', () => bot.memory.recall(HUMAN)?.notes.includes('likes dragons'), 1000);
        }
    },
    {
        name: 'memory: strangers make room for friends, and old friends for new ones',
        run: async lab => {
            const human = await spawnHuman(lab);
            const names = ['Carl Coal', 'Dora Dragon', 'Eddy Essence', 'Anna Axe', 'Bert Bones'];
            for (const name of names) {
                const bot = await spawnFriend(lab, name);
                lab.manager.treasure(bot, human.player.username);
                await lab.run(2);
            }
            const strangers = ['Xavi', 'Yara'];
            for (const name of strangers) {
                await spawnFriend(lab, name);
            }
            await lab.run(30);
            lab.manager.target = 5;
            const leaving = () => lab.manager.bots.filter(bot => bot.bedtime <= lab.tick).map(bot => bot.name);
            const stay = () => lab.manager.bots.filter(bot => bot.bedtime > lab.tick).map(bot => bot.name);
            await lab.expect('two to leave', () => stay().length === 6, 300);
            assert(!leaving().some(name => names.includes(name)), `${leaving().join()} left`);
            lab.manager.target = 3;
            await lab.expect('two more to leave', () => stay().length === 4, 300);
            assert(
                names.slice(-2).every(name => stay().includes(name)),
                `${stay().join()} are left`
            );
        }
    },
    {
        name: 'memory: whoever was here before a restart goes before a friend who had left',
        run: async lab => {
            const human = await spawnHuman(lab);
            const companion = await spawnFriend(lab, 'Early Earl');
            lab.manager.treasure(companion, human.player.username);
            const others = ['Late Lara', 'Later Lars', 'Last Liam'];
            for (const name of others) {
                lab.manager.treasure(await spawnFriend(lab, name), human.player.username);
                await lab.run(2);
            }
            // that is written down in a moment
            await lab.run(30);
            await lab.clear();
            const accounts = lab.manager['accounts'];
            for (const [username, account] of accounts) {
                account.awayUntil = username === 'early_earl' ? 0 : Date.now();
            }
            lab.manager['rosterDirty'] = true;
            lab.manager['saveRoster']();
            await lab.restart(1, 2);
            assert.deepEqual([...lab.manager['expected'], ...lab.manager.bots.map(({ player }) => player.username)].sort(), ['early_earl', 'last_liam']);
        }
    },
    {
        name: 'memory: whoever has no place after a restart is not waiting to get in',
        run: async lab => {
            lab.manager['accounts'].clear();
            lab.manager.target = 30;
            await lab.expect('a crowd', () => lab.manager.bots.length === 30, 300);
            await lab.restart(1, 10);
            const waiting = [...lab.manager['accounts'].values()].filter(({ awayUntil }) => awayUntil === 0);
            assert.equal(waiting.length, 10);
        }
    }
];

export default scenarios;
