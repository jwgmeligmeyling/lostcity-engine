import { BANKS } from '#/bots/atlas/banks.js';
import Shops from '#/bots/atlas/shops.js';
import { SPOTS } from '#/bots/atlas/spots.js';
import { Place } from '#/bots/body/Eyes.js';
import { npcName } from '#/bots/ids.js';
import { LANDMARKS } from '#/bots/lore/landmarks.js';
import { itemNicknames, SETS, TITLES } from '#/bots/lore/nicknames.js';
import { TOWNS } from '#/bots/nav/places.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** Abbreviations and common misspellings that turn up in names of places and monsters. */
const SLANG: Record<string, string> = {
    wildy: 'wilderness',
    wild: 'wilderness',
    wilde: 'wilderness',
    lumby: 'lumbridge',
    lumb: 'lumbridge',
    lumbrige: 'lumbridge',
    lumbo: 'lumbridge',
    fally: 'falador',
    fala: 'falador',
    falidor: 'falador',
    fallador: 'falador',
    faladore: 'falador',
    varock: 'varrock',
    varrok: 'varrock',
    varroc: 'varrock',
    vrock: 'varrock',
    var: 'varrock',
    ardy: 'ardougne',
    ardounge: 'ardougne',
    ardogne: 'ardougne',
    ardougn: 'ardougne',
    ardoungne: 'ardougne',
    cammy: 'camelot',
    cath: 'catherby',
    cathy: 'catherby',
    edge: 'edgeville',
    edgvil: 'edgeville',
    edgy: 'edgeville',
    alkharid: 'al kharid',
    kharid: 'al kharid',
    karid: 'al kharid',
    dray: 'draynor',
    sarim: 'port sarim',
    yan: 'yanille',
    barb: 'barbarian',
    barbs: 'barbarian',
    wiz: 'wizard',
    wizzy: 'wizard',
    wizzies: 'wizard',
    dung: 'dungeon',
    dungy: 'dungeon',
    gob: 'goblin',
    gobs: 'goblin',
    gobbo: 'goblin',
    gobbos: 'goblin',
    bk: 'black knight',
    bks: 'black knight',
    wk: 'white knight',
    wks: 'white knight',
    drag: 'dragon',
    drags: 'dragon'
};

/** Monsters by what people call them. */
const MONSTER_NICKNAMES: Record<string, string> = {
    kbd: 'king_dragon',
    'king black dragon': 'king_dragon',
    kq: 'kalphite_queen',
    hills: 'giant',
    'hill giant': 'giant',
    hillies: 'giant',
    giants: 'giant',
    mossies: 'mossgiant',
    mosses: 'mossgiant',
    'moss giants': 'mossgiant',
    'greater moss giant': 'mossgiant',
    lessers: 'lesser_demon',
    lesser: 'lesser_demon',
    greaters: 'greater_demon',
    greater: 'greater_demon',
    demons: 'lesser_demon',
    'black demons': 'black_demon',
    fires: 'firegiant',
    'ice giants': 'icegiant',
    ices: 'icegiant',
    crabs: 'horror_rockcrab',
    'rock crabs': 'horror_rockcrab',
    warriors: 'al_kharid_warrior',
    guards: 'guard1',
    dragons: 'green_dragon',
    greens: 'green_dragon',
    blues: 'blue_dragon',
    reds: 'red_dragon',
    blacks: 'black_dragon',
    'baby blue': 'babybluedragon',
    'baby blues': 'babybluedragon',
    'baby dragons': 'babybluedragon',
    'baby red': 'babyreddragon',
    skellies: 'skeleton_armed',
    skelly: 'skeleton_armed',
    skellys: 'skeleton_armed',
    zombs: 'zombie_armed',
    zombys: 'zombie_armed',
    hobs: 'hobgoblin_unarmed',
    hobbos: 'hobgoblin_unarmed',
    hounds: 'hellhound',
    'hell hound': 'hellhound',
    spids: 'spider',
    'red spiders': 'deadly_red_spider',
    'chaos dwarfs': 'dwarf_chaos',
    'dark mage': 'bearded_dark_wizard',
    'dark mages': 'bearded_dark_wizard',
    'palace guard': 'guard1',
    'varrock guard': 'guard1',
    'falador guard': 'guard1',
    'ardougne guard': 'ardougne_guard',
    'ardougne knight': 'knight_of_ardougne',
    'al kharid guard': 'al_kharid_warrior',
    chick: 'chicken',
    chicks: 'chicken',
    chooks: 'chicken',
    cowies: 'cow',
    'steel dragons': 'steel_dragon',
    'metal dragon': 'steel_dragon',
    'fire warrior': 'ikov_firewarrior',
    jogres: 'jogre',
    dags: 'horror_dagganoth_jr',
    mummies: 'mummy'
};

