import { Spot, spot, spotsOf } from '#/bots/atlas/spots.js';
import { rest, until } from '#/bots/nervous/Flow.js';
import { byHand, chooseFromMenu, closestAmount, findOnScreen, pressAmount, production, Recipe, Station, useStation, watch, withMenu } from '#/bots/skills/produce.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** A place that is too small to be on the map. */
const workshop = (id: string, name: string, x: number, z: number, radius: number, bank: string, bankDistance: number, members: boolean): Spot => ({
    id,
    name,
    kind: 'hub',
    x,
    z,
    level: 0,
    counts: {},
    radius,
    minLevel: 1,
    members,
    bank,
    bankDistance,
    multi: false,
    wilderness: 0,
    levels: [],
    famous: true
});

const POTTERIES = [workshop('pottery_barbarian', 'Barbarian Village pottery', 3086, 3409, 4, 'edgeville', 85, false), workshop('pottery_ardougne', 'Ardougne pottery', 2588, 3325, 5, 'ardougne_north', 40, true)];

const FURNACE: Station = { spots: spotsOf('furnace'), locs: ['furnace1'] };
const WHEEL: Station = { spots: spotsOf('spin', 'spinningwheel'), locs: ['spinningwheel'] };
const POTTERS_WHEEL: Station = { spots: POTTERIES, locs: ['potterywheel'] };
const POTTERY_OVEN: Station = { spots: POTTERIES, locs: ['potteryoven'] };
const TANNER: Station = { spots: [spot('hub_tanner_al_kharid')], locs: [] };

/** A furnace, wheel or oven that asks what you want to make. */
function atStation(how: { option?: string; item?: string }, letter: string): Recipe['make'] {
    return function* (bot, task) {
        const { hands } = bot;
        if (yield* useStation(bot, task, how, () => hands.isOpen('skill_multi2') || hands.isOpen('skill_multi3'))) {
            yield* chooseFromMenu(bot, task, letter);
        }
    };
}

// ---- tanning

/** Name, hide, leather, price of tanning one, number of the button for "All". */
const HIDES: [string, string, string, number, number][] = [
    ['leather', 'cow_hide', 'leather', 1, 93],
    ['hard leather', 'cow_hide', 'hard_leather', 3, 98],
    ['green dragon leather', 'dragonhide_green', 'dragon_leather', 20, 103],
    ['blue dragon leather', 'dragonhide_blue', 'dragon_leather_blue', 20, 108],
    ['red dragon leather', 'dragonhide_red', 'dragon_leather_red', 20, 113],
    ['black dragon leather', 'dragonhide_black', 'dragon_leather_black', 20, 118]
];

const tanning: Recipe[] = HIDES.map(([name, hide, product, price, button]) => ({
    name,
    verbs: ['tanning', 'tanned'],
    level: 1,
    xp: 0,
    product,
    needs: { [hide]: 1, coins: price },
    station: TANNER,
    pace: 0.1,
    *make(bot, task) {
        const { hands, eyes, pack } = bot;
        const tanner = eyes.npc('tanner');
        if (!tanner || !hands.useNpc(tanner, 'trade')) {
            yield* rest(2);
            return;
        }
        yield* until(() => hands.isOpen('tanner'), 12);
        if (!hands.isOpen('tanner')) {
            return;
        }
        const before = pack.count(product);
        const number = (offset: number) => `tanner:com_${button + offset}`;
        if (task.exact) {
            yield* pressAmount(bot, task, { one: number(3), five: number(2), any: number(1) });
        } else {
            yield* rest(bot.between(1, 3));
            hands.press(number(0));
        }
        yield* until(() => pack.count(product) > before, 4);
        if (hands.isOpen('tanner')) {
            hands.closeInterface();
        }
    }
}));

// ---- leather

/** Name, item, level, experience, number of the button for "Make 1". */
const SOFT: [string, string, number, number, number][] = [
    ['leather gloves', 'leather_gloves', 1, 13.8, 116],
    ['leather boots', 'leather_boots', 7, 16.3, 119],
    ['leather cowls', 'leather_cowl', 9, 18.5, 131],
    ['leather vambraces', 'leather_vambraces', 11, 22, 122],
    ['leather bodies', 'leather_armour', 14, 25, 113],
    ['leather chaps', 'leather_chaps', 18, 27, 125],
    ['coifs', 'coif', 38, 37, 128]
];

/** Colour, leather, prefix of the items, then level and experience for a body, vambraces and chaps. */
const DRAGON: [string, string, string, [number, number], [number, number], [number, number]][] = [
    ['green', 'dragon_leather', '', [63, 186], [57, 62], [60, 124]],
    ['blue', 'dragon_leather_blue', 'blue_', [71, 210], [66, 70], [68, 140]],
    ['red', 'dragon_leather_red', 'red_', [77, 234], [73, 78], [75, 156]],
    ['black', 'dragon_leather_black', 'black_', [84, 258], [79, 86], [82, 172]]
];

