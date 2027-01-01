import { bell, between, chance, shuffle, within } from '#/bots/persona/dice.js';
import { Archetype, Persona } from '#/bots/persona/Persona.js';
import { completeQuests, levelsFor } from '#/bots/persona/quests.js';
import { varpId } from '#/bots/ids.js';
import Player, { getExpByLevel, getLevelByExp } from '#/engine/entity/Player.js';
import { PlayerStat, PlayerStatEnabled, PlayerStatFree } from '#/engine/entity/PlayerStat.js';
import Environment from '#/util/Environment.js';

type Range = [lowest: number, highest: number];

/** What the levels of one kind of player look like. */
interface Build {
    /** How far they got with fighting. The rest is a fraction of this. */
    prowess: Range;
    attack: Range;
    strength: Range;
    defence: Range;
    ranged: Range;
    magic: Range;
    prayer: Range;
    /** Skills they only picked up along the way, and the chance that they never touched one. */
    skills: Range;
    untouched: number;
    /** Skills they are mad about. */
    passion: Range;
    /** How much of the quests they do. */
    diligence: Range;
}

const BUILDS: Record<Archetype, Build[]> = {
    newbie: [
        { prowess: [1, 12], attack: [0.7, 1.2], strength: [0.7, 1.2], defence: [0.5, 1.1], ranged: [0, 0.6], magic: [0, 0.8], prayer: [0, 0.6], skills: [1, 9], untouched: 0.6, passion: [2, 18], diligence: [0, 0.1] },
        { prowess: [9, 24], attack: [0.8, 1.15], strength: [0.8, 1.15], defence: [0.7, 1.1], ranged: [0.1, 0.7], magic: [0.1, 0.9], prayer: [0.2, 0.8], skills: [2, 18], untouched: 0.4, passion: [12, 30], diligence: [0.05, 0.25] }
    ],
    casual: [{ prowess: [13, 62], attack: [0.85, 1.1], strength: [0.85, 1.15], defence: [0.7, 1.1], ranged: [0.2, 0.9], magic: [0.4, 1], prayer: [0.5, 0.9], skills: [5, 40], untouched: 0.12, passion: [32, 58], diligence: [0.15, 0.55] }],
    skiller: [
        { prowess: [8, 38], attack: [0.7, 1.1], strength: [0.7, 1.1], defence: [0.6, 1.1], ranged: [0.1, 0.8], magic: [0.5, 1.3], prayer: [0.3, 0.9], skills: [15, 52], untouched: 0.08, passion: [58, 84], diligence: [0.15, 0.6] },
        // some never hit anything in their life
        { prowess: [1, 5], attack: [0, 1], strength: [0, 1], defence: [0, 1], ranged: [0, 1], magic: [0, 5], prayer: [0, 1], skills: [10, 48], untouched: 0.15, passion: [55, 82], diligence: [0, 0.2] }
    ],
    fighter: [{ prowess: [34, 84], attack: [0.9, 1.1], strength: [0.9, 1.15], defence: [0.8, 1.05], ranged: [0.2, 0.8], magic: [0.3, 0.85], prayer: [0.5, 0.8], skills: [5, 42], untouched: 0.1, passion: [35, 60], diligence: [0.2, 0.65] }],
    ranger: [
        { prowess: [35, 86], attack: [0.3, 0.75], strength: [0.3, 0.75], defence: [0.5, 0.95], ranged: [1, 1], magic: [0.4, 0.9], prayer: [0.4, 0.75], skills: [5, 42], untouched: 0.1, passion: [40, 66], diligence: [0.4, 0.75] },
        { prowess: [40, 70], attack: [0, 0.7], strength: [0, 0.6], defence: [0, 0.05], ranged: [1, 1], magic: [0.3, 0.9], prayer: [0.2, 0.62], skills: [3, 38], untouched: 0.2, passion: [35, 60], diligence: [0.1, 0.4] }
    ],
    mage: [{ prowess: [35, 85], attack: [0.3, 0.8], strength: [0.3, 0.7], defence: [0.3, 0.85], ranged: [0.1, 0.7], magic: [1, 1], prayer: [0.4, 0.75], skills: [8, 45], untouched: 0.1, passion: [38, 62], diligence: [0.3, 0.7] }],
    merchant: [{ prowess: [6, 68], attack: [0.8, 1.1], strength: [0.8, 1.1], defence: [0.8, 1.1], ranged: [0.1, 0.8], magic: [0.5, 1.1], prayer: [0.4, 0.8], skills: [3, 42], untouched: 0.15, passion: [35, 60], diligence: [0.1, 0.5] }],
    pker: [
        { prowess: [32, 80], attack: [0.8, 1], strength: [1, 1.15], defence: [0.65, 0.95], ranged: [0.5, 1], magic: [0.5, 0.95], prayer: [0.6, 0.75], skills: [3, 38], untouched: 0.18, passion: [30, 50], diligence: [0.15, 0.5] },
        { prowess: [42, 68], attack: [0.6, 0.95], strength: [1, 1.12], defence: [0, 0.1], ranged: [0.5, 1.05], magic: [0.35, 1], prayer: [0.02, 0.65], skills: [3, 36], untouched: 0.25, passion: [30, 48], diligence: [0.05, 0.3] }
    ],
    quester: [{ prowess: [32, 72], attack: [0.9, 1.1], strength: [0.9, 1.1], defence: [0.85, 1.05], ranged: [0.55, 0.9], magic: [0.75, 1.1], prayer: [0.7, 0.9], skills: [30, 60], untouched: 0, passion: [48, 68], diligence: [0.75, 1] }],
    veteran: [{ prowess: [56, 85], attack: [0.92, 1.08], strength: [0.95, 1.1], defence: [0.88, 1.02], ranged: [0.5, 1], magic: [0.7, 1], prayer: [0.6, 0.75], skills: [36, 72], untouched: 0, passion: [66, 86], diligence: [0.65, 1] }],
    legend: [{ prowess: [83, 98], attack: [0.95, 1.04], strength: [0.98, 1.06], defence: [0.93, 1.02], ranged: [0.75, 1], magic: [0.8, 0.98], prayer: [0.62, 0.78], skills: [56, 84], untouched: 0, passion: [84, 97], diligence: [0.9, 1] }]
};

