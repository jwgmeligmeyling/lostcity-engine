import { spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { objId, varpId } from '#/bots/ids.js';
import { rest } from '#/bots/nervous/Flow.js';
import { closestAmount, findOnScreen, pressAmount, production, Recipe, Station, useStation, watch } from '#/bots/skills/produce.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

const FURNACE: Station = { spots: spotsOf('furnace'), locs: ['furnace1'] };
const ANVIL: Station = { spots: spotsOf('anvil'), locs: ['anvil'] };

// ---- smelting

/** What comes out, level, experience, what goes in. In the order in which the furnace lists them. */
const BARS: [string, string, number, number, Record<string, number>][] = [
    ['bronze bars', 'bronze_bar', 1, 6.2, { copper_ore: 1, tin_ore: 1 }],
    ['iron bars', 'iron_bar', 15, 12.5, { iron_ore: 1 }],
    ['silver bars', 'silver_bar', 20, 13.7, { silver_ore: 1 }],
    ['steel bars', 'steel_bar', 30, 17.5, { iron_ore: 1, coal: 2 }],
    ['gold bars', 'gold_bar', 40, 22.5, { gold_ore: 1 }],
    ['mithril bars', 'mithril_bar', 50, 30, { mithril_ore: 1, coal: 4 }],
    ['adamantite bars', 'adamantite_bar', 70, 37.5, { adamantite_ore: 1, coal: 6 }],
    ['runite bars', 'runite_bar', 85, 50, { runite_ore: 1, coal: 8 }]
];

const smelting: Recipe[] = BARS.map(([name, product, level, xp, needs], index) => ({
    name,
    verbs: ['smelting', 'smelted'],
    level,
    xp,
    product,
    // half of the iron turns out to be too impure
    chance: product === 'iron_bar' ? 0.5 : 1,
    needs,
    station: FURNACE,
    pace: 5,
    *make(bot, task) {
        const { hands } = bot;
        if (!(yield* useStation(bot, task, { option: 'smelt' }, () => hands.isOpen('smelting')))) {
            return;
        }
        // four buttons per bar, which run backwards: the last one is "1", the first one is "X"
        const button = (offset: number) => `smelting:com_${12 + 4 * index + offset}`;
        const amount = yield* pressAmount(bot, task, { one: button(3), five: button(2), ten: button(1), any: button(0) });
        if (amount > 0) {
            yield* watch(bot, task, amount);
        }
    }
}));

// ---- smithing

/** Name in the language of players, prefix of the items, bar, level at which it starts, experience per bar. */
const METALS: [string, string, string, number, number][] = [
    ['bronze', 'bronze', 'bronze_bar', 0, 12.5],
    ['iron', 'iron', 'iron_bar', 15, 25],
    ['steel', 'steel', 'steel_bar', 30, 37.5],
    ['mithril', 'mithril', 'mithril_bar', 50, 50],
    ['adamant', 'adamant', 'adamantite_bar', 70, 62.5],
    ['rune', 'rune', 'runite_bar', 85, 75]
];

/** Name, item, bars, levels on top of those of the metal, how many come out. */
const PIECES: [string, string, number, number, number?][] = [
    ['daggers', 'dagger', 1, 0],
    ['axes', 'axe', 1, 1],
    ['maces', 'mace', 1, 2],
    ['med helms', 'med_helm', 1, 3],
    ['swords', 'sword', 1, 4],
    ['dart tips', 'dart_tip', 1, 4, 10],
    ['arrowheads', 'arrowheads', 1, 5, 15],
    ['throwing knives', 'knife', 1, 7, 5],
    ['scimitars', 'scimitar', 2, 5],
    ['longswords', 'longsword', 2, 6],
    ['full helms', 'full_helm', 2, 7],
    ['sq shields', 'sq_shield', 2, 8],
    ['warhammers', 'warhammer', 3, 9],
    ['battleaxes', 'battleaxe', 3, 10],
    ['chainbodies', 'chainbody', 3, 11],
    ['kiteshields', 'kiteshield', 3, 12],
    ['2h swords', '2h_sword', 3, 14],
    ['platelegs', 'platelegs', 3, 16],
    ['plateskirts', 'plateskirt', 3, 16],
    ['platebodies', 'platebody', 5, 18]
];

const COLUMNS = ['smithing:column1', 'smithing:column2', 'smithing:column3', 'smithing:column4', 'smithing:column5'];

/** The Tourist Trap is where you learn how to make darts. */
const LEARNED_DARTS = 16;
const knowsDarts = (bot: Bot) => ((bot.player.getVar(varpId('desertrescue')) as number) >= LEARNED_DARTS ? null : 'you do not know how to make darts, that takes the Tourist Trap quest');

function piece(name: string, product: string, bar: string, bars: number, level: number, xp: number, yields: number = 1): Recipe {
    return {
        name,
        verbs: ['smithing', 'smithed'],
        level: Math.min(99, Math.max(1, level)),
        xp: xp * bars,
        product,
        yields,
        needs: { [bar]: bars },
        tools: ['hammer'],
        station: ANVIL,
        pace: 5,
        obstacle: product.endsWith('_dart_tip') ? knowsDarts : undefined,
        *make(bot, task) {
            const { hands } = bot;
            if (!(yield* useStation(bot, task, { item: bar }, () => hands.isOpen('smithing')))) {
                return;
            }
            // so many things to choose from
            yield* rest(bot.between(1, 3));
            const id = objId(product);
            const found = findOnScreen(bot, COLUMNS, obj => obj === id);
            // there is no way out until they are all done, so nobody asks for ten
            const amount = closestAmount(task.runs, task.exact);
            if (found && hands.pressItem(found.com, found.slot, [1, 5, 10].indexOf(amount) + 1)) {
                yield* watch(bot, task, amount);
            } else {
                hands.closeInterface();
            }
        }
    };
}

const smithing: Recipe[] = [
    ...METALS.flatMap(([metal, prefix, bar, base, xp]) =>
        PIECES.map(([name, item, bars, extra, yields]) => piece(`${metal} ${name}`, item === 'warhammer' && prefix === 'adamant' ? 'adamnt_warhammer' : `${prefix}_${item}`, bar, bars, base + extra, xp, yields))
    ),
    piece('steel nails', 'nails', 'steel_bar', 1, 34, 37.5, 2),
    piece('steel studs', 'studs', 'steel_bar', 1, 36, 37.5)
];

export default [
    production({ name: 'smelting', tags: ['skilling', 'production', 'smithing', 'calm'], skill: PlayerStat.SMITHING, recipes: () => smelting }),
    production({ name: 'smithing', tags: ['skilling', 'production'], skill: PlayerStat.SMITHING, recipes: () => smithing })
];
