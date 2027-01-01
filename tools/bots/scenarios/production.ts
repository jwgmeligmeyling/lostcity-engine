import assert from 'node:assert/strict';

import type Bot from '#/bots/Bot.js';
import type { Scenario } from '#tools/bots/harness.js';
import { activities, report } from '#tools/bots/harness.js';

/** Somebody who does not get killed on the way to the furnace. */
const FIT = { attack: 50, strength: 50, defence: 50, hitpoints: 50 };

const remembers = (bot: { cortex: { journal: { read(lines: number): string[] } } }, text: string) => () => bot.cortex.journal.read(20).some(line => line.includes(text));

const scenarios: Scenario[] = [
    // ---- smelting
    {
        name: 'smelting: steel bars in Falador, exactly as many as asked for',
        run: async lab => {
            const bot = await lab.spawn({ at: [2946, 3369], stats: { ...FIT, smithing: 45 }, inv: [], bank: ['iron_ore:100', 'coal:300'], activity: 'smelting', order: { target: 'steel bars', amount: 12 } });
            await lab.expect('12 steel bars in the bank', () => bot.pack.banked('steel_bar') === 12, 900);
            await lab.expect('to remember it', remembers(bot, 'you smelted 12 steel bars'), 20);
            assert(bot.pack.owned('iron_ore') === 88 && bot.pack.owned('coal') === 276, report(bot));
        }
    },
    {
        name: 'smelting: carries on with the best ore until it runs out',
        run: async lab => {
            const bot = await lab.spawn({ at: [3270, 3167], stats: { ...FIT, smithing: 55 }, inv: ['coins:200'], bank: ['mithril_ore:12', 'coal:48'], activity: 'smelting' });
            await lab.expect('12 mithril bars in the bank', () => bot.pack.banked('mithril_bar') === 12, 2500);
            assert(bot.life.activity === null || bot.pack.owned('coal') === 0, report(bot));
        }
    },
    {
        name: 'smelting: iron goes wrong half of the time',
        run: async lab => {
            const bot = await lab.spawn({ at: [2946, 3369], stats: { ...FIT, smithing: 20 }, inv: [], bank: ['iron_ore:200'], activity: 'smelting', order: { target: 'iron', amount: 15 } });
            await lab.expect('15 iron bars in the bank', () => bot.pack.banked('iron_bar') === 15, 1500);
        }
    },

    // ---- smithing
    {
        name: 'smithing: steel platebodies in Varrock, with a hammer from the shop',
        run: async lab => {
            const bot = await lab.spawn({ at: [3185, 3436], stats: { ...FIT, smithing: 60 }, inv: [], bank: ['steel_bar:40', 'coins:500'], activity: 'smithing', order: { target: 'steel platebody', amount: 6 } });
            await lab.expect('6 platebodies in the bank', () => bot.pack.banked('steel_platebody') === 6, 1800);
            assert(bot.pack.owned('steel_bar') === 10 && bot.pack.owned('hammer') === 1, report(bot));
        }
    },
    {
        name: 'smithing: arrow heads',
        run: async lab => {
            const bot = await lab.spawn({ at: [3185, 3436], stats: { ...FIT, smithing: 40 }, inv: ['hammer'], bank: ['steel_bar:30'], activity: 'smithing', order: { target: 'arrow heads' } });
            await lab.expect('all of it made into arrowheads', () => bot.pack.banked('steel_arrowheads') === 450, 1500);
        }
    },
    {
        name: 'smithing: says what is missing',
        run: async lab => {
            const bot = await lab.spawn({ at: [3185, 3436], stats: { ...FIT, smithing: 40 }, inv: ['hammer'], bank: ['steel_bar:3', 'mithril_bar:50'], activity: 'smithing', order: { target: 'steel platebody' } });
            await lab.expect('to know about the level', remembers(bot, 'you need level 48 smithing for steel platebodies and have 40'), 50);
            const other = await lab.spawn({ at: [3185, 3436], stats: { ...FIT, smithing: 60 }, inv: ['hammer'], bank: ['steel_bar:3'], activity: 'smithing', order: { target: 'steel platebody' } });
            await lab.expect('to know about the bars', remembers(other, 'it takes 5 steel bar and you have 3'), 50);
        }
    },

    // ---- fletching
    {
        name: 'fletching: from logs and strings to yew longbows',
        run: async lab => {
            const bot = await lab.spawn({ at: [2725, 3491], stats: { ...FIT, fletching: 75 }, inv: [], bank: ['knife', 'yew_logs:40', 'bow_string:40'], activity: 'fletching', order: { target: 'yew longbows', amount: 30 } });
            await lab.expect('30 longbows in the bank', () => bot.pack.banked('yew_longbow') === 30, 1200);
            assert(bot.pack.owned('unstrung_yew_longbow') <= 27, report(bot));
        }
    },
    {
        name: 'fletching: from logs to arrows',
        run: async lab => {
            const bot = await lab.spawn({ at: [3093, 3244], stats: { ...FIT, fletching: 35 }, inv: ['knife'], bank: ['logs:20', 'feather:300', 'steel_arrowheads:300'], activity: 'fletching', order: { target: 'steel arrows' } });
            await lab.expect('300 arrows in the bank', () => bot.pack.banked('steel_arrow') === 300, 1200);
        }
    },

    // ---- crafting
    {
        name: 'crafting: tans hides and makes something out of them',
        run: async lab => {
            const bot = await lab.spawn({ at: [3270, 3167], stats: { ...FIT, crafting: 20 }, inv: [], bank: ['cow_hide:30', 'coins:500', 'needle', 'thread:20'], activity: 'crafting', order: { target: 'leather bodies', amount: 25 } });
            await lab.expect('25 leather bodies in the bank', () => bot.pack.banked('leather_armour') === 25, 1500);
        }
    },
    {
        name: 'crafting: dragonhide, buys a needle and thread',
        run: async lab => {
            const bot = await lab.spawn({ at: [3270, 3167], stats: { ...FIT, crafting: 65 }, inv: [], bank: ['dragon_leather:30', 'coins:2000'], activity: 'crafting', order: { target: "green d'hide bodies" } });
            await lab.expect('10 bodies in the bank', () => bot.pack.banked('dragonhide_body') === 10, 1500);
        }
    },
    {
        name: 'crafting: gems and jewellery',
        run: async lab => {
            const bot = await lab.spawn({
                at: [3270, 3167],
                stats: { ...FIT, crafting: 40 },
                inv: ['chisel'],
                bank: ['uncut_sapphire:15', 'gold_bar:15', 'ring_mould'],
                activity: 'crafting',
                order: { target: 'sapphire rings', amount: 13 }
            });
            await lab.expect('13 rings in the bank', () => bot.pack.banked('sapphire_ring') === 13, 1500);
        }
    },
    {
        name: 'crafting: spins flax',
        run: async lab => {
            const bot = await lab.spawn({ at: [2725, 3491], stats: { ...FIT, crafting: 20 }, inv: [], bank: ['flax:56'], activity: 'crafting', order: { target: 'bowstrings' } });
            await lab.expect('56 strings in the bank', () => bot.pack.banked('bow_string') === 56, 1500);
        }
    },
    {
        name: 'crafting: pottery',
        run: async lab => {
            const bot = await lab.spawn({ at: [3094, 3491], stats: { ...FIT, crafting: 30 }, inv: [], bank: ['softclay:20'], activity: 'crafting', order: { target: 'bowls', place: 'Barbarian Village' } });
            await lab.expect('some bowls in the bank', () => bot.pack.banked('bowl_empty') >= 10, 2000);
        }
    },

    // ---- herblore
    {
        name: 'herblore: from weeds to prayer potions',
        run: async lab => {
            const bot = await lab.spawn({
                at: [2809, 3441],
                stats: { ...FIT, herblore: 45 },
                inv: [],
                bank: ['unidentified_ranarr:20', 'vial_empty:20', 'snape_grass:50'],
                activity: 'herblore',
                order: { target: 'prayer pots', amount: 20 }
            });
            await lab.expect('20 potions in the bank', () => bot.pack.banked('3doseprayerrestore') === 20, 2000);
        }
    },
    {
        name: 'herblore: takes a quest',
        run: async lab => {
            const bot = await lab.spawn({ at: [2809, 3441], stats: FIT, inv: [], bank: ['guam_leaf:20', 'vial_water:20', 'eye_of_newt:50'], activity: 'herblore', order: { target: 'attack potions' } });
            await lab.expect('to know why not', remembers(bot, 'Druidic Ritual'), 50);
            assert(
                bot.life.options().every(({ activity }) => activity.name !== 'herblore'),
                'herblore without the quest'
            );
        }
    },

    // ---- runecrafting
    {
        name: 'runecrafting: air runes, trip after trip',
        run: async lab => {
            const bot = await lab.spawn({ at: [3012, 3356], stats: { ...FIT, runecraft: 25 }, inv: [], bank: ['blankrune:60', 'air_talisman'], activity: 'runecrafting' });
            await lab.expect('180 runes in the bank', () => bot.pack.banked('airrune') === 180, 3000);
            await lab.expect('to remember it', remembers(bot, 'you crafted 180 air runes'), 20);
        }
    },
    {
        name: 'runecrafting: law runes on Entrana, without armour',
        run: async lab => {
            const bot = await lab.spawn({ at: [3093, 3244], stats: { ...FIT, runecraft: 60 }, inv: [], worn: ['iron_platebody', 'iron_scimitar'], bank: ['blankrune:20', 'law_talisman'], activity: 'runecrafting', order: { target: 'law runes' } });
            await lab.expect('20 law runes in the bank', () => bot.pack.banked('lawrune') === 20, 3000);
        }
    },

    {
        name: 'runecrafting: nature runes, by boat',
        run: async lab => {
            const bot = await lab.spawn({ at: [3093, 3244], stats: { ...FIT, runecraft: 50 }, inv: [], bank: ['blankrune:50', 'nature_talisman', 'coins:1000'], activity: 'runecrafting', order: { target: 'nature runes', amount: 40 } });
            await lab.expect('40 nature runes in the bank', () => bot.pack.banked('naturerune') === 40, 5000);
        }
    },

    // ---- all of them
    {
        name: 'production: drops everything for a new plan',
        run: async lab => {
            const smith = await lab.spawn({ at: [3185, 3436], stats: { ...FIT, smithing: 60 }, inv: ['hammer'], worn: ['bronze_axe'], bank: ['steel_bar:500'], activity: 'smithing', order: { target: 'steel daggers' } });
            const smelter = await lab.spawn({ at: [2946, 3369], stats: { ...FIT, smithing: 60 }, inv: [], worn: ['bronze_axe'], bank: ['iron_ore:500', 'coal:1000'], activity: 'smelting', order: { target: 'steel bars' } });
            const fletcher = await lab.spawn({ at: [2725, 3491], stats: { ...FIT, fletching: 60 }, inv: ['knife'], worn: ['bronze_axe'], bank: ['maple_logs:500'], activity: 'fletching' });
            await lab.expect('everybody at work', () => smith.pack.has('steel_dagger') && smelter.pack.has('steel_bar') && fletcher.pack.items(type => type.debugname?.startsWith('unstrung_maple')).length > 0, 400);
            for (const bot of [smith, smelter, fletcher]) {
                bot.life.start(activities.find(activity => activity.name === 'woodcutting')!);
            }
            await lab.expect('everybody to do something else', () => [smith, smelter, fletcher].every(bot => bot.life.activity?.name === 'woodcutting' && bot.player.modalMain === -1), 40);
        }
    },
    {
        name: 'production: a crowd around the furnace in Falador',
        run: async lab => {
            const bots: Bot[] = [];
            for (let i = 0; i < 6; i++) {
                bots.push(await lab.spawn({ at: [2946, 3369], stats: { ...FIT, smithing: 29 }, inv: [], bank: ['copper_ore:14', 'tin_ore:14', 'iron_ore:20'], activity: 'smelting' }));
            }
            await lab.expect('everybody to have made and banked something', () => bots.every(bot => bot.pack.banked('bronze_bar') === 14 && bot.pack.banked('iron_bar') > 2), 2000);
        }
    },
    {
        name: 'production: nobody makes things out of nothing',
        run: async lab => {
            const bot = await lab.spawn({ at: [3185, 3436], stats: { ...FIT, smithing: 99, fletching: 99, crafting: 99, herblore: 99, runecraft: 99 }, inv: [], worn: [], bank: [], script: function* () {} });
            const crafts = ['smelting', 'smithing', 'fletching', 'crafting', 'herblore', 'runecrafting'];
            const possible = bot.life.options().filter(({ activity }) => crafts.includes(activity.name));
            assert.deepEqual(
                possible.map(({ activity }) => `${activity.name}: ${activity.targets!(bot)}`),
                []
            );
        }
    }
];

export default scenarios;
