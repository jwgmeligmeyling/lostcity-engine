import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { Place } from '#/bots/body/Eyes.js';
import { varpId } from '#/bots/ids.js';
import DoorMap, { DIRS } from '#/bots/nav/DoorMap.js';
import { RELATIVE_STAIRS, STAIRS } from '#/bots/nav/stairs.js';
import { Flow, until } from '#/bots/nervous/Flow.js';
import CategoryType from '#/cache/config/CategoryType.js';
import LocType from '#/cache/config/LocType.js';
import ObjType from '#/cache/config/ObjType.js';
import Loc from '#/engine/entity/Loc.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import { isMapBlocked, isZoneAllocated, reachedLoc } from '#/engine/GameMap.js';
import { LocShape } from '#/engine/routefinder/index.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';

/** A connection between two places that is not a matter of walking: a ladder, a staircase, a boat, a toll gate. */
export interface Link {
    name: string;
    /** South-west tile of the thing to click, or the place where the npc hangs out. */
    from: Place;
    width?: number;
    length?: number;
    /** Where to stand. Ladders put you on the same tile one floor up, so there it is a single tile. */
    stands?: Place[];
    to: Place;
    /** Debug name of the scenery to click. Closed trapdoors list what they turn into as well. */
    loc?: string[];
    npc?: string[];
    /** Option number. */
    option: number;
    /** Answers to give if a dialogue comes up, as (parts of) the options shown. */
    answers?: string[];
    /** How long it takes, in tiles walked. */
    cost: number;
    /** Only opens, you have to walk through yourself. */
    door?: boolean;
    /** Not everybody can use this. */
    when?: (bot: Bot) => boolean;
    /** What to have on you to get through, by debug name. Null for those who never will. Lets us pack before we leave. */
    needs?: (bot: Bot) => Record<string, number> | null;
    /** Item to use on it instead of picking an option, or null when the option will do. */
    item?: string | ((bot: Bot) => string | null);
    /** Something to take care of before it works: paying the doorman. */
    first?: (bot: Bot) => Flow<void>;
    /** Ticks to wait for it to work, when that is longer than usual. */
    patience?: number;
}

const place = (x: number, z: number, level: number = 0): Place => ({ x, z, level });

type Shift = { option: number; dz?: number; dl?: number; surfaceOnly?: boolean; when?: Link['when'] };

/** Ladders that take you to the tile above, below or 6400 to the north of where you stand. */
const LADDERS: Record<string, Shift[]> = {
    ladder: [{ option: 1, dl: 1 }],
    ladder_directional: [{ option: 1, dl: 1 }],
    ship_ladder: [{ option: 1, dl: 1 }],
    laddertop: [{ option: 1, dl: -1 }],
    laddertop_directional: [{ option: 1, dl: -1 }],
    laddertop_norim: [{ option: 1, dl: -1 }],
    ship_laddertop: [{ option: 1, dl: -1 }],
    laddermiddle: [
        { option: 2, dl: 1 },
        { option: 3, dl: -1 }
    ],
    grandtree_laddermiddle: [
        { option: 2, dl: 1 },
        { option: 3, dl: -1 }
    ],
    ladder_cellar: [{ option: 1, dz: 6400 }],
    ladder_cellar_inside_down: [{ option: 1, dz: 6400 }],
    ladder_from_cellar: [{ option: 1, dz: -6400 }],
    ladder_from_cellar_directional: [{ option: 1, dz: -6400 }],
    trapdoor: [{ option: 1, dz: 6400, surfaceOnly: true }],
    trapdoor_open: [{ option: 1, dz: 6400, surfaceOnly: true }],
    manholeclosed: [{ option: 1, dz: 6400, surfaceOnly: true }],
    miningguildladder: [{ option: 1, dz: 6400, when: bot => bot.player.levels[PlayerStat.MINING] >= 60 }],
    volcano_entrance: [{ option: 1, dz: 6400 }]
};

/** What a closed hatch looks like once somebody has opened it. */
const OPENED: Record<string, string> = { trapdoor: 'trapdoor_open', manholeclosed: 'manholeopen' };

/** Ladders with a mind of their own. */
const EXCEPTIONS = new Set([
    '3104,3162,0', // wizards' tower
    '2570,3441,0' // to the remains of the dwarf
]);

