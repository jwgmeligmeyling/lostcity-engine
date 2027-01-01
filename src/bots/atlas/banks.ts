import { Place } from '#/bots/body/Eyes.js';

export interface Bank extends Place {
    id: string;
    /** What people call it. */
    name: string;
    members: boolean;
    /** Tiles from which a booth or banker can be reached. */
    tiles: [number, number][];
    /** What to click and with which option. */
    use: { loc?: string; npc?: string[]; option: number };
    /** Not everybody can get in here. */
    closed?: string;
}

const BOOTH = { loc: 'bankbooth', option: 2 };

export const BANKS: Bank[] = [
    {
        id: 'varrock_west',
        name: 'varrock west bank',
        x: 3185,
        z: 3440,
        level: 0,
        members: false,
        tiles: [
            [3185, 3440],
            [3185, 3438],
            [3185, 3442],
            [3185, 3436],
            [3185, 3444],
            [3185, 3446],
            [3186, 3447]
        ],
        use: BOOTH
    },
    {
        id: 'varrock_east',
        name: 'varrock east bank',
        x: 3253,
        z: 3420,
        level: 0,
        members: false,
        tiles: [
            [3253, 3420],
            [3252, 3420],
            [3254, 3420],
            [3256, 3420],
            [3257, 3419]
        ],
        use: BOOTH
    },
    {
        id: 'falador_west',
        name: 'fally west bank',
        x: 2946,
        z: 3368,
        level: 0,
        members: false,
        tiles: [
            [2946, 3368],
            [2945, 3368],
            [2947, 3368],
            [2948, 3368],
            [2949, 3368]
        ],
        use: BOOTH
    },
    {
        id: 'falador_east',
        name: 'fally east bank',
        x: 3013,
        z: 3355,
        level: 0,
        members: false,
        tiles: [
            [3013, 3355],
            [3012, 3355],
            [3014, 3355],
            [3011, 3355],
            [3015, 3355]
        ],
        use: BOOTH
    },
    {
        id: 'edgeville',
        name: 'edge bank',
        x: 3094,
        z: 3491,
        level: 0,
        members: false,
        tiles: [
            [3094, 3491],
            [3094, 3489],
            [3096, 3494],
            [3098, 3494]
        ],
        use: BOOTH
    },
    {
        id: 'draynor',
        name: 'draynor bank',
        x: 3092,
        z: 3243,
        level: 0,
        members: false,
        tiles: [
            [3092, 3243],
            [3092, 3242],
            [3092, 3245]
        ],
        use: BOOTH
    },
    {
        id: 'al_kharid',
        name: 'al kharid bank',
        x: 3269,
        z: 3167,
        level: 0,
        members: false,
        tiles: [
            [3269, 3167],
            [3269, 3166],
            [3269, 3168],
            [3269, 3169],
            [3269, 3164]
        ],
        use: BOOTH
    },
    { id: 'shantay_pass', name: 'shantay pass', x: 3308, z: 3120, level: 0, members: false, tiles: [[3308, 3120]], use: { loc: 'thbankchest', option: 1 } },
    {
        id: 'duel_arena',
        name: 'duel arena',
        x: 3381,
        z: 3268,
        level: 0,
        members: true,
        tiles: [
            [3381, 3268],
            [3383, 3270]
        ],
        use: { npc: ['duel_fadli'], option: 3 }
    },
    {
        id: 'catherby',
        name: 'catherby bank',
        x: 2809,
        z: 3441,
        level: 0,
        members: true,
        tiles: [
            [2809, 3441],
            [2810, 3441],
            [2807, 3441],
            [2811, 3441]
        ],
        use: BOOTH
    },
    {
        id: 'seers',
        name: 'seers bank',
        x: 2724,
        z: 3493,
        level: 0,
        members: true,
        tiles: [
            [2724, 3493],
            [2727, 3493],
            [2722, 3493],
            [2728, 3493],
            [2721, 3493],
            [2729, 3493]
        ],
        use: BOOTH
    },
    {
        id: 'ardougne_north',
        name: 'ardy north bank',
        x: 2618,
        z: 3332,
        level: 0,
        members: true,
        tiles: [
            [2618, 3332],
            [2615, 3332],
            [2619, 3332]
        ],
        use: BOOTH
    },
    {
        id: 'ardougne_south',
        name: 'ardy bank',
        x: 2655,
        z: 3283,
        level: 0,
        members: true,
        tiles: [
            [2655, 3283],
            [2655, 3286]
        ],
        use: BOOTH
    },
    {
        id: 'yanille',
        name: 'yanille bank',
        x: 2613,
        z: 3092,
        level: 0,
        members: true,
        tiles: [
            [2613, 3092],
            [2613, 3094],
            [2613, 3091]
        ],
        use: BOOTH
    },
    {
        id: 'fishing_guild',
        name: 'fishing guild',
        x: 2586,
        z: 3419,
        level: 0,
        members: true,
        tiles: [
            [2586, 3419],
            [2586, 3421],
            [2586, 3418],
            [2586, 3422]
        ],
        use: BOOTH,
        closed: 'fishing'
    },
    {
        id: 'grand_tree',
        name: 'grand tree bank',
        x: 2449,
        z: 3482,
        level: 1,
        members: true,
        tiles: [
            [2449, 3482],
            [2448, 3482],
            [2450, 3482]
        ],
        use: BOOTH
    },
    {
        id: 'grand_tree_west',
        name: 'grand tree bank',
        x: 2442,
        z: 3488,
        level: 1,
        members: true,
        tiles: [
            [2442, 3488],
            [2442, 3489]
        ],
        use: BOOTH
    },
    {
        id: 'gnome_stronghold_south',
        name: 'gnome bank',
        x: 2445,
        z: 3425,
        level: 1,
        members: true,
        tiles: [
            [2445, 3425],
            [2445, 3424],
            [2446, 3424],
            [2446, 3427]
        ],
        use: BOOTH
    },
    {
        id: 'canifis',
        name: 'canifis bank',
        x: 3512,
        z: 3480,
        level: 0,
        members: true,
        tiles: [
            [3512, 3480],
            [3512, 3479],
            [3512, 3481],
            [3512, 3482]
        ],
        use: BOOTH,
        closed: 'quest'
    },
    {
        id: 'shilo',
        name: 'shilo bank',
        x: 2852,
        z: 2955,
        level: 0,
        members: true,
        tiles: [
            [2852, 2955],
            [2851, 2955],
            [2852, 2954],
            [2852, 2956],
            [2850, 2955],
            [2852, 2953],
            [2853, 2954],
            [2853, 2956]
        ],
        use: { npc: ['shilobanker'], option: 3 },
        closed: 'quest'
    },
    {
        id: 'zanaris',
        name: 'zanaris bank',
        x: 3151,
        z: 9578,
        level: 0,
        members: true,
        tiles: [
            [3151, 9578],
            [3150, 9578],
            [3151, 9577],
            [3152, 9578],
            [3149, 9578],
            [3151, 9576],
            [3152, 9577],
            [3152, 9579]
        ],
        use: { npc: ['fairy_banker'], option: 3 },
        closed: 'quest'
    },
    {
        id: 'legends_guild',
        name: 'legends guild',
        x: 2732,
        z: 3378,
        level: 2,
        members: true,
        tiles: [
            [2732, 3378],
            [2732, 3380],
            [2732, 3377],
            [2731, 3381],
            [2732, 3376],
            [2733, 3381],
            [2731, 3376],
            [2733, 3376]
        ],
        use: { npc: ['banker1', 'banker2'], option: 3 },
        closed: 'quest'
    },
    { id: 'castle_wars', name: 'castle wars', x: 2443, z: 3083, level: 0, members: true, tiles: [[2443, 3083]], use: { loc: 'castlewars_bankchest', option: 1 } },
    { id: 'miscellania', name: 'miscellania', x: 2619, z: 3895, level: 0, members: true, tiles: [[2619, 3895]], use: { npc: ['misc_banker'], option: 3 }, closed: 'quest' },
    {
        id: 'mage_arena',
        name: 'mage arena',
        x: 2534,
        z: 4715,
        level: 0,
        members: true,
        tiles: [
            [2534, 4715],
            [2533, 4715],
            [2535, 4715],
            [2533, 4714],
            [2534, 4713],
            [2533, 4713],
            [2535, 4713]
        ],
        use: { npc: ['magearena_banker'], option: 1 },
        closed: 'far'
    }
];