const sewn = (name: string, product: string, level: number, xp: number, leather: string, pieces: number, make: Recipe['make'], pace: number = 3): Recipe => ({
    name,
    verbs: ['making', 'made'],
    level,
    xp,
    product,
    needs: { [leather]: pieces, thread: 0.2 },
    tools: ['needle'],
    pace,
    make
});

const leatherwork: Recipe[] = [
    ...SOFT.map(([name, product, level, xp, button]) =>
        sewn(name, product, level, xp, 'leather', 1, function* (bot, task) {
            const { hands, pack } = bot;
            if (!hands.isOpen('leather_crafting')) {
                if (!(yield* hands.free()) || !hands.combine(pack.slot('needle'), pack.slot('leather'))) {
                    return;
                }
                yield* until(() => hands.isOpen('leather_crafting'), 4);
            }
            const number = (offset: number) => `leather_crafting:com_${button - offset}`;
            const amount = yield* pressAmount(bot, task, { one: number(0), five: number(1), ten: number(2) });
            if (amount > 0) {
                yield* watch(bot, task, amount);
            }
        })
    ),
    sewn('hard leather bodies', 'hardleather_body', 28, 35, 'hard_leather', 1, byHand('needle', 'hard_leather'), 2),
    ...DRAGON.flatMap(([colour, leather, prefix, body, vambraces, chaps]) => [
        sewn(`${colour} dragonhide bodies`, `${prefix}dragonhide_body`, body[0], body[1], leather, 3, withMenu('needle', leather, 'a')),
        sewn(`${colour} dragonhide vambraces`, `${prefix}dragon_vambraces`, vambraces[0], vambraces[1], leather, 1, withMenu('needle', leather, 'b')),
        sewn(`${colour} dragonhide chaps`, `${prefix}dragonhide_chaps`, chaps[0], chaps[1], leather, 2, withMenu('needle', leather, 'c'))
    ]),
    { name: 'studded bodies', verbs: ['making', 'made'], level: 41, xp: 40, product: 'studded_body', needs: { studs: 1, leather_armour: 1 }, pace: 2, make: byHand('studs', 'leather_armour') },
    { name: 'studded chaps', verbs: ['making', 'made'], level: 44, xp: 42, product: 'studded_chaps', needs: { studs: 1, leather_chaps: 1 }, pace: 2, make: byHand('studs', 'leather_chaps') }
];

// ---- gems and jewellery

/** Name, item, level, experience, how often the stone survives. */
const GEMS: [string, string, number, number, number][] = [
    ['opals', 'opal', 1, 15, 0.55],
    ['jades', 'jade', 13, 20, 0.5],
    ['red topazes', 'red_topaz', 16, 25, 0.55],
    ['sapphires', 'sapphire', 20, 50, 1],
    ['emeralds', 'emerald', 27, 67.5, 1],
    ['rubies', 'ruby', 34, 85, 1],
    ['diamonds', 'diamond', 43, 107.5, 1],
    ['dragonstones', 'dragonstone', 55, 137.5, 1]
];

/** Name, item, mould, column on the jewellery screen, then level and experience from plain gold to dragonstone. */
const JEWELLERY: [string, string, string, string, [number, number][]][] = [
    [
        'rings',
        'ring',
        'ring_mould',
        'crafting_jewelry:rings_inv',
        [
            [5, 15],
            [20, 40],
            [27, 55],
            [34, 70],
            [43, 85],
            [55, 100]
        ]
    ],
    [
        'necklaces',
        'necklace',
        'necklace_mould',
        'crafting_jewelry:necklaces_inv',
        [
            [6, 20],
            [20, 55],
            [29, 60],
            [40, 75],
            [56, 90],
            [72, 105]
        ]
    ],
    [
        'amulets',
        'amulet',
        'amulet_mould',
        'crafting_jewelry:amulets_inv',
        [
            [8, 30],
            [24, 65],
            [31, 70],
            [50, 85],
            [70, 100],
            [80, 150]
        ]
    ]
];

/** From left to right on the jewellery screen. */
const SETTINGS = ['gold', 'sapphire', 'emerald', 'ruby', 'diamond', 'dragonstone'];

function goldwork(name: string, item: string, mould: string, column: string, setting: number, level: number, xp: number): Recipe {
    const gem = SETTINGS[setting];
    const loose = item === 'amulet' ? 'unstrung_' : '';
    return {
        name: `${loose ? 'unstrung ' : ''}${gem} ${name}`,
        verbs: ['making', 'made'],
        level,
        xp,
        product: `${loose}${gem}_${item}`,
        needs: setting === 0 ? { gold_bar: 1 } : { gold_bar: 1, [gem]: 1 },
        tools: [mould],
        station: FURNACE,
        pace: 3,
        *make(bot, task) {
            const { hands } = bot;
            if (!(yield* useStation(bot, task, { item: 'gold_bar' }, () => hands.isOpen('crafting_jewelry')))) {
                return;
            }
            yield* rest(bot.between(1, 3));
            const button = findOnScreen(bot, [column], (_obj, slot) => slot === setting);
            // there is no way out until they are all done, so nobody asks for ten
            const amount = closestAmount(task.runs, task.exact);
            if (button && hands.pressItem(button.com, button.slot, [1, 5, 10].indexOf(amount) + 1)) {
                yield* watch(bot, task, amount);
            } else {
                hands.closeInterface();
            }
        }
    };
}

