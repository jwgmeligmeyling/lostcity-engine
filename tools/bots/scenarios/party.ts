import assert from 'node:assert/strict';

import type BotType from '#/bots/Bot.js';
import { PlayerOption } from '#/bots/body/Hands.js';
import { TICK } from '#/bots/clock.js';
import { describeSituation } from '#/bots/cortex/situation.js';
import { locId, npcDebugName, npcName, objId, varpId } from '#/bots/ids.js';
import type { ToolCall } from '#/bots/llm/Model.js';
import { valueOf } from '#/bots/lore/prices.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { fightPlayer, isDown, opponentOf, threat } from '#/bots/party/assist.js';
import { follow } from '#/bots/party/company.js';
import Team from '#/bots/party/Team.js';
import { nearestBank } from '#/bots/skills/bank.js';
import { fight, findPrey } from '#/bots/skills/fight.js';
import { trade, tradeRequests } from '#/bots/skills/trade.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import { Interaction } from '#/engine/entity/Interaction.js';
import Npc from '#/engine/entity/Npc.js';
import { NpcMode } from '#/engine/entity/NpcMode.js';
import { NpcStat } from '#/engine/entity/NpcStat.js';
import Obj from '#/engine/entity/Obj.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerQueueType } from '#/engine/entity/PlayerQueueRequest.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import ScriptProvider from '#/engine/script/ScriptProvider.js';
import World from '#/engine/World.js';
import type { Lab, Scenario, Setup } from '#tools/bots/harness.js';
import { without } from '#tools/bots/harness.js';

const HUMAN = 'Grandpa Axe';
/** Everything that counts for the combat level, because that decides who can fight whom in the wilderness. */
const FIGHTER = { attack: 40, strength: 40, defence: 40, hitpoints: 40, ranged: 1, prayer: 1, magic: 1, woodcutting: 1 };
const KNIGHT = { attack: 75, strength: 75, defence: 75, hitpoints: 75, prayer: 45 };
const RUNE = ['rune_scimitar', 'rune_chainbody', 'rune_platelegs', 'rune_full_helm', 'rune_kiteshield'];
const IRON = ['iron_scimitar', 'iron_platebody', 'iron_platelegs', 'iron_full_helm', 'iron_kiteshield'];

const call = (name: string, input: Record<string, unknown> = {}): ToolCall => ({ name, input }) as ToolCall;
const say = (text: string) => call('say', { text });
const teamUp = (player: string = HUMAN) => [call('team_up', { player }), say('sure lets go')];

/** Answers with these tools once it reads something in what is going on right now. Returns everything it got to read. */
function respond(lab: Lab, answers: [when: RegExp, calls: () => ToolCall[]][]): string[] {
    const read: string[] = [];
    lab.tune(prompt => {
        const now = prompt.situation.slice(prompt.situation.lastIndexOf('# Now'));
        read.push(now);
        return answers.find(([when]) => when.test(now))?.[1]() ?? [];
    });
    return read;
}

/** What a former scenario left them with is gone. */
const EMPTY = { inv: [], worn: [], bank: [] };
const spawnHuman = (lab: Lab, setup: Setup) => lab.spawn({ name: HUMAN, puppet: true, stats: FIGHTER, ...EMPTY, ...setup });
/** A bot that stays where it is until somebody comes up with something better. */
const spawnFriend = (lab: Lab, setup: Setup) => lab.spawn({ name: 'Mithblade9', stats: FIGHTER, ...EMPTY, script: setup.activity ? undefined : () => rest(1), ...setup, persona: { bravery: 0.6, home: 'lumbridge', ...setup.persona } });

/** The end of somebody, by the hand of nobody in particular. */
function kill({ player }: BotType): void {
    player.applyDamage(99, 0);
    player.enqueueScript(ScriptProvider.getByName('[queue,player_death]')!, PlayerQueueType.STRONG, 0, [0]);
}

/** Has a human ask it, and waits for the bot to come along. */
async function gather(lab: Lab, human: BotType, ...bots: BotType[]): Promise<void> {
    for (const bot of bots) {
        human.mouth.say(`hey ${bot.name.split(/[ \d]/)[0]} come with me`);
        await lab.expect(`${bot.name} to join`, () => bot.party.isMember(human.player), 80);
    }
}

/** Makes a puppet do something, on top of standing around. */
function order(human: BotType, name: string, flow: () => Flow<unknown>): void {
    human.mind.cancel(name);
    human.mind.interrupt({ name, priority: Priority.SOCIAL, flow });
}

const walk = (human: BotType, x: number, z: number, level: number = 0) => order(human, 'walk', () => human.legs.goTo({ x, z, level }, { radius: 1 }));

/** Keeps killing whatever goes by this name, like somebody who trains. */
function* train(human: BotType, names: string[], radius: number = 12): Flow<void> {
    while (true) {
        const prey = findPrey(human, names, radius);
        if (prey) {
            yield* fight(human, prey);
        }
        yield* rest(5);
    }
}

/** Goes after another player, over and over. */
function* harass(villain: BotType, victim: Player): Flow<void> {
    while (true) {
        if (villain.player.target !== victim) {
            villain.hands.usePlayer(victim, PlayerOption.ATTACK);
        }
        yield* rest(3);
    }
}

/** Does not hit back, like somebody who is away from the keyboard. */
function pacify(human: BotType): void {
    human.player.setVar(varpId('option_nodef'), 1);
}

/** Plays out something in a dangerous place and gets everybody out of there afterwards. Nobody can log out in the middle of a fight. */
function amongMonsters(scene: (lab: Lab) => Promise<void>): Scenario['run'] {
    return async lab => {
        try {
            await scene(lab);
        } finally {
            for (const bot of lab.manager.bots) {
                order(bot, 'leave', () => rest(1000));
                bot.player.teleJump(3222, 3218, 0);
            }
        }
    };
}

const hitpoints = (player: Player) => player.levels[PlayerStat.HITPOINTS];
const meleeXp = ({ player }: BotType) => [PlayerStat.ATTACK, PlayerStat.STRENGTH, PlayerStat.DEFENCE].reduce((total, stat) => total + player.stats[stat], 0);
const apart = (one: BotType, other: BotType) => (one.player.level === other.player.level ? one.eyes.distanceTo(other.player) : Infinity);

