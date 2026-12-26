import { between, chance, draw, drawKey, pick, shuffle, within } from '#/bots/persona/dice.js';
import { Archetype, Persona } from '#/bots/persona/Persona.js';
import Environment from '#/util/Environment.js';

type Trait = 'chatty' | 'friendly' | 'greedy' | 'bravery' | 'focus' | 'patience';
type Range = [lowest: number, highest: number];

/** How one kind of player differs from the next. */
interface Kind {
    /** Percentage of all players. */
    share: number;
    traits: Record<Trait, Range>;
    /** Characters per tick. */
    typing: Range;
    /** What all of them like more (or less) than others do. */
    tastes: Record<string, number>;
    /** What each of them may be mad about, with odds, and how many of these they pick. */
    passions: Record<string, number>;
    obsessions: Range;
    /** Fraction of the time between two sessions that they can not wait. */
    dedication: number;
    homes: Record<string, number>;
}

const GATHERING = { woodcutting: 4, fishing: 4, mining: 4 };
const MAKING = { cooking: 2, smithing: 2, fletching: 2, crafting: 2, runecrafting: 2, herblore: 1, firemaking: 1, thieving: 2, agility: 1 };
const CITIES = { varrock: 28, falador: 20, lumbridge: 10, draynor: 10, edgeville: 8, 'al kharid': 7, seers: 7, catherby: 5, ardougne: 5 };
const FAR = { varrock: 16, falador: 10, draynor: 6, edgeville: 12, seers: 18, catherby: 14, ardougne: 16 };