const jewellery: Recipe[] = [
    ...GEMS.map(([name, product, level, xp, chance]) => ({
        name,
        verbs: ['cutting', 'cut'] as const,
        level,
        xp,
        product,
        chance,
        needs: { [`uncut_${product}`]: 1 },
        tools: ['chisel'],
        pace: 1.7,
        make: byHand('chisel', `uncut_${product}`)
    })),
    ...JEWELLERY.flatMap(([name, item, mould, column, levels]) => levels.map(([level, xp], setting) => goldwork(name, item, mould, column, setting, level, xp))),
    ...SETTINGS.map((gem): Recipe => ({
        name: `${gem} amulets`,
        verbs: ['stringing', 'strung'],
        level: 1,
        xp: 4,
        product: `strung_${gem}_amulet`,
        needs: { [`unstrung_${gem}_amulet`]: 1, ball_of_wool: 1 },
        pace: 2,
        make: byHand('ball_of_wool', `unstrung_${gem}_amulet`)
    })),
    {
        name: 'unstrung holy symbols',
        verbs: ['making', 'made'],
        level: 16,
        xp: 50,
        product: 'nostringstar',
        needs: { silver_bar: 1 },
        tools: ['holy_symbol_mould'],
        station: FURNACE,
        pace: 3,
        make: atStation({ item: 'silver_bar' }, 'b')
    },
    { name: 'holy symbols', verbs: ['stringing', 'strung'], level: 1, xp: 4, product: 'stringstar', needs: { nostringstar: 1, ball_of_wool: 1 }, pace: 2, make: byHand('ball_of_wool', 'nostringstar') }
];

// ---- spinning, pottery, glass and staves

/** Name, item, letter on the menu, level, experience for shaping and for firing it. */
const POTS: [string, string, string, string, number, number, number][] = [
    ['pots', 'pot_unfired', 'pot_empty', 'a', 1, 6.3, 6.3],
    ['pie dishes', 'piedish_unfired', 'piedish', 'b', 7, 15, 10],
    ['bowls', 'bowl_unfired', 'bowl_empty', 'c', 8, 18, 15]
];

/** Element, level, experience. */
const STAVES: [string, number, number][] = [
    ['water', 54, 100],
    ['earth', 58, 112.5],
    ['fire', 62, 125],
    ['air', 66, 137.5]
];

const blown = (name: string, product: string, letter: string, level: number, xp: number): Recipe => ({
    name,
    verbs: ['blowing', 'blew'],
    level,
    xp,
    product,
    needs: { molten_glass: 1 },
    tools: ['glassblowingpipe'],
    pace: 3,
    make: withMenu('glassblowingpipe', 'molten_glass', letter)
});

const handiwork: Recipe[] = [
    { name: 'balls of wool', verbs: ['spinning', 'spun'], level: 1, xp: 2.5, product: 'ball_of_wool', needs: { wool: 1 }, station: WHEEL, pace: 3, make: atStation({ option: 'spin' }, 'a') },
    { name: 'bow strings', verbs: ['spinning', 'spun'], level: 10, xp: 15, product: 'bow_string', needs: { flax: 1 }, station: WHEEL, pace: 3, make: atStation({ option: 'spin' }, 'b') },
    ...POTS.flatMap(([name, wet, fired, letter, level, wetXp, firedXp]): Recipe[] => [
        { name: `unfired ${name}`, verbs: ['shaping', 'shaped'], level, xp: wetXp, product: wet, needs: { softclay: 1 }, station: POTTERS_WHEEL, pace: 3, make: atStation({ item: 'softclay' }, letter) },
        { name, verbs: ['firing', 'fired'], level, xp: firedXp, product: fired, chance: level < 8 ? 0.8 : 0.9, needs: { [wet]: 1 }, station: POTTERY_OVEN, pace: 7, make: atStation({ option: 'fire' }, letter) }
    ]),
    blown('beer glasses', 'beer_glass', 'a', 1, 17.5),
    blown('empty vials', 'vial_empty', 'b', 33, 35),
    blown('orbs', 'stafforb', 'c', 46, 52.5),
    ...STAVES.map(([element, level, xp]): Recipe => ({
        name: `${element} battlestaves`,
        verbs: ['making', 'made'],
        level,
        xp,
        product: `${element}_battlestaff`,
        needs: { battlestaff: 1, [`${element}_orb`]: 1 },
        pace: 2,
        make: byHand(`${element}_orb`, 'battlestaff')
    }))
];

const recipes: Recipe[] = [...leatherwork, ...tanning, ...jewellery, ...handiwork];

export default [production({ name: 'crafting', tags: ['skilling', 'production', 'calm'], skill: PlayerStat.CRAFTING, recipes: () => recipes })];
