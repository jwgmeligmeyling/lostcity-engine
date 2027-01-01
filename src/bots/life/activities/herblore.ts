import { Spot } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { varpId } from '#/bots/ids.js';
import { byHand, handy, production, Recipe, Station, useStation } from '#/bots/skills/produce.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** Name of the herb, the unidentified one, the leaf, the unfinished potion, level and experience to identify, level to brew. */
const HERBS: [string, string, string, string, number, number, number][] = [
    ['guam', 'unidentified_guam', 'guam_leaf', 'guamvial', 3, 2.5, 3],
    ['marrentill', 'unidentified_marentill', 'marentill', 'marrentillvial', 5, 3.8, 5],
    ['tarromin', 'unidentified_tarromin', 'tarromin', 'tarrominvial', 11, 5, 12],
    ['harralander', 'unidentified_harralander', 'harralander', 'harralandervial', 20, 6.3, 22],
    ['ranarr', 'unidentified_ranarr', 'ranarr_weed', 'ranarrvial', 25, 7.5, 30],
    ['toadflax', 'unidentified_toadflax', 'toadflax', 'toadflaxvial', 30, 8, 34],
    ['irit', 'unidentified_irit', 'irit_leaf', 'iritvial', 40, 8.8, 45],
    ['avantoe', 'unidentified_avantoe', 'avantoe', 'avantoevial', 48, 10, 50],
    ['kwuarm', 'unidentified_kwuarm', 'kwuarm', 'kwuarmvial', 54, 11.3, 55],
    ['snapdragon', 'unidentified_snapdragon', 'snapdragon', 'snapdragonvial', 59, 11.8, 63],
    ['cadantine', 'unidentified_cadantine', 'cadantine', 'cadantinevial', 65, 12.5, 66],
    ['lantadyme', 'unidentified_lantadyme', 'lantadyme', 'lantadymevial', 67, 13.1, 69],
    ['dwarf weed', 'unidentified_dwarf_weed', 'dwarf_weed', 'dwarfweedvial', 70, 13.8, 72],
    ['torstol', 'unidentified_torstol', 'torstol', 'torstolvial', 75, 15, 78]
];

/** Name, item, unfinished potion, what goes into that, level, experience. */
const POTIONS: [string, string, string, string, number, number][] = [
    ['attack potions', '3dose1attack', 'guamvial', 'eye_of_newt', 3, 25],
    ['antipoison potions', '3doseantipoison', 'marrentillvial', 'unicorn_horn_dust', 5, 37.5],
    ['strength potions', '3dose1strength', 'tarrominvial', 'limpwurt_root', 12, 50],
    ['restore potions', '3dosestatrestore', 'harralandervial', 'red_spiders_eggs', 22, 62.5],
    ['energy potions', '3dose1energy', 'harralandervial', 'chocolate_dust', 26, 67.5],
    ['defence potions', '3dose1defense', 'ranarrvial', 'white_berries', 30, 75],
    ['agility potions', '3dose1agility', 'toadflaxvial', 'toads_legs', 34, 80],
    ['prayer potions', '3doseprayerrestore', 'ranarrvial', 'snape_grass', 38, 87.5],
    ['super attack potions', '3dose2attack', 'iritvial', 'eye_of_newt', 45, 100],
    ['super antipoison potions', '3dose2antipoison', 'iritvial', 'unicorn_horn_dust', 48, 106.3],
    ['fishing potions', '3dosefisherspotion', 'avantoevial', 'snape_grass', 50, 112.5],
    ['super energy potions', '3dose2energy', 'avantoevial', 'mortmyremushroom', 52, 117.5],
    ['super strength potions', '3dose2strength', 'kwuarmvial', 'limpwurt_root', 55, 125],
    ['weapon poison', 'weapon_poison', 'kwuarmvial', 'dragon_scale_dust', 60, 137.5],
    ['super restore potions', '3dose2restore', 'snapdragonvial', 'red_spiders_eggs', 63, 142.5],
    ['super defence potions', '3dose2defense', 'cadantinevial', 'white_berries', 66, 150],
    ['antifire potions', '3dose1antidragon', 'lantadymevial', 'dragon_scale_dust', 69, 157.5],
    ['ranging potions', '3doserangerspotion', 'dwarfweedvial', 'wine_of_zamorak', 72, 162.5],
    ['magic potions', '3dose1magic', 'lantadymevial', 'cactus_potato', 76, 172.5],
    ['zamorak brews', '3dosepotionofzamorak', 'torstolvial', 'jangerberries', 78, 175]
];

