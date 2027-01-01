import assert from 'node:assert/strict';

import type { Lab, Scenario, Setup } from '#tools/bots/harness.js';
import { Bot, report, World } from '#tools/bots/harness.js';

type BotType = InstanceType<typeof Bot>;

const { BANKS } = await import('#/bots/atlas/banks.js');
const { spotsOf } = await import('#/bots/atlas/spots.js');
const { locId, varpId } = await import('#/bots/ids.js');
const { default: WorldNav } = await import('#/bots/nav/WorldNav.js');
const { default: LocType } = await import('#/cache/config/LocType.js');
const { default: Loc } = await import('#/engine/entity/Loc.js');
const { default: Npc } = await import('#/engine/entity/Npc.js');
const { PlayerStatMap } = await import('#/engine/entity/PlayerStat.js');

/** Strong enough to be left alone by most things that live near a mine. */
const FIT = { hitpoints: 60, defence: 60, attack: 60, strength: 60 };
/** Bots of the kind that brings everything to the bank, and of the kind that can not be bothered. */
const GREEDY = { greedy: 1, patience: 1 };
const HASTY = { greedy: 0, patience: 0 };

/** Experience in tenths of points. */
const xp = (bot: BotType, skill: string) => bot.player.stats[PlayerStatMap.get(skill.toUpperCase())!];
const remembers = (bot: BotType, words: string) => bot.cortex.journal.read(30).some(line => line.includes(words));

/** Everybody does their own thing at the same time, somewhere else. Waits until all of them have something to show for it. */
async function together(lab: Lab, setups: [what: string, setup: Setup, isDone: (bot: BotType) => unknown][], ticks: number): Promise<void> {
    const people: { what: string; bot: BotType; isDone: (bot: BotType) => unknown; done: boolean }[] = [];
    for (const [what, setup, isDone] of setups) {
        people.push({ what, bot: await lab.spawn(setup), isDone, done: false });
    }
    await lab.until(() => {
        for (const person of people) {
            person.done ||= !!person.isDone(person.bot);
        }
        return people.every(person => person.done);
    }, ticks);
    const failed = people.filter(person => !person.done);
    assert(failed.length === 0, failed.map(({ what, bot }) => `${what}: ${report(bot)}\n  ${bot.cortex.journal.read(5).join(' / ')}`).join('\n'));
}

