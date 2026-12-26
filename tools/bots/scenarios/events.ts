import assert from 'node:assert/strict';

import type Entity from '#/engine/entity/Entity.js';
import type { ScriptArgument } from '#/engine/entity/PlayerQueueRequest.js';
import type { Lab, Scenario, Setup } from '#tools/bots/harness.js';
import { Bot, report, without, World } from '#tools/bots/harness.js';

type BotType = InstanceType<typeof Bot>;

const { PlayerOption } = await import('#/bots/body/Hands.js');
const { locDebugName, npcDebugName, objDebugName, objId, varpId } = await import('#/bots/ids.js');
const { isInMaze } = await import('#/bots/life/events/maze.js');
const { isOnStage } = await import('#/bots/life/events/mime.js');
const { EntityLifeCycle } = await import('#/engine/entity/EntityLifeCycle.js');
const { Interaction } = await import('#/engine/entity/Interaction.js');
const { NpcMode } = await import('#/engine/entity/NpcMode.js');
const { default: Loc } = await import('#/engine/entity/Loc.js');
const { default: Npc } = await import('#/engine/entity/Npc.js');
const { default: Obj } = await import('#/engine/entity/Obj.js');
const { PlayerStat, PlayerStatMap } = await import('#/engine/entity/PlayerStat.js');
const { default: ScriptProvider } = await import('#/engine/script/ScriptProvider.js');
const { default: ScriptRunner } = await import('#/engine/script/ScriptRunner.js');

/** The random events that can happen to anybody, by the numbers of the game. */
const EVENT = { swarm: 1, genie: 2, dwarf: 3, oldMan: 4, plant: 5, box: 6, mime: 7, maze: 8 };

const FIT = { hitpoints: 60, defence: 60, attack: 60, strength: 60 };

/** Cuts trees around Lumbridge castle, where nothing else happens. */
const woodcutter = (more: Setup = {}): Setup => ({
    at: [3192, 3231],
    inv: ['steel_axe'],
    bank: [],
    activity: 'woodcutting',
    order: { target: 'normal trees', place: 'Trees west of Lumbridge castle' },
    ...more,
    stats: { woodcutting: 30, ...FIT, ...more.stats }
});

const xp = (bot: BotType, skill: string) => bot.player.stats[PlayerStatMap.get(skill.toUpperCase())!];
const remembers = (bot: BotType, words: string) => bot.cortex.journal.read(60).some(line => line.includes(words));
const isWorking = (bot: BotType) => bot.mind.focus?.name === 'life' && (bot.life.activity?.name === 'fishing' ? bot.player.target instanceof Npc : bot.life.activity !== null && bot.player.target instanceof Loc);
const memories = (bot: BotType) => bot.cortex.journal.read(60).join('\n     ');

/** Runs a script of the game on somebody, as if they were unlucky. Waits for a moment at which that can happen. */
async function provoke(lab: Lab, bot: BotType, proc: string, args: ScriptArgument[] = [], target: Entity | null = null): Promise<void> {
    const script = ScriptProvider.getByName(`[proc,${proc}]`);
    assert(script, `there is no script ${proc}`);
    await lab.expect('a quiet moment', () => bot.player.canAccess() && (!bot.life.activity || isWorking(bot)), 300);
    bot.player.executeScript(ScriptRunner.init(script, bot.player, target, args), true);
    // it only shows up on the screen in the next tick
    await lab.run(1);
}

const general = (lab: Lab, bot: BotType, event: number) => provoke(lab, bot, 'macro_event_general_spawn', [event]);

/** Old men who take people away bring them back to where they were. */
async function vanishes(lab: Lab, bot: BotType, event: number, isAway: () => boolean): Promise<void> {
    await general(lab, bot, event);
    const from = { x: bot.player.x, z: bot.player.z };
    await lab.expect('to be taken away', isAway, 20);
    await lab.expect('to be sent back', () => !isAway(), 700);
    assert(bot.eyes.distanceTo(from) < 5, `should be back at ${from.x},${from.z}: ${report(bot)}`);
}

