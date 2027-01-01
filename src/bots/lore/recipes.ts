import Lexicon from '#/bots/lore/lexicon.js';
import DbRowType from '#/cache/config/DbRowType.js';
import DbTableType from '#/cache/config/DbTableType.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat, PlayerStatNameMap } from '#/engine/entity/PlayerStat.js';

/** How to get something without buying it. */
export interface Recipe {
    skill: number;
    level: number;
    /** What you do: "smith", "cook". */
    verb: string;
    /** What it is made out of, or null when it grows on trees. */
    from: { id: number; count: number }[];
}

/** Something that a skill lets you do from a certain level: "yew trees". */
export interface Unlock {
    level: number;
    name: string;
}

export interface SpellFacts {
    name: string;
    level: number;
    runes: { id: number; count: number }[];
}

/** A row of a table in the content. */
interface Row {
    name: string;
    column: (name: string) => (string | number)[];
}

function rowsOf(table: string): Row[] {
    const id = DbTableType.getId(table);
    if (id === -1) {
        return [];
    }
    const { columnNames } = DbTableType.get(id);
    return DbRowType.getInTable(id).map(row => ({ name: row.debugname ?? '', column: name => (row.columnValues[columnNames.indexOf(name)] ?? []) as (string | number)[] }));
}

const first = (row: Row, column: string) => Number(row.column(column)[0] ?? -1);

/** Skills whose pages in the guide are called something else. */
const GUIDES: Record<number, string> = {
    [PlayerStat.ATTACK]: 'Combat - Attack',
    [PlayerStat.DEFENCE]: 'Combat - Defence',
    [PlayerStat.RANGED]: 'Ranging',
    [PlayerStat.RUNECRAFT]: 'Runecrafting'
};

/** Pages of the guide of which the lines say little without the name of the page: "Rune." is something to wield. */
const CAPTIONS: Record<string, string> = {
    'Combat - Attack': '# weapons',
    'Combat - Defence': '# armour',
    'Thieving - Pickpocket': 'pickpocketing a #',
    'Smithing - Smelting': '# bars'
};

/** What the skill guide in the game says about a skill, by page. */
function pagesOf(skill: number): { page: string; unlocks: Unlock[] }[] {
    const name = PlayerStatNameMap.get(skill)?.toLowerCase() ?? '';
    const title = GUIDES[skill] ?? name.charAt(0).toUpperCase() + name.slice(1);
    return rowsOf('skill_guides')
        .filter(row => String(row.column('name')[0]).startsWith(title))
        .map(row => {
            const page = String(row.column('name')[0]);
            const lines = row.column('unlock');
            const unlocks: Unlock[] = [];
            for (let i = 0; i + 1 < lines.length; i += 2) {
                const text = String(lines[i + 1])
                    .split(/\\n|\n/)[0]
                    .replace(/ - .*$/, '')
                    .replace(/^Members: /, '')
                    .replace(/\.$/, '')
                    .trim()
                    .toLowerCase();
                if (Number(lines[i]) > 0) {
                    unlocks.push({ level: Number(lines[i]), name: (CAPTIONS[page] ?? '#').replace('#', text) });
                }
            }
            return { page, unlocks };
        });
}

/** Everything a skill lets you do, in the order in which you get there. */
export function unlocksOf(skill: number): Unlock[] {
    const unlocks = pagesOf(skill).flatMap(({ unlocks }) => unlocks);
    if (skill === PlayerStat.MAGIC) {
        unlocks.push(...spells().map(({ name, level }) => ({ name, level })));
    }
    if (skill === PlayerStat.PRAYER) {
        unlocks.push(...rowsOf('prayers').map(row => ({ name: String(row.column('name')[0]).toLowerCase(), level: first(row, 'level') })));
    }
    return unlocks.sort((a, b) => a.level - b.level);
}

let known: Map<number, Recipe> | null = null;

/** How to make, catch or cut something, if there is a way. */
export function recipeOf(id: number): Recipe | null {
    known ??= gather();
    return known.get(id) ?? null;
}