/** Doors that only open for some, but then let you pass both ways. */
const GUARDED: Record<string, Pick<Link, 'when' | 'answers' | 'cost' | 'needs'>> = {
    border_gate_toll_left: { answers: ['Yes, ok'], cost: 40, when: bot => bot.pack.count('coins') >= 10, needs: () => ({ coins: 10 }) },
    border_gate_toll_right: { answers: ['Yes, ok'], cost: 40, when: bot => bot.pack.count('coins') >= 10, needs: () => ({ coins: 10 }) },
    chefdoor: { cost: 10, when: bot => bot.player.levels[PlayerStat.COOKING] >= 32 && bot.pack.wears('chefs_hat') },
    crafting_guild_door: { cost: 10, when: bot => bot.player.levels[PlayerStat.CRAFTING] >= 40 && bot.pack.wears('brown_apron') },
    loc_2025: { cost: 10, when: bot => bot.player.levels[PlayerStat.FISHING] >= 68 },
    miningguilddoor: { cost: 10, when: bot => bot.player.levels[PlayerStat.MINING] >= 60 },
    ranging_guild_door: { cost: 10, when: bot => bot.player.levels[PlayerStat.RANGED] >= 40 },
    magicguild_door_l: { cost: 10, when: bot => bot.player.levels[PlayerStat.MAGIC] >= 66 },
    magicguild_door_r: { cost: 10, when: bot => bot.player.levels[PlayerStat.MAGIC] >= 66 },
    // the guards only let you in with a barcrawl card full of signatures
    barbariangatel: { cost: 10, when: bot => bot.player.getVar(varpId('barcrawl')) === 2 },
    barbariangater: { cost: 10, when: bot => bot.player.getVar(varpId('barcrawl')) === 2 }
};

/** Whether we hold a weapon that cuts through a spider web. */
const hasBlade = (bot: Bot): boolean => {
    const weapon = bot.pack.wornAt(3);
    return ['weapon_slash', 'weapon_axe', 'weapon_2h_sword', 'weapon_claws', 'weapon_polearm', 'weapon_scythe'].includes((weapon && CategoryType.get(weapon.category)?.debugname) ?? '');
};

const NOTHING: Record<string, number> = {};
const canSlash = (bot: Bot): boolean => hasBlade(bot) || bot.pack.has('knife');

const AXES = ['rune_axe', 'adamant_axe', 'mithril_axe', 'black_axe', 'steel_axe', 'iron_axe', 'bronze_axe'];

/** Vines that you have to hack your way through every time. The side you come in from is the difficult one. */
function vines(name: string, level: number, x: number, z: number, outside: Place, inside: Place): Link[] {
    const axe = (bot: Bot) => AXES.find(candidate => bot.pack.owned(candidate) > 0);
    const skilled = (bot: Bot) => bot.player.levels[PlayerStat.WOODCUTTING] >= level;
    return [
        {
            name,
            loc: [name],
            option: 1,
            from: place(x, z),
            stands: [outside],
            to: inside,
            cost: 20,
            patience: 20,
            when: bot => skilled(bot) && AXES.some(candidate => bot.pack.has(candidate) || bot.pack.wears(candidate)),
            needs: bot => (skilled(bot) && axe(bot) ? { [axe(bot)!]: 1 } : null)
        },
        { name: `${name}, back`, loc: [name], option: 1, from: place(x, z), stands: [inside], to: outside, cost: 20, patience: 20 }
    ];
}

/** A pipe, log or row of stones that takes a certain agility level in both directions. */
function obstacle(level: number, there: [loc: string, at: Place, stand: Place], back: [loc: string, at: Place, stand: Place]): Link[] {
    const nimble = (bot: Bot) => bot.player.levels[PlayerStat.AGILITY] >= level;
    return [
        { name: there[0], loc: [there[0]], option: 1, from: there[1], stands: [there[2]], to: back[2], cost: 15, patience: 20, when: nimble },
        { name: back[0], loc: [back[0]], option: 1, from: back[1], stands: [back[2]], to: there[2], cost: 15, patience: 20, when: nimble }
    ];
}

/** Whether the man in front of Brimhaven Dungeon will let us through. */
const hasPaid = (bot: Bot): boolean => bot.player.getVar(varpId('karam_dungeon_varbit')) === 1;