/** The skill behind each pastime that somebody can be mad about. */
export const SKILL_OF: Record<string, PlayerStat> = {
    woodcutting: PlayerStat.WOODCUTTING,
    fishing: PlayerStat.FISHING,
    mining: PlayerStat.MINING,
    cooking: PlayerStat.COOKING,
    firemaking: PlayerStat.FIREMAKING,
    smithing: PlayerStat.SMITHING,
    fletching: PlayerStat.FLETCHING,
    crafting: PlayerStat.CRAFTING,
    herblore: PlayerStat.HERBLORE,
    runecrafting: PlayerStat.RUNECRAFT,
    agility: PlayerStat.AGILITY,
    thieving: PlayerStat.THIEVING,
    'high alching': PlayerStat.MAGIC
};

/** Training one of these is no use without the other. */
const COMPANIONS: [PlayerStat, PlayerStat, number][] = [
    [PlayerStat.SMITHING, PlayerStat.MINING, 0.9],
    [PlayerStat.COOKING, PlayerStat.FISHING, 0.85],
    [PlayerStat.FISHING, PlayerStat.COOKING, 0.85],
    [PlayerStat.FLETCHING, PlayerStat.WOODCUTTING, 0.95],
    [PlayerStat.WOODCUTTING, PlayerStat.FIREMAKING, 0.5],
    [PlayerStat.RUNECRAFT, PlayerStat.MINING, 0.8]
];

/** What few skills people bothered with in 2005: they were slow, new or expensive. */
const UNPOPULAR = new Map<PlayerStat, number>([
    [PlayerStat.RUNECRAFT, 0.55],
    [PlayerStat.HERBLORE, 0.7],
    [PlayerStat.AGILITY, 0.8],
    [PlayerStat.THIEVING, 0.85],
    [PlayerStat.FIREMAKING, 0.8],
    [PlayerStat.CRAFTING, 0.9],
    [PlayerStat.SMITHING, 0.9]
]);

const clamp = (level: number): number => Math.max(1, Math.min(99, Math.round(level)));

/** People tend to take a break right after a level that lets them wear or make something. */
function round(level: number): number {
    if (level >= 18 && level < 95 && chance(0.3)) {
        return Math.round(level / 5) * 5 + (chance(0.4) ? 1 : 0);
    }
    return level;
}

function setLevel(player: Player, stat: PlayerStat, level: number): void {
    player.setLevel(stat, level);
    if (level < 99) {
        // somewhere on the way to the next one
        const from = level > 1 ? getExpByLevel(level) : 0;
        player.stats[stat] = from + Math.floor(Math.random() * 0.95 * (getExpByLevel(level + 1) - from));
    } else {
        player.stats[stat] += Math.floor(Math.random() * Math.random() * 20_000_000);
    }
}

/** Hitpoints can not be trained: they come with everything else that hurts. */
function setHitpoints(player: Player): void {
    const { stats } = player;
    const combat = stats[PlayerStat.ATTACK] + stats[PlayerStat.STRENGTH] + stats[PlayerStat.DEFENCE] + stats[PlayerStat.RANGED];
    const experience = getExpByLevel(10) + Math.floor(combat / 3 + stats[PlayerStat.MAGIC] * 0.12);
    const level = getLevelByExp(experience);
    player.setLevel(PlayerStat.HITPOINTS, level);
    stats[PlayerStat.HITPOINTS] = experience;
}

/** Makes sure that somebody has what it takes for a quest. */
function studyFor(player: Player, quest: string): void {
    for (const [stat, level] of levelsFor(quest)) {
        if (player.baseLevels[stat] < level) {
            setLevel(player, stat, clamp(level + (chance(0.5) ? 0 : between(1, 4))));
        }
    }
}

