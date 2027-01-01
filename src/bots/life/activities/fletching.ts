import { byHand, production, Recipe, withMenu } from '#/bots/skills/produce.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** Kind of wood, prefix of the items, then level and experience for a shortbow and for a longbow. */
const WOODS: [string, string, number, number, number, number][] = [
    ['', '', 5, 5, 10, 10],
    ['oak ', 'oak_', 20, 16.5, 25, 25],
    ['willow ', 'willow_', 35, 33.3, 40, 41.5],
    ['maple ', 'maple_', 50, 50, 55, 58.3],
    ['yew ', 'yew_', 65, 67.5, 70, 75],
    ['magic ', 'magic_', 80, 83.3, 85, 91.5]
];

/** Metal, then level and experience for arrows and for darts. */
const METALS: [string, number, number, number, number][] = [
    ['bronze', 1, 1.3, 1, 1.8],
    ['iron', 15, 2.5, 22, 3.8],
    ['steel', 30, 5, 37, 7.5],
    ['mithril', 45, 7.5, 52, 11.2],
    ['adamant', 60, 10, 67, 15],
    ['rune', 75, 12.5, 81, 18.8]
];

function bow(kind: string, prefix: string, shape: 'shortbow' | 'longbow', level: number, xp: number): Recipe[] {
    // normal logs can be turned into arrow shafts as well, which moves the rest of the menu
    const letters = prefix === '' ? ['b', 'c'] : ['a', 'b'];
    const unstrung = `unstrung_${prefix}${shape}`;
    const logs = `${prefix}logs`;
    return [
        {
            name: `unstrung ${kind}${shape}s`,
            verbs: ['fletching', 'fletched'],
            level,
            xp,
            product: unstrung,
            needs: { [logs]: 1 },
            tools: ['knife'],
            pace: 3,
            make: withMenu('knife', logs, letters[shape === 'shortbow' ? 0 : 1])
        },
        {
            name: `${kind}${shape}s`,
            verbs: ['stringing', 'strung'],
            level,
            xp,
            product: `${prefix}${shape}`,
            needs: { [unstrung]: 1, bow_string: 1 },
            pace: 2,
            make: byHand('bow_string', unstrung)
        }
    ];
}

/** Things that are made by sticking a handful of one thing onto another. */
function assembled(name: string, product: string, level: number, xp: number, first: string, second: string, handful: number): Recipe {
    return { name, verbs: ['making', 'made'], level, xp, product, needs: { [first]: 1, [second]: 1 }, pace: 2 / handful, make: byHand(first, second) };
}

const recipes: Recipe[] = [
    { name: 'arrow shafts', verbs: ['cutting', 'cut'], level: 1, xp: 7.5, product: 'arrow_shaft', yields: 15, needs: { logs: 1 }, tools: ['knife'], pace: 3, make: withMenu('knife', 'logs', 'a') },
    ...WOODS.flatMap(([kind, prefix, shortLevel, shortXp, longLevel, longXp]) => [...bow(kind, prefix, 'shortbow', shortLevel, shortXp), ...bow(kind, prefix, 'longbow', longLevel, longXp)]),
    assembled('headless arrows', 'headless_arrow', 1, 1, 'feather', 'arrow_shaft', 15),
    ...METALS.flatMap(([metal, arrowLevel, arrowXp, dartLevel, dartXp]) => [
        assembled(`${metal} arrows`, `${metal}_arrow`, arrowLevel, arrowXp, 'headless_arrow', `${metal}_arrowheads`, 15),
        assembled(`${metal} darts`, `${metal}_dart`, dartLevel, dartXp, 'feather', `${metal}_dart_tip`, 10)
    ]),
    assembled('opal bolts', 'opal_bolt', 11, 1.6, 'opal_bolttips', 'bolt', 10),
    assembled('pearl bolts', 'pearl_bolt', 41, 3.2, 'pearl_bolttips', 'bolt', 10),
    assembled('barbed bolts', 'barbed_bolt', 51, 9.5, 'barbed_bolttips', 'bolt', 10)
];

export default [production({ name: 'fletching', tags: ['skilling', 'production', 'calm', 'ranged'], skill: PlayerStat.FLETCHING, members: true, recipes: () => recipes })];