/** Under Brimhaven, brand new. The man at the door wants to see money every time. */
const BRIMHAVEN_DUNGEON: Link[] = [
    {
        name: 'brimhaven dungeon',
        loc: ['dungeon_tree_closed'],
        option: 1,
        from: place(2743, 3153),
        to: place(2713, 9564),
        cost: 30,
        when: bot => bot.pack.coins >= 875 || hasPaid(bot),
        needs: () => ({ coins: 875 }),
        *first(bot) {
            const doorman = bot.eyes.npc('tribesman_doorman');
            if (!hasPaid(bot) && doorman && bot.hands.useNpc(doorman, 3)) {
                yield* until(() => bot.hands.canContinue, 10);
                yield* talk(bot);
            }
        }
    },
    { name: 'out of brimhaven dungeon', loc: ['karam_dungeon_exit'], option: 1, from: place(2714, 9564), to: place(2745, 3152), cost: 8 },
    ...vines('karam_dungeon_vineblocking1', 10, 2690, 9564, place(2691, 9564), place(2689, 9564)),
    ...vines('karam_dungeon_vineblocking2', 27, 2683, 9569, place(2683, 9568), place(2683, 9570)),
    ...vines('karam_dungeon_vineblocking3', 22, 2673, 9499, place(2672, 9499), place(2674, 9499)),
    ...vines('karam_dungeon_vineblocking4', 34, 2675, 9479, place(2674, 9479), place(2676, 9479)),
    ...vines('karam_dungeon_vineblocking5', 34, 2694, 9482, place(2693, 9482), place(2695, 9482)),
    ...obstacle(12, ['karam_dungeon_stone1', place(2649, 9561), place(2649, 9562)], ['karam_dungeon_stone2', place(2647, 9558), place(2647, 9557)]),
    ...obstacle(30, ['karam_dungeon_bamboo_logbalance1', place(2683, 9506), place(2682, 9506)], ['karam_dungeon_bamboo_logbalance3', place(2686, 9506), place(2687, 9506)]),
    ...obstacle(22, ['karam_dungeon_pipe2', place(2655, 9567), place(2655, 9566)], ['karam_dungeon_pipe2', place(2655, 9571), place(2655, 9573)]),
    ...obstacle(34, ['karam_dungeon_pipe', place(2698, 9493), place(2698, 9492)], ['karam_dungeon_pipe', place(2698, 9498), place(2698, 9500)]),
    { name: 'dungeon stairs up', loc: ['karam_dungeon_cavestairs'], option: 1, from: place(2648, 9592), to: place(2643, 9595, 2), cost: 8 },
    { name: 'dungeon stairs down', loc: ['karam_dungeon_cavestairs_lev2_down'], option: 1, from: place(2644, 9593, 2), to: place(2649, 9591), cost: 8 },
    { name: 'other dungeon stairs up', loc: ['karam_dungeon_cavestairs2'], option: 1, from: place(2635, 9514), to: place(2636, 9510, 2), cost: 8 },
    { name: 'other dungeon stairs down', loc: ['karam_dungeon_cavestairs_lev2_down2'], option: 1, from: place(2635, 9511, 2), to: place(2636, 9517), cost: 8 }
];

/** The ruins where a talisman lets you into the temple of its element, and the portal to get out. */
function temple(element: string, ruins: Place, inside: Place, portal: Place, outside: Place): Link[] {
    const talisman = `${element}_talisman`;
    return [
        { name: `${element} ruins`, loc: [`${element}temple_ruined`], item: talisman, option: 1, from: ruins, to: inside, cost: 8, patience: 8, when: bot => bot.pack.has(talisman), needs: () => ({ [talisman]: 1 }) },
        { name: `out of the ${element} temple`, loc: [`${element}temple_exit_portal`], option: 1, from: portal, to: outside, cost: 8 }
    ];
}

/** What the monks of Entrana look for when they search you. */
const FORBIDDEN = /^(?:armour_(?:hands|helmet|body|legs|shield|cape|godcape)|weapon_\w+|cannon_parts)$/;

export const isForbiddenOnEntrana = (type: ObjType): boolean => FORBIDDEN.test(CategoryType.get(type.category)?.debugname ?? '');

const isPeaceful = (bot: Bot): boolean => ![...bot.pack.worn.items, ...bot.pack.inventory.items].some(item => item && isForbiddenOnEntrana(ObjType.get(item.id)));

