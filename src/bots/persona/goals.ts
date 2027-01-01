import { questDone } from '#/bots/lore/equipment.js';
import { roundPrice, writePrice } from '#/bots/lore/prices.js';
import { chance, draw, pick } from '#/bots/persona/dice.js';
import { SKILL_OF } from '#/bots/persona/levels.js';
import { Persona } from '#/bots/persona/Persona.js';
import { hasLevelsFor, isDone, Quest, QUESTS, questPoints } from '#/bots/persona/quests.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat, PlayerStatFree } from '#/engine/entity/PlayerStat.js';
import Environment from '#/util/Environment.js';

const MILESTONES = [10, 15, 20, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 99];

/** What people have in mind when they work towards a level. */
const REWARDS: Partial<Record<PlayerStat, Record<number, string>>> = {
    [PlayerStat.WOODCUTTING]: { 15: 'oaks', 30: 'willows', 45: 'maples', 60: 'yews', 75: 'magic trees' },
    [PlayerStat.FISHING]: { 20: 'trout', 40: 'lobsters', 50: 'swordfish' },
    [PlayerStat.MINING]: { 15: 'iron', 30: 'coal', 55: 'mithril', 60: 'the mining guild', 70: 'adamantite', 85: 'runite' },
    [PlayerStat.COOKING]: { 40: 'lobsters', 45: 'swordfish', 80: 'sharks' },
    [PlayerStat.SMITHING]: { 30: 'steel', 50: 'mithril', 70: 'adamant', 85: 'rune' },
    [PlayerStat.MAGIC]: { 55: 'high alchemy' },
    [PlayerStat.RUNECRAFT]: { 20: 'body runes' },
    [PlayerStat.FLETCHING]: { 55: 'maple longbows', 70: 'yew longbows', 85: 'magic longbows' },
    [PlayerStat.CRAFTING]: { 20: 'sapphires', 40: 'the crafting guild' }
};

const next = (level: number): number => MILESTONES.find(milestone => milestone > level) ?? 99;

function skillGoal(activity: string, stat: PlayerStat, level: number): string {
    const name = activity === 'high alching' ? 'magic' : activity === 'runecrafting' ? 'runecraft' : activity;
    const target = next(level);
    const reward = REWARDS[stat]?.[target];
    return pick([`${target} ${name}`, `getting ${target} ${name}`, `level ${target} ${name}`]) + (reward ? ` for ${reward}` : '');
}

