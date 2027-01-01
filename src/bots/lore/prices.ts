import ObjType from '#/cache/config/ObjType.js';

/** What things sold for between players in January 2005: low, high. */
const STREET: Record<string, [number, number]> = {
    logs: [10, 30],
    oak_logs: [20, 35],
    willow_logs: [15, 35],
    maple_logs: [50, 120],
    yew_logs: [250, 300],
    magic_logs: [900, 1200],
    copper_ore: [10, 20],
    iron_ore: [50, 100],
    coal: [100, 130],
    gold_ore: [120, 200],
    mithril_ore: [400, 500],
    adamantite_ore: [800, 1100],
    runite_ore: [10000, 12500],
    blankrune: [25, 40],
    iron_bar: [80, 150],
    steel_bar: [500, 600],
    gold_bar: [150, 280],
    mithril_bar: [1000, 1100],
    adamantite_bar: [1600, 2300],
    runite_bar: [14000, 16000],
    airrune: [10, 20],
    firerune: [10, 20],
    mindrune: [8, 15],
    cosmicrune: [70, 150],
    chaosrune: [100, 180],
    naturerune: [280, 350],
    lawrune: [350, 600],
    deathrune: [250, 400],
    bloodrune: [600, 1000],
    raw_lobster: [120, 180],
    lobster: [150, 180],
    swordfish: [200, 300],
    raw_shark: [600, 900],
    shark: [700, 1000],
    tuna: [50, 100],
    big_bones: [100, 250],
    dragon_bones: [1500, 2500],
    cow_hide: [60, 120],
    dragonhide_green: [1000, 1500],
    dragonhide_blue: [1500, 2100],
    dragonhide_red: [1900, 2500],
    dragonhide_black: [2600, 3400],
    feather: [5, 12],
    flax: [50, 90],
    bow_string: [100, 150],
    yew_longbow: [600, 750],
    magic_longbow: [1300, 1500],
    magic_shortbow: [1000, 1500],
    steel_arrow: [20, 40],
    rune_arrow: [350, 450],
    rune_dagger: [5000, 7000],
    rune_scimitar: [25000, 40000],
    rune_longsword: [19500, 28000],
    rune_battleaxe: [28000, 45000],
    rune_2h_sword: [38000, 45000],
    rune_mace: [9000, 12000],
    rune_axe: [20000, 30000],
    rune_pickaxe: [28000, 35000],
    rune_med_helm: [11600, 15000],
    rune_full_helm: [30000, 35000],
    rune_chainbody: [31000, 40000],
    rune_platebody: [60000, 75000],
    rune_platelegs: [42000, 52000],
    rune_plateskirt: [40000, 50000],
    rune_kiteshield: [38000, 50000],
    rune_sq_shield: [24000, 32000],
    adamant_platebody: [9000, 14000],
    adamant_full_helm: [2500, 3200],
    mithril_platebody: [3800, 5000],
    black_platebody: [2800, 3800],
    black_platebody_trim: [50000, 150000],
    rune_platebody_gold: [500000, 800000],
    highwaymanmask: [25000, 60000],
    robinhoodhat: [1500000, 1900000],
    dragon_dagger: [25000, 35000],
    dragon_longsword: [95000, 110000],
    dragon_mace: [45000, 52000],
    dragon_battleaxe: [150000, 200000],
    dragon_med_helm: [900000, 1300000],
    dragonshield_a: [1500000, 3500000],
    dragonshield_b: [550000, 750000],
    dragon_chainbody: [15000000, 30000000],
    dragon_platelegs: [2000000, 6000000],
    granite_shield: [50000, 90000],
    dragonhide_body: [5500, 8000],
    black_dragonhide_body: [15000, 24000],
    amulet_of_strength: [1800, 4000],
    amulet_of_power: [3500, 8000],
    amulet_of_glory: [60000, 110000],
    sapphire: [300, 600],
    diamond: [2500, 5000],
    dragonstone: [50000, 100000],
    unidentified_guam: [300, 800],
    limpwurt_root: [300, 600],
    snape_grass: [150, 300],
    '4doseprayerrestore': [4000, 7000],
    '4dose1attack': [150, 300],
    '4dose1strength': [300, 600],
    '4dose1defense': [300, 500],
    '4dose2attack': [1500, 2500],
    '4dose2strength': [2500, 4000],
    '4dose2defense': [1500, 2500],
    '4dosestatrestore': [300, 600],
    '4doserangerspotion': [2000, 3000],
    twpart1: [175000, 187500],
    battlestaff: [7000, 9000],
    viking_helmet_crush: [55000, 70000],
    santa_hat: [150000, 400000],
    halloweenmask_red: [250000, 450000],
    halloweenmask_blue: [250000, 400000],
    halloweenmask_green: [250000, 400000],
    christmas_cracker: [20000000, 35000000],
    blue_partyhat: [20000000, 32000000],
    white_partyhat: [15000000, 28000000],
    red_partyhat: [13000000, 24000000],
    green_partyhat: [10000000, 21000000],
    yellow_partyhat: [10000000, 20000000],
    purple_partyhat: [8000000, 18000000],
    pumpkin: [300000, 4000000],
    easter_egg: [300000, 4000000]
};