/** Nobody sails to an island without the money to get back. */
const RETURN_FARE = 60;

/** One of a kind. Every row goes one way. */
const SPECIAL: Link[] = [
    { name: 'wizards tower basement', loc: ['wizards_tower_laddertop'], option: 1, from: place(3104, 3162), to: place(3104, 9576), cost: 8 },
    { name: 'wizards tower ladder', loc: ['wizards_tower_ladder'], option: 1, from: place(3103, 9576), to: place(3105, 3162), cost: 8 },
    { name: 'volcano rope', loc: ['climbing_rope2'], option: 1, from: place(2856, 9569), to: place(2856, 3166), cost: 8 },

    // gate of the gnome stronghold, which walks you through by itself
    { name: 'into the gnome stronghold', loc: ['gnome_areagate'], option: 1, from: place(2459, 3383), stands: [place(2461, 3382)], to: place(2461, 3385), cost: 12 },
    { name: 'out of the gnome stronghold', loc: ['gnome_areagate'], option: 1, from: place(2459, 3383), stands: [place(2461, 3385)], to: place(2461, 3382), cost: 12 },

    // ways into the agility courses that are an obstacle by themselves
    { name: 'barbarian outpost pipe', loc: ['barbarian_obstacle_pipe'], option: 1, from: place(2552, 3559), stands: [place(2552, 3561)], to: place(2552, 3558), cost: 15, patience: 12, when: bot => bot.player.levels[PlayerStat.AGILITY] >= 35 },
    { name: 'barbarian outpost pipe', loc: ['barbarian_obstacle_pipe'], option: 1, from: place(2552, 3559), stands: [place(2552, 3558)], to: place(2552, 3561), cost: 15, patience: 12 },
    { name: 'wilderness course ridge', loc: ['loc_2309'], option: 1, from: place(2998, 3917), stands: [place(2998, 3916)], to: place(2998, 3931), cost: 40, patience: 24, when: bot => bot.player.levels[PlayerStat.AGILITY] >= 52 },
    { name: 'wilderness course ridge', loc: ['loc_2307'], option: 1, from: place(2998, 3931), stands: [place(2998, 3931)], to: place(2998, 3916), cost: 40, patience: 24 },

    // and the parts of them that you can only leave by finishing what you started
    { name: 'gnome course branch', loc: ['gnome_tree_branch_1'], option: 1, from: place(2473, 3422, 1), stands: [place(2473, 3423, 1)], to: place(2473, 3420, 2), cost: 20, patience: 10 },
    { name: 'gnome course rope', loc: ['balancing_rope'], option: 1, from: place(2478, 3420, 2), stands: [place(2477, 3420, 2)], to: place(2483, 3420, 2), cost: 20, patience: 14 },
    { name: 'gnome course tree', loc: ['climbing_tree'], option: 1, from: place(2486, 3419, 2), stands: [place(2485, 3419, 2)], to: place(2487, 3420), cost: 20, patience: 10 },
    { name: 'barbarian outpost ledge', loc: ['balancing_ledge1'], option: 1, from: place(2535, 3547, 1), stands: [place(2536, 3547, 1)], to: place(2532, 3547, 1), cost: 30, patience: 14 },
    { name: 'barbarian outpost wall', loc: ['castlecrumbly1'], option: 1, from: place(2539, 3553), stands: [place(2538, 3553)], to: place(2540, 3553), cost: 20, patience: 10 },
    { name: 'barbarian outpost wall', loc: ['castlecrumbly1'], option: 1, from: place(2542, 3553), stands: [place(2541, 3553)], to: place(2543, 3553), cost: 20, patience: 10 },
    { name: 'wilderness course rocks', loc: ['wilderness_rocks'], option: 1, from: place(2994, 3936), stands: [place(2994, 3937)], to: place(2994, 3933), cost: 30, patience: 14 },

    // houses in Ardougne that are locked. It takes a beginner a couple of tries
    { name: 'lock of the northern house in ardougne', loc: ['loc_2550'], option: 2, from: place(2674, 3305), stands: [place(2674, 3305)], to: place(2674, 3306), cost: 25, patience: 6, when: () => Environment.node.members },
    { name: 'door of the northern house in ardougne', loc: ['loc_2550'], option: 1, from: place(2674, 3305), stands: [place(2674, 3306)], to: place(2674, 3305), cost: 2, patience: 6 },
    {
        name: 'lock of the southern house in ardougne',
        loc: ['loc_2551'],
        option: 2,
        from: place(2674, 3304),
        stands: [place(2674, 3304)],
        to: place(2674, 3303),
        cost: 25,
        patience: 6,
        when: bot => Environment.node.members && bot.player.levels[PlayerStat.THIEVING] >= 16
    },
    { name: 'door of the southern house in ardougne', loc: ['loc_2551'], option: 1, from: place(2674, 3304), stands: [place(2674, 3303)], to: place(2674, 3304), cost: 2, patience: 6 },

    // boats leave you on deck, from where you still have to cross the gangplank
    {
        name: 'boat to karamja',
        npc: ['captain_tobias', 'seaman_lorris', 'seaman_thresnor'],
        option: 1,
        from: place(3027, 3218),
        to: place(2956, 3143, 1),
        answers: ['Yes please'],
        cost: 80,
        when: bot => bot.pack.count('coins') >= RETURN_FARE,
        needs: () => ({ coins: 30 })
    },
    { name: 'karamja gangplank', loc: ['sarimshipplank_off'], option: 1, from: place(2956, 3144, 1), to: place(2956, 3146), cost: 4 },
    {
        name: 'boat to port sarim',
        npc: ['customs_officer'],
        option: 1,
        from: place(2954, 3147),
        to: place(3032, 3217, 1),
        answers: ['journey on this ship', 'nothing to hide', 'Ok.'],
        cost: 100,
        when: bot => bot.pack.count('coins') >= 30 && !bot.pack.has('karamja_rum'),
        needs: () => ({ coins: 30 })
    },
    { name: 'port sarim gangplank', loc: ['karamjashipplank_off'], option: 1, from: place(3031, 3217, 1), to: place(3029, 3217), cost: 4 },
    {
        name: 'boat to brimhaven',
        npc: ['captain_barnaby'],
        option: 1,
        from: place(2679, 3274),
        to: place(2775, 3234, 1),
        answers: ['Yes please'],
        cost: 80,
        when: bot => bot.pack.count('coins') >= RETURN_FARE,
        needs: () => ({ coins: 30 })
    },
    { name: 'brimhaven gangplank', loc: ['ardougneshipplank_off'], option: 1, from: place(2774, 3234, 1), to: place(2772, 3234), cost: 4 },
    {
        name: 'boat to ardougne',
        npc: ['customs_officer'],
        option: 1,
        from: place(2772, 3228),
        to: place(2683, 3268, 1),
        answers: ['journey on this ship', 'nothing to hide', 'Ok.'],
        cost: 100,
        when: bot => bot.pack.count('coins') >= 30 && !bot.pack.has('karamja_rum'),
        needs: () => ({ coins: 30 })
    },
    { name: 'ardougne gangplank', loc: ['brimhavenshipplank_off'], option: 1, from: place(2683, 3269, 1), to: place(2683, 3271), cost: 4 },

    { name: 'boat to entrana', npc: ['shipmonk'], option: 1, from: place(3047, 3235), to: place(2834, 3331, 1), answers: ['okay'], cost: 80, when: isPeaceful },
    { name: 'entrana gangplank', loc: ['ship_from_entrana_off'], option: 1, from: place(2834, 3333, 1), to: place(2834, 3335), cost: 4 },
    { name: 'boat from entrana', npc: ['shipmonk2'], option: 1, from: place(2834, 3336), to: place(3048, 3231, 1), answers: ['ready to go'], cost: 80 },
    { name: 'gangplank of the entrana boat', loc: ['ship_to_entrana_off'], option: 1, from: place(3048, 3232, 1), to: place(3048, 3234), cost: 4 },

    // where runes are made
    ...temple('air', place(2984, 3291), place(2841, 4830), place(2841, 4828), place(2983, 3288)),
    ...temple('mind', place(2981, 3513), place(2793, 4829), place(2793, 4827), place(2980, 3511)),
    ...temple('water', place(3184, 3164), place(2725, 4832), place(2727, 4832), place(3182, 3162)),
    ...temple('earth', place(3305, 3473), place(2657, 4830), place(2655, 4829), place(3303, 3477)),
    ...temple('fire', place(3312, 3254), place(2576, 4848), place(2574, 4850), place(3310, 3252)),
    ...temple('body', place(3052, 3444), place(2523, 4838), place(2523, 4825), place(3050, 3442)),
    ...temple('nature', place(2868, 3018), place(2400, 4835), place(2400, 4834), place(2865, 3022)),
    ...temple('law', place(2857, 3380), place(2464, 4819), place(2464, 4817), place(2858, 3378)),

    // to the king black dragon
    { name: 'ladder in the lava maze', loc: ['wildymirrorladdertop1'], option: 1, from: place(3017, 3849), to: place(3069, 10255), cost: 8 },
    { name: 'ladder to the lava maze', loc: ['loc_1766'], option: 1, from: place(3069, 10256), to: place(3016, 3849), cost: 8 },
    { name: 'lever to the king black dragon', loc: ['dragonkinginlever'], option: 1, from: place(3067, 10253), to: place(2717, 9802), cost: 8, patience: 10 },
    { name: 'lever out of the lair', loc: ['dragonkingoutlever'], option: 1, from: place(2717, 9801), to: place(3067, 10254), cost: 8, patience: 10 },

    // the deep end of Taverley Dungeon
    {
        name: 'dusty key door',
        loc: ['deepdungeondoor'],
        item: 'dusty_key',
        option: 1,
        from: place(2924, 9803),
        stands: [place(2924, 9803)],
        to: place(2923, 9803),
        cost: 10,
        when: bot => bot.pack.has('dusty_key'),
        needs: () => ({ dusty_key: 1 })
    },
    { name: 'dusty key door from inside', loc: ['deepdungeondoor'], option: 1, from: place(2924, 9803), stands: [place(2923, 9803)], to: place(2924, 9803), cost: 10 },

    // island of the moss giants
    { name: 'rope swing to moss giant island', loc: ['tree_ropeswing1'], option: 1, from: place(2705, 3209), stands: [place(2709, 3209)], to: place(2704, 3209), cost: 10, patience: 10, when: bot => bot.player.levels[PlayerStat.AGILITY] >= 10 },
    { name: 'rope swing from moss giant island', loc: ['tree_ropeswing2'], option: 1, from: place(2703, 3205), stands: [place(2705, 3205)], to: place(2709, 3205), cost: 10, patience: 10 },

    // out of the rune essence mine, back to the wizard who sent you there
    { name: 'essence mine portal', loc: ['blankrunestone_exit_portal'], option: 1, from: place(2885, 4850), to: place(3253, 3401), cost: 10, patience: 10 },
    { name: 'essence mine portal', loc: ['blankrunestone_exit_portal'], option: 1, from: place(2889, 4813), to: place(3253, 3401), cost: 10, patience: 10 },
    { name: 'essence mine portal', loc: ['blankrunestone_exit_portal'], option: 1, from: place(2932, 4854), to: place(3253, 3401), cost: 10, patience: 10 },
    { name: 'essence mine portal', loc: ['blankrunestone_exit_portal'], option: 1, from: place(2933, 4815), to: place(3253, 3401), cost: 10, patience: 10 },

    ...BRIMHAVEN_DUNGEON
];

