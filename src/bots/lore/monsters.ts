import Lexicon from '#/bots/lore/lexicon.js';
import { findTarget } from '#/bots/life/targets.js';

/** A kind of monster that people go and fight. */
export interface Quarry {
    /** What players call them, in plural. */
    name: string;
    /** Debug names of all that count. */
    npcs: string[];
    /** What they look like before they notice you, for those that hide. */
    asleep?: string[];
    /** Drops that people pick up no matter what they are worth at the moment. */
    keep?: string[];
    /** What a kill brings in on average, roughly. */
    gold: number;
}

/** The usual suspects, weakest first. */
export const QUARRIES: Quarry[] = [
    { name: 'chickens', npcs: ['chicken'], keep: ['feather'], gold: 50 },
    { name: 'men', npcs: ['man', 'man2', 'man3', 'woman', 'woman2', 'woman3'], gold: 10 },
    { name: 'goblins', npcs: ['goblin', 'goblin_greenarmour', 'goblin_redarmour'], gold: 8 },
    { name: 'cows', npcs: ['cow'], keep: ['cow_hide'], gold: 90 },
    { name: 'giant rats', npcs: ['giantrat', 'giantrat1'], gold: 2 },
    { name: 'monks', npcs: ['monk'], gold: 10 },
    { name: 'barbarians', npcs: ['barbarian', 'barbarian_woman'], gold: 10 },
    { name: 'al kharid warriors', npcs: ['al_kharid_warrior'], gold: 10 },
    { name: 'chaos druids', npcs: ['chaos_druid'], keep: ['lawrune', 'naturerune'], gold: 450 },
    { name: 'rock crabs', npcs: ['horror_rockcrab', 'horror_rockcrab_small'], asleep: ['horror_rockcrab_inactive', 'horror_rockcrab_small_inactive'], gold: 5 },
    { name: 'scorpions', npcs: ['scorpion'], gold: 0 },
    { name: 'dark wizards', npcs: ['young_dark_wizard', 'bearded_dark_wizard'], gold: 50 },
    { name: 'zombies', npcs: ['zombie2', 'zombie_armed'], gold: 25 },
    { name: 'guards', npcs: ['guard1'], gold: 25 },
    { name: 'warrior women', npcs: ['warrior_woman'], gold: 20 },
    { name: 'skeletons', npcs: ['skeleton_armed', 'skeleton_unarmed'], gold: 25 },
    { name: 'pirates', npcs: ['pirate_aggressive'], gold: 20 },
    { name: 'hill giants', npcs: ['giant'], keep: ['big_bones', 'limpwurt_root'], gold: 250 },
    { name: 'taverley druids', npcs: ['druid'], gold: 300 },
    { name: 'black knights', npcs: ['aggressive_black_knight'], gold: 60 },
    { name: 'white knights', npcs: ['white_knight'], gold: 40 },
    { name: 'hobgoblins', npcs: ['hobgoblin_unarmed', 'hobgoblin_armed'], keep: ['limpwurt_root'], gold: 80 },
    { name: 'moss giants', npcs: ['mossgiant'], keep: ['big_bones'], gold: 300 },
    { name: 'baby blue dragons', npcs: ['babybluedragon'], keep: ['babydragon_bones'], gold: 200 },
    { name: 'ogres', npcs: ['ogre', 'ogre2', 'lathastrainingogre'], keep: ['big_bones'], gold: 200 },
    { name: 'ice giants', npcs: ['icegiant'], keep: ['big_bones'], gold: 300 },
    { name: 'ice warriors', npcs: ['icewarrior'], gold: 120 },
    { name: 'green dragons', npcs: ['green_dragon'], keep: ['dragon_bones', 'dragonhide_green'], gold: 3300 },
    { name: 'lesser demons', npcs: ['lesser_demon'], gold: 250 },
    { name: 'fire giants', npcs: ['firegiant'], keep: ['big_bones'], gold: 450 },
    { name: 'greater demons', npcs: ['greater_demon'], gold: 350 },
    { name: 'blue dragons', npcs: ['blue_dragon'], keep: ['dragon_bones', 'dragonhide_blue'], gold: 3800 },
    { name: 'hellhounds', npcs: ['hellhound'], gold: 50 },
    { name: 'red dragons', npcs: ['red_dragon'], keep: ['dragon_bones', 'dragonhide_red'], gold: 4200 },
    { name: 'black demons', npcs: ['black_demon'], gold: 500 },
    { name: 'black dragons', npcs: ['black_dragon'], keep: ['dragon_bones', 'dragonhide_black'], gold: 5000 }
];

export const KING_BLACK_DRAGON: Quarry = { name: 'king black dragon', npcs: ['king_dragon'], keep: ['dragon_bones', 'dragonhide_black'], gold: 10000 };

/** Words for things that are not killed for their name: "giants" on its own means the ones on the hill. */
const SHORT: Record<string, string> = {
    hills: 'hill giants',
    giants: 'hill giants',
    giant: 'hill giants',
    mossies: 'moss giants',
    lessers: 'lesser demons',
    greaters: 'greater demons',
    crabs: 'rock crabs',
    drags: 'green dragons',
    kbd: 'king black dragon'
};

/**
 * Finds out what somebody wants to fight, also when it is not one of the usual suspects. Has to be `strict` when it is
 * not certain that this is about monsters at all, because "money" is not a way to spell monkey.
 */
export function findQuarry(wanted: string, strict: boolean = false): Quarry | null {
    const text = wanted.toLowerCase().trim();
    const known = [...QUARRIES, KING_BLACK_DRAGON];
    const usual = known.find(quarry => quarry.name === (SHORT[text] ?? text)) ?? findTarget(known, quarry => quarry.name, text);
    if (usual) {
        return usual;
    }
    const other = Lexicon.findMonster(text, strict);
    if (!other) {
        return null;
    }
    // "level 22 skeleton" and the like come in all sorts, and some of the names have nicknames
    return known.find(quarry => quarry.npcs.some(name => other.value.includes(name))) ?? { name: `${other.words.replace(/s$/, '')}s`, npcs: other.value, gold: 20 };
}