export const KINDS: Record<Archetype, Kind> = {
    newbie: {
        share: 19,
        traits: { chatty: [0.5, 1], friendly: [0.5, 1], greedy: [0.2, 0.8], bravery: [0.3, 1], focus: [0, 0.4], patience: [0, 0.4] },
        typing: [1.1, 1.9],
        tastes: { training: 1.6, 'hanging out': 2, shopping: 1.3, merchanting: 0.5, 'boss trip': 0, pking: 0.2, 'high alching': 0.2, runecrafting: 0.4 },
        passions: { ...GATHERING, training: 6, cooking: 2, 'hanging out': 2, firemaking: 1 },
        obsessions: [1, 1],
        dedication: 0.3,
        homes: { lumbridge: 45, varrock: 25, draynor: 10, falador: 10, 'al kharid': 10 }
    },
    casual: {
        share: 23,
        traits: { chatty: [0.35, 1], friendly: [0.3, 1], greedy: [0.2, 0.9], bravery: [0.3, 0.9], focus: [0.1, 0.7], patience: [0.15, 0.6] },
        typing: [1.6, 2.6],
        tastes: { 'hanging out': 1.3 },
        passions: { ...GATHERING, ...MAKING, training: 5, merchanting: 1.5, 'high alching': 1, duelling: 1, pking: 1, 'hanging out': 1 },
        obsessions: [1, 3],
        dedication: 0.45,
        homes: CITIES
    },
    skiller: {
        share: 14,
        traits: { chatty: [0.1, 0.8], friendly: [0.4, 1], greedy: [0.3, 0.9], bravery: [0.1, 0.5], focus: [0.4, 1], patience: [0.6, 1] },
        typing: [1.7, 2.8],
        tastes: { training: 0.25, 'boss trip': 0, pking: 0.05, duelling: 0.1, 'hanging out': 0.7 },
        passions: { woodcutting: 6, fishing: 6, mining: 6, smithing: 3, crafting: 2, fletching: 3, cooking: 3, runecrafting: 3, firemaking: 1, herblore: 1.5, thieving: 1, agility: 1 },
        obsessions: [1, 3],
        dedication: 0.7,
        homes: { varrock: 18, falador: 18, draynor: 18, edgeville: 6, 'al kharid': 6, seers: 14, catherby: 14, ardougne: 6 }
    },
    fighter: {
        share: 11,
        traits: { chatty: [0.2, 0.9], friendly: [0.2, 0.9], greedy: [0.3, 0.9], bravery: [0.5, 1], focus: [0.3, 0.9], patience: [0.4, 0.9] },
        typing: [1.6, 2.6],
        tastes: { training: 4, 'burying bones': 1.8, 'boss trip': 2, duelling: 1.4, pking: 1.2, crafting: 0.4, fletching: 0.4, cooking: 0.6, runecrafting: 0.3 },
        passions: { training: 6, 'boss trip': 2, duelling: 1, fishing: 1, mining: 1, pking: 1 },
        obsessions: [1, 2],
        dedication: 0.65,
        homes: { ...CITIES, edgeville: 20 }
    },
    ranger: {
        share: 3,
        traits: { chatty: [0.2, 0.8], friendly: [0.2, 0.9], greedy: [0.3, 0.8], bravery: [0.4, 0.9], focus: [0.3, 0.9], patience: [0.4, 0.9] },
        typing: [1.7, 2.7],
        tastes: { training: 3, fletching: 2.5, woodcutting: 1.4, pking: 1.5, 'boss trip': 1.4 },
        passions: { training: 4, fletching: 3, pking: 2, crafting: 1 },
        obsessions: [1, 2],
        dedication: 0.6,
        homes: { varrock: 20, falador: 14, edgeville: 20, seers: 14, catherby: 8, ardougne: 14 }
    },
    mage: {
        share: 3,
        traits: { chatty: [0.2, 0.9], friendly: [0.2, 0.9], greedy: [0.3, 0.9], bravery: [0.2, 0.8], focus: [0.3, 0.9], patience: [0.4, 0.9] },
        typing: [1.7, 2.8],
        tastes: { training: 2, 'high alching': 4, runecrafting: 2.5, pking: 1.4, mining: 1.2 },
        passions: { 'high alching': 4, runecrafting: 4, training: 3, pking: 1 },
        obsessions: [1, 2],
        dedication: 0.6,
        homes: { varrock: 30, falador: 14, draynor: 14, edgeville: 14, ardougne: 12, seers: 8 }
    },
    merchant: {
        share: 7,
        traits: { chatty: [0.5, 1], friendly: [0.2, 0.8], greedy: [0.8, 1], bravery: [0.1, 0.6], focus: [0.2, 0.6], patience: [0.4, 1] },
        typing: [2.2, 3.2],
        tastes: { merchanting: 7, shopping: 2, 'hanging out': 1.2, 'high alching': 1.5, training: 0.4, 'burying bones': 0.2, 'boss trip': 0.3 },
        passions: { merchanting: 6, shopping: 1, 'high alching': 1, smithing: 1, crafting: 1 },
        obsessions: [1, 2],
        dedication: 0.7,
        homes: { varrock: 55, falador: 20, seers: 8, edgeville: 6, ardougne: 6, 'al kharid': 5 }
    },
    pker: {
        share: 7,
        traits: { chatty: [0.3, 1], friendly: [0, 0.6], greedy: [0.4, 1], bravery: [0.7, 1], focus: [0.2, 0.7], patience: [0.1, 0.6] },
        typing: [1.9, 2.9],
        tastes: { pking: 5, duelling: 2.5, training: 1.6, 'hanging out': 1.2, woodcutting: 0.4, fishing: 0.8, crafting: 0.2, runecrafting: 0.2, 'burying bones': 0.6 },
        passions: { pking: 6, duelling: 3, training: 2 },
        obsessions: [1, 2],
        dedication: 0.6,
        homes: { edgeville: 60, varrock: 25, falador: 10, 'al kharid': 5 }
    },
    quester: {
        share: 6,
        traits: { chatty: [0.2, 0.8], friendly: [0.5, 1], greedy: [0.1, 0.6], bravery: [0.3, 0.8], focus: [0.4, 0.9], patience: [0.4, 0.9] },
        typing: [1.8, 2.9],
        tastes: { herblore: 1.5, agility: 1.6, thieving: 1.5, pking: 0.3 },
        passions: { ...GATHERING, ...MAKING, herblore: 3, agility: 3, thieving: 3, training: 3 },
        obsessions: [2, 3],
        dedication: 0.55,
        homes: { ...FAR, lumbridge: 6 }
    },
    veteran: {
        share: 5.5,
        traits: { chatty: [0.1, 0.7], friendly: [0.3, 1], greedy: [0.2, 0.7], bravery: [0.4, 0.8], focus: [0.4, 0.9], patience: [0.5, 1] },
        typing: [2, 3.2],
        tastes: { 'boss trip': 2, 'hanging out': 0.9 },
        passions: { ...GATHERING, ...MAKING, training: 5, 'boss trip': 2, merchanting: 1.5, 'high alching': 1.5, pking: 1 },
        obsessions: [2, 3],
        dedication: 0.75,
        homes: FAR
    },
    legend: {
        share: 1.5,
        traits: { chatty: [0.05, 0.6], friendly: [0.3, 1], greedy: [0.1, 0.6], bravery: [0.6, 1], focus: [0.5, 1], patience: [0.7, 1] },
        typing: [2.2, 3.3],
        tastes: { 'boss trip': 4, training: 2, 'hanging out': 1.1 },
        passions: { woodcutting: 2, fishing: 3, mining: 3, smithing: 3, cooking: 2, runecrafting: 2, training: 4, 'boss trip': 4, 'high alching': 2 },
        obsessions: [2, 3],
        dedication: 0.9,
        homes: { varrock: 30, falador: 20, edgeville: 15, seers: 15, catherby: 10, ardougne: 10 }
    }
};

