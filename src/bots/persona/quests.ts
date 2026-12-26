import { varpId } from '#/bots/ids.js';
import { chance, shuffle } from '#/bots/persona/dice.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import Environment from '#/util/Environment.js';

type Levels = Partial<Record<keyof typeof Skill, number>>;

const Skill = {
    attack: PlayerStat.ATTACK,
    defence: PlayerStat.DEFENCE,
    strength: PlayerStat.STRENGTH,
    ranged: PlayerStat.RANGED,
    prayer: PlayerStat.PRAYER,
    magic: PlayerStat.MAGIC,
    cooking: PlayerStat.COOKING,
    woodcutting: PlayerStat.WOODCUTTING,
    fletching: PlayerStat.FLETCHING,
    fishing: PlayerStat.FISHING,
    crafting: PlayerStat.CRAFTING,
    smithing: PlayerStat.SMITHING,
    mining: PlayerStat.MINING,
    herblore: PlayerStat.HERBLORE,
    agility: PlayerStat.AGILITY,
    thieving: PlayerStat.THIEVING
} as const;

export interface Quest {
    id: string;
    name: string;
    /** Progress when it is finished. */
    varps: Record<string, number>;
    points: number;
    /** How many of the people who could do it have done it, from 0 to 1. */
    fame: number;
    members: boolean;
    levels: Levels;
    /** Quests that come first, and the number of quest points needed. */
    after: string[];
    minPoints: number;
}

/** id, name, varps, points, fame, members, levels, after, points needed */
type Row = [string, string, Record<string, number>, number, number, 0 | 1, Levels?, string[]?, number?];