const SKILL_NAMES: Record<string, number> = {
    attack: PlayerStat.ATTACK,
    att: PlayerStat.ATTACK,
    atk: PlayerStat.ATTACK,
    strength: PlayerStat.STRENGTH,
    str: PlayerStat.STRENGTH,
    defence: PlayerStat.DEFENCE,
    defense: PlayerStat.DEFENCE,
    def: PlayerStat.DEFENCE,
    hitpoints: PlayerStat.HITPOINTS,
    hits: PlayerStat.HITPOINTS,
    hp: PlayerStat.HITPOINTS,
    ranged: PlayerStat.RANGED,
    range: PlayerStat.RANGED,
    ranging: PlayerStat.RANGED,
    prayer: PlayerStat.PRAYER,
    pray: PlayerStat.PRAYER,
    magic: PlayerStat.MAGIC,
    mage: PlayerStat.MAGIC,
    cooking: PlayerStat.COOKING,
    cook: PlayerStat.COOKING,
    woodcutting: PlayerStat.WOODCUTTING,
    woodcut: PlayerStat.WOODCUTTING,
    wc: PlayerStat.WOODCUTTING,
    wcing: PlayerStat.WOODCUTTING,
    wcin: PlayerStat.WOODCUTTING,
    fletching: PlayerStat.FLETCHING,
    fletch: PlayerStat.FLETCHING,
    fishing: PlayerStat.FISHING,
    fish: PlayerStat.FISHING,
    firemaking: PlayerStat.FIREMAKING,
    fm: PlayerStat.FIREMAKING,
    crafting: PlayerStat.CRAFTING,
    craft: PlayerStat.CRAFTING,
    smithing: PlayerStat.SMITHING,
    smith: PlayerStat.SMITHING,
    mining: PlayerStat.MINING,
    herblore: PlayerStat.HERBLORE,
    herb: PlayerStat.HERBLORE,
    agility: PlayerStat.AGILITY,
    agil: PlayerStat.AGILITY,
    thieving: PlayerStat.THIEVING,
    thief: PlayerStat.THIEVING,
    theiving: PlayerStat.THIEVING,
    runecrafting: PlayerStat.RUNECRAFT,
    runecraft: PlayerStat.RUNECRAFT,
    rc: PlayerStat.RUNECRAFT,
    rcing: PlayerStat.RUNECRAFT,
    woodcuting: PlayerStat.WOODCUTTING,
    fming: PlayerStat.FIREMAKING,
    thieve: PlayerStat.THIEVING,
    herbs: PlayerStat.HERBLORE,
    herblaw: PlayerStat.HERBLORE,
    hitpoint: PlayerStat.HITPOINTS,
    health: PlayerStat.HITPOINTS
};

/** Monsters that come in many kinds, so that another word in front means a different one: "abyssal demon". */
const VAGUE = new Set(['demon', 'dragon', 'warrior']);

/** Words that say nothing about which thing is meant. */
const FILLER = new Set(
    'a an the some any my your his her their our this that these those of for to in on at by near and with x k m gp ea each per piece pieces noted note notes unnoted cert certs all every more few couple lots bunch pls plz please old new good'.split(
        ' '
    )
);

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2, few: 3, dozen: 12, twenty: 20, fifty: 50, hundred: 100, thousand: 1000 };

export interface Named<T> {
    /** How it was found, in normalised words. */
    words: string;
    value: T;
}

/** An amount of something, as people put it. */
export interface Goods {
    id: number;
    /** Infinity for "all my lobsters". */
    count: number;
    /** Whether they asked for bank notes. */
    noted: boolean;
}

interface Match<T> extends Named<T> {
    start: number;
    size: number;
}

