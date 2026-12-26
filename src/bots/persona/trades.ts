import { Spot } from '#/bots/atlas/spots.js';
import { draw } from '#/bots/persona/dice.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** One way to spend an evening on a skill. */
export interface Job {
    /** What the activity calls it. */
    name: string;
    level: number;
    /** Debug names of the scenery that it takes, for things that do not grow everywhere. */
    source?: RegExp;
    /** What to have at hand, and how much of the things that get used up. */
    tools?: Record<string, number>;
    /** What goes in for each one that is made. */
    needs?: Record<string, number>;
    /** What comes out, empty when that is nothing but smoke. */
    product: string;
}

const job = (name: string, level: number, product: string, needs: Record<string, number>, tools?: Record<string, number>): Job => ({ name, level, product, needs, tools });
const tree = (name: string, level: number, product: string, source: RegExp): Job => ({ name, level, product, source });
const rock = (name: string, level: number, product: string, metal: string = name): Job => ({ name, level, product, source: new RegExp(`^${metal}rock`) });
const cook = (name: string, level: number, cooked: string): Job => job(name, level, cooked, { [`raw_${cooked}`]: 1 });
const smith = (metal: string, level: number, item: string, pieces: string, bars: number): Job =>
    job(`${metal} ${pieces}`, level, `${metal}_${item}`, { [metal === 'adamant' ? 'adamantite_bar' : metal === 'rune' ? 'runite_bar' : `${metal}_bar`]: bars }, { hammer: 1 });
const fletch = (wood: string, level: number, shape: string): Job => job(`unstrung ${wood} ${shape}s`, level, `unstrung_${wood}_${shape}`, { [`${wood}_logs`]: 1 }, { knife: 1 });
const sew = (name: string, level: number, product: string): Job => job(name, level, product, { leather: 1 }, { needle: 1, thread: 40 });
const cut = (name: string, level: number, gem: string): Job => job(name, level, gem, { [`uncut_${gem}`]: 1 }, { chisel: 1 });
const identify = (herb: string, level: number, leaf: string): Job => job(`${herb} leaves`, level, leaf, { [`unidentified_${herb}`]: 1 });
const bind = (element: string, level: number): Job => ({ ...job(`${element} runes`, level, `${element}rune`, { blankrune: 1 }, { [`${element}_talisman`]: 1 }), source: new RegExp(`^${element}temple`) });