/** Reads the recipes out of the content, once. */
function gather(): Map<number, Recipe> {
    const recipes: Map<number, Recipe> = new Map();
    const add = (id: number, skill: number, level: number, verb: string, ...from: { id: number; count: number }[]) => {
        const before = recipes.get(id);
        if (id > 0 && (!before || level < before.level)) {
            recipes.set(id, { skill, level: Math.max(1, level), verb, from: from.filter(part => part.id > 0) });
        }
    };
    /** A page of the skill guide, for what the tables do not have. */
    const read = (skill: number, page: string, item: (name: string) => string, verb: string) => {
        for (const { level, name } of pagesOf(skill).find(guide => guide.page === page)?.unlocks ?? []) {
            const found = Lexicon.findItem(item(name));
            for (const id of found ? Lexicon.kin(found.value) : []) {
                add(id, skill, level, verb);
            }
        }
    };

    for (const row of rowsOf('woodcutting_trees')) {
        add(first(row, 'product'), PlayerStat.WOODCUTTING, first(row, 'levelrequired'), 'cut');
    }
    for (const row of rowsOf('mining_table')) {
        for (const ore of row.column('rock_output')) {
            add(Number(ore), PlayerStat.MINING, first(row, 'rock_level'), 'mine');
        }
    }
    for (const row of rowsOf('smithing')) {
        add(first(row, 'product'), PlayerStat.SMITHING, first(row, 'levelrequired'), 'smith', { id: first(row, 'bar'), count: first(row, 'bar_amount') });
    }
    for (const row of rowsOf('cooking_generic')) {
        add(first(row, 'cooked'), PlayerStat.COOKING, first(row, 'levelrequired'), 'cook', { id: first(row, 'uncooked'), count: 1 });
    }
    for (const row of rowsOf('fletch_bow_table')) {
        const log = { id: first(row, 'log'), count: 1 };
        const strung = row.column('objchoices').map(Number);
        for (const [index, column] of ['shortbow', 'longbow'].entries()) {
            const [bow, level] = row.column(column).map(Number);
            add(bow, PlayerStat.FLETCHING, level, 'fletch', log);
            // the list has both, in no particular order
            const finished = strung.find(id => ObjType.get(id).debugname?.includes(column));
            add(finished ?? strung[index] ?? -1, PlayerStat.FLETCHING, level, 'fletch', log);
        }
    }
    for (const row of rowsOf('fletching_table')) {
        add(first(row, 'product'), PlayerStat.FLETCHING, first(row, 'level'), 'fletch');
    }
    for (const row of rowsOf('craft_leather_table')) {
        const [leather, count] = row.column('leather').map(Number);
        add(first(row, 'product'), PlayerStat.CRAFTING, first(row, 'levelrequired'), 'craft', { id: leather, count: count || 1 });
    }
    for (const row of rowsOf('gem_cutting_table')) {
        add(first(row, 'cut_gem'), PlayerStat.CRAFTING, first(row, 'level'), 'cut', { id: first(row, 'uncut_gem'), count: 1 });
    }
    for (const row of rowsOf('runecraft_table')) {
        add(first(row, 'rune'), PlayerStat.RUNECRAFT, first(row, 'level'), 'craft', { id: ObjType.getId('blankrune'), count: 1 });
    }
    read(PlayerStat.FISHING, 'Fishing', name => `raw ${name}`, 'catch');
    read(PlayerStat.SMITHING, 'Smithing - Smelting', name => name.replace(/bars$/, 'bar'), 'smelt');
    read(PlayerStat.HERBLORE, 'Herblore - Potions', name => name, 'brew');
    read(PlayerStat.CRAFTING, 'Crafting - Jewellery', name => name, 'craft');
    return recipes;
}

/** "teleport_varrock" is what the content calls it when it has no name of its own. */
const spellName = (row: Row) =>
    String(
        row.column('name')[0] ??
            row.name
                .replace('magic_spell_', '')
                .replace(/^teleport_(.+)$/, '$1 teleport')
                .replace(/_alch$/, ' level alchemy')
                .replace('telegrab', 'telekinetic grab')
                .replace(/_/g, ' ')
    ).toLowerCase();

function spells(): SpellFacts[] {
    return rowsOf('magic_spell_table')
        .filter(row => first(row, 'levelrequired') > 0 && row.column('runesrequired').length > 0 && !row.name.endsWith('_npc'))
        .map(row => {
            const list = row.column('runesrequired').map(Number);
            const runes: SpellFacts['runes'] = [];
            for (let i = 0; i + 1 < list.length; i += 2) {
                if (list[i] > 0) {
                    runes.push({ id: list[i], count: list[i + 1] });
                }
            }
            return { name: spellName(row), level: first(row, 'levelrequired'), runes };
        });
}

/** Finds a spell by name, or by the first letters of its words: "high alch", "varrock tele". */
export function findSpell(text: string): SpellFacts | null {
    const words = text
        .toLowerCase()
        .replace(/[^a-z ]/g, ' ')
        .replace(/\btelegrab/, 'tele grab')
        .split(' ')
        .filter(word => word.length > 0 && word !== 'spell' && word !== 'item');
    const fits = (name: string) => {
        const parts = name.split(' ');
        let next = 0;
        for (const word of words) {
            const index = parts.findIndex((part, index) => index >= next && (part === word || (word.length >= 3 && part.startsWith(word))));
            if (index === -1) {
                return false;
            }
            next = index + 1;
        }
        // a single word could be anything: "fire", "varrock"
        return parts[0].startsWith(words[0]) && (words.length > 1 || parts.length === 1);
    };
    return words.length > 0 ? (spells().find(({ name }) => fits(name)) ?? null) : null;
}