const ROWS: Row[] = [
    ['cook', "Cook's Assistant", { cookquest: 2 }, 1, 1, 0],
    ['sheep', 'Sheep Shearer', { sheep: 22 }, 1, 0.8, 0],
    ['romeo', 'Romeo and Juliet', { rjquest: 100 }, 5, 0.85, 0],
    ['ghost', 'The Restless Ghost', { prieststart: 5 }, 1, 0.75, 0],
    ['doric', "Doric's Quest", { doricquest: 100 }, 1, 0.65, 0, { mining: 10 }],
    ['imp', 'Imp Catcher', { imp: 2 }, 1, 0.4, 0],
    ['witch', "Witch's Potion", { hetty: 3 }, 1, 0.6, 0],
    ['goblins', 'Goblin Diplomacy', { goblinquest: 6 }, 5, 0.6, 0],
    ['mysteries', 'Rune Mysteries', { runemysteries: 6 }, 1, 0.75, 0],
    ['pirate', "Pirate's Treasure", { hunt: 4 }, 2, 0.45, 0],
    ['ernest', 'Ernest the Chicken', { haunted: 3 }, 4, 0.55, 0],
    ['vampire', 'Vampire Slayer', { vampire: 3 }, 3, 0.55, 0, { attack: 12 }],
    ['demon', 'Demon Slayer', { demonstart: 30 }, 3, 0.6, 0, { attack: 12 }],
    ['ali', 'Prince Ali Rescue', { princequest: 110 }, 3, 0.5, 0],
    ['knight', "The Knight's Sword", { squire: 7 }, 1, 0.55, 0, { mining: 10 }],
    ['fortress', "Black Knights' Fortress", { spy: 4 }, 3, 0.55, 0, {}, [], 12],
    ['arrav', 'Shield of Arrav', { blackarmgang: 4 }, 1, 0.5, 0],
    ['dragon', 'Dragon Slayer', { dragonquest: 10 }, 2, 0.75, 0, { attack: 35, defence: 30, prayer: 20 }, [], 32],

    ['ritual', 'Druidic Ritual', { druidquest: 4 }, 4, 0.7, 1],
    ['cat', "Gertrude's Cat", { fluffs: 6 }, 1, 0.55, 1],
    ['monk', "Monk's Friend", { drunkmonkquest: 80 }, 1, 0.35, 1],
    ['plague', 'Plague City', { elenaquest: 29 }, 1, 0.55, 1],
    ['biohazard', 'Biohazard', { biohazard: 16 }, 3, 0.5, 1, {}, ['plague']],
    ['fishing', 'Fishing Contest', { fishingcompo: 5 }, 1, 0.45, 1, { fishing: 10 }],
    ['totem', 'Tribal Totem', { totemquest: 5 }, 1, 0.35, 1, { thieving: 21 }],
    ['house', "Witch's House", { ballquest: 7 }, 4, 0.45, 1],
    ['merlin', "Merlin's Crystal", { arthur: 7 }, 6, 0.45, 1, { attack: 20 }],
    ['grail', 'Holy Grail', { grail: 10 }, 2, 0.35, 1, { attack: 30 }, ['merlin']],
    ['tree', 'Tree Gnome Village', { treequest: 9 }, 2, 0.45, 1, { attack: 20 }],
    ['grandtree', 'The Grand Tree', { grandtree: 160 }, 5, 0.4, 1, { agility: 25 }],
    ['waterfall', 'Waterfall Quest', { waterfall_quest: 10 }, 1, 0.6, 1],
    ['murder', 'Murder Mystery', { murderquest: 2 }, 3, 0.35, 1],
    ['hazeel', 'Hazeel Cult', { hazeelcultquest: 9 }, 1, 0.35, 1],
    ['sheepherder', 'Sheep Herder', { sheepherderquest: 3 }, 4, 0.35, 1],
    ['cannon', 'Dwarf Cannon', { mcannon: 11 }, 1, 0.4, 1],
    ['arena', 'Fight Arena', { arenaquest: 14 }, 2, 0.45, 1, { attack: 30 }],
    ['jungle', 'Jungle Potion', { junglepotion: 12 }, 1, 0.45, 1, { herblore: 3 }, ['ritual']],
    ['shilo', 'Shilo Village', { zombiequeen: 15 }, 2, 0.45, 1, { crafting: 20, agility: 32 }, ['jungle']],
    ['zanaris', 'Lost City', { zanaris: 6 }, 3, 0.7, 1, { crafting: 31, woodcutting: 36 }],
    ['scorpion', 'Scorpion Catcher', { scorpcatcher: 6 }, 1, 0.3, 1, { prayer: 31 }],
    ['slug', 'Sea Slug', { seaslugquest: 12 }, 1, 0.3, 1, { fishing: 30 }],
    ['ikov', 'Temple of Ikov', { ikov: 80 }, 1, 0.3, 1, { thieving: 42, ranged: 40 }],
    ['observatory', 'Observatory Quest', { itgronigen: 7 }, 2, 0.3, 1],
    ['digsite', 'The Digsite', { itexamlevel: 9 }, 2, 0.35, 1, { agility: 10, herblore: 10, thieving: 25 }],
    ['tourist', 'The Tourist Trap', { desertrescue: 30 }, 2, 0.35, 1, { fletching: 10, smithing: 20 }],
    ['watchtower', 'Watchtower', { itwatchtower: 13 }, 4, 0.3, 1, { magic: 15, thieving: 15, agility: 25, herblore: 14, mining: 40 }],
    ['crest', 'Family Crest', { crestquest: 11 }, 1, 0.4, 1, { mining: 40, smithing: 40, magic: 59, crafting: 40 }],
    ['viking', 'The Fremennik Trials', { viking: 10 }, 3, 0.45, 1, { fletching: 25, woodcutting: 40, crafting: 40 }],
    ['plateau', 'Death Plateau', { death_equiproom: 80 }, 1, 0.35, 1],
    ['priest', 'Priest in Peril', { priestperil: 60 }, 1, 0.45, 1],
    ['heroes', "Heroes' Quest", { heroquest: 15 }, 1, 0.75, 1, { cooking: 53, fishing: 53, herblore: 25, mining: 50 }, ['arrav', 'zanaris', 'dragon', 'merlin'], 55],
    // the messenger of the king keeps visiting whoever finished the first and not the second
    ['pass', 'Underground Pass', { upass: 10, regicide_quest: 15 }, 8, 0.15, 1, { ranged: 25, agility: 56, crafting: 10 }, ['biohazard']],
    [
        'legends',
        "Legends' Quest",
        { legendsquest: 75 },
        4,
        0.8,
        1,
        { agility: 56, crafting: 50, herblore: 45, magic: 59, mining: 52, prayer: 42, ranged: 25, smithing: 50, strength: 50, thieving: 50, woodcutting: 50 },
        ['heroes', 'crest', 'shilo', 'waterfall', 'pass'],
        107
    ]
];