const scenarios: Scenario[] = [
    {
        name: 'party: goes along through a door and up a ladder',
        run: async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3171, 3296] });
            const bot = await spawnFriend(lab, { at: [3172, 3298] });
            await gather(lab, human, bot);
            // into the mill and all the way up
            walk(human, 3166, 3305, 2);
            await lab.expect('the human upstairs', () => human.player.level === 2, 120);
            await lab.expect('the bot next to them', () => apart(bot, human) <= 3, 60);
            walk(human, 3171, 3296);
            // around the fence
            await lab.expect('the human outside', () => human.player.level === 0 && human.eyes.distanceTo({ x: 3171, z: 3296 }) <= 1, 120);
            await lab.expect('the bot there as well', () => apart(bot, human) <= 3, 60);
            // and does not stand on top of them
            await lab.run(20);
            await lab.expect('them side by side', () => apart(bot, human) > 0 && apart(bot, human) <= 3, 10);
        }
    },
    {
        name: 'party: goes after somebody who teleports away',
        run: async lab => {
            const read = respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219] });
            await gather(lab, human, bot);
            human.player.teleJump(3213, 3424, 0);
            await lab.expect('the bot in Varrock', () => apart(bot, human) <= 3, 500);
            assert(
                read.some(text => /lost sight of Grandpa Axe/.test(text)),
                read.join('\n')
            );
        }
    },
    {
        name: 'party: takes the same boat',
        run: async lab => {
            const read = respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3034, 3228], inv: ['coins:100'] });
            const bot = await spawnFriend(lab, { at: [3033, 3229], inv: ['coins:100'] });
            const poor = await spawnFriend(lab, { name: 'Bronzelad', at: [3032, 3228] });
            await gather(lab, human, bot, poor);
            walk(human, 2950, 3147);
            await lab.expect('the human on Karamja', () => human.player.x < 2960, 200);
            await lab.expect('the bot there as well', () => apart(bot, human) <= 3, 150);
            assert(bot.pack.count('coins') < 100);
            await lab.expect('the one without money to say so', () => read.some(text => /can not get to where Grandpa Axe is/.test(text)), 60);
        }
    },
    {
        name: 'party: kills cows next to a friend',
        run: amongMonsters(async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3256, 3270], worn: IRON });
            const bot = await spawnFriend(lab, { at: [3257, 3272], worn: IRON });
            await gather(lab, human, bot);
            const [before, theirs] = [meleeXp(bot), meleeXp(human)];
            order(human, 'train', () => train(human, ['cow']));
            const shared: string[] = [];
            const kills = () => {
                const foe = opponentOf(bot.player);
                if (foe && foe === opponentOf(human.player)) {
                    shared.push(`tick ${lab.tick}`);
                }
                // 4 xp per hitpoint and 8 hitpoints per cow
                return meleeXp(bot) - before >= 3 * 320 && meleeXp(human) - theirs >= 3 * 320;
            };
            await lab.expect('three cows each', kills, 500);
            assert(shared.length < 10, `they fought over the same cow at ${shared.join(', ')}`);
            assert(apart(bot, human) <= 15);
        })
    },
    {
        name: 'party: fights the same monster where that is possible',
        run: amongMonsters(async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3293, 3173], worn: IRON });
            const bot = await spawnFriend(lab, { at: [3292, 3171], worn: IRON });
            await gather(lab, human, bot);
            let together = 0;
            order(human, 'train', () => train(human, ['al_kharid_warrior']));
            const before = meleeXp(bot);
            await lab.expect(
                'them to help each other out',
                () => {
                    const foe = opponentOf(human.player);
                    together += Number(foe !== null && foe === opponentOf(bot.player));
                    return together >= 25 && meleeXp(bot) - before > 400;
                },
                500
            );
        })
    },
    {
        name: 'party: protects a friend who does not fight back',
        run: amongMonsters(async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3163, 9889], worn: IRON, stats: { ...FIGHTER, hitpoints: 99, defence: 60 } });
            pacify(human);
            const bot = await spawnFriend(lab, { at: [3163, 9888], stats: { attack: 70, strength: 70, defence: 70, hitpoints: 70 }, worn: ['rune_scimitar', 'rune_chainbody'], inv: ['lobster:5'], persona: { bravery: 1 } });
            await gather(lab, human, bot);
            let attacker: Npc | null = null;
            // the nearest giant has had enough of the human
            await lab.expect('a giant', () => (attacker = human.eyes.npc('mossgiant', 14)), 100);
            order(human, 'visit', () => human.legs.goTo({ x: attacker!.x, z: attacker!.z, level: 0 }, { radius: 2 }));
            await lab.expect('them close to each other', () => human.eyes.distanceTo(attacker!) <= 3 && human.eyes.canSee(attacker!), 60);
            // the bot may be so quick that the giant never gets to hit
            await lab.expect(
                'the bot to deal with it',
                () => {
                    if (attacker!.target !== human.player) {
                        attacker!.setInteraction(Interaction.SCRIPT, human.player, NpcMode.OPPLAYER2);
                    }
                    return opponentOf(bot.player) === attacker;
                },
                100
            );
            await lab.expect('it to be dead', () => !attacker!.isActive || attacker!.levels[0] === 0 || !bot.eyes.isAlive(attacker!), 200);
            assert.equal(opponentOf(human.player), null);
        })
    },
    {
        name: 'party: walks around a corner to get at a monster',
        run: amongMonsters(async lab => {
            const bot = await lab.spawn({ at: [3166, 9885], stats: { attack: 70, strength: 70, defence: 70, hitpoints: 70 }, worn: ['rune_scimitar', 'rune_chainbody'], inv: ['lobster:5'], bank: [], puppet: true });
            const giant = bot.eyes.npc('mossgiant', 14)!;
            giant.teleJump(3166, 9886, 0);
            order(bot, 'fight', () => fight(bot, giant));
            await lab.expect('to fight on this side of the wall', () => giant.levels[NpcStat.HITPOINTS] < 60, 60);
            giant.teleJump(3166, 9883, 0);
            // the game walks straight at it, and stops at the wall
            await lab.expect('to go around the corner', () => bot.eyes.beside(giant), 10);
        })
    },
    {
        name: 'party: three of them kill a giant that would be too much for one',
        run: amongMonsters(async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const stats = { attack: 25, strength: 25, defence: 25, hitpoints: 25 };
            const steel = ['steel_scimitar', 'steel_platebody', 'steel_platelegs', 'steel_full_helm', 'steel_kiteshield'];
            const human = await spawnHuman(lab, { at: [3237, 3457], stats, worn: steel, inv: ['trout:10'] });
            const one = await spawnFriend(lab, { at: [3238, 3456], stats, worn: steel, inv: ['trout:2'] });
            const two = await spawnFriend(lab, { name: 'Bronzelad', at: [3236, 3456], stats, worn: steel, inv: ['trout:2'] });
            const giant = () => human.eyes.npcs(npc => npcName(npc.type) === 'Moss giant' && human.eyes.isAlive(npc));
            await gather(lab, human, one, two);
            [human, one, two].forEach((bot, i) => bot.player.teleJump(3171 - i, 9884, 0));
            walk(human, 3163, 9889);
            await lab.expect('a giant', () => giant().length > 0, 100);
            assert.notEqual(threat(one, giant()[0]), null);

            const before = [one, two, human].map(meleeXp);
            let dead = false;
            order(human, 'fight', function* () {
                while (!dead) {
                    const prey = findPrey(human, ['mossgiant'], 14);
                    dead = prey !== null && (yield* fight(human, prey)) === 'won';
                    yield* rest(1);
                }
            });
            await lab.expect('a dead giant', () => dead, 600);
            const gained = [one, two, human].map((bot, i) => meleeXp(bot) - before[i]);
            assert(gained.filter(xp => xp > 0).length >= 2, `they did not help each other: ${gained}`);
            // whoever ran out of food may have left, but nobody stayed until the end
            for (const bot of [one, two]) {
                assert(!isDown(bot.player) && !bot.cortex.journal.recalls('you died', 700 * TICK), `${bot.name} died`);
            }
        })
    },
    {
        name: 'party: recovers from a narrow escape before going back',
        run: amongMonsters(async lab => {
            const read = respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3111, 3516], worn: ['iron_scimitar'] });
            const bot = await spawnFriend(lab, { at: [3110, 3516], stats: { attack: 25, strength: 25, defence: 25, hitpoints: 25 }, worn: ['iron_scimitar'] });
            await gather(lab, human, bot);
            bot.player.levels[PlayerStat.HITPOINTS] = 7;
            const bank = nearestBank(bot)!;
            const guard = () => bot.eyes.npc(npc => npcName(npc.type) === 'Guard', 12);
            await lab.expect('a guard', guard, 100);
            guard()!.setInteraction(Interaction.SCRIPT, bot.player, NpcMode.OPPLAYER2);
            await lab.expect('it to catch its breath at the bank', () => bot.party.doing === 'getting your breath back' && bot.eyes.at(bank, 5), 400);
            assert(
                read.some(now => now.includes('hitpoints left and no food')),
                'it does not know why it is standing there'
            );
            await lab.run(60);
            assert(bot.eyes.at(bank, 5) && bot.party.isMember(human.player), 'should stay away until it feels better');
            bot.player.levels[PlayerStat.HITPOINTS] = 25;
            await lab.expect('it to go back', () => bot.eyes.sees(human.player) && bot.eyes.distanceTo(human.player) <= 6, 100);
        })
    },
    {
        name: 'party: gives food to a wounded friend',
        run: async lab => {
            const read = respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219], inv: ['lobster:8'] });
            await gather(lab, human, bot);
            human.player.levels[PlayerStat.HITPOINTS] = 9;
            order(human, 'accept', function* () {
                yield* until(() => tradeRequests(human).length > 0, 200);
                yield* trade(human, bot.player, { give: [], fair: theirs => theirs.length > 0, patience: 50 });
            });
            await lab.expect('food', () => human.pack.has('lobster', 2), 200);
            assert(bot.pack.count('lobster') >= 4);
            assert(
                read.some(text => /has only 9 hitpoints left and nothing to eat/.test(text)),
                read.join('\n')
            );
        }
    },
    {
        name: 'party: leaves food for a friend who does not trade',
        run: async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219], inv: ['lobster:8'] });
            await gather(lab, human, bot);
            human.player.levels[PlayerStat.HITPOINTS] = 9;
            const lobster = objId('lobster');
            // what somebody drops can be seen by others after a minute
            await lab.expect('food on the ground', () => human.eyes.objs(obj => obj.type === lobster, 5).length > 0, 400);
            assert(bot.pack.count('lobster') >= 4, 'took it back');
            human.eyes.objs(obj => obj.type === lobster, 5).forEach(obj => human.hands.take(obj));
            await lab.expect('the human to have it', () => human.pack.has('lobster'), 20);
        }
    },
    {
        name: 'party: uses the bank when the others do',
        run: async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3210, 3424] });
            const hides = new Array<string>(12).fill('cow_hide');
            const bot = await spawnFriend(lab, { at: [3211, 3424], inv: [...hides, 'steel_axe'], worn: ['bronze_sword'], bank: ['lobster:30', 'rune_scimitar', 'mithril_chainbody'] });
            await gather(lab, human, bot);
            walk(human, 3185, 3436);
            await lab.expect('the hides in the bank', () => bot.pack.banked('cow_hide') === 12, 150);
            await lab.expect('food and better gear', () => bot.pack.has('lobster', 3) && bot.pack.wears('rune_scimitar') && bot.pack.wears('mithril_chainbody'), 60);
            assert(bot.pack.has('steel_axe'), 'left the axe behind');
        }
    },
    {
        name: 'party: waits for somebody who died and carries on together',
        run: async lab => {
            const read = respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3221, 3243] });
            const bot = await spawnFriend(lab, { at: [3222, 3244] });
            await gather(lab, human, bot);
            kill(human);
            await lab.expect('the human in Lumbridge', () => human.player.z < 3225 && hitpoints(human.player) > 0, 40);
            await lab.run(40);
            assert(bot.player.z >= 3240, 'did not stay around');
            assert(
                read.some(text => /Grandpa Axe died right next to you/.test(text)),
                read.join('\n')
            );
            walk(human, 3221, 3243);
            await lab.expect('them back together', () => human.player.z > 3240 && apart(bot, human) <= 3, 120);
            walk(human, 3222, 3218);
            await lab.expect('the bot to follow again', () => human.player.z < 3222 && apart(bot, human) <= 3, 120);
        }
    },
    {
        name: 'party: does not wait forever for somebody who logged out',
        run: async lab => {
            const read = respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219], activity: 'hanging out' });
            await gather(lab, human, bot);
            await lab.run(20);
            human.player.requestLogout = true;
            await lab.expect('the human to be gone', () => human.player.slot === -1, 30);
            await lab.run(100);
            assert.equal(bot.party.members.size, 1);
            await lab.expect('the end of the team', () => bot.party.members.size === 0, 250);
            await lab.expect('life to go on', () => bot.mind.focus?.name === 'life', 20);
            assert(read.length > 0);
        }
    },
    {
        name: 'party: comes back after dying',
        run: amongMonsters(async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3256, 3270], worn: IRON });
            const bot = await spawnFriend(lab, { at: [3257, 3272], worn: IRON, bank: ['lobster:50', 'steel_scimitar', 'steel_platebody'] });
            await gather(lab, human, bot);
            order(human, 'train', () => train(human, ['cow']));
            await lab.expect('a fight', () => opponentOf(bot.player) !== null, 100);
            kill(bot);
            await lab.expect('the bot in Lumbridge', () => bot.player.x < 3230 && hitpoints(bot.player) > 0, 40);
            assert(bot.party.isMember(human.player));
            await lab.expect('new gear and food', () => bot.pack.wornAt(3) !== null && bot.pack.has('lobster'), 900);
            await lab.expect('the bot back with the human', () => apart(bot, human) <= 6, 400);
            const before = meleeXp(bot);
            await lab.expect('the bot to fight along again', () => meleeXp(bot) > before + 400, 200);
        })
    },
    {
        name: 'party: fights whoever attacks a friend in the wilderness',
        run: amongMonsters(async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3280, 3560], stats: { ...FIGHTER, hitpoints: 55 }, worn: IRON });
            pacify(human);
            const bot = await spawnFriend(lab, { at: [3281, 3561], worn: IRON, inv: ['lobster:6'], persona: { bravery: 1 } });
            await gather(lab, human, bot);
            const villain = await lab.spawn({ name: 'Evil Bob', puppet: true, at: [3282, 3558], stats: FIGHTER, worn: IRON });
            order(villain, 'attack', () => harass(villain, human.player));
            await lab.expect('the human to get hurt', () => hitpoints(human.player) < 55, 60);
            await lab.expect('the bot to go for the attacker', () => opponentOf(bot.player) === villain.player, 30);
            await lab.expect('the attacker to regret it', () => hitpoints(villain.player) < 20, 400);
        })
    },
    {
        name: 'party: finishes the fight when a friend dies in it',
        run: amongMonsters(async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3280, 3560], worn: IRON });
            const bot = await spawnFriend(lab, { at: [3281, 3561], worn: IRON, inv: ['lobster:6'], persona: { bravery: 1 } });
            await gather(lab, human, bot);
            const villain = await lab.spawn({ name: 'Evil Bob', puppet: true, at: [3282, 3558], stats: { ...FIGHTER, hitpoints: 50 }, worn: ['iron_scimitar'] });
            order(villain, 'attack', function* () {
                yield* fightPlayer(villain, human.player, () => false);
                yield* rest(1000);
            });
            await lab.expect('the bot to go for the attacker', () => opponentOf(bot.player) === villain.player, 90);
            kill(human);
            // dead, or already back in Lumbridge without his things
            await lab.expect('the attacker to pay for it', () => hitpoints(villain.player) === 0 || villain.player.z < 3300, 400);
        })
    },
    {
        name: 'party: keeps out of it where it is one against one',
        run: amongMonsters(async lab => {
            const read = respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3150, 3600], worn: IRON });
            pacify(human);
            const bot = await spawnFriend(lab, { at: [3151, 3601], worn: IRON, persona: { bravery: 1 } });
            await gather(lab, human, bot);
            const villain = await lab.spawn({ name: 'Evil Bob', puppet: true, at: [3152, 3598], stats: FIGHTER, worn: IRON });
            order(villain, 'attack', () => harass(villain, human.player));
            await lab.expect('to say so', () => read.some(text => /you would help against Evil Bob, but it is one against one here/i.test(text)), 100);
            assert.equal(opponentOf(bot.player), null);
        })
    },
    {
        name: 'party: helps a friend who is attacked, but not to attack others, when bots have to leave people alone',
        run: amongMonsters(lab =>
            without('pvp', async () => {
                respond(lab, [[/come with me/, teamUp]]);
                const human = await spawnHuman(lab, { at: [3280, 3560], stats: { ...FIGHTER, hitpoints: 55 }, worn: IRON });
                const bot = await spawnFriend(lab, { at: [3281, 3561], worn: IRON, inv: ['lobster:6'], persona: { bravery: 1 } });
                await gather(lab, human, bot);
                const victim = await lab.spawn({ name: 'Bronzelad', puppet: true, at: [3283, 3562], stats: { ...FIGHTER, hitpoints: 55 }, worn: IRON });
                order(human, 'attack', () => harass(human, victim.player));
                await lab.expect('a fight between humans', () => hitpoints(victim.player) < 55 && opponentOf(victim.player) === human.player, 200);
                assert(!(await lab.until(() => opponentOf(bot.player) !== null, 30)), 'the bot attacked somebody who did nothing wrong');
                order(human, 'attack', () => rest(1000));
                human.hands.stop();
                victim.player.teleJump(3222, 3218, 0);

                pacify(human);
                const villain = await lab.spawn({ name: 'Evil Bob', puppet: true, at: [3282, 3558], stats: FIGHTER, worn: IRON });
                order(villain, 'attack', () => harass(villain, human.player));
                await lab.expect('the bot to go for the attacker', () => opponentOf(bot.player) === villain.player, 60);
                await lab.expect('the attacker to regret it', () => hitpoints(villain.player) < 20, 400);
            })
        )
    },
    {
        name: 'party: a friend who attacks is no longer a friend',
        run: amongMonsters(async lab => {
            const read = respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3280, 3560], worn: IRON });
            const bot = await spawnFriend(lab, { name: 'Trusty Tim', at: [3281, 3561], worn: IRON, inv: ['lobster:6'], persona: { bravery: 1 } });
            await gather(lab, human, bot);
            order(human, 'betray', () => harass(human, bot.player));
            await lab.expect('the end of the team', () => bot.party.members.size === 0, 60);
            await lab.expect('the bot to fight back', () => bot.mind.focus?.name === 'trouble' && opponentOf(bot.player) === human.player, 20);
            await lab.expect('the traitor to regret it', () => hitpoints(human.player) < 20, 400);
            assert(
                read.some(text => /Grandpa Axe.* attack(s|ed) you/.test(text)),
                read.join('\n')
            );
            assert(bot.memory.affinity(HUMAN) < 0, 'still likes them');
        })
    },
    {
        name: 'party: looks after itself while it waits for the others',
        run: amongMonsters(async lab => {
            respond(lab, [
                [/come with me/, teamUp],
                [/wait here/, () => [call('stop')]]
            ]);
            const human = await spawnHuman(lab, { at: [3280, 3560], worn: IRON });
            const bot = await spawnFriend(lab, { at: [3281, 3561], worn: IRON, inv: ['lobster:6'], persona: { bravery: 1 } });
            await gather(lab, human, bot);
            human.mouth.say('mithblade wait here');
            await lab.expect('the bot to stay', () => bot.party.doing?.startsWith('waiting for'), 60);
            human.player.teleJump(3222, 3218, 0);
            const villain = await lab.spawn({ name: 'Evil Bob', puppet: true, at: [3282, 3558], stats: FIGHTER, worn: IRON });
            order(villain, 'attack', () => harass(villain, bot.player));
            await lab.expect('the bot to fight back', () => bot.mind.focus?.name === 'trouble' && opponentOf(bot.player) === villain.player, 60);
            assert(bot.party.isMember(human.player));
        })
    },
    {
        name: 'party: somebody who walks along is not an attacker',
        run: amongMonsters(async lab => {
            const human = await spawnHuman(lab, { at: [3280, 3560] });
            const bot = await spawnFriend(lab, { at: [3281, 3561], worn: IRON, stats: { ...FIGHTER, hitpoints: 80 }, script: () => rest(1) });
            order(human, 'follow', () => follow(human, bot.player, () => false));
            await lab.run(5);
            // something else hurts it
            assert(bot.senses.watching().includes(human.player), 'the human does not follow');
            bot.player.applyDamage(5, 0);
            await lab.run(5);
            assert(!bot.cortex.journal.read(20).some(line => /attacked you/.test(line)), bot.cortex.journal.read(20).join('\n'));
        })
    },
    {
        name: 'party: leaves people alone when it is not allowed to fight them',
        run: async lab => {
            const read = respond(lab, [
                [/come with me/, teamUp],
                [/get him/, () => [call('attack', { target: 'Evil Bob' })]]
            ]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219] });
            await lab.spawn({ name: 'Evil Bob', puppet: true, at: [3221, 3220] });
            await gather(lab, human, bot);
            human.mouth.say('mithblade get him');
            await lab.expect('to hear that it is impossible', () => read.length && bot.cortex.journal.read().some(entry => /can not attack Evil Bob: players can only be attacked in the wilderness/.test(entry)), 60);
            assert.equal(opponentOf(bot.player), null);
        }
    },
    {
        name: 'party: attacks what a friend asks for',
        run: amongMonsters(async lab => {
            respond(lab, [
                [/come with me/, teamUp],
                [/kill a goblin/, () => [call('attack', { target: 'goblin' })]]
            ]);
            const human = await spawnHuman(lab, { at: [3253, 3236] });
            const bot = await spawnFriend(lab, { at: [3252, 3237], worn: IRON });
            await gather(lab, human, bot);
            const before = meleeXp(bot);
            human.mouth.say('mithblade kill a goblin');
            await lab.expect('a dead goblin', () => meleeXp(bot) - before >= 200, 100);
            await lab.expect('the bot back with the human', () => opponentOf(bot.player) === null && apart(bot, human) <= 4, 60);
        })
    },
    {
        name: 'party: chops the same trees',
        run: async lab => {
            const read = respond(lab, [[/come with me/, teamUp]]);
            const willow = { stats: { ...FIGHTER, woodcutting: 40 }, inv: ['steel_axe'] };
            const human = await spawnHuman(lab, { at: [3086, 3233], ...willow });
            const bot = await spawnFriend(lab, { at: [3087, 3234], ...willow });
            const other = await spawnFriend(lab, { name: 'Bronzelad', at: [3086, 3235], stats: FIGHTER });
            await gather(lab, human, bot, other);
            order(human, 'chop', function* () {
                while (true) {
                    const tree = human.eyes.loc(new Set([locId('willowtree')]), 12);
                    if (tree && human.player.target === null) {
                        human.hands.useLoc(tree, 'Chop down');
                    }
                    yield* rest(4);
                }
            });
            await lab.expect('logs', () => bot.pack.has('willow_logs', 3), 300);
            assert(apart(bot, human) <= 10);
            await lab.expect('the one without an axe to hear about it', () => read.some(text => /is cutting trees\. You would join in, but you have no axe/.test(text)), 100);
            assert(!other.pack.has('willow_logs'));
        }
    },
    {
        name: 'party: stays behind, does something else and comes back',
        run: async lab => {
            respond(lab, [
                [/come with me/, teamUp],
                [/wait here/, () => [call('stop')]],
                [/come on/, () => [call('follow', { player: HUMAN })]],
                [/get us 2 logs/, () => [call('do', { activity: 'woodcutting', target: 'tree', place: 'Lumbridge', amount: 2 })]],
                [/bye/, () => [call('leave_team')]]
            ]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219], inv: ['bronze_axe'], activity: 'hanging out' });
            await gather(lab, human, bot);
            await lab.run(20);
            human.mouth.say('mithblade wait here');
            await lab.expect('the bot to stay', () => bot.party.doing?.startsWith('waiting for'), 60);
            walk(human, 3233, 3220);
            await lab.run(40);
            assert(apart(bot, human) >= 7, 'did not stay');
            walk(human, 3224, 3218);
            await lab.run(15);
            human.mouth.say('mithblade come on');
            await lab.expect('the bot to move', () => bot.party.doing?.startsWith('hanging around'), 60);
            human.mouth.say('mithblade get us 2 logs');
            await lab.expect('the bot to do that', () => bot.life.activity?.name === 'woodcutting' && !bot.party.isFollowing, 200);
            assert.equal(bot.party.members.size, 1);
            await lab.expect('two logs', () => bot.pack.owned('logs') === 2, 600);
            await lab.expect('the bot back at the human', () => bot.party.isFollowing && apart(bot, human) <= 4, 400);
            human.mouth.say('mithblade i got to go, bye');
            await lab.expect('the bot to live its own life', () => bot.party.members.size === 0 && bot.mind.focus?.name === 'life', 60);
        }
    },
    {
        name: 'party: bots go around together',
        run: amongMonsters(async lab => {
            respond(lab, [[/Bronzelad.*wanna train/, () => teamUp('Bronzelad')]]);
            const lead = await spawnFriend(lab, { name: 'Bronzelad', at: [3222, 3218], worn: IRON, activity: 'training', order: { target: 'cows' } });
            const bot = await spawnFriend(lab, { at: [3223, 3219], worn: IRON });
            bot.party.join(lead.player);
            assert(lead.party.isMember(bot.player) && Team.of('mithblade9') === Team.of('bronzelad'));
            lead.party.join(bot.player);
            assert(bot.party.isFollowing && !lead.party.isFollowing, 'they follow each other');
            const before = [lead, bot].map(meleeXp);
            await lab.expect('both to train', () => [lead, bot].every((one, i) => meleeXp(one) - before[i] > 600), 900);
            lead.party.leave();
            await lab.expect('both to go their own way', () => bot.party.members.size === 0 && lead.party.members.size === 0, 5);
        })
    },
    {
        name: 'party: does not lead a stranger to somebody else, but goes to who asks for it',
        run: async lab => {
            const hidden = 'Hidden Harry';
            const read = respond(lab, [
                [/says to you/, () => teamUp(hidden)],
                [/whispered to you/, () => teamUp(hidden)]
            ]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219] });
            const harry = await spawnHuman(lab, { name: hidden, at: [3210, 3424] });
            human.mouth.say('mithblade team up with hidden harry');
            await lab.expect('an answer', () => bot.mouth.recent.includes('sure lets go'), 60);
            assert.equal(bot.party.members.size, 0);
            const journal = bot.cortex.journal.read().join('\n');
            assert(journal.includes('do not see anybody called') && !journal.includes('Varrock'), journal);
            harry.mouth.whisper('mithblade9', 'hey mithblade come over here');
            await lab.expect('the bot to join him', () => bot.party.isMember(harry.player), 60);
            await lab.expect('the bot to get there', () => apart(bot, harry) <= 4, 600);
            assert(read.length > 0);
        }
    },
    {
        name: 'party: the other one changes their mind at once',
        run: async lab => {
            const lead = await spawnFriend(lab, { name: 'Bronzelad', at: [3222, 3218], activity: 'hanging out' });
            const bot = await spawnFriend(lab, { at: [3223, 3219], activity: 'hanging out' });
            bot.party.join(lead.player);
            lead.party.leave();
            await lab.expect('the bot to be on its own again', () => bot.party.members.size === 0 && !bot.party.isFollowing, 5);
        }
    },
    {
        name: 'party: gets a shield out of the bank to hunt dragons',
        run: async lab => {
            respond(lab, [
                [/You know that now|did not work/, () => [say('k just gettin my shield')]],
                [/hunt blue dragons/, () => [call('team_up', { player: HUMAN, plan: 'hunt blue dragons' })]]
            ]);
            const human = await spawnHuman(lab, { at: [3185, 3436] });
            const bot = await spawnFriend(lab, { at: [3183, 3432], stats: KNIGHT, inv: ['lobster:10'], worn: RUNE, bank: ['antidragonbreathshield', 'lobster:200'] });
            human.mouth.say('mithblade lets hunt blue dragons');
            await lab.expect('the bot to talk about its shield', () => bot.mouth.recent.includes('k just gettin my shield'), 100);
            await lab.expect('the bot to wear it', () => bot.pack.wears('antidragonbreathshield'), 200);
            await lab.expect('the bot back at the human', () => apart(bot, human) <= 4, 100);
            assert(bot.pack.wears('rune_scimitar') && bot.pack.has('lobster'), 'forgot the rest');
            assert(bot.party.describe().includes('What you agreed to do together: hunt blue dragons.'), bot.party.describe());
        }
    },
    {
        name: 'party: asks the duke for a shield when it has none',
        run: async lab => {
            respond(lab, [[/hunt dragons/, () => [call('team_up', { player: HUMAN, plan: 'to hunt dragons' }), say('ok need a shield first')]]]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { name: 'Dragon Dan', at: [3223, 3219], stats: KNIGHT, inv: ['lobster:20'], worn: RUNE });
            bot.player.setVar(varpId('dragonquest'), 10);
            human.mouth.say('dragon dan lets hunt dragons');
            await lab.expect('the bot to join', () => bot.party.isMember(human.player), 80);
            await lab.expect('the bot to wear the shield', () => bot.pack.wears('antidragonbreathshield'), 400);
            await lab.expect('the bot back at the human', () => apart(bot, human) <= 4, 200);
        }
    },
    {
        name: 'party: gets its shield first when it leads the way, and leaves the bow at home',
        run: async lab => {
            respond(lab, [
                [/You know that now|did not work/, () => [say('k just gettin my shield')]],
                [/lead the way/, () => [call('team_up', { player: HUMAN, plan: 'hunt blue dragons', leader: 'you' })]]
            ]);
            const human = await spawnHuman(lab, { at: [3205, 3428] });
            const bot = await spawnFriend(lab, {
                at: [3206, 3429],
                stats: { ...KNIGHT, ranged: 70 },
                inv: ['lobster:10'],
                worn: ['magic_shortbow', 'rune_arrow:200'],
                bank: ['antidragonbreathshield', 'rune_scimitar', 'lobster:200'],
                activity: 'hanging out',
                order: { place: 'Varrock square' }
            });
            human.mouth.say('mithblade lets hunt blue dragons, lead the way');
            await lab.expect('the bot to wear the shield', () => bot.pack.wears('antidragonbreathshield'), 300);
            assert(!bot.party.isFollowing);
            await lab.expect('the bot back at the human', () => bot.pack.wears('rune_scimitar') && apart(bot, human) <= 5, 150);
        }
    },
    {
        name: 'party: knows which plans are about monsters',
        run: async () => {
            const { quarryIn } = await import('#/bots/party/plan.js');
            const plans: Record<string, string | null> = {
                'hunt blue dragons': 'blue dragons',
                'hunt dragons in taverley': 'green dragons',
                'kill some cows for hides': 'cows',
                'cow hunting together': 'cows',
                'train on hill giants': 'hill giants',
                'blue dragons': 'blue dragons',
                'kill the king black dragon': 'king black dragon',
                'make money': null,
                'make money by mining': null,
                'see the king': null,
                'fish trout at barbarian village': null,
                'buy a dragon scimitar': null,
                'do the cooks quest': null,
                'blue dragons in Taverley': 'blue dragons',
                'farm blue dragons': 'blue dragons',
                'take on some hill giants': 'hill giants'
            };
            for (const [plan, quarry] of Object.entries(plans)) {
                assert.equal(quarryIn(plan)?.name ?? null, quarry, plan);
            }
        }
    },
    {
        name: 'party: divides the loot fairly, whoever comes, goes and pays',
        run: async () => {
            const { default: Haul } = await import('#/bots/party/Haul.js');
            const { worth } = await import('#/bots/lore/prices.js');
            const bones = objId('dragon_bones');
            const each = worth(bones);
            const plenty = () => 1000;
            const about = (value: number, wanted: number, what: string) => assert(Math.abs(value - wanted) <= each, `${what}: ${value} instead of ${wanted}`);

            let haul = new Haul();
            haul.add(bones, 300, ['a', 'y']);
            haul.add(bones, 2, ['a']);
            about(haul.dueTo('a'), 101 * each, 'after the other one left');
            haul.add(bones, 30, ['a', 'late']);
            about(haul.dueTo('late'), 10 * each, 'for who came later');

            haul = new Haul();
            haul.add(bones, 10, ['a']);
            const share = haul.shareOf('a', plenty);
            assert.deepEqual(share, [{ id: bones, count: 5, noted: false }]);
            haul.handOver('a', share, 5 * each);
            assert.equal(haul.dueTo('a'), 0);
            // what we did with our own five is nobody's business
            haul.add(bones, 4, ['a']);
            about(haul.dueTo('a'), 2 * each, 'of what came after that');
            assert.deepEqual(
                haul.shareOf('a', () => 4),
                [{ id: bones, count: 2, noted: false }]
            );

            haul.writeOff([[bones, 4]]);
            assert.equal(haul.dueTo('a'), 0, 'still owes what it lost');

            haul = new Haul();
            const coins = objId('coins');
            for (let i = 0; i < 3; i++) {
                haul.add(coins, 100, ['a', 'b']);
            }
            assert.deepEqual(haul.shareOf('a', plenty), [{ id: coins, count: 100, noted: false }], 'three times a third');
        }
    },
    {
        name: 'party: says so when dragons are too much for it',
        run: async lab => {
            respond(lab, [
                [/You know that now|did not work/, () => [say('no shield m8, il watch')]],
                [/hunt dragons/, () => [call('team_up', { player: HUMAN, plan: 'hunt dragons' })]]
            ]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219], worn: IRON });
            human.mouth.say('mithblade lets hunt dragons');
            await lab.expect('the bot to come clean', () => bot.mouth.recent.includes('no shield m8, il watch'), 100);
            const journal = bot.cortex.journal.read().join('\n');
            assert(journal.includes('no anti-dragon shield and no way to get one') && journal.includes(`${HUMAN} does not know that yet`), journal);
            assert(!bot.legs.isTravelling, 'goes for a shield it can not get');
        }
    },
    {
        name: 'party: keeps count of what they got together',
        run: amongMonsters(async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3259, 3270], worn: IRON });
            const bot = await spawnFriend(lab, { name: 'Lootin Lou', at: [3258, 3271], worn: IRON });
            await gather(lab, human, bot);
            order(human, 'train', () => train(human, ['cow', 'cow2', 'cow3']));
            const loot = () => bot.memory.haul.left(id => bot.pack.owned(id));
            // there is always another cow, and that should not keep it from picking up what the last one left
            await lab.expect('something to share', () => bot.pack.count(objId('cow_hide')) >= 3, 900);
            assert(
                loot().every(({ id, count }) => bot.pack.owned(id) >= count),
                JSON.stringify(loot())
            );
        })
    },
    {
        name: 'party: a human comes along with a bot',
        run: async lab => {
            const read = respond(lab, [[/can i come/, () => [call('team_up', { player: HUMAN, leader: 'you' }), call('go', { to: 'Varrock' })]]]);
            const human = await spawnHuman(lab, { at: [3222, 3218], worn: IRON });
            const bot = await spawnFriend(lab, { at: [3223, 3219], worn: IRON, activity: 'hanging out' });
            human.mouth.say('mithblade can i come');
            await lab.expect('the bot to leave', () => bot.party.isMember(human.player) && bot.legs.isTravelling, 80);
            // too slow at first
            await lab.run(15);
            order(human, 'follow', function* () {
                while (true) {
                    if (!human.eyes.sees(bot.player)) {
                        yield* human.legs.goTo(bot.legs.here, { radius: 3 });
                    } else if (human.player.target !== bot.player) {
                        human.hands.usePlayer(bot.player, PlayerOption.FOLLOW);
                    }
                    yield* rest(1);
                }
            });
            let widest = 0;
            await lab.expect('both in Varrock', () => (widest = Math.max(widest, apart(bot, human))) && bot.player.z > 3400 && human.player.z > 3395, 600);
            assert(widest <= 20, `the bot ran off, ${widest} tiles`);
            assert(bot.party.isMember(human.player));
            assert(read.length > 0);
        }
    },
    {
        name: 'party: stays up for a human, and remembers them',
        run: async lab => {
            respond(lab, [[/come with me/, teamUp]]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { name: 'Nightowl', at: [3223, 3219], activity: 'hanging out' });
            bot.bedtime = lab.tick + 150;
            await gather(lab, human, bot);
            await lab.run(600);
            assert(bot.party.isMember(human.player), 'went to bed after five minutes');
            assert(bot.bedtime > lab.tick + 3000, `goes to bed in ${bot.bedtime - lab.tick} ticks`);
            const before = bot.memory.affinity(HUMAN);
            human.player.requestLogout = true;
            await lab.expect('the end of the team', () => bot.party.members.size === 0, 400);
            assert(bot.memory.affinity(HUMAN) > before && bot.memory.recall(HUMAN)?.notes.includes('you teamed up with them before'), JSON.stringify(bot.memory.recall(HUMAN)));
            assert(
                bot.memory.recentEvents().some(({ text }) => text.startsWith(`went around with ${HUMAN} for`)),
                JSON.stringify(bot.memory.recentEvents())
            );
        }
    },
    {
        name: 'party: says goodbye at the end of the day',
        run: async lab => {
            respond(lab, [
                [/come with me/, teamUp],
                [/you have to go in a minute/, () => [say('gtg guys cya')]]
            ]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219], activity: 'hanging out' });
            await gather(lab, human, bot);
            bot.bedtime = lab.tick + 70;
            await lab.expect('a goodbye', () => bot.mouth.recent.includes('gtg guys cya'), 100);
            await lab.expect('the end of the team', () => Team.of('mithblade9') === null, 300);
            // it walks out of sight first
            await lab.expect('the bot to log out', () => bot.player.slot === -1, 400);
            assert.equal(World.getPlayerByUsername('mithblade9'), undefined);
        }
    },
    {
        name: 'party: whoever leads the way comes back after something else, and does not forget about the others',
        run: async lab => {
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { at: [3223, 3219] });
            respond(lab, [[/can i come/, () => [call('team_up', { player: HUMAN, leader: 'you' })]]]);
            human.mouth.say('mithblade can i come');
            await lab.expect('a team', () => bot.party.isMember(human.player), 80);
            bot.mind.interrupt({
                name: 'an errand',
                priority: Priority.TRADE,
                *flow() {
                    bot.player.teleJump(3253, 3420, 0);
                    // longer than anybody waits for somebody who is lost
                    yield* rest(700);
                }
            });
            await lab.expect('it to be done', () => bot.eyes.distanceTo(human.player) > 100, 10);
            await lab.run(705);
            assert(bot.party.isMember(human.player), 'left without them');
            // they do not stand still either
            const { x, z } = human.player;
            order(human, 'stroll', function* () {
                for (let there = true; ; there = !there) {
                    yield* human.legs.goTo({ x, z: there ? z + 25 : z, level: 0 }, { radius: 2 });
                    yield* rest(10);
                }
            });
            await lab.expect('the bot to come back', () => apart(bot, human) <= 8, 500);
        }
    },
    {
        name: 'party: hands over a share in between two fights',
        run: amongMonsters(async lab => {
            respond(lab, [
                [/share of the loot|answer to the trade request/, () => [call('trade', { player: HUMAN, give: 'share' }), say('sure here u go')]],
                [/come with me/, teamUp]
            ]);
            const human = await spawnHuman(lab, { at: [3259, 3270], worn: IRON });
            const bot = await spawnFriend(lab, { name: 'Honest Hal', at: [3258, 3271], worn: IRON, inv: ['coins:5000'] });
            await gather(lab, human, bot);
            bot.party.gained(objId('coins'), 5000);
            order(human, 'train', () => train(human, ['cow', 'cow2', 'cow3']));
            // nobody can hear somebody who ran after a cow at the other end of the field
            await lab.expect('the bot to fight close by', () => opponentOf(bot.player) !== null && human.eyes.distanceTo(bot.player) <= 8, 200);
            human.mind.cancel('train');
            const isHeard = async () => {
                human.mouth.say('please trade me for my share of the loot');
                return lab.until(() => bot.mouth.recent.includes('sure here u go'), 40);
            };
            // the bot may have just run after a cow itself
            assert((await isHeard()) || (await isHeard()), 'the bot does not agree');
            const outcome: { result?: string } = {};
            order(human, 'trading', function* () {
                // a cow can get in between
                while (outcome.result !== 'done') {
                    outcome.result = yield* trade(human, bot.player, { give: [], fair: theirs => theirs.length > 0, patience: 100 });
                    yield* rest(1);
                }
            });
            await lab.expect('the share to change hands', () => outcome.result === 'done', 300);
            // a cowhide that somebody picked up on the way is a part of it
            const got = valueOf(human.pack.items());
            assert(got >= 2400, `got something worth ${got} coins`);
        })
    },
    {
        name: 'party: says what keeps closing the trade window where it can not help',
        run: amongMonsters(async lab => {
            const read = respond(lab, [
                [/keeps attacking Grandpa Axe/, () => [say('kill that cow first lol')]],
                [/share of the loot|answer to the trade request/, () => [call('trade', { player: HUMAN, give: 'share' })]],
                [/come with me/, teamUp]
            ]);
            const human = await spawnHuman(lab, { at: [3259, 3270], worn: IRON });
            pacify(human);
            // cows do not leave their own patch of grass
            const cow = human.eyes.nearest(human.eyes.npcs(npc => npcName(npc.type) === 'Cow' && human.eyes.isAlive(npc) && human.eyes.canSee(npc)))!;
            human.player.teleJump(cow.startX, cow.startZ, 0);
            const bot = await spawnFriend(lab, { name: 'Honest Hal', at: [cow.startX, cow.startZ], worn: IRON, inv: ['coins:5000'] });
            await gather(lab, human, bot);
            bot.party.gained(objId('coins'), 5000);
            // one that hardly ever misses, and lives long enough to make its point
            cow.levels[NpcStat.ATTACK] = cow.levels[NpcStat.STRENGTH] = 250;
            cow.levels[NpcStat.HITPOINTS] = 60;
            const isHit = () => {
                const { levels } = human.player;
                const before = levels[PlayerStat.HITPOINTS];
                levels[PlayerStat.HITPOINTS] = 40;
                if (cow.target !== human.player || human.eyes.distanceTo(cow) > 1) {
                    cow.teleJump(human.player.x, human.player.z + 1, human.player.level);
                    cow.setInteraction(Interaction.SCRIPT, human.player, NpcMode.OPPLAYER2);
                }
                return before < 40;
            };
            await lab.expect('the cow to hit the human', isHit, 100);
            human.mouth.say('please trade me for my share of the loot');
            const outcome: { result?: string } = {};
            let hitsBack = false;
            order(human, 'trading', function* () {
                while (outcome.result !== 'done') {
                    if (hitsBack && human.eyes.isAlive(cow)) {
                        yield* fight(human, cow);
                    }
                    outcome.result = yield* trade(human, bot.player, { give: [], fair: theirs => hitsBack && theirs.length > 0, patience: 60 });
                    yield* rest(1);
                }
            });
            await lab.expect('the bot to say so', () => [isHit(), bot.mouth.recent.includes('kill that cow first lol')][1], 150);
            const text = read.join('\n');
            assert(text.includes('one against one'), text);
            assert(!text.includes('Grandpa Axe closed the trade window'), text);
            cow.levels[NpcStat.ATTACK] = cow.levels[NpcStat.STRENGTH] = 1;
            cow.levels[NpcStat.HITPOINTS] = 8;
            hitsBack = true;
            await lab.expect('the share to change hands', () => outcome.result === 'done', 300);
        })
    },
    {
        name: 'party: a trade can wait when something is after the other one',
        run: amongMonsters(async lab => {
            respond(lab, [
                [/share of the loot|answer to the trade request/, () => [call('trade', { player: HUMAN, give: 'share' })]],
                [/come with me/, teamUp]
            ]);
            const human = await spawnHuman(lab, { at: [3293, 3173], worn: IRON });
            pacify(human);
            const bot = await spawnFriend(lab, { name: 'Loyal Lou', at: [3292, 3171], stats: KNIGHT, worn: RUNE, inv: ['coins:5000'] });
            await gather(lab, human, bot);
            bot.party.gained(objId('coins'), 5000);
            human.mouth.say('please trade me for my share of the loot');
            await lab.expect('a trade request', () => tradeRequests(human).includes(bot.player), 100);
            let isOver = false;
            const outcome: { result?: string } = {};
            order(human, 'trading', function* () {
                while (outcome.result !== 'done') {
                    outcome.result = yield* trade(human, bot.player, { give: [], fair: theirs => isOver && theirs.length > 0, patience: 60 });
                    yield* rest(1);
                }
            });
            await lab.expect('them to sit down', () => human.hands.isOpen('trademain') && bot.hands.isOpen('trademain'), 40);
            const warrior = human.eyes.npcs(npc => npcDebugName(npc.type) === 'al_kharid_warrior' && human.eyes.isAlive(npc) && npc.target === null)[0];
            await lab.expect(
                'the bot to deal with it',
                () => {
                    if (warrior.target === null) {
                        warrior.setInteraction(Interaction.SCRIPT, human.player, NpcMode.OPPLAYER2);
                    }
                    return opponentOf(bot.player) === warrior;
                },
                100
            );
            await lab.expect('it to be dead', () => !bot.eyes.isAlive(warrior), 100);
            isOver = true;
            await lab.expect('the share to change hands', () => outcome.result === 'done', 200);
        })
    },
    {
        name: 'party: something in between is no reason to leave the loot behind',
        run: async lab => {
            respond(lab, [
                [/come with me/, teamUp],
                [/drop me a lobster/, () => [call('drop', { item: 'lobster' })]]
            ]);
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { name: 'Tidy Tim', at: [3223, 3219], inv: ['lobster:3'] });
            await gather(lab, human, bot);
            // as if we just killed something together
            bot.party['lootUntil'] = lab.tick + 100;
            const { x, z } = bot.player;
            const hide = new Obj(0, x + 5, z, EntityLifeCycle.DESPAWN, objId('dragonhide_blue'), 1);
            World.addObj(hide, bot.player.hash64, 200);
            await lab.expect('the bot to go there', () => bot.party.doing?.includes('picking up') && bot.eyes.distanceTo(hide) < 5, 20);
            bot.mind.disturb();
            await lab.expect('the hide to be picked up', () => bot.pack.has('dragonhide_blue'), 20);
            await lab.run(1);
            const due = bot.memory.haul.dueTo('grandpa_axe');
            assert(due > 0, 'does not share it');

            // and what is meant for somebody else stays where it is
            human.mouth.say('tidy drop me a lobster');
            await lab.expect('a lobster on the ground', () => bot.pack.count('lobster') === 2, 60);
            await lab.run(120);
            assert.equal(bot.pack.count('lobster'), 2, 'took it back');
            assert.equal(bot.memory.haul.dueTo('grandpa_axe'), due);
        }
    },
    {
        name: 'party: whoever leads the way goes back for somebody who was away',
        run: async lab => {
            let human = await spawnHuman(lab, { at: [3222, 3218] });
            let bot = await spawnFriend(lab, { name: 'Leading Leo', at: [3223, 3219] });
            respond(lab, [[/can i come/, () => [call('team_up', { player: HUMAN, leader: 'you' })]]]);
            human.mouth.say('leading can i come');
            await lab.expect('a team', () => bot.party.isMember(human.player), 80);
            await lab.run(5);
            await lab.restart();
            bot = await lab.welcomeBack('Leading Leo', { script: () => rest(1) });
            // it waited for as long as it could
            await lab.run(320);
            bot.player.teleJump(3253, 3420, 0);
            await lab.run(50);
            human = await lab.welcomeBack(HUMAN, { puppet: true });
            assert(apart(bot, human) > 100);
            await lab.expect('the bot to come back', () => apart(bot, human) <= 8, 500);
            assert(bot.party.isMember(human.player), 'gave up on them');
        }
    },
    {
        name: 'party: a share that can not be paid in full is only a part of it',
        run: async lab => {
            const human = await spawnHuman(lab, { at: [3222, 3218] });
            const bot = await spawnFriend(lab, { name: 'Broke Bob', at: [3223, 3219], inv: ['rune_med_helm', 'coins:300', 'rune_scimitar'], persona: { friendly: 0.9 } });
            const { haul } = bot.memory;
            bot.memory.meet(HUMAN);
            haul.add(objId('rune_med_helm'), 1, ['grandpa_axe']);
            const due = haul.dueTo('grandpa_axe');
            const situation = describeSituation(bot, { about: HUMAN });
            assert(situation.includes('A part of the share of Grandpa Axe that you can give now is 300 coins') && /After that you still owe them about [\d.]+k.*rune med helm can not be divided/.test(situation), situation);

            // a good price for something else has nothing to do with it
            respond(lab, [[/buy ur scimmy/, () => [call('trade', { player: HUMAN, give: 'rune scimitar', want: '26k' })]]]);
            human.pack.inventory.add(objId('coins'), 26000);
            human.mouth.say('broke can i buy ur scimmy for 26k');
            const outcome: { result?: string } = {};
            order(human, 'trading', function* () {
                outcome.result = yield* trade(human, bot.player, { give: [{ item: 'coins', count: 26000 }], fair: theirs => theirs.length > 0, patience: 200 });
            });
            await lab.expect('the trade', () => outcome.result === 'done' && bot.pack.coins === 26300, 300);
            assert.equal(haul.dueTo('grandpa_axe'), due);
        }
    },
    {
        name: 'party: loot that was lost in between two deaths is gone for everybody',
        run: async lab => {
            const bot = await spawnFriend(lab, { name: 'Clumsy Clive', at: [3258, 3300], worn: RUNE, stats: KNIGHT, inv: ['coins:40000'], persona: { greedy: 1 } });
            bot.memory.haul.add(objId('coins'), 40000, ['grandpa_axe']);
            const isUp = () => hitpoints(bot.player) > 0 && bot.player.z < 3240;
            kill(bot);
            await lab.expect('the bot to go back for its things', () => isUp() && bot.legs.isTravelling, 60);
            assert.equal(bot.memory.haul.dueTo('grandpa_axe'), 20000, 'gave up on it too soon');
            kill(bot);
            await lab.expect('it to be over', () => bot.memory.haul.dueTo('grandpa_axe') === 0, 60);
        }
    },
    {
        name: 'party: knows what dragons are worth',
        run: async () => {
            const { QUARRIES } = await import('#/bots/lore/monsters.js');
            const { worth } = await import('#/bots/lore/prices.js');
            for (const { name, keep = [], gold } of QUARRIES.filter(quarry => quarry.keep?.includes('dragon_bones'))) {
                const drops = keep.reduce((total, item) => total + worth(objId(item)), 0);
                assert(drops > gold * 0.8 && drops < gold * 1.2, `${name}: ${drops} instead of ${gold}`);
            }
        }
    }
];

export default scenarios;