/** Waits until somebody goes on with what they were doing before all this happened. */
async function resumes(lab: Lab, bot: BotType, skill: string, ticks: number = 400): Promise<void> {
    const before = xp(bot, skill);
    await lab.expect(`${skill} to continue`, () => xp(bot, skill) > before, ticks);
}

/** The same for a group. With so many people around a tree the next log is a matter of luck, so look at what they do. */
async function allResume(lab: Lab, bots: BotType[]): Promise<void> {
    const swings: Map<BotType, number> = new Map();
    const areBack = () => {
        for (const bot of bots.filter(isWorking)) {
            swings.set(bot, (swings.get(bot) ?? 0) + 1);
        }
        return bots.every(bot => (swings.get(bot) ?? 0) >= 20);
    };
    // some of them may have to go to the bank first
    await lab.expect('everybody to be cutting trees', areBack, 800);
}

/** Nobody can log out in the middle of a fight, so everybody ends up in a place where there is none. */
const peacefully = (scenario: Scenario): Scenario => ({
    ...scenario,
    run: async lab => {
        try {
            await scenario.run(lab);
        } finally {
            lab.manager.bots.forEach(bot => bot.player.teleJump(3013, 3355, 0));
        }
    }
});

const around = (bot: BotType, name: string | RegExp) => bot.eyes.npc(npc => (typeof name === 'string' ? npcDebugName(npc.type) === name : name.test(npcDebugName(npc.type))), 14);

/** Puts something on the ground that anybody can take. */
function drop(name: string, count: number, x: number, z: number): InstanceType<typeof Obj> {
    const obj = new Obj(0, x, z, EntityLifeCycle.DESPAWN, objId(name), count);
    World.addObj(obj, Obj.NO_RECEIVER, 500);
    return obj;
}