/** The skills and pastimes that a world without members does not have. */
export const MEMBERS_ONLY: ReadonlySet<string> = new Set(['herblore', 'agility', 'thieving', 'fletching', 'duelling']);
const MEMBER_TOWNS = new Set(['seers', 'catherby', 'ardougne']);

/** Picks a kind of player, so that the population as a whole keeps the right mix. */
export function chooseArchetype(others: Iterable<Persona>): Archetype {
    const counts: Partial<Record<Archetype, number>> = {};
    let total = 0;
    for (const { archetype } of others) {
        counts[archetype] = (counts[archetype] ?? 0) + 1;
        total++;
    }
    const kinds = Object.keys(KINDS) as Archetype[];
    const sum = kinds.reduce((all, kind) => all + KINDS[kind].share, 0);
    // whoever there are too few of comes first, with some luck so that a small world is not always the same
    const shortage = (kind: Archetype) => (KINDS[kind].share / sum) * (total + 10) - (counts[kind] ?? 0);
    return draw(kinds, kind => Math.max(0, shortage(kind)) ** 1.5 + KINDS[kind].share * 0.005) ?? 'casual';
}

/** Everything about somebody that can be expressed in a number. */
export function rollCharacter(archetype: Archetype): Pick<Persona, Trait | 'typingSpeed' | 'runThreshold' | 'tastes' | 'home'> & { passions: string[] } {
    const kind = KINDS[archetype];
    const { members } = Environment.node;
    const roll = ([low, high]: Range) => Math.round(within(low, high) * 100) / 100;

    const tastes: Record<string, number> = { ...kind.tastes };
    const passions: string[] = [];
    const wanted = between(...kind.obsessions);
    while (passions.length < wanted) {
        const passion = drawKey(kind.passions);
        if (!passions.includes(passion) && (members || !MEMBERS_ONLY.has(passion))) {
            passions.push(passion);
            tastes[passion] = Math.round(Math.min(9, Math.max(tastes[passion] ?? 1, 1) * within(2, 4)) * 10) / 10;
        }
    }
    // and everybody has a few things they can not stand
    for (const dislike of shuffle(Object.keys({ ...GATHERING, ...MAKING, 'high alching': 1, 'burying bones': 1, shopping: 1 })).slice(0, between(2, 5))) {
        if (!passions.includes(dislike)) {
            tastes[dislike] = Math.round((tastes[dislike] ?? 1) * within(0.1, 0.5) * 100) / 100;
        }
    }

    const homes = Object.keys(kind.homes).filter(home => members || !MEMBER_TOWNS.has(home));
    return {
        chatty: roll(kind.traits.chatty),
        friendly: roll(kind.traits.friendly),
        greedy: roll(kind.traits.greedy),
        bravery: roll(kind.traits.bravery),
        focus: roll(kind.traits.focus),
        patience: roll(kind.traits.patience),
        typingSpeed: roll(kind.typing),
        runThreshold: chance(0.3) ? roll([0.6, 0.95]) : roll([0.1, 0.6]),
        tastes,
        passions,
        home: draw(homes, home => kind.homes[home]) ?? pick(homes)
    };
}