/** Range in which an item changes hands between players. */
export function streetPrice(obj: number): [number, number] {
    let type = ObjType.get(obj);
    if (type.certtemplate !== -1) {
        type = ObjType.get(type.certlink);
    }
    if (type.debugname === 'coins') {
        return [1, 1];
    }
    const known = STREET[type.debugname ?? ''];
    if (known) {
        return known;
    }
    const potion = type.debugname?.match(/^(\d)dose(.+)$/);
    if (potion && `4dose${potion[2]}` in STREET) {
        const [low, high] = STREET[`4dose${potion[2]}`];
        return [Math.round((low * Number(potion[1])) / 4), Math.round((high * Number(potion[1])) / 4)];
    }
    if (!type.tradeable) {
        return [0, 0];
    }
    // nobody sells for less than what high alchemy pays
    return [Math.max(1, Math.floor(type.cost * 0.6)), Math.max(1, Math.ceil(type.cost * 0.95))];
}

/** Whether other players would be interested, as opposed to things that only shops take. */
export function isSoughtAfter(obj: number): boolean {
    const type = ObjType.get(obj);
    const plain = type.certtemplate !== -1 ? ObjType.get(type.certlink) : type;
    return plain.tradeable && plain.debugname !== 'coins' && ((plain.debugname ?? '').replace(/^\ddose/, '4dose') in STREET || plain.cost >= 5000);
}

/** What we think something is worth. */
export function worth(obj: number, count: number = 1): number {
    const [low, high] = streetPrice(obj);
    return Math.floor(((low + high) / 2) * count);
}

/** Rounds the way people do: 147 becomes 150, 23412 becomes 23000. */
export function roundPrice(amount: number): number {
    if (amount < 20) {
        return Math.max(1, Math.round(amount));
    }
    const magnitude = Math.pow(10, Math.floor(Math.log10(amount)) - 1);
    const step = magnitude * (amount / magnitude < 30 ? 1 : 5);
    return Math.round(amount / step) * step;
}

/** "150", "2k", "1.5m". */
export function writePrice(amount: number): string {
    const short = (value: number, unit: string) => `${Number(value.toFixed(value < 10 ? 1 : 0))}${unit}`;
    if (amount >= 1000000) {
        return short(amount / 1000000, 'm');
    }
    if (amount >= 1000) {
        return short(amount / 1000, 'k');
    }
    return `${amount}`;
}

/** Understands "150", "2k", "1.5m", "2 mill". */
export function readPrice(text: string): number | null {
    const match = text.toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*(k|m|mil|mill|gp)?\b/);
    if (!match) {
        return null;
    }
    const value = parseFloat(match[1].replace(',', '.'));
    return Math.round(value * (match[2] === 'k' ? 1000 : match[2]?.startsWith('m') ? 1000000 : 1));
}

/** What a pile of things is worth in total. */
export function valueOf(stacks: readonly { id: number; count: number }[]): number {
    return stacks.reduce((total, { id, count }) => total + worth(id, count), 0);
}