const scenarios: Scenario[] = [
    // ---- visitors
    {
        name: 'events: makes a wish when a genie comes by',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            await general(lab, bot, EVENT.genie);
            await lab.expect('the lamp to be used', () => remembers(bot, 'lamp of the genie'), 150);
            assert(!bot.pack.has('macro_genilamp') && bot.player.modalMain === -1, report(bot));
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: makes room for a genie',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ inv: ['steel_axe', ...Array.from({ length: 27 }, () => 'logs')], activity: undefined, script: function* () {} }));
            await general(lab, bot, EVENT.genie);
            await lab.expect('the lamp to be used', () => remembers(bot, 'lamp of the genie'), 150);
            assert(bot.pack.count('logs') >= 26, report(bot));
        }
    },
    {
        name: 'events: talks to a mysterious old man',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            await general(lab, bot, EVENT.oldMan);
            await lab.expect('a present', () => remembers(bot, 'a mysterious old man came to see you and gave you'), 150);
            await lab.run(20);
            assert(!bot.pack.has('casket'), report(bot));
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: talks to a drunken dwarf',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            await general(lab, bot, EVENT.dwarf);
            await lab.expect('a present', () => remembers(bot, 'a drunken dwarf came to see you and gave you'), 150);
            assert(!around(bot, 'macro_dwarf'), 'the dwarf is still there');
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: makes up with an angry dwarf',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ activity: undefined, script: function* () {} }));
            bot.numb = true;
            await general(lab, bot, EVENT.dwarf);
            await lab.expect('stones to be thrown', () => bot.player.levels[PlayerStat.HITPOINTS] < 60, 800);
            bot.numb = false;
            await lab.expect('a present', () => remembers(bot, 'a drunken dwarf came to see you'), 60);
        }
    },
    {
        name: 'events: picks the fruit of a strange plant',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            await general(lab, bot, EVENT.plant);
            await lab.expect('to have the fruit', () => remembers(bot, 'you picked its fruit'), 250);
            await lab.run(60);
            assert(!around(bot, /^macro_triffidseed/), 'the plant is still there');
            await resumes(lab, bot, 'woodcutting');
        }
    },

    // ---- puzzles
    {
        name: 'events: solves a strange box',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            await general(lab, bot, EVENT.box);
            await lab.expect('a box', () => bot.pack.has('macro_cube'), 20);
            await lab.expect('it to be solved', () => remembers(bot, 'solved it'), 300);
            assert(!bot.pack.has('macro_cube') && bot.player.modalMain === -1, report(bot));
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: copies the mime',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            await vanishes(lab, bot, EVENT.mime, () => isOnStage(bot.player));
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: finds the way through the maze',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            await vanishes(lab, bot, EVENT.maze, () => isInMaze(bot.player));
            await resumes(lab, bot, 'woodcutting');
        }
    },

    // ---- hostile ones
    {
        name: 'events: fights a tree spirit',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ worn: ['rune_scimitar', 'rune_chainbody', 'rune_platelegs'], inv: ['steel_axe', 'lobster:15'] }));
            await resumes(lab, bot, 'woodcutting');
            await provoke(lab, bot, 'macro_event_dryad_spawn');
            await lab.expect('to win', () => remembers(bot, 'you killed the'), 500);
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: outruns a tree spirit',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ stats: { hitpoints: 12, attack: 1, strength: 1, defence: 1 }, persona: { bravery: 0.2 } }));
            await resumes(lab, bot, 'woodcutting');
            await provoke(lab, bot, 'macro_event_dryad_spawn');
            const spirit = around(bot, /^macro_dryhadguardian/);
            assert(spirit, 'there is no spirit');
            await lab.expect('to be rid of it', () => !spirit.isActive, 200);
            assert(!remembers(bot, 'you died'), memories(bot));
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: runs from a swarm',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            await general(lab, bot, EVENT.swarm);
            const swarm = around(bot, 'macro_swarm');
            assert(swarm, 'there is no swarm');
            await lab.expect('to be rid of it', () => !swarm.isActive, 300);
            assert(!remembers(bot, 'you died'), memories(bot));
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: deals with zombies, shades, golems, trolls and watchmen',
        run: async lab => {
            const kinds = ['zombie', 'shade', 'rock_golem', 'river_troll', 'watchman'];
            const people: { kind: string; bot: BotType; npc: InstanceType<typeof Npc> | null }[] = [];
            for (const [index, kind] of kinds.entries()) {
                // half of them can take a hit
                for (const stats of [FIT, { hitpoints: 15, attack: 5, strength: 5, defence: 5 }]) {
                    const bot = await lab.spawn(woodcutter({ at: [3190 + index * 4, 3231 + (stats === FIT ? 0 : 6)], stats, worn: ['steel_axe'], inv: [] }));
                    await lab.run(15);
                    await provoke(lab, bot, `macro_event_${kind}_spawn`);
                    people.push({ kind, bot, npc: around(bot, new RegExp(`^macro_.*(${kind}|${kind.replace(/.*_/, '')})`)) });
                }
            }
            for (const { kind, npc } of people) {
                assert(npc, `there is no ${kind}`);
            }
            await lab.expect('everybody to be rid of them', () => people.every(({ npc }) => !npc!.isActive), 500);
            for (const { bot, kind } of people) {
                assert(!remembers(bot, 'you died'), `${kind}: ${memories(bot)}`);
            }
            await allResume(
                lab,
                people.map(({ bot }) => bot)
            );
        }
    },

    // ---- tools
    {
        name: 'events: puts the head back on an axe',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            await provoke(lab, bot, 'macro_event_lost_axe_spawn');
            assert(bot.pack.has('macro_hatchethandle') || bot.pack.wears('macro_hatchethandle'), report(bot));
            await lab.expect('to have the axe back', () => bot.pack.owned('steel_axe') === 1, 250);
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: puts the head back on a pickaxe while doing something else',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ inv: ['steel_axe', 'macro_pickaxehandle', 'macro_iron_pickaxehead'] }));
            await lab.expect('a pickaxe', () => bot.pack.has('iron_pickaxe') || bot.pack.wears('iron_pickaxe'), 100);
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'events: has a broken axe repaired by Bob',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ inv: [], worn: ['macro_broken_mithril_hatchet'], bank: ['coins:1000'] }));
            await lab.expect('a repaired axe', () => bot.pack.has('mithril_axe') || bot.pack.wears('mithril_axe'), 500);
            await lab.expect('to remember it', () => remembers(bot, 'Bob repaired your mithril axe'), 20);
            await resumes(lab, bot, 'woodcutting', 600);
        }
    },
    {
        name: 'events: has a broken pickaxe repaired by Nurmof',
        run: async lab => {
            const bot = await lab.spawn({ at: [3016, 3447], stats: { mining: 40, ...FIT }, inv: ['macro_broken_rune_pickaxe', 'coins:5000'], bank: [], script: function* () {} });
            await lab.expect('a repaired pickaxe', () => bot.pack.has('rune_pickaxe'), 700);
        }
    },
    {
        name: 'events: throws a worthless broken tool away',
        run: async lab => {
            const bot = await lab.spawn({ at: [2809, 3441], stats: FIT, inv: ['macro_broken_mithril_pickaxe'], bank: [], script: function* () {} });
            await lab.expect('it to be gone', () => !bot.pack.has('macro_broken_mithril_pickaxe'), 100);
        }
    },
    {
        name: 'events: lets go of an ent, a gas rock and a whirlpool, and finds a rod that a big fish took',
        run: async lab => {
            const cutter = await lab.spawn(woodcutter({ at: [3165, 3228] }));
            const miner = await lab.spawn({ at: [3285, 3365], stats: { mining: 30, ...FIT }, inv: ['steel_pickaxe'], bank: [], activity: 'mining', order: { target: 'iron', place: 'Varrock east mine' } });
            const fisher = await lab.spawn({ at: [3105, 3430], stats: { fishing: 40, ...FIT }, inv: ['fly_fishing_rod', 'feather:200'], bank: [], activity: 'fishing', order: { target: 'trout', place: 'Barbarian Village river' } });

            await lab.expect('a tree', () => cutter.player.target instanceof Loc && xp(cutter, 'woodcutting') > 0, 200);
            await provoke(lab, cutter, 'macro_event_ent_spawn', [], cutter.player.target);
            await lab.expect('a rock', () => miner.player.target instanceof Loc && /rock/.test(locDebugName(miner.player.target.type)), 300);
            await provoke(lab, miner, 'macro_event_gas_spawn', [], miner.player.target);
            await lab.expect('a fishing spot', () => fisher.player.target instanceof Npc && xp(fisher, 'fishing') > 0, 400);
            await provoke(lab, fisher, 'macro_event_whirlpool_spawn', [], fisher.player.target);

            const angler = await lab.spawn({ at: [3105, 3430], stats: { fishing: 40, ...FIT }, inv: ['fly_fishing_rod', 'feather:200'], bank: [], activity: 'fishing', order: { target: 'trout', place: 'Barbarian Village river' } });
            await lab.expect('another fishing spot', () => angler.player.target instanceof Npc && xp(angler, 'fishing') > 0, 400);
            await provoke(lab, angler, 'macro_event_bigfish_spawn', [objId('fly_fishing_rod')], angler.player.target);

            await resumes(lab, cutter, 'woodcutting');
            await resumes(lab, miner, 'mining');
            await resumes(lab, angler, 'fishing');
            await resumes(lab, fisher, 'fishing');
            assert(cutter.pack.owned('steel_axe') === 1, report(cutter));
            assert(miner.pack.owned('steel_pickaxe') === 1, report(miner));
            assert(fisher.pack.owned('fly_fishing_rod') === 1, report(fisher));
        }
    },
    {
        name: 'events: steps out of the smoke of a trapped chest',
        run: async lab => {
            const bot = await lab.spawn({ at: [2670, 3300], stats: { thieving: 50, ...FIT }, inv: [], bank: [], script: function* () {} });
            const chest = bot.eyes.loc(loc => /chest/.test(locDebugName(loc.type)), 12);
            assert(chest, 'there is no chest here');
            bot.player.teleJump(chest.x, chest.z - 1, chest.level);
            await lab.run(2);
            await provoke(lab, bot, 'macro_event_macro_gas_chest', [], chest);
            await lab.expect('to step back', () => bot.eyes.distanceTo(chest) > 2, 40);
            const { [PlayerStat.HITPOINTS]: hitpoints } = bot.player.levels;
            await lab.run(30);
            assert(bot.player.levels[PlayerStat.HITPOINTS] >= hitpoints, 'went back into the smoke');
        }
    },

    // ---- in general
    {
        name: 'events: survives a day full of random events',
        run: async lab => {
            const bots: BotType[] = [];
            for (let i = 0; i < 12; i++) {
                bots.push(await lab.spawn(woodcutter({ at: [3186 + (i % 6) * 5, 3231 + Math.floor(i / 6) * 6], events: true, bank: ['coins:2000', 'bronze_axe', 'lobster:20'] })));
            }
            // whoever makes a genie or an old man wait for too long ends up on the other side of the world
            const lost: string[] = [];
            for (let round = 0; round < 12; round++) {
                for (const bot of bots) {
                    if (bot.player.vars[varpId('macro_event')] === 0) {
                        bot.player.afkEventReady = true;
                    }
                }
                for (let tick = 0; tick < 150; tick++) {
                    const before = bots.map(({ player }) => ({ x: player.x, z: player.z, isAway: isInMaze(player) || isOnStage(player) }));
                    await lab.run(1);
                    bots.forEach(({ player, eyes, name }, i) => {
                        if (eyes.distanceTo(before[i]) > 5 && !before[i].isAway && !isInMaze(player) && !isOnStage(player)) {
                            lost.push(name);
                        }
                    });
                }
            }
            const events = bots.flatMap(bot => bot.cortex.journal.read(60)).filter(line => /came to see you|strange|mime|maze|swarm|stage|attacked/.test(line));
            assert(events.length >= 30, `only ${events.length} events`);
            assert(lost.length === 0, `${lost.join(', ')} ignored somebody`);
            const dead = bots.filter(bot => remembers(bot, 'you died'));
            assert(dead.length === 0, dead.map(bot => `${bot}\n     ${memories(bot)}`).join('\n     '));
            await allResume(lab, bots);
        }
    },

    // ---- attacks
    {
        name: 'attacked: beginners give up on the willows with the dark wizards',
        run: async lab => {
            const bots: BotType[] = [];
            const willows = { x: 3086, z: 3232, level: 0 };
            for (const bravery of [0.1, 0.4, 0.6, 0.9]) {
                const bot = await lab.spawn({ at: [3087, 3240], stats: { woodcutting: 40 }, inv: ['steel_axe'], bank: [], persona: { bravery }, activity: 'woodcutting', order: { target: 'willow', place: 'Draynor willows' } });
                await lab.expect('to go there', () => bot.life.activity, 50);
                // from here on they are free to change their mind
                bot.life.forced = null;
                bots.push(bot);
            }
            await lab.expect('all of them to have had enough', () => bots.every(bot => bot.events.shuns(willows)), 1500);
            // the first blow of two wizards at the same time can be the last one, but nobody comes back to die
            const deaths = bots.map(bot => bot.cortex.journal.read(60).filter(line => line.includes('a dark wizard (level 7) killed you')).length);
            assert(deaths.every(times => times <= 1) && deaths.filter(times => times > 0).length <= 1, bots.map(memories).join('\n---\n'));
            await lab.run(100);
            for (const bot of bots) {
                assert(bot.eyes.distanceTo(willows) > 7 || bot.legs.isTravelling, `went back to the same place: ${report(bot)}`);
            }
        }
    },
    {
        name: 'attacked: a fighter kills the dark wizard and cuts on',
        run: async lab => {
            const bot = await lab.spawn({
                at: [3087, 3240],
                stats: { woodcutting: 40, hitpoints: 50, defence: 45, attack: 50, strength: 50 },
                inv: ['steel_axe', 'mithril_scimitar'],
                worn: ['mithril_chainbody'],
                bank: [],
                activity: 'woodcutting',
                order: { target: 'willow', place: 'Draynor willows' }
            });
            await resumes(lab, bot, 'woodcutting');
            const wizard = around(bot, 'young_dark_wizard') as InstanceType<typeof Npc>;
            assert(wizard, 'there is no wizard');
            const wins = () => {
                if (bot.eyes.isAlive(wizard) && wizard.target !== bot.player) {
                    // they know better than to do this to somebody of this level, unless somebody makes them
                    wizard.setInteraction(Interaction.SCRIPT, bot.player, NpcMode.OPPLAYER2);
                }
                return remembers(bot, 'you killed the dark wizard');
            };
            await lab.expect('to win', wins, 300);
            assert(bot.pack.wears('mithril_scimitar'), report(bot));
            await resumes(lab, bot, 'woodcutting');
            assert(!remembers(bot, 'you died'), memories(bot));
        }
    },
    {
        name: 'attacked: runs from somebody stronger in the wilderness',
        run: async lab => {
            const victim = await lab.spawn({
                at: [3100, 3535],
                stats: { woodcutting: 30, hitpoints: 25, defence: 20, attack: 15, strength: 15 },
                inv: ['steel_axe', 'lobster:6'],
                bank: [],
                persona: { bravery: 0.2 },
                script: function* (self) {
                    yield* self.legs.goTo({ x: 3100, z: 3560, level: 0 }, { radius: 2 });
                }
            });
            // this deep in the wilderness the game allows no more than six levels between them
            const killer = await lab.spawn({ at: [3103, 3560], stats: { hitpoints: 25, defence: 20, attack: 23, strength: 23 }, worn: ['steel_scimitar', 'steel_platebody'], inv: [], bank: [], puppet: true });
            const heard: string[] = [];
            lab.tune(prompt => {
                heard.push(JSON.stringify(prompt));
                return [];
            });
            await lab.expect(
                'somebody to attack',
                () => {
                    // only one can fight here, so a skeleton would keep the killer away
                    [victim, killer].flatMap(bot => bot.eyes.npcs()).forEach(npc => World.removeNpc(npc, 300));
                    return victim.eyes.distanceTo(killer.player) < 6;
                },
                100
            );
            await lab.until(() => {
                if (killer.player.target !== victim.player) {
                    killer.hands.usePlayer(victim.player, PlayerOption.ATTACK);
                }
                return victim.player.z < 3520;
            }, 150);
            assert(victim.player.z < 3520 && !remembers(victim, 'you died'), memories(victim));
            assert(
                heard.some(prompt => new RegExp(`${killer.name} \\(level [^)]*\\) just attacked you in the wilderness`).test(prompt)),
                'the cortex was not told'
            );
        }
    },
    {
        name: 'attacked: fights back in the wilderness, also when bots have to leave people alone',
        run: lab =>
            without('pvp', async () => {
                const victim = await lab.spawn({
                    at: [3340, 3590],
                    stats: { hitpoints: 50, defence: 40, attack: 50, strength: 50 },
                    worn: ['rune_scimitar', 'adamant_platebody'],
                    inv: ['lobster:10'],
                    bank: [],
                    persona: { bravery: 0.9 },
                    script: function* () {}
                });
                const bully = await lab.spawn({ at: [3343, 3590], stats: { hitpoints: 45, defence: 40, attack: 45, strength: 45 }, worn: ['mithril_scimitar'], inv: [], bank: [], puppet: true });
                await lab.until(() => {
                    if (bully.player.target !== victim.player && !remembers(victim, 'you killed')) {
                        bully.hands.usePlayer(victim.player, PlayerOption.ATTACK);
                    }
                    return remembers(victim, `you killed ${bully.name}`);
                }, 300);
                assert(remembers(victim, `you killed ${bully.name}`), memories(victim));
            })
    },

    // ---- death
    {
        name: 'death: runs back for its things',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ at: [3192, 3231], inv: ['rune_axe', 'coins:4000', 'lobster:5', 'iron_scimitar'], worn: ['rune_chainbody', 'rune_platelegs', 'rune_full_helm', 'rune_kiteshield'] }));
            await resumes(lab, bot, 'woodcutting');
            await provoke(lab, bot, 'damage_self', [99]);
            await lab.expect('to be dead', () => remembers(bot, 'You lost'), 40);
            await lab.expect('to have everything back', () => remembers(bot, 'you got your things back'), 200);
            for (const item of ['rune_full_helm', 'rune_platelegs', 'rune_chainbody', 'rune_kiteshield']) {
                assert(bot.pack.wears(item), `${item}: ${report(bot)}`);
            }
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'death: starts over from the bank when it is too far',
        run: async lab => {
            const bot = await lab.spawn({
                at: [2809, 3441],
                stats: FIT,
                inv: ['lobster:5'],
                worn: ['rune_scimitar', 'rune_chainbody', 'rune_platelegs', 'rune_kiteshield', 'rune_full_helm'],
                bank: ['adamant_scimitar', 'adamant_platebody', 'adamant_platelegs', 'coins:3000', 'lobster:50'],
                activity: 'training'
            });
            await provoke(lab, bot, 'damage_self', [99]);
            await lab.expect('to be dead', () => remembers(bot, 'You lost'), 40);
            await lab.expect('to be fighting again', () => remembers(bot, 'your things are gone') && xp(bot, 'hitpoints') > 0 && bot.player.target instanceof Npc, 1500);
            assert(bot.pack.wears('adamant_platebody') || bot.pack.wears('rune_chainbody'), report(bot));
        }
    },
    {
        name: 'death: buys a weapon with the last coins',
        run: async lab => {
            const bot = await lab.spawn({
                at: [2809, 3441],
                stats: { attack: 15, strength: 15, defence: 15, hitpoints: 20 },
                inv: [],
                worn: ['steel_sword', 'steel_platebody', 'steel_full_helm', 'steel_kiteshield', 'steel_platelegs'],
                bank: ['coins:2000'],
                activity: 'training'
            });
            await provoke(lab, bot, 'damage_self', [99]);
            await lab.expect('to be dead', () => remembers(bot, 'You lost'), 40);
            await lab.expect('to have something to hit with', () => bot.pack.wornAt(3) !== null, 900);
        }
    },

    // ---- finds
    {
        name: 'finds: picks up something valuable and cuts on',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ persona: { greedy: 0.8 } }));
            await resumes(lab, bot, 'woodcutting');
            const { x, z } = bot.player;
            const spot = [
                [x + 5, z],
                [x - 5, z],
                [x, z + 5],
                [x, z - 5]
            ].find(([x, z]) => bot.legs.distanceTo({ x, z, level: 0 }) < 12);
            assert(spot, 'nowhere to put it');
            drop('rune_med_helm', 1, spot[0], spot[1]);
            drop('bronze_dagger', 1, spot[0], spot[1]);
            await lab.expect('the helmet', () => bot.pack.has('rune_med_helm'), 80);
            await lab.expect('to remember it', () => remembers(bot, 'you saw'), 10);
            assert(!bot.pack.has('bronze_dagger'), report(bot));
            await resumes(lab, bot, 'woodcutting');
        }
    },
    {
        name: 'finds: does not start a stampede for a few coins',
        run: async lab => {
            const bots: BotType[] = [];
            for (let i = 0; i < 6; i++) {
                bots.push(await lab.spawn(woodcutter({ at: [3190 + i, 3231], persona: { greedy: 0.9 } })));
            }
            await lab.run(30);
            drop('coins', 400, 3192, 3234);
            let most = 0;
            await lab.until(() => {
                most = Math.max(most, bots.filter(bot => bot.mind.has('find')).length);
                return bots.some(bot => bot.pack.coins === 400);
            }, 150);
            assert(bots.some(bot => bot.pack.coins === 400) && most <= 2, `${most} people wanted it`);
        }
    },
    {
        name: 'finds: makes room for a party hat',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ inv: ['steel_axe', ...Array.from({ length: 27 }, () => 'logs')], activity: undefined, script: function* () {} }));
            await lab.run(20);
            const { x, z } = bot.player;
            const spot = [
                [x + 6, z],
                [x - 6, z],
                [x, z + 6],
                [x, z - 6]
            ].find(([x, z]) => bot.legs.distanceTo({ x, z, level: 0 }) < 14);
            assert(spot, 'nowhere to put it');
            drop('blue_partyhat', 1, spot[0], spot[1]);
            await lab.expect('the hat', () => bot.pack.has('blue_partyhat'), 80);
        }
    },
    {
        name: 'finds: respects the belongings of the dead, or not',
        run: async lab => {
            const saint = await lab.spawn(woodcutter({ at: [3189, 3238], persona: { greedy: 0.9, friendly: 0.9 } }));
            const victim = await lab.spawn({ at: [3189, 3236], stats: FIT, worn: ['rune_scimitar', 'rune_chainbody', 'rune_platelegs', 'rune_kiteshield', 'rune_full_helm'], inv: ['lobster:3'], bank: [], puppet: true });
            await lab.run(10);
            const { x, z } = victim.player;
            await provoke(lab, victim, 'damage_self', [99]);
            await lab.expect('a pile of armour', () => saint.eyes.obj(obj => obj.type === objId('rune_full_helm') || obj.type === objId('rune_kiteshield') || obj.type === objId('rune_scimitar'), 15), 30);
            await lab.run(80);
            assert(!saint.pack.inventory.items.some(item => item && objDebugName(item.id).startsWith('rune')), `stole something: ${report(saint)}`);

            const vulture = await lab.spawn(woodcutter({ at: [x, z + 1], persona: { greedy: 0.9, friendly: 0.1 } }));
            await lab.expect('somebody without scruples to take it', () => vulture.pack.inventory.items.some(item => item && objDebugName(item.id).startsWith('rune')), 60);
        }
    },

    // ---- the rest
    {
        name: 'stuck: closes interfaces that nobody is looking at',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            const { default: Component } = await import('#/cache/config/Component.js');
            bot.player.openMainModal(Component.getId('bank_main'));
            await resumes(lab, bot, 'woodcutting', 150);
            bot.player.openMainModal(Component.getId('trademain'));
            await resumes(lab, bot, 'woodcutting', 150);
        }
    },
    {
        name: 'stuck: finds the way home from the other side of the world',
        run: async lab => {
            const bot = await lab.spawn(woodcutter({ inv: ['steel_axe', 'mithril_platebody'], bank: ['coins:5000'] }));
            await resumes(lab, bot, 'woodcutting');
            bot.player.teleJump(2772, 3235, 0);
            await lab.run(5);
            await resumes(lab, bot, 'woodcutting', 2500);
            assert(!remembers(bot, 'put you back in Lumbridge'), memories(bot));
        }
    },
    {
        name: 'stuck: gets out of a place without a way out',
        run: async lab => {
            const bot = await lab.spawn(woodcutter());
            await resumes(lab, bot, 'woodcutting');
            bot.player.teleJump(3094, 3107, 0);
            await resumes(lab, bot, 'woodcutting', 2000);
        }
    },
    {
        name: 'poison: takes an antidote',
        run: async lab => {
            for (const antidote of ['3doseantipoison', '4dose2antipoison', 'macro_triffidfruit']) {
                const bot = await lab.spawn(woodcutter({ inv: ['steel_axe', antidote] }));
                bot.player.setVar(varpId('poison'), 20);
                await lab.expect('to be cured', () => (bot.player.vars[varpId('poison')] as number) <= 0, 60);
                assert(!bot.pack.has(antidote), report(bot));
            }
        }
    },
    {
        name: 'idle: nobody is logged out for standing still',
        run: async lab => {
            const bot = await lab.spawn({ at: [3222, 3218], stats: FIT, script: function* () {} });
            await lab.run(1200);
            assert(bot.player.isActive && bot.player.slot !== -1, 'was logged out');
        }
    }
];

export default scenarios.map(peacefully);