/** Words of a text: lower case, no punctuation. */
function split(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/['’`]/g, '')
        .replace(/[^a-z0-9.]/g, ' ')
        .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
        .split(/\s+/)
        .filter(word => word.length > 0)
        .map(word => word.replace(/([a-z])\1{2,}/g, '$1$1'));
}

/** Writes out abbreviations: "fally" is Falador, and "al kharid" does not become "al al kharid". */
function expand(words: string[]): string[] {
    return words.flatMap(word => (SLANG[word] ?? word).split(' ')).filter((word, index, all) => word !== all[index - 1]);
}

const ODD_PLURALS: Record<string, string> = { men: 'man', women: 'woman', teeth: 'tooth' };

/** A word without its plural, so that "knives", "knife", "logs" and "log" can be compared. Not always proper English. */
function singular(word: string): string {
    if (word.length <= 3 && word !== 'men') {
        return word;
    }
    return (
        ODD_PLURALS[word] ??
        word
            .replace(/ies$/, 'y')
            .replace(/(ch|sh|o|ss)es$/, '$1')
            .replace(/(?<!s|u)s$/, '')
            .replace(/(ve|fe|ff)$/, 'f')
    );
}

const keyOf = (words: string[]) => words.map(singular).join(' ');

/** Number of typing mistakes between two words, or more than `limit`. */
function mistakes(a: string, b: string, limit: number): number {
    if (Math.abs(a.length - b.length) > limit) {
        return limit + 1;
    }
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) {
            const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
            row.push(Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] || swapped ? 0 : 1)));
        }
        if (Math.min(...row) > limit) {
            // it only gets worse
            return limit + 1;
        }
        previous = row;
    }
    return previous[b.length];
}

/** A name, taken apart to compare it with others. */
interface Spelling {
    name: string;
    words: string[];
    joined: string;
}

const spell = (name: string): Spelling => ({ name, words: name.split(' '), joined: name.replaceAll(' ', '') });

/** How far a name is from what somebody wrote, Infinity when it must be something else. Short words have to be right. */
function misspelled(written: Spelling, real: Spelling): number {
    if (written.words.length !== real.words.length) {
        // "sword fish", "bigbones"
        const wrong = written.joined === real.joined ? 0 : written.joined.length < 9 ? Infinity : mistakes(written.joined, real.joined, 1);
        return wrong <= 1 ? wrong + 0.5 : Infinity;
    }
    let total = 0;
    for (const [index, word] of written.words.entries()) {
        if (word === real.words[index]) {
            continue;
        }
        const limit = word.length < 5 || /\d/.test(word) ? 0 : word.length < 9 ? 1 : 2;
        const wrong = limit === 0 ? Infinity : mistakes(word, real.words[index], limit);
        if (wrong > limit) {
            return Infinity;
        }
        total += wrong;
    }
    return total;
}

/** Things by all the names they go by. */
class Index<T> {
    private readonly names: Map<string, T> = new Map();
    /** By first letter, which people get right. There are thousands of names, and this is looked up while the world waits. */
    private readonly spellings: Map<string, Spelling[]> = new Map();
    private longest: number = 1;

    clear(): void {
        this.names.clear();
        this.spellings.clear();
        this.longest = 1;
    }

    get(words: string[]): T | undefined {
        return this.names.get(keyOf(words));
    }

    add(words: string[], value: T, override: boolean = false): void {
        const key = keyOf(words);
        const known = this.names.has(key);
        if (key && (override || !known)) {
            this.names.set(key, value);
            if (!known) {
                this.spellings.set(key[0], [...(this.spellings.get(key[0]) ?? []), spell(key)]);
            }
            this.longest = Math.max(this.longest, words.length);
        }
    }

    /** Longest name that occurs in the text. */
    find(words: string[]): Match<T> | null {
        for (let size = Math.min(this.longest, words.length); size > 0; size--) {
            for (let start = 0; start + size <= words.length; start++) {
                const phrase = words.slice(start, start + size);
                const value = this.names.get(keyOf(phrase));
                if (value !== undefined) {
                    return { words: phrase.join(' '), value, start, size };
                }
            }
        }
        return null;
    }

    /** A name of which all words are in the text, in whatever order: "the bank in Varrock". */
    gather(words: string[]): Match<T> | null {
        const present = new Set(words.map(singular));
        let best: Match<T> | null = null;
        for (const [name, value] of this.names) {
            const parts = name.split(' ');
            if (parts.length > (best?.size ?? 1) && parts.every(part => present.has(part))) {
                best = { words: name, value, start: 0, size: parts.length };
            }
        }
        return best;
    }