/** Something to work towards that is just out of reach. */
export function chooseGoal(player: Player, persona: Persona, means: number): string {
    const { baseLevels, combatLevel } = player;
    const { archetype, tastes } = persona;
    const goals: [weight: number, goal: string][] = [];

    for (const [activity, stat] of Object.entries(SKILL_OF)) {
        const liking = tastes[activity] ?? 1;
        if (baseLevels[stat] < 99 && liking >= 1 && (Environment.node.members || PlayerStatFree[stat])) {
            goals.push([liking * (liking >= 2 ? 1 : 0.15), skillGoal(activity, stat, baseLevels[stat])]);
        }
    }

    const fighting = archetype === 'skiller' ? 0.2 : Math.min(3, tastes.training ?? 1);
    if (combatLevel < 126) {
        goals.push([fighting * 1.5, `combat level ${Math.min(126, Math.ceil((combatLevel + 2) / 5) * 5)}`]);
    }
    // those who left their defence behind did that on purpose
    const melee: [PlayerStat, string][] = [
        [PlayerStat.STRENGTH, 'strength'],
        [PlayerStat.ATTACK, 'attack']
    ];
    if (baseLevels[PlayerStat.DEFENCE] >= baseLevels[PlayerStat.STRENGTH] * 0.6) {
        melee.push([PlayerStat.DEFENCE, 'defence']);
    }
    const main: [PlayerStat, string] = archetype === 'ranger' ? [PlayerStat.RANGED, 'ranged'] : archetype === 'mage' ? [PlayerStat.MAGIC, 'magic'] : pick(melee);
    if (baseLevels[main[0]] < 99) {
        goals.push([fighting, `${next(baseLevels[main[0]])} ${main[1]}`]);
    }
    if (baseLevels[PlayerStat.PRAYER] < 43 && combatLevel > 40) {
        goals.push([0.5, '43 prayer for protect from melee']);
    }

    const defence = baseLevels[PlayerStat.DEFENCE];
    if (archetype !== 'skiller' && archetype !== 'mage' && defence > 5) {
        const dreams: [boolean, string][] = [
            [means < 1_500, 'a full set of steel armour'],
            [means >= 300 && means < 12_000, 'a full set of mithril'],
            [means >= 4_000 && means < 50_000, 'full adamant'],
            [means >= 15_000 && means < 400_000, 'full rune'],
            [means >= 10_000 && means < 200_000, 'your first rune scimitar'],
            [means >= 300_000 && means < 3_000_000, 'a dragon longsword'],
            [means >= 800_000 && means < 8_000_000, 'a dragon med helm'],
            [means >= 5_000_000, 'a full set of dragon'],
            [means >= 5_000_000 && !persona.treasure, 'a party hat, one day']
        ];
        dreams.filter(([possible]) => possible).forEach(([, dream]) => goals.push([1.2, chance(0.5) ? `getting ${dream}` : dream]));
    }
    if (archetype === 'ranger') {
        goals.push([3, baseLevels[PlayerStat.RANGED] < 70 ? 'black dragonhide' : 'a magic shortbow and more rune arrows than you can shoot']);
    }
    if (archetype === 'mage') {
        goals.push([2, pick(['a mystic staff', 'enough nature runes to never buy one again', 'splitbark armour'])]);
    }

    // the simple ones are no challenge anymore
    const isEpic = (quest: Quest) => Object.keys(quest.levels).length > 0 || quest.after.length > 0;
    const todo = QUESTS.filter(
        quest =>
            (combatLevel > 40 && archetype !== 'quester' ? isEpic(quest) : quest.fame >= 0.55) && (Environment.node.members || !quest.members) && !isDone(player, quest) && hasLevelsFor(player, quest) && questPoints(player) >= quest.minPoints - 12
    );
    if (todo.length > 0) {
        goals.push([archetype === 'quester' ? 5 : archetype === 'newbie' ? 1 : 0.7, `finishing ${pick(todo).name}`]);
    }
    if (!questDone(player, 'dragon_slayer') && defence >= 33 && archetype !== 'skiller') {
        goals.push([2, 'beating the dragon of Crandor, so that you can wear a rune platebody']);
    }
    if (archetype === 'quester' && !questDone(player, 'legends')) {
        goals.push([2, questDone(player, 'heroes') ? "getting into the Legends' Guild" : "getting into the Heroes' Guild"]);
    }

    const million = means >= 1_000_000 ? `${Math.ceil(means / 1_000_000) * 2}m` : writePrice(roundPrice(means * 2 + 50));
    goals.push([persona.greedy * (archetype === 'merchant' ? 8 : 0.8), means > 300_000 && means < 1_000_000 ? 'your first million' : `having ${million} in the bank`]);
    if (archetype === 'pker') {
        goals.push([3, pick(['winning ten fights in a row', 'being feared in the wilderness', 'a set of armour that you won yourself, piece by piece', 'beating somebody ten levels above you'])]);
    }
    if (archetype === 'newbie') {
        goals.push([3, pick(['finding out how everything works', 'getting to combat level 20', 'making some friends', 'a weapon that is better than the one you have', 'seeing a dragon', 'your first 1000 coins'])]);
    }
    if (archetype === 'legend') {
        goals.push([4, pick(['99 in everything, some day', 'another 99', 'the top of the hiscores', 'combat level 126'])]);
    }
    return draw(goals, ([weight]) => weight)![1];
}
