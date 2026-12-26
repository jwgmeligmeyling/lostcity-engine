import { Spot } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { varpId } from '#/bots/ids.js';
import { isForbiddenOnEntrana } from '#/bots/nav/links.js';
import { rest, until } from '#/bots/nervous/Flow.js';
import { production, Recipe, useStation } from '#/bots/skills/produce.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

interface Altar {
    element: string;
    rune: string;
    level: number;
    xp: number;
    /** One more rune per piece of essence each time you gain this many levels. */
    step: number;
    /** In front of the altar, inside the temple. */
    x: number;
    z: number;
    bank: string;
    bankDistance: number;
    members?: boolean;
}

const ALTARS: Altar[] = [
    { element: 'air', rune: 'airrune', level: 1, xp: 5, step: 11, x: 2844, z: 4832, bank: 'falador_east', bankDistance: 85 },
    { element: 'mind', rune: 'mindrune', level: 2, xp: 5.5, step: 14, x: 2786, z: 4839, bank: 'edgeville', bankDistance: 150 },
    { element: 'water', rune: 'waterrune', level: 5, xp: 6, step: 19, x: 2716, z: 4834, bank: 'draynor', bankDistance: 125 },
    { element: 'earth', rune: 'earthrune', level: 9, xp: 6.5, step: 26, x: 2658, z: 4839, bank: 'varrock_east', bankDistance: 90 },
    { element: 'fire', rune: 'firerune', level: 14, xp: 7, step: 35, x: 2585, z: 4836, bank: 'al_kharid', bankDistance: 120 },
    { element: 'body', rune: 'bodyrune', level: 20, xp: 7.5, step: 46, x: 2525, z: 4830, bank: 'edgeville', bankDistance: 130 },
    { element: 'nature', rune: 'naturerune', level: 44, xp: 9, step: 91, x: 2400, z: 4839, bank: 'draynor', bankDistance: 450, members: true },
    { element: 'law', rune: 'lawrune', level: 54, xp: 9.5, step: 100, x: 2464, z: 4830, bank: 'draynor', bankDistance: 250, members: true }
];

const RUNE_MYSTERIES = 6;

/** Those who got past level 1 must have heard about the essence. */
function needsWizards(bot: Bot): string | null {
    const isTaught = (bot.player.getVar(varpId('runemysteries')) as number) >= RUNE_MYSTERIES || bot.player.baseLevels[PlayerStat.RUNECRAFT] > 1;
    return isTaught ? null : 'you have to finish the Rune Mysteries quest before you can make runes';
}

const spotOf = ({ element, x, z, level, members = false, bank, bankDistance }: Altar): Spot => ({
    id: `altar_${element}`,
    name: `the ${element} altar`,
    kind: 'altar',
    x,
    z,
    level: 0,
    counts: {},
    radius: 2,
    minLevel: level,
    members,
    bank,
    bankDistance,
    multi: false,
    wilderness: 0,
    levels: [],
    famous: true
});

function runes(altar: Altar, runecraft: number): Recipe {
    const { element, rune, level, xp, step } = altar;
    return {
        name: `${element} runes`,
        verbs: ['crafting', 'crafted'],
        level,
        xp,
        product: rune,
        yields: Math.floor(runecraft / step) + 1,
        needs: { blankrune: 1 },
        tools: [`${element}_talisman`],
        station: { spots: [spotOf(altar)], locs: [`${element}_altar`] },
        bans: element === 'law' ? isForbiddenOnEntrana : undefined,
        // all of it in one go
        pace: 0.2,
        obstacle: needsWizards,
        *make(bot, task) {
            const { pack } = bot;
            const before = pack.count('blankrune');
            if (yield* useStation(bot, task, { option: 'craft-rune' }, () => pack.count('blankrune') < before)) {
                yield* until(() => !bot.player.delayed, 8);
                // stand there and look at it for a moment
                yield* rest(bot.between(0, 3));
            }
        }
    };
}

/** How many runes come out of one piece of essence depends on the level, so there is a table for each. */
const tables: Map<number, Recipe[]> = new Map();

function recipesFor(bot: Bot): Recipe[] {
    const level = Math.min(bot.player.levels[PlayerStat.RUNECRAFT], bot.player.baseLevels[PlayerStat.RUNECRAFT]);
    let table = tables.get(level);
    if (!table) {
        table = ALTARS.map(altar => runes(altar, level));
        tables.set(level, table);
    }
    return table;
}

export default [production({ name: 'runecrafting', tags: ['skilling', 'production', 'magic'], skill: PlayerStat.RUNECRAFT, recipes: recipesFor })];