/** Quests that some people work towards for months. */
function ambitions(persona: Persona): Set<string> {
    const odds: Partial<Record<Archetype, [dragon: number, heroes: number, legends: number]>> = {
        casual: [0.25, 0, 0],
        fighter: [0.65, 0.05, 0],
        ranger: [0.7, 0.05, 0],
        mage: [0.3, 0, 0],
        merchant: [0.25, 0, 0],
        pker: [0.35, 0.03, 0],
        quester: [0.95, 0.55, 0.2],
        veteran: [0.95, 0.6, 0.3],
        legend: [1, 0.95, 0.8]
    };
    const [dragon, heroes, legends] = odds[persona.archetype] ?? [0, 0, 0];
    const quests = new Set<string>();
    if (chance(dragon)) {
        quests.add('dragon');
    }
    if (Environment.node.members) {
        const roll = Math.random();
        if (roll < legends) {
            quests.add('legends');
        } else if (roll < heroes) {
            quests.add('heroes');
        }
        if (persona.archetype !== 'newbie' && chance(0.3)) {
            quests.add('zanaris');
        }
    }
    return quests;
}

/** Gives a new account the experience and the quests of somebody like this. */
export function giveLevels(player: Player, persona: Persona): void {
    const { members } = Environment.node;
    const builds = BUILDS[persona.archetype];
    const build = builds[chance(builds.length > 1 ? 0.35 : 0) ? 1 : 0];
    // some have only just arrived
    const prowess = persona.archetype === 'newbie' && chance(0.15) ? 1 : bell(...build.prowess);
    const fight = (share: Range, average: number = 1) => clamp(round(prowess * within(...share) * average));

    setLevel(player, PlayerStat.ATTACK, fight(build.attack));
    setLevel(player, PlayerStat.STRENGTH, fight(build.strength));
    setLevel(player, PlayerStat.DEFENCE, fight(build.defence));
    setLevel(player, PlayerStat.RANGED, fight(build.ranged));
    setLevel(player, PlayerStat.MAGIC, fight(build.magic));
    setLevel(player, PlayerStat.PRAYER, fight(build.prayer));

    for (let stat = PlayerStat.COOKING; stat <= PlayerStat.RUNECRAFT; stat++) {
        if (PlayerStatEnabled[stat] && (members || PlayerStatFree[stat]) && !chance(build.untouched)) {
            const free = PlayerStatFree[stat] || persona.archetype !== 'newbie';
            setLevel(player, stat, clamp(bell(...build.skills) * (UNPOPULAR.get(stat) ?? 1) * (free ? 1 : 0.4)));
        }
    }
    for (const [activity, stat] of shuffle(Object.entries(SKILL_OF))) {
        if ((persona.tastes[activity] ?? 0) >= 2 && player.baseLevels[stat] < build.passion[1]) {
            setLevel(player, stat, clamp(round(Math.max(player.baseLevels[stat], bell(...build.passion) * (stat === PlayerStat.RUNECRAFT ? 0.8 : 1)))));
        }
    }
    for (const [stat, other, share] of COMPANIONS) {
        const level = clamp(player.baseLevels[stat] * share * within(0.8, 1.05));
        if (player.baseLevels[stat] >= 25 && player.baseLevels[other] < level) {
            setLevel(player, other, level);
        }
    }
    if (persona.archetype === 'legend') {
        // the reason that everybody knows them
        const best = shuffle([
            PlayerStat.ATTACK,
            PlayerStat.STRENGTH,
            PlayerStat.DEFENCE,
            ...Object.entries(SKILL_OF)
                .filter(([activity]) => (persona.tastes[activity] ?? 0) >= 2)
                .map(([, stat]) => stat)
        ]);
        best.slice(0, between(1, 3)).forEach(stat => setLevel(player, stat, 99));
    }

    const quests = ambitions(persona);
    if (player.baseLevels[PlayerStat.DEFENCE] < 25) {
        // somebody who keeps their defence low does not do quests that spoil it
        quests.delete('dragon');
    }
    quests.forEach(quest => studyFor(player, quest));
    // these two teach a skill
    if (player.baseLevels[PlayerStat.RUNECRAFT] > 1) {
        quests.add('mysteries');
    }
    if (player.baseLevels[PlayerStat.HERBLORE] > 1) {
        quests.add('ritual');
    }
    // nobody trusts a beginner with anything important
    const experience = persona.archetype === 'newbie' ? Math.min(1, (player.getCombatLevel() - 2) / 15) : 1;
    completeQuests(player, within(...build.diligence) * experience, quests);
    finishErrands(player, persona);

    setHitpoints(player);
    player.combatLevel = player.getCombatLevel();
}

/** Small things that have to be done before some places let you in. */
function finishErrands(player: Player, persona: Persona): void {
    if (!Environment.node.members) {
        return;
    }
    const { baseLevels } = player;
    if (baseLevels[PlayerStat.AGILITY] >= 35 && (persona.tastes.agility >= 2 || chance(0.5))) {
        player.vars[varpId('barcrawl')] = 2;
    }
    if (baseLevels[PlayerStat.MAGIC] >= 60 && player.combatLevel >= 60 && chance(persona.archetype === 'mage' ? 0.7 : 0.25)) {
        player.vars[varpId('magearena')] = 6;
    }
}