    /** The shortest name that has everything in it that was written: "yews at Seers" for the yews behind Seers church. */
    mention(words: string[]): Match<T> | null {
        const wanted = words.filter(word => !FILLER.has(word)).map(singular);
        let best: Match<T> | null = null;
        let shortest = Infinity;
        for (const [name, value] of wanted.length > 1 ? this.names : []) {
            const parts = name.split(' ');
            if (parts.length < shortest && wanted.every(word => parts.includes(word))) {
                shortest = parts.length;
                best = { words: wanted.join(' '), value, start: 0, size: wanted.length };
            }
        }
        return best;
    }

    /** The name that looks most like what was written, for typing mistakes and missing spaces. */
    guess(words: string[], fewestWords: number = 1): Match<T> | null {
        for (let size = Math.min(this.longest + 1, words.length); size >= fewestWords; size--) {
            let best: Match<T> | null = null;
            let fewest = Infinity;
            for (let start = 0; start + size <= words.length; start++) {
                const phrase = words.slice(start, start + size);
                const written = spell(keyOf(phrase));
                for (const real of this.spellings.get(written.name[0]) ?? []) {
                    const wrong = misspelled(written, real);
                    if (wrong < fewest) {
                        fewest = wrong;
                        best = { words: phrase.join(' '), value: this.names.get(real.name)!, start, size };
                    }
                }
            }
            if (best) {
                return best;
            }
        }
        return null;
    }
}

/**
 * Turns the names that people and language models use into things in the game. Built from the running content when the
 * bots start.
 */
class Lexicon {
    private readonly items: Index<number> = new Index();
    /** Names out of the game itself, as opposed to nicknames. */
    private readonly itemNames: Set<string> = new Set();
    private readonly sets: Index<number[]> = new Index();
    private readonly monsters: Index<string[]> = new Index();
    private readonly places: Index<Place & { name: string }> = new Index();
    private readonly kindred: Map<string, number[]> = new Map();

    init(): void {
        this.items.clear();
        this.itemNames.clear();
        this.sets.clear();
        this.monsters.clear();
        this.places.clear();
        this.kindred.clear();
        this.learnItems();
        this.learnMonsters();

        for (const spot of SPOTS) {
            this.places.add(expand(split(spot.name)), spot);
        }
        for (const [name, town] of Object.entries(TOWNS)) {
            this.places.add(expand(split(name)), { ...town.hangouts[0], name }, true);
        }
        for (const bank of BANKS) {
            this.places.add(expand(split(bank.name)), { x: bank.x, z: bank.z, level: bank.level, name: bank.name });
        }
        for (const { name, words, place } of LANDMARKS) {
            this.places.add(expand(split(words)), { ...place, name });
        }
    }

    private learnItems(): void {
        for (let id = 0; id < ObjType.count; id++) {
            const type = ObjType.get(id);
            if (!type?.name || !type.debugname || !type.tradeable || type.certtemplate !== -1) {
                continue;
            }
            const words = split(type.name);
            // a bow without a string has the same name as the real thing
            const known = this.items.get(words);
            const unstrung = known !== undefined && ObjType.get(known).debugname?.startsWith('unstrung_');
            this.items.add(words, id, unstrung);
            this.itemNames.add(keyOf(words));
            const family = this.familyOf(id);
            this.kindred.set(family, [...(this.kindred.get(family) ?? []), id]);
        }
        for (const [nickname, name] of itemNicknames()) {
            const id = ObjType.getId(name);
            if (id !== -1 && ObjType.get(id).tradeable) {
                this.items.add(split(nickname), id);
            }
        }
        for (const [name, pieces] of Object.entries(SETS)) {
            const ids = pieces.map(piece => ObjType.getId(piece));
            if (ids.every(id => id !== -1)) {
                this.sets.add(split(name), ids);
            }
        }
    }

    private learnMonsters(): void {
        const kinds: Map<string, string[]> = new Map();
        for (let id = 0; id < NpcType.count; id++) {
            const type = NpcType.get(id);
            if (type?.name && type.debugname && type.op?.[1] === 'Attack') {
                const name = expand(split(type.name.replace(/-/g, ' '))).join(' ');
                kinds.set(name, [...(kinds.get(name) ?? []), type.debugname]);
            }
        }
        for (const [name, types] of kinds) {
            this.monsters.add(name.split(' '), types);
        }
        for (const [nickname, name] of Object.entries(MONSTER_NICKNAMES)) {
            const real = expand(split(NpcType.getByName(name)?.name?.replace(/-/g, ' ') ?? '')).join(' ');
            this.monsters.add(expand(split(nickname)), kinds.get(real) ?? [name], true);
        }
    }