/** What there is to do in each skill, easiest first. Not everything, but what most people did. */
const TRADES: Record<string, [PlayerStat, Job[]]> = {
    woodcutting: [
        PlayerStat.WOODCUTTING,
        [
            tree('normal trees', 1, 'logs', /^(light)?tree\d?$|^evergreen/),
            tree('oak trees', 15, 'oak_logs', /^oaktree/),
            tree('willow trees', 30, 'willow_logs', /^willowtree/),
            tree('maple trees', 45, 'maple_logs', /^mapletree/),
            tree('yew trees', 60, 'yew_logs', /^yewtree/),
            tree('magic trees', 75, 'magic_logs', /^magictree/)
        ]
    ],
    mining: [
        PlayerStat.MINING,
        [
            rock('copper and tin', 1, 'copper_ore', '(copper|tin)'),
            rock('iron', 15, 'iron_ore'),
            rock('coal', 30, 'coal'),
            rock('gold', 40, 'gold_ore'),
            rock('mithril', 55, 'mithril_ore'),
            rock('adamantite', 70, 'adamantite_ore'),
            rock('runite', 85, 'runite_ore')
        ]
    ],
    fishing: [
        PlayerStat.FISHING,
        [
            { name: 'shrimps and anchovies', level: 1, source: /_saltfish$/, tools: { net: 1 }, product: 'raw_shrimp' },
            { name: 'sardines and herring', level: 5, source: /_saltfish$/, tools: { fishing_rod: 1, fishing_bait: 300 }, product: 'raw_sardine' },
            { name: 'trout and salmon', level: 20, source: /_freshfish$/, tools: { fly_fishing_rod: 1, feather: 500 }, product: 'raw_trout' },
            { name: 'tuna and swordfish', level: 35, source: /_rarefish$/, tools: { harpoon: 1 }, product: 'raw_tuna' },
            { name: 'lobsters', level: 40, source: /_rarefish$/, tools: { lobster_pot: 1 }, product: 'raw_lobster' },
            { name: 'sharks', level: 76, source: /_memberfish$/, tools: { harpoon: 1 }, product: 'raw_shark' }
        ]
    ],
    cooking: [
        PlayerStat.COOKING,
        [
            cook('shrimps', 1, 'shrimp'),
            cook('sardines', 1, 'sardine'),
            cook('herring', 5, 'herring'),
            cook('trout', 15, 'trout'),
            cook('salmon', 25, 'salmon'),
            cook('tuna', 30, 'tuna'),
            cook('lobsters', 40, 'lobster'),
            cook('swordfish', 45, 'swordfish'),
            cook('sharks', 80, 'shark')
        ]
    ],
    smelting: [
        PlayerStat.SMITHING,
        [
            job('bronze bars', 1, 'bronze_bar', { copper_ore: 1, tin_ore: 1 }),
            job('iron bars', 15, 'iron_bar', { iron_ore: 1 }),
            job('steel bars', 30, 'steel_bar', { iron_ore: 1, coal: 2 }),
            job('gold bars', 40, 'gold_bar', { gold_ore: 1 }),
            job('mithril bars', 50, 'mithril_bar', { mithril_ore: 1, coal: 4 }),
            job('adamantite bars', 70, 'adamantite_bar', { adamantite_ore: 1, coal: 6 })
        ]
    ],
    smithing: [
        PlayerStat.SMITHING,
        [
            smith('bronze', 1, 'dagger', 'daggers', 1),
            smith('bronze', 7, 'full_helm', 'full helms', 2),
            smith('bronze', 18, 'platebody', 'platebodies', 5),
            smith('iron', 22, 'full_helm', 'full helms', 2),
            smith('iron', 33, 'platebody', 'platebodies', 5),
            smith('steel', 35, 'scimitar', 'scimitars', 2),
            smith('steel', 48, 'platebody', 'platebodies', 5),
            smith('mithril', 56, 'longsword', 'longswords', 2),
            smith('mithril', 68, 'platebody', 'platebodies', 5),
            smith('adamant', 77, 'full_helm', 'full helms', 2),
            smith('adamant', 88, 'platebody', 'platebodies', 5)
        ]
    ],
    fletching: [
        PlayerStat.FLETCHING,
        [
            job('arrow shafts', 1, 'arrow_shaft', { logs: 1 }, { knife: 1 }),
            fletch('oak', 20, 'shortbow'),
            fletch('oak', 25, 'longbow'),
            fletch('willow', 35, 'shortbow'),
            fletch('willow', 40, 'longbow'),
            fletch('maple', 50, 'shortbow'),
            fletch('maple', 55, 'longbow'),
            fletch('yew', 65, 'shortbow'),
            fletch('yew', 70, 'longbow'),
            fletch('magic', 85, 'longbow')
        ]
    ],
    spinning: [PlayerStat.CRAFTING, [job('balls of wool', 1, 'ball_of_wool', { wool: 1 }), job('bow strings', 10, 'bow_string', { flax: 1 })]],
    crafting: [
        PlayerStat.CRAFTING,
        [
            sew('leather gloves', 1, 'leather_gloves'),
            sew('leather boots', 7, 'leather_boots'),
            sew('leather bodies', 14, 'leather_armour'),
            cut('sapphires', 20, 'sapphire'),
            cut('emeralds', 27, 'emerald'),
            cut('rubies', 34, 'ruby'),
            cut('diamonds', 43, 'diamond'),
            job('green dragonhide bodies', 63, 'dragonhide_body', { dragon_leather: 3 }, { needle: 1, thread: 40 })
        ]
    ],
    herblore: [
        PlayerStat.HERBLORE,
        [
            identify('guam', 3, 'guam_leaf'),
            identify('tarromin', 11, 'tarromin'),
            identify('harralander', 20, 'harralander'),
            identify('ranarr', 25, 'ranarr_weed'),
            identify('irit', 40, 'irit_leaf'),
            identify('avantoe', 48, 'avantoe'),
            identify('kwuarm', 54, 'kwuarm')
        ]
    ],
    runecrafting: [PlayerStat.RUNECRAFT, [bind('air', 1), bind('mind', 2), bind('water', 5), bind('earth', 9), bind('fire', 14), bind('body', 20), bind('nature', 44)]],
    firemaking: [
        PlayerStat.FIREMAKING,
        [
            job('normal logs', 1, '', { logs: 1 }, { tinderbox: 1 }),
            job('oak logs', 15, '', { oak_logs: 1 }, { tinderbox: 1 }),
            job('willow logs', 30, '', { willow_logs: 1 }, { tinderbox: 1 }),
            job('maple logs', 45, '', { maple_logs: 1 }, { tinderbox: 1 })
        ]
    ]
};

/** What somebody could do at a place, easiest first. Every place is fine for what does not need scenery. */
export function jobsAt(trade: string, baseLevels: ArrayLike<number>, { counts }: Spot): Job[] {
    const [stat, jobs] = TRADES[trade];
    return jobs.filter(({ level, source }) => level <= baseLevels[stat] && (!source || Object.keys(counts).some(name => source.test(name))));
}

/** Most people do what their level allows, not what it allowed weeks ago. */
export function likeliest(jobs: readonly Job[]): Job | null {
    const best = Math.max(...jobs.map(({ level }) => level));
    return draw(jobs, ({ level }) => 1 / (1 + (best - level) / 6) ** 2);
}

/** How well a place suits somebody with a certain level, from 0 to a little over 1. */
export function promise(trade: string, baseLevels: ArrayLike<number>, spot: Spot): number {
    const jobs = jobsAt(trade, baseLevels, spot);
    return jobs.length > 0 ? 0.12 + jobs[jobs.length - 1].level / baseLevels[TRADES[trade][0]] : 0;
}