export const QUESTS: Quest[] = ROWS.map(([id, name, varps, points, fame, members, levels = {}, after = [], minPoints = 0]) => ({ id, name, varps, points, fame, members: members === 1, levels, after, minPoints }));

/** The Shield of Arrav takes two people, one in each gang. */
const OTHER_GANG = { phoenixgang: 10 };

const byId = new Map(QUESTS.map(quest => [quest.id, quest]));
export const questById = (id: string): Quest => byId.get(id)!;

const reached = (player: Player, varps: Record<string, number>): boolean => Object.entries(varps).every(([varp, value]) => (player.getVar(varpId(varp)) as number) >= value);

export const isDone = (player: Player, quest: Quest): boolean => reached(player, quest.varps) || (quest.id === 'arrav' && reached(player, OTHER_GANG));

export const hasLevelsFor = (player: Player, quest: Quest): boolean => Object.entries(quest.levels).every(([skill, level]) => player.baseLevels[Skill[skill as keyof typeof Skill]] >= level);

export const questPoints = (player: Player): number => QUESTS.reduce((total, quest) => total + (isDone(player, quest) ? quest.points : 0), 0);

/** Levels somebody needs for a quest and everything that leads up to it. */
export function levelsFor(id: string): Map<number, number> {
    const quest = questById(id);
    const needed = new Map<number, number>();
    for (const [skill, level] of Object.entries(quest.levels)) {
        needed.set(Skill[skill as keyof typeof Skill], level);
    }
    for (const earlier of quest.after) {
        for (const [stat, level] of levelsFor(earlier)) {
            needed.set(stat, Math.max(level, needed.get(stat) ?? 1));
        }
    }
    return needed;
}

/** Finishes a quest, as if it had been done long ago. Does not look at what it takes. */
export function complete(player: Player, quest: Quest): void {
    const varps = quest.id === 'arrav' && chance(0.5) ? OTHER_GANG : quest.varps;
    for (const [varp, value] of Object.entries(varps)) {
        player.vars[varpId(varp)] = value;
    }
}

/** Does the quests somebody would have done by now. The most diligent ones have done everything they can. */
export function completeQuests(player: Player, diligence: number, determined: ReadonlySet<string> = new Set()): void {
    const { members } = Environment.node;
    const wanted = new Set<string>();
    const want = (id: string) => {
        wanted.add(id);
        questById(id).after.forEach(want);
    };
    determined.forEach(want);
    for (const quest of QUESTS) {
        if (chance(diligence * (0.4 + quest.fame))) {
            wanted.add(quest.id);
        }
    }

    // a few rounds, because quest points from one open up another
    let points = 0;
    const done = new Set<string>();
    for (let round = 0; round < 6; round++) {
        const target = Math.max(0, ...[...determined].map(id => questById(id).minPoints));
        for (const quest of shuffle(QUESTS)) {
            const short = round >= 2 && points < target;
            if (!done.has(quest.id) && (wanted.has(quest.id) || short) && (members || !quest.members) && points >= quest.minPoints && quest.after.every(id => done.has(id)) && hasLevelsFor(player, quest)) {
                complete(player, quest);
                done.add(quest.id);
                points += quest.points;
            }
        }
    }
}