    /** Potions with a different number of doses in them, or jewellery with other charges, belong together. */
    private familyOf(id: number): string {
        const name = (ObjType.get(id).name ?? '').toLowerCase();
        return /\(\d\)$/.test(name) || name === 'herb' || this.kindred.has(`${name}*`) ? `${name.replace(/ ?\(\d\)$/, '')}*` : `${id}`;
    }

    /** The same thing with any number of doses or charges, and itself. */
    kin(id: number): number[] {
        return [...new Set([id, ...(this.kindred.get(this.familyOf(id)) ?? [])])];
    }

    findItem(text: string): Named<number> | null {
        const words = split(text);
        const match = this.meaningful(words, this.items.find(words)) ?? this.meaningful(words, this.items.guess(words));
        return match && { words: match.words, value: match.value };
    }

    /** One word of slang says nothing when there are other words around it: "fire cape" is not a fire rune. */
    private meaningful<T>(words: string[], match: Match<T> | null): Match<T> | null {
        if (!match || match.size > 1 || this.itemNames.has(singular(match.words))) {
            return match;
        }
        const rest = words.filter((word, index) => index !== match.start && !FILLER.has(word) && !(word in NUMBER_WORDS) && !/^x?\d/.test(word));
        return rest.length === 0 ? match : null;
    }

    /** Which monster somebody means, also when there is a typing mistake in it unless we have to be `strict`. */
    findMonster(text: string, strict: boolean = false): Named<string[]> | null {
        const words = expand(split(text));
        const match = this.monsters.find(words) ?? (strict ? null : this.monsters.guess(words));
        const before = match && match.start > 0 ? words[match.start - 1] : 'the';
        if (!match || (VAGUE.has(singular(match.words)) && !FILLER.has(before) && !/^\d+$/.test(before))) {
            return null;
        }
        return { words: match.words, value: match.value };
    }

    findPlace(text: string): Named<Place & { name: string }> | null {
        const words = expand(split(text));
        const literal = this.places.find(words);
        const loose = this.places.gather(words);
        const exact = loose && loose.size > (literal?.size ?? 0) ? loose : literal;
        // more than a town was meant, so there may be a typing mistake in the rest
        const vague = !exact || (exact.size === 1 && words.filter(word => !FILLER.has(word)).length > 1);
        const match = (vague ? (this.places.mention(words) ?? this.places.guess(words, exact ? 2 : 1)) : null) ?? exact;
        if (match) {
            return { words: match.words, value: match.value };
        }
        return this.lairOf(text) ?? this.shopOf(words);
    }

    /** People know shops by who runs them. */
    private shopOf(words: string[]): Named<Place & { name: string }> | null {
        for (const shop of Shops.all) {
            const keeper = split(npcName(shop.keepers[0]))[0] ?? '';
            if (keeper.length > 2 && keeper !== 'shop' && words.includes(keeper)) {
                return { words: keeper, value: { x: shop.x, z: shop.z, level: shop.level, name: `${npcName(shop.keepers[0])}'s shop` } };
            }
        }
        return null;
    }

    /** Where a monster lives, for "the hill giants" as a place. */
    private lairOf(text: string): Named<Place & { name: string }> | null {
        const monster = this.findMonster(text);
        const lairs = monster ? SPOTS.filter(spot => spot.kind === 'monster' && monster.value.some(type => type in spot.counts)) : [];
        const lair = lairs.find(spot => spot.famous) ?? lairs[0];
        return lair ? { words: monster!.words, value: lair } : null;
    }

    findSkill(text: string): number | null {
        const words = split(text);
        for (const word of [...words, words.join('')]) {
            if (word in SKILL_NAMES) {
                return SKILL_NAMES[word];
            }
        }
        return null;
    }

    /** What to call an item so that nobody takes it for something else that has the same name in the game. */
    nameOf(id: number): string {
        const type = ObjType.get(id);
        const plain = type.certtemplate !== -1 ? ObjType.get(type.certlink) : type;
        // nobody can see what an unidentified herb is
        const name = plain.debugname?.startsWith('unidentified_') ? 'unidentified herb' : (TITLES[plain.debugname ?? ''] ?? (plain.name ?? 'something').toLowerCase());
        return plain === type ? name : `${name} (noted)`;
    }