const scenarios: Scenario[] = [
    {
        name: 'woodcutting: cuts willows and banks them',
        run: async lab => {
            const bot = await lab.spawn({
                at: [3093, 3244],
                stats: { woodcutting: 40, hitpoints: 40, defence: 40, attack: 40, strength: 40 },
                inv: ['steel_axe'],
                bank: [],
                activity: 'woodcutting',
                order: { target: 'willow', place: 'Draynor willows' }
            });
            await lab.expect('banked logs', () => bot.pack.banked('willow_logs') >= 20, 1500);
            assert(bot.pack.owned('steel_axe') === 1, report(bot));
        }
    },
    {
        name: 'woodcutting: buys an axe first',
        run: async lab => {
            const bot = await lab.spawn({ at: [3222, 3218], inv: [], worn: [], bank: ['coins:300'], activity: 'woodcutting' });
            await lab.expect('logs', () => bot.pack.has('logs', 3), 2500);
        }
    },
    {
        name: 'woodcutting: makes room for an axe',
        run: async lab => {
            const bot = await lab.spawn({ at: [3093, 3244], stats: { woodcutting: 30, ...FIT }, inv: ['oak_logs:28'], bank: ['steel_axe'], activity: 'woodcutting', order: { target: 'willow', place: 'Draynor willows' } });
            await lab.expect('willow logs', () => bot.pack.has('willow_logs', 2), 500);
        }
    },
    {
        name: 'woodcutting: does what it is told',
        run: async lab => {
            const bot = await lab.spawn({ at: [3093, 3244], stats: { woodcutting: 70, ...FIT }, inv: ['rune_axe'], bank: [], activity: 'woodcutting', order: { target: 'oaks', place: 'Draynor', amount: 5 } });
            await lab.expect('5 oak logs in the bank', () => bot.pack.banked('oak_logs') === 5, 800);
            await lab.expect('to remember it', () => bot.cortex.journal.read(20).some(line => line.includes('you cut 5 oak logs')), 20);
        }
    },
    {
        name: 'woodcutting: lets go of a tree that comes to life',
        run: async lab => {
            const bot = await lab.spawn({ at: [3093, 3244], stats: { woodcutting: 30, ...FIT }, inv: ['steel_axe'], bank: [], activity: 'woodcutting', order: { target: 'willow', place: 'Draynor willows' } });
            await lab.expect('to be chopping', () => bot.player.target instanceof Loc, 100);
            const tree = bot.player.target as InstanceType<typeof Loc>;
            World.removeLoc(tree, 50);
            await lab.expect('another tree', () => bot.player.target instanceof Loc && bot.player.target !== tree, 40);
        }
    },
    {
        name: 'fishing: nets shrimps and banks them',
        run: async lab => {
            const bot = await lab.spawn({ at: [3093, 3244], stats: FIT, inv: ['net'], bank: [], persona: GREEDY, activity: 'fishing', order: { target: 'shrimps', place: 'Draynor Village shore', amount: 30 } });
            await lab.expect('30 shrimps in the bank', () => bot.pack.banked('raw_shrimp') >= 30, 2500);
            await lab.expect('to remember it', () => remembers(bot, 'you caught 30 shrimp'), 20);
        }
    },
    {
        name: 'fishing: follows the fish when they move',
        run: async lab => {
            const bot = await lab.spawn({ at: [3093, 3244], stats: { fishing: 20, ...FIT }, inv: ['net'], bank: [], persona: HASTY, activity: 'fishing', order: { target: 'shrimps and anchovies', place: 'Draynor Village shore' } });
            const seen: Set<string> = new Set();
            let clicks = 0;
            let last: unknown = null;
            await lab.until(() => {
                const { target } = bot.player;
                if (target instanceof Npc) {
                    seen.add(`${target.x},${target.z}`);
                    clicks += target === last ? 0 : 1;
                }
                last = target;
            }, 1500);
            assert(seen.size >= 2 && xp(bot, 'fishing') > 45_000 + 5000, `${seen.size} places, ${clicks} clicks\n${report(bot)}`);
            assert(clicks < 25, `clicked ${clicks} times`);
        }
    },
    {
        name: 'fishing: takes a step when the fish are around the corner',
        run: async lab => {
            const bot = await lab.spawn({ at: [3093, 3244], stats: { fishing: 60, ...FIT }, inv: ['net'], bank: [], persona: HASTY, activity: 'fishing', order: { target: 'shrimps and anchovies', place: 'Draynor Village shore' } });
            await lab.expect('to be fishing', () => bot.player.target instanceof Npc && bot.eyes.beside(bot.player.target), 200);
            // diagonally in front of us, with water on both sides: they can not be reached from there, and not in a straight line either
            (bot.player.target as InstanceType<typeof Npc>).teleport(3086, 3227, 0);
            bot.player.teleport(3087, 3228, 0);
            const before = xp(bot, 'fishing');
            await lab.expect('more fish', () => xp(bot, 'fishing') > before, 100);
        }
    },
    {
        name: 'fishing: every way to do it',
        run: async lab => {
            const fisher = (target: string, place: string, at: Setup['at'], inv: string[], fish: string, stats: Record<string, number> = {}): [string, Setup, (bot: BotType) => unknown] => [
                target,
                { at, stats: { fishing: 80, ...FIT, ...stats }, inv, bank: [], persona: GREEDY, activity: 'fishing', order: { target, place, amount: 3 } },
                bot => bot.pack.banked(fish) >= 3
            ];
            await together(
                lab,
                [
                    fisher('shrimps', 'Al Kharid shore', [3269, 3167], ['net'], 'raw_shrimp'),
                    fisher('herring', 'Draynor Village shore', [3093, 3244], ['fishing_rod', 'fishing_bait:50'], 'raw_herring'),
                    fisher('trout', 'Barbarian Village river', [3094, 3491], ['fly_fishing_rod', 'feather:50'], 'raw_trout'),
                    fisher('pike', 'Barbarian Village river', [3094, 3491], ['fishing_rod', 'fishing_bait:50'], 'raw_pike'),
                    fisher('lobsters', 'Catherby beach', [2809, 3441], ['lobster_pot'], 'raw_lobster'),
                    fisher('swordfish', 'Catherby beach', [2809, 3441], ['harpoon'], 'raw_swordfish'),
                    fisher('sharks', 'Catherby beach', [2809, 3441], ['harpoon'], 'raw_shark', { fishing: 99 }),
                    fisher('bass', 'Catherby beach', [2809, 3441], ['big_net'], 'raw_bass', { fishing: 99 }),
                    fisher('sharks', 'Fishing Guild', [2612, 3391], ['harpoon'], 'raw_shark', { fishing: 99 })
                ],
                4000
            );
        }
    },
    {
        name: 'fishing: buys a rod and feathers first',
        run: async lab => {
            const bot = await lab.spawn({ at: [3013, 3240], stats: { fishing: 25, ...FIT }, inv: [], worn: [], bank: ['coins:3000'], persona: HASTY, activity: 'fishing', order: { target: 'trout', place: 'Barbarian Village river' } });
            await lab.expect('trout', () => bot.pack.has('raw_trout', 3), 3000);
            assert(bot.pack.has('feather', 100), report(bot));
        }
    },
    {
        name: 'fishing: takes the boat to Karamja for lobsters',
        run: async lab => {
            const bot = await lab.spawn({
                at: [3093, 3244],
                stats: { fishing: 70, ...FIT },
                inv: ['bronze_axe'],
                bank: ['lobster_pot', 'coins:1000'],
                activity: 'fishing',
                order: { target: 'lobsters', place: 'Karamja dock', amount: 30 }
            });
            await lab.expect('30 lobsters in the bank', () => bot.pack.banked('raw_lobster') >= 30, 6000);
        }
    },
    {
        name: 'fishing: sells its catch on the island, or drops it',
        run: async lab => {
            const bot = await lab.spawn({
                at: [2925, 3172],
                stats: { fishing: 80, ...FIT },
                inv: ['lobster_pot', 'coins:40', ...Array<string>(24).fill('raw_lobster')],
                bank: [],
                persona: HASTY,
                activity: 'fishing',
                order: { target: 'lobsters', place: 'Karamja dock' }
            });
            await lab.expect('to get rid of a full load and catch more', () => xp(bot, 'fishing') > 1_986_068 * 10 + 900 * 8, 4000);
            assert(bot.pack.wealth >= 30, report(bot));
        }
    },
    {
        name: 'fishing: gets the harpoon back that a fish took',
        run: async lab => {
            const bot = await lab.spawn({ at: [2809, 3441], stats: { fishing: 80, ...FIT }, inv: ['harpoon'], bank: [], activity: 'fishing', order: { target: 'tuna', place: 'Catherby beach' } });
            await lab.expect('some fish', () => bot.pack.has('raw_tuna') || bot.pack.has('raw_swordfish'), 800);
            const { default: Obj } = await import('#/engine/entity/Obj.js');
            const { EntityLifeCycle } = await import('#/engine/entity/EntityLifeCycle.js');
            const { objId, invId } = await import('#/bots/ids.js');
            bot.player.invDelSlot(invId('inv'), bot.pack.slot('harpoon'));
            World.addObj(new Obj(bot.player.level, bot.player.x, bot.player.z, EntityLifeCycle.DESPAWN, objId('harpoon'), 1), bot.player.hash64, 100);
            await lab.expect('the harpoon', () => bot.pack.has('harpoon'), 60);
            const before = xp(bot, 'fishing');
            await lab.expect('more fish', () => xp(bot, 'fishing') > before, 400);
        }
    },
    {
        name: 'gathering: there is a way to every place',
        run: async () => {
            // a wizard sends you there, only for heroes, and part of a quest
            const special = ['mine_essence', 'mine_heroes_guild', 'fish_platform'];
            const spots = [...spotsOf('tree'), ...spotsOf('rock'), ...spotsOf('fish')].filter(spot => !special.includes(spot.id));
            const lost = spots.filter(
                spot =>
                    !WorldNav.plan(
                        BANKS.find(bank => bank.id === spot.bank)!,
                        spot,
                        { combatLevel: 126, canUse: () => true, fearless: true }
                    )
            );
            assert(spots.length > 50 && lost.length === 0, `no way to ${lost.map(spot => spot.name).join(', ')}`);
        }
    },
    {
        name: 'gathering: says why something is impossible',
        run: async lab => {
            const lazy = (activity: string, order: Setup['order'], words: string, inv: string[] = []): [string, Setup, (bot: BotType) => unknown] => [
                `${activity} ${JSON.stringify(order)}`,
                { at: [3185, 3436], inv, worn: [], bank: [], activity, order },
                bot => remembers(bot, words)
            ];
            await together(
                lab,
                [
                    lazy('fishing', { target: 'sharks' }, 'you need level 76 fishing for sharks and have 1'),
                    lazy('fishing', { target: 'unicorns' }, 'you do not know where to catch "unicorns"'),
                    lazy('fishing', { target: 'shrimps' }, 'you have no small fishing net'),
                    lazy('mining', { target: 'coal' }, 'you need level 30 mining for coal and have 1'),
                    lazy('mining', { target: 'rune essence' }, 'rune mysteries', ['bronze_pickaxe']),
                    lazy('mining', {}, 'you have no bronze pickaxe'),
                    lazy('woodcutting', { target: 'yew' }, 'you need level 60 woodcutting for yew trees and have 1'),
                    lazy('cooking', { target: 'lobster' }, 'you need level 40 cooking for lobsters and have 1'),
                    lazy('cooking', { target: 'shrimps' }, 'you have no raw shrimps to cook'),
                    lazy('firemaking', { target: 'maple logs' }, 'you need level 45 firemaking for maple logs and have 1'),
                    lazy('firemaking', {}, 'you have no tinderbox')
                ],
                200
            );
        }
    },
    {
        name: 'gathering: stops within seconds',
        run: async lab => {
            const jobs: Setup[] = [
                { at: [3093, 3244], stats: FIT, inv: ['net'], bank: [], activity: 'fishing', order: { target: 'shrimps', place: 'Draynor Village shore' } },
                { at: [3253, 3420], stats: { mining: 30, ...FIT }, inv: ['steel_pickaxe'], bank: [], activity: 'mining', order: { target: 'iron', place: 'Varrock east mine' } },
                { at: [3093, 3244], stats: { woodcutting: 30, ...FIT }, inv: ['steel_axe'], bank: [], activity: 'woodcutting', order: { target: 'willow', place: 'Draynor willows' } },
                { at: [3269, 3167], stats: { cooking: 60, ...FIT }, inv: [], bank: ['raw_lobster:500'], activity: 'cooking', order: { target: 'lobsters', place: 'Al Kharid range' } },
                { at: [3253, 3420], stats: { firemaking: 60, ...FIT }, inv: ['tinderbox'], bank: ['willow_logs:500'], activity: 'firemaking' }
            ];
            const stop = async (jobs: Setup[], after: number) => {
                const bots: BotType[] = [];
                for (const job of jobs) {
                    bots.push(await lab.spawn(job));
                }
                await lab.run(after);
                const started = new Map(bots.map(bot => [bot, bot.life.since]));
                for (const bot of bots) {
                    assert(bot.life.activity, `not busy: ${report(bot)}`);
                    bot.life.stop();
                }
                const busy = () => bots.filter(bot => bot.life.activity && bot.life.since === started.get(bot));
                await lab.until(() => busy().length === 0, 12);
                assert(
                    busy().length === 0,
                    busy()
                        .map(bot => `still busy: ${bot}`)
                        .join('\n')
                );
            };
            await stop(jobs, 250);
            // still on their way to the shop, the bank or the mine
            await stop(
                [
                    { at: [2946, 3368], inv: [], worn: [], bank: ['coins:5000'], activity: 'fishing', order: { target: 'shrimps' } },
                    { at: [3185, 3436], inv: [], worn: [], bank: ['coins:5000'], activity: 'mining', order: { target: 'copper' } },
                    { at: [3185, 3436], inv: ['bronze_axe'], bank: [], activity: 'woodcutting', order: { target: 'normal trees', place: 'Trees south of Falador' } },
                    { at: [3185, 3436], inv: ['raw_shrimp'], bank: ['raw_shrimp:50'], activity: 'cooking', order: { place: 'Al Kharid range' } },
                    { at: [3185, 3436], inv: ['tinderbox'], bank: ['logs:50'], activity: 'firemaking', order: { place: 'Draynor willows' } }
                ],
                50
            );
        }
    },
    {
        name: 'mining: iron for the bank',
        run: async lab => {
            const bot = await lab.spawn({ at: [3253, 3420], stats: { mining: 40, ...FIT }, inv: ['steel_pickaxe'], bank: [], persona: GREEDY, activity: 'mining', order: { target: 'iron', place: 'Varrock east mine' } });
            await lab.expect('banked iron ore', () => bot.pack.banked('iron_ore') >= 27, 3000);
            assert(bot.pack.owned('steel_pickaxe') === 1, report(bot));
        }
    },
    {
        name: 'mining: drops everything when in a hurry',
        run: async lab => {
            const bot = await lab.spawn({
                at: [3286, 3365],
                stats: { mining: 20, ...FIT },
                inv: ['steel_pickaxe', ...Array<string>(24).fill('tin_ore')],
                bank: [],
                persona: HASTY,
                activity: 'mining',
                order: { target: 'copper and tin', place: 'Varrock east mine' }
            });
            await lab.expect('to drop a full load or bank it, and mine on', () => xp(bot, 'mining') > 44_700 + 10 * 175, 2500);
        }
    },
    {
        name: 'mining: every kind of rock',
        run: async lab => {
            const miner = (target: string, place: string, at: Setup['at'], ore: string, amount: number = 2): [string, Setup, (bot: BotType) => unknown] => [
                `${target} at ${place}`,
                { at, stats: { mining: 90, ...FIT, hitpoints: 90, defence: 90 }, inv: ['rune_pickaxe'], bank: [], persona: GREEDY, activity: 'mining', order: { target, place, amount } },
                bot => bot.pack.banked(ore) >= amount
            ];
            await together(
                lab,
                [
                    miner('copper', 'Rimmington mine', [3013, 3240], 'copper_ore'),
                    miner('tin', 'Barbarian Village mine', [3094, 3491], 'tin_ore'),
                    miner('clay', 'Varrock west mine', [3185, 3436], 'clay'),
                    miner('iron', 'Al Kharid mine', [3269, 3167], 'iron_ore'),
                    miner('silver', 'Al Kharid mine', [3269, 3167], 'silver_ore'),
                    miner('gold', 'Al Kharid mine', [3269, 3167], 'gold_ore'),
                    miner('coal', 'Barbarian Village mine', [3094, 3491], 'coal'),
                    miner('mithril', 'Al Kharid mine', [3269, 3167], 'mithril_ore'),
                    miner('adamantite', 'Al Kharid mine', [3269, 3167], 'adamantite_ore', 1),
                    miner('coal', 'Mining Guild', [3013, 3355], 'coal')
                ],
                5000
            );
        }
    },
    {
        name: 'mining: uses the best pickaxe that it can handle',
        run: async lab => {
            const bot = await lab.spawn({
                at: [3253, 3420],
                stats: { mining: 10, attack: 10, hitpoints: 30, defence: 30 },
                inv: ['bronze_pickaxe'],
                worn: [],
                bank: ['rune_pickaxe', 'steel_pickaxe', 'iron_pickaxe'],
                activity: 'mining',
                order: { target: 'copper', place: 'Varrock east mine' }
            });
            await lab.expect('ore', () => bot.pack.has('copper_ore', 2), 800);
            assert(bot.pack.wears('steel_pickaxe'), report(bot));
        }
    },
    {
        name: 'mining: leaves rocks full of gas alone',
        run: async lab => {
            const bot = await lab.spawn({ at: [3253, 3420], stats: { mining: 15, ...FIT }, inv: ['bronze_pickaxe'], bank: [], activity: 'mining', order: { target: 'iron', place: 'Varrock east mine' } });
            for (let round = 0; round < 3; round++) {
                await lab.expect('to be mining', () => bot.player.target instanceof Loc && bot.eyes.besideLoc(bot.player.target), 400);
                const rock = bot.player.target as InstanceType<typeof Loc>;
                const smoking = locId(`macro_${LocType.get(rock.type).debugname}`);
                World.changeLoc(rock, smoking, rock.shape, rock.angle, 60);
                await lab.expect('to stop hacking at it', () => bot.player.target !== rock, 10);
                for (let tick = 0; tick < 40; tick++) {
                    await lab.run(1);
                    assert(rock.type !== smoking || bot.player.target !== rock, 'went back to the gas');
                }
            }
            assert(bot.pack.has('bronze_pickaxe') || bot.pack.wears('bronze_pickaxe'), report(bot));
        }
    },
    {
        name: 'mining: rune essence, with the help of a wizard',
        run: async lab => {
            const bot = await lab.spawn({ at: [3253, 3420], stats: { mining: 40, ...FIT }, inv: ['steel_pickaxe'], bank: [], puppet: true });
            bot.player.setVar(varpId('runemysteries'), 6);
            const { activities } = await import('#/bots/life/activities/index.js');
            const mining = activities.find(({ name }) => name === 'mining')!;
            assert(mining.targets!(bot).includes('rune essence'), 'not offered');
            const miner = await lab.spawn({
                at: [3253, 3420],
                stats: { mining: 40, ...FIT },
                inv: ['steel_pickaxe'],
                bank: [],
                script: function* (self) {
                    self.player.setVar(varpId('runemysteries'), 6);
                    let going = true;
                    yield* mining.run(self, {
                        order: { target: 'rune essence', amount: 40 },
                        until: Infinity,
                        get going() {
                            return going;
                        },
                        enough: () => (going = false),
                        fail: reason => {
                            going = false;
                            self.cortex.journal.add(reason);
                        }
                    });
                }
            });
            await lab.expect('40 rune essence in the bank', () => miner.pack.banked('blankrune') >= 40, 2500);
        }
    },
    {
        name: 'cooking: a load of lobsters from the bank',
        run: async lab => {
            const bot = await lab.spawn({ at: [3269, 3167], stats: { cooking: 60, ...FIT }, inv: ['bronze_sword'], bank: ['raw_lobster:40'], activity: 'cooking' });
            await lab.expect('cooked lobsters in the bank', () => bot.pack.banked('lobster') >= 25 && bot.pack.owned('raw_lobster') === 0, 1500);
            await lab.expect('to remember it', () => remembers(bot, 'lobsters'), 50);
            assert(!bot.pack.owned('burnt_lobster'), report(bot));
        }
    },
    {
        name: 'cooking: exactly what was asked, everywhere',
        run: async lab => {
            const cook = (place: string, at: Setup['at']): [string, Setup, (bot: BotType) => unknown] => [
                place,
                { at, stats: { cooking: 40, ...FIT }, inv: ['raw_shrimp:3'], bank: ['raw_trout:60', 'raw_shrimp:10'], activity: 'cooking', order: { target: 'trout', place, amount: 5 } },
                bot => bot.pack.banked('trout') === 5 && remembers(bot, 'you cooked 5 trout')
            ];
            await together(
                lab,
                [
                    cook('Al Kharid range', [3269, 3167]),
                    cook('Catherby range', [2809, 3441]),
                    cook('Varrock east range', [3253, 3420]),
                    cook('Varrock west range', [3185, 3436]),
                    cook('Falador east range', [3013, 3355]),
                    cook('Edgeville range', [3094, 3491]),
                    cook('Yanille range', [2612, 3092]),
                    cook('Seers Village range', [2725, 3491])
                ],
                1500
            );
        }
    },
    {
        name: 'firemaking: a line of fires in the street',
        run: async lab => {
            const bot = await lab.spawn({ at: [3253, 3420], stats: { firemaking: 45, ...FIT }, inv: ['tinderbox'], bank: ['willow_logs:54'], activity: 'firemaking' });
            const fires: Set<string> = new Set();
            await lab.expect(
                'to have burned everything',
                () => {
                    for (const { x, z } of bot.eyes.locs(loc => loc.type === locId('fire'), 30)) {
                        fires.add(`${x},${z}`);
                    }
                    return bot.pack.owned('willow_logs') === 0;
                },
                2000
            );
            const lines = new Set([...fires].map(tile => tile.split(',')[1]));
            assert(fires.size >= 45 && lines.size <= 12, `${fires.size} fires on ${lines.size} lines`);
        }
    },
    {
        name: 'firemaking: near every bank',
        run: async lab => {
            const arsonist = (name: string, at: Setup['at']): [string, Setup, (bot: BotType) => unknown] => [
                name,
                { at, stats: { firemaking: 60, ...FIT }, inv: ['tinderbox'], bank: ['oak_logs:27'], activity: 'firemaking', order: { target: 'oak logs' } },
                bot => bot.pack.owned('oak_logs') === 0
            ];
            await together(
                lab,
                [
                    arsonist('varrock west', [3185, 3436]),
                    arsonist('falador east', [3013, 3355]),
                    arsonist('falador west', [2946, 3368]),
                    arsonist('edgeville', [3094, 3491]),
                    arsonist('draynor', [3093, 3244]),
                    arsonist('al kharid', [3269, 3167]),
                    arsonist('catherby', [2809, 3441]),
                    arsonist('seers', [2725, 3491]),
                    arsonist('ardougne', [2655, 3283]),
                    arsonist('yanille', [2612, 3092])
                ],
                1200
            );
        }
    },
    {
        name: 'firemaking: a beginner cuts and burns',
        run: async lab => {
            const bot = await lab.spawn({ at: [3222, 3218], stats: { hitpoints: 30, defence: 30 }, inv: ['tinderbox', 'bronze_axe'], bank: [], activity: 'firemaking', order: { target: 'normal logs', amount: 6 } });
            await lab.expect('to remember six fires', () => remembers(bot, 'you cut and burned 6'), 2500);
            assert(xp(bot, 'firemaking') >= 6 * 400, report(bot));
        }
    }
];

export default scenarios;