/** Collects all the links from the loaded world. */
export function buildLinks(): Link[] {
    const links: Link[] = [];

    for (const link of SPECIAL) {
        const { x, z, level } = link.from;
        if (!isZoneAllocated(level, x, z) || !isZoneAllocated(link.to.level, link.to.x, link.to.z)) {
            continue;
        }
        if (!link.loc) {
            links.push(link);
            continue;
        }
        const type = LocType.getByName(link.loc[0]);
        const loc = type && World.getLoc(x, z, level, type.id);
        if (type && loc) {
            const [width, length] = footprint(loc, type);
            links.push({ ...link, width, length, stands: link.stands ?? sides(loc, type) });
        }
    }

    for (const zone of World.gameMap.getAllZones()) {
        for (const loc of zone.getAllLocsSafe()) {
            const type = LocType.get(loc.type);
            const name = type.debugname ?? '';
            const at = { x: loc.x, z: loc.z, level: loc.level };
            const [width, length] = footprint(loc, type);

            const ladder = LADDERS[name];
            if (ladder && !EXCEPTIONS.has(`${loc.x},${loc.z},${loc.level}`)) {
                for (const { option, dz = 0, dl = 0, surfaceOnly, when } of ladder) {
                    if (surfaceOnly && loc.level > 0) {
                        // hatches in roofs lead nowhere
                        continue;
                    }
                    for (const stand of sides(loc, type)) {
                        const to = { x: stand.x, z: stand.z + dz, level: loc.level + dl };
                        if (to.level < 0 || to.level > 3 || !isZoneAllocated(to.level, to.x, to.z) || isMapBlocked(to.x, to.z, to.level)) {
                            continue;
                        }
                        links.push({ name, loc: OPENED[name] ? [name, OPENED[name]] : [name], option, from: at, width, length, stands: [stand], to, cost: 6, when });
                    }
                }
            }

            if (name === 'bigweb_slashable') {
                // the web hangs over a single tile
                const stands = sides(loc, type);
                for (const stand of stands) {
                    for (const to of stands) {
                        if (stand !== to) {
                            links.push({
                                name: 'spider web',
                                loc: [name],
                                option: 1,
                                from: at,
                                stands: [stand],
                                to,
                                cost: 15,
                                door: true,
                                when: canSlash,
                                needs: bot => (hasBlade(bot) ? NOTHING : { knife: 1 }),
                                item: bot => (hasBlade(bot) ? null : 'knife')
                            });
                        }
                    }
                }
            }

            const guard = GUARDED[name];
            if (guard && Environment.node.members !== false && loc.shape === LocShape.WALL_STRAIGHT) {
                const [dx, dz] = DIRS[loc.angle];
                const other = { x: loc.x + dx, z: loc.z + dz, level: loc.level };
                links.push({ name, loc: [name], option: 1, from: at, stands: [at], to: other, ...guard });
                links.push({ name, loc: [name], option: 1, from: at, stands: [other], to: at, ...guard });
            }
        }
    }

    for (const [name, x, z, level, option, toX, toZ, toLevel] of STAIRS) {
        const type = LocType.getByName(name);
        const loc = type && World.getLoc(x, z, level, type.id);
        if (type && loc && isZoneAllocated(toLevel, toX, toZ)) {
            const [width, length] = footprint(loc, type);
            links.push({ name, loc: [name], option, from: { x, z, level }, width, length, stands: sides(loc, type), to: { x: toX, z: toZ, level: toLevel }, cost: 6 });
        }
    }

    for (const [name, x, z, level, option, dx, dz, dl] of RELATIVE_STAIRS) {
        const type = LocType.getByName(name);
        const loc = type && World.getLoc(x, z, level, type.id);
        if (type && loc) {
            const [width, length] = footprint(loc, type);
            for (const stand of sides(loc, type)) {
                const to = { x: stand.x + dx, z: stand.z + dz, level: level + dl };
                if (isZoneAllocated(to.level, to.x, to.z) && !isMapBlocked(to.x, to.z, to.level)) {
                    links.push({ name, loc: [name], option, from: { x, z, level }, width, length, stands: [stand], to, cost: 6 });
                }
            }
        }
    }

    for (const { x, z, level, type } of DoorMap.diagonal) {
        const around = DIRS.map(([dx, dz]) => ({ x: x + dx, z: z + dz, level })).filter(side => isZoneAllocated(level, side.x, side.z) && !isMapBlocked(side.x, side.z, level));
        for (const stand of around) {
            for (const to of around) {
                if (stand !== to) {
                    links.push({ name: 'diagonal door', loc: [LocType.get(type).debugname!], option: 1, from: { x, z, level }, stands: [stand], to, cost: 6, door: true });
                }
            }
        }
    }

    return links;
}

function footprint(loc: Loc, type: LocType): [number, number] {
    return (loc.angle & 1) === 1 ? [type.length, type.width] : [type.width, type.length];
}

/** The tiles from which a piece of scenery can be used. */
function sides(loc: Loc, type: LocType): Place[] {
    const { x, z, level } = loc;
    const [width, length] = footprint(loc, type);
    const places: Place[] = [];
    for (let sx = x - 1; sx <= x + width; sx++) {
        for (let sz = z - 1; sz <= z + length; sz++) {
            if (isZoneAllocated(level, sx, sz) && !isMapBlocked(sx, sz, level) && reachedLoc(level, sx, sz, x, z, type.width, type.length, 1, loc.angle, loc.shape, type.forceapproach)) {
                places.push({ x: sx, z: sz, level });
            }
        }
    }
    return places;
}