/** Somewhere to fill a vial, close to a bank. */
const tap = (id: string, name: string, x: number, z: number, bank: string, bankDistance: number, members: boolean): Spot => ({
    id,
    name,
    kind: 'hub',
    x,
    z,
    level: 0,
    counts: {},
    radius: 2,
    minLevel: 1,
    members,
    bank,
    bankDistance,
    multi: false,
    wilderness: 0,
    levels: [],
    famous: true
});

const WATER: Station = {
    spots: [
        tap('water_falador_west', 'Falador fountain', 2948, 3382, 'falador_west', 16, false),
        tap('water_falador_east', 'fountain east of Falador bank', 3037, 3353, 'falador_east', 32, false),
        tap('water_varrock_east', 'Varrock fountain', 3238, 3433, 'varrock_east', 32, false),
        tap('water_catherby', 'Catherby sink', 2830, 3441, 'catherby', 32, true),
        tap('water_ardougne', 'Ardougne sink', 2659, 3274, 'ardougne_south', 40, true)
    ],
    locs: ['fountain', 'sink', 'sink2']
};

const DRUIDIC_RITUAL = 4;

/** Nobody gets past level 1 without the druids. */
function needsDruids(bot: Bot): string | null {
    const isTaught = (bot.player.getVar(varpId('druidquest')) as number) >= DRUIDIC_RITUAL || bot.player.baseLevels[PlayerStat.HERBLORE] >= 3;
    return isTaught ? null : 'you have to finish the Druidic Ritual quest before you can do anything with herbs';
}

/** Grinding something with a pestle and mortar. */
const ground = (name: string, product: string, whole: string): Recipe => ({
    name,
    verbs: ['grinding', 'ground'],
    level: 1,
    xp: 0,
    product,
    needs: { [whole]: 1 },
    tools: ['pestle_and_mortar'],
    pace: 1.7,
    obstacle: needsDruids,
    make: byHand('pestle_and_mortar', whole)
});

const recipes: Recipe[] = [
    ...POTIONS.map(([name, product, unfinished, secondary, level, xp]): Recipe => ({
        name,
        verbs: ['mixing', 'mixed'],
        level,
        xp,
        product,
        needs: { [unfinished]: 1, [secondary]: 1 },
        pace: 1.7,
        obstacle: needsDruids,
        make: byHand(secondary, unfinished)
    })),
    ...HERBS.flatMap(([name, unidentified, leaf, unfinished, level, xp, brewLevel]): Recipe[] => [
        { name: `${name} leaves`, verbs: ['identifying', 'identified'], level, xp, product: leaf, needs: { [unidentified]: 1 }, pace: 1.7, obstacle: needsDruids, make: handy(bot => bot.hands.useItem(bot.pack.slot(unidentified), 'identify')) },
        { name: `unfinished ${name} potions`, verbs: ['mixing', 'mixed'], level: brewLevel, xp: 0, product: unfinished, needs: { [leaf]: 1, vial_water: 1 }, pace: 1.7, obstacle: needsDruids, make: byHand(leaf, 'vial_water') }
    ]),
    ground('unicorn horn dust', 'unicorn_horn_dust', 'unicorn_horn'),
    ground('dragon scale dust', 'dragon_scale_dust', 'blue_dragon_scale'),
    {
        name: 'vials of water',
        verbs: ['filling', 'filled'],
        level: 1,
        xp: 0,
        product: 'vial_water',
        needs: { vial_empty: 1 },
        station: WATER,
        pace: 2,
        obstacle: needsDruids,
        *make(bot, task) {
            const { hands, pack } = bot;
            for (let filled = 0; filled < task.runs && task.going(); filled++) {
                const empty = pack.count('vial_empty');
                yield* useStation(bot, task, { item: 'vial_empty' }, () => pack.count('vial_empty') < empty);
                if (!(yield* hands.free()) || pack.count('vial_empty') >= empty) {
                    return;
                }
            }
        }
    }
];

export default [production({ name: 'herblore', tags: ['skilling', 'production', 'calm'], skill: PlayerStat.HERBLORE, members: true, recipes: () => recipes })];