    /**
     * Reads a list of things with amounts, the way people write them: "100 noted lobs and 5k", "full addy", "all my coal".
     * Says which part made no sense, if any.
     */
    readGoods(text: string): { goods: Goods[]; unknown: string | null } {
        const goods: Goods[] = [];
        const parts = text
            .toLowerCase()
            .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
            .replace(/(\d),(?=\d+ ?[km])/g, '$1.')
            .replace(/(?:@|\bat\b|\bfor\b)?\s*\d+(?:\.\d+)?\s*[km]?\s*(?:gp|coins)?\s*(?:each|ea|per)\b/g, ' ')
            .split(/[,;+&\n]|\band\b|\bplus\b|\bwith\b/)
            .map(part => part.trim())
            .filter(part => split(part).some(word => !/^(nothing|none|free|gift|null|na)$/.test(word)));
        for (const part of parts) {
            const read = this.readPart(part);
            if (read.length === 0) {
                return { goods, unknown: part };
            }
            for (const next of read) {
                const same = goods.find(other => other.id === next.id && other.noted === next.noted);
                if (same) {
                    same.count += next.count;
                } else {
                    goods.push(next);
                }
            }
        }
        return { goods, unknown: null };
    }

    private readPart(part: string): Goods[] {
        const noted = /\b(noted|notes?|certs?)\b/.test(part);
        return this.readWords(
            split(part).filter(word => !/^(noted|notes?|certs?|unnoted)$/.test(word)),
            noted
        );
    }

    private readWords(words: string[], noted: boolean): Goods[] {
        const set = this.sets.find(words);
        const single = this.meaningful(words, this.items.find(words));
        const match: Match<number[]> | null = set && set.size >= (single?.size ?? 0) ? set : single ? { ...single, value: [single.value] } : null;
        const end = match ? match.start + match.size : 0;
        // "12 swordfish 5 lobsters"
        const next = match ? words.findIndex((word, index) => index >= end && /^\d/.test(word) && this.items.find(words.slice(index + 1)) !== null) : -1;
        if (match && next !== -1) {
            return [...this.readWords(words.slice(0, next), noted), ...this.readWords(words.slice(next), noted)];
        }
        const count = this.readCount(words.filter((_, index) => index < (match?.start ?? 0) || index >= end));
        if (match) {
            return match.value.map(id => ({ id, count: count ?? 1, noted }));
        }
        // just a number is money
        if (count !== null && count !== Infinity && words.every(word => FILLER.has(word) || /^(\d.*|mil|mill|million|thousand)$/.test(word) || word in NUMBER_WORDS)) {
            return [{ id: ObjType.getId('coins'), count, noted: false }];
        }
        const guess = this.meaningful(words, this.items.guess(words));
        return guess ? [{ id: guess.value, count: this.readCount(words.filter((_, index) => index < guess.start || index >= guess.start + guess.size)) ?? 1, noted }] : [];
    }

    /** "20", "20k", "x20", "1.5 m", "two", "all". */
    private readCount(words: string[]): number | null {
        for (const [index, word] of words.entries()) {
            const match = word.match(/^x?(\d+(?:\.\d+)?)(k|m|mil|mill|gp|x)?$/);
            if (match) {
                const unit = match[2] ?? words[index + 1] ?? '';
                return Math.round(parseFloat(match[1]) * (/^(k|thousand)$/.test(unit) ? 1000 : /^(m|mil|mill|million)$/.test(unit) ? 1000000 : 1));
            }
            if (word in NUMBER_WORDS) {
                return NUMBER_WORDS[word];
            }
        }
        return words.some(word => word === 'all' || word === 'every') ? Infinity : null;
    }

    /** "100 lobster, 20k coins and a rune scimitar" for a list of things. */
    writeGoods(stacks: readonly { id: number; count: number }[]): string {
        const parts = stacks.map(({ id, count }) => {
            const name = this.nameOf(id);
            if (count === 1 || !Number.isFinite(count)) {
                return count === 1 ? name : `all ${name}`;
            }
            return `${count >= 1000000 ? `${Number((count / 1000000).toFixed(2))}m` : count >= 10000 ? `${Number((count / 1000).toFixed(1))}k` : count} ${name}`;
        });
        return parts.length === 0 ? 'nothing' : parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
    }
}

export default new Lexicon();
