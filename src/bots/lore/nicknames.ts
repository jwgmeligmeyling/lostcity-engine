/** What players called things. Mostly put together from parts, because "addy" goes with everything made of adamantite. */

/** Nickname to debug name. Can not hide a real name. */
type Names = [nickname: string, debugname: string][];

const METALS: Record<string, string[]> = {
    bronze: ['bronze', 'brz'],
    iron: ['iron'],
    steel: ['steel'],
    black: ['black', 'blk'],
    mithril: ['mithril', 'mith', 'mithy', 'mithral', 'mirthil', 'mithirl', 'mithrill'],
    adamant: ['adamant', 'addy', 'addie', 'adam', 'adamantite', 'adamnt', 'adament', 'addamant'],
    rune: ['rune', 'r', 'runite'],
    dragon: ['dragon', 'd', 'drag']
};

/** Names for each piece, the last part of the debug name first. */
const PIECES: Record<string, string[]> = {
    platebody: ['platebody', 'plate body', 'plate', 'pl8', 'pl8body', 'platemail', 'body', 'top'],
    platelegs: ['platelegs', 'plate legs', 'legs', 'pl8legs', 'leggings'],
    plateskirt: ['plateskirt', 'plate skirt', 'skirt', 'pl8skirt'],
    chainbody: ['chainbody', 'chain body', 'chain', 'chainmail', 'chain mail'],
    full_helm: ['full helm', 'full helmet', 'full', 'fullhelm', 'helm', 'helmet', 'full h'],
    med_helm: ['med helm', 'med', 'medhelm', 'med helmet', 'medium helm', 'medium helmet'],
    kiteshield: ['kiteshield', 'kite shield', 'kite', 'shield'],
    sq_shield: ['sq shield', 'sq', 'square shield', 'square', 'sqshield'],
    scimitar: ['scimitar', 'scim', 'scimmy', 'scimi', 'scimmi', 'scimy'],
    longsword: ['longsword', 'long sword', 'long', 'longy'],
    sword: ['sword', 'short sword', 'shortsword', 'short'],
    '2h_sword': ['2h sword', '2h', '2hander', '2 hander', '2handed sword', '2 handed sword', 'two handed sword', 'two hander', '2 hand sword', '2hsword'],
    battleaxe: ['battleaxe', 'battle axe', 'battle', 'baxe', 'b axe', 'bax'],
    warhammer: ['warhammer', 'war hammer', 'hammer', 'wham'],
    mace: ['mace'],
    dagger: ['dagger', 'dag', 'dagg'],
    dagger_p: ['dagger p', 'poisoned dagger', 'poison dagger', 'dag p', 'dagger poisoned'],
    spear: ['spear'],
    halberd: ['halberd', 'hally', 'halb', 'halbard'],
    claws: ['claws'],
    axe: ['axe', 'hatchet'],
    pickaxe: ['pickaxe', 'pick', 'pick axe', 'pic'],
    arrow: ['arrow', 'arr'],
    arrowheads: ['arrowheads', 'arrow heads', 'arrowtips', 'arrow tips', 'heads', 'tips'],
    dart: ['dart'],
    dart_tip: ['dart tip'],
    knife: ['knife', 'throwing knife'],
    javelin: ['javelin', 'jav'],
    thrownaxe: ['thrownaxe', 'throwing axe', 'thrown axe', 'throwaxe'],
    bar: ['bar'],
    ore: ['ore']
};

/** Places where the content spells a metal differently. */
const ODD_METALS: Record<string, string> = {
    adamant_warhammer: 'adamnt_warhammer',
    adamant_thrownaxe: 'adamnt_thrownaxe',
    adamant_bar: 'adamantite_bar',
    adamant_ore: 'adamantite_ore',
    rune_bar: 'runite_bar',
    rune_ore: 'runite_ore',
    // dragon comes in one kind of each
    dragon_full_helm: 'dragon_med_helm',
    dragon_kiteshield: 'dragon_sq_shield',
    dragon_axe: 'dragon_battleaxe'
};

const TRIMMABLE = ['platebody', 'platelegs', 'plateskirt', 'full_helm', 'kiteshield'];
const TRIMS: Record<string, (piece: string) => string[]> = {
    trim: piece => [`${piece} t`, `${piece} trimmed`, `${piece} trim`, `trimmed ${piece}`, `trim ${piece}`],
    gold: piece => [`${piece} g`, `${piece} gold trimmed`, `${piece} gold trim`, `gold trimmed ${piece}`, `gold trim ${piece}`]
};
const GODS: Record<string, string[]> = { zamorak: ['zamorak', 'zammy', 'zam'], saradomin: ['saradomin', 'sara'], guthix: ['guthix', 'guth'] };

function* metalNames(): Generator<[string, string]> {
    for (const [metal, metals] of Object.entries(METALS)) {
        for (const [piece, pieces] of Object.entries(PIECES)) {
            const debugname = ODD_METALS[`${metal}_${piece}`] ?? `${metal}_${piece}`;
            for (const name of metals) {
                for (const part of pieces) {
                    yield [`${name} ${part}`, debugname];
                    // "r2h" and "d2h" are written in one word
                    if (name.length === 1 && part.startsWith('2h')) {
                        yield [`${name}${part}`, debugname];
                    }
                }
            }
        }
    }
    for (const metal of ['black', 'adamant', 'rune']) {
        for (const piece of TRIMMABLE) {
            for (const [trim, write] of Object.entries(TRIMS)) {
                for (const name of METALS[metal]) {
                    for (const part of PIECES[piece]) {
                        for (const nickname of [...write(`${name} ${part}`), `${name} ${write(part).at(-1)}`]) {
                            yield [nickname, `${metal}_${piece}_${trim}`];
                        }
                    }
                }
            }
        }
    }
    for (const [god, names] of Object.entries(GODS)) {
        for (const piece of TRIMMABLE) {
            for (const name of names) {
                for (const part of PIECES[piece]) {
                    yield [`${name} ${part}`, `rune_${piece}_${god}`];
                }
            }
        }
    }
}

const HIDES: [string, string][] = [
    ['green', ''],
    ['blue', 'blue_'],
    ['red', 'red_'],
    ['black', 'black_']
];
const HIDE_WORDS = ['dhide', 'd hide', 'dragonhide', 'dragon hide'];
const HIDE_PIECES: Record<string, string[]> = {
    dragonhide_body: ['body', 'top'],
    dragonhide_chaps: ['chaps', 'legs', 'bottoms'],
    dragon_vambraces: ['vambraces', 'vambs', 'vamps', 'vams', 'gloves']
};

function* hideNames(): Generator<[string, string]> {
    for (const [colour, prefix] of HIDES) {
        for (const word of HIDE_WORDS) {
            for (const [debugname, pieces] of Object.entries(HIDE_PIECES)) {
                for (const piece of pieces) {
                    yield [`${colour} ${word} ${piece}`, `${prefix}${debugname}`];
                    yield [`${colour} ${piece}`, `${prefix}${debugname}`];
                }
            }
            yield [`${colour} ${word}`, `dragonhide_${colour}`];
        }
        yield [`${colour} hide`, `dragonhide_${colour}`];
        for (const word of ['leather', 'dragon leather', 'd leather', 'dleather']) {
            yield [`${colour} ${word}`, colour === 'green' ? 'dragon_leather' : `dragon_leather_${colour}`];
        }
    }
    for (const word of HIDE_WORDS) {
        yield [word, 'dragonhide_green'];
        yield [`${word} body`, 'dragonhide_body'];
        yield [`${word} chaps`, 'dragonhide_chaps'];
        yield [`${word} vambs`, 'dragon_vambraces'];
    }
}

/** Potions: the debug name after the number of doses, and the names without "potion". */
const POTIONS: Record<string, string[]> = {
    '1attack': ['attack', 'att', 'atk'],
    '2attack': ['super attack', 'super att', 'super atk', 'sup att', 'sup attack', 's att'],
    '1strength': ['strength', 'str'],
    '2strength': ['super strength', 'super str', 'sup str', 'sup strength', 's str'],
    '1defense': ['defence', 'defense', 'def'],
    '2defense': ['super defence', 'super defense', 'super def', 'sup def', 's def'],
    prayerrestore: ['prayer', 'pray', 'p'],
    statrestore: ['restore', 'stat restore'],
    '2restore': ['super restore', 'sup restore'],
    rangerspotion: ['ranging', 'range', 'ranged'],
    fisherspotion: ['fishing', 'fish'],
    antipoison: ['antipoison', 'anti poison', 'anti p', 'anti'],
    '2antipoison': ['superantipoison', 'super antipoison', 'super anti', 'super anti poison'],
    '1antidragon': ['antifire', 'anti fire', 'antidragon', 'anti dragon'],
    potionofzamorak: ['zamorak', 'zammy'],
    '1energy': ['energy'],
    '2energy': ['super energy'],
    '1agility': ['agility', 'agil'],
    '1magic': ['magic', 'mage']
};
/** Names that nobody takes for anything but a potion, also without the word. */
const ONLY_POTIONS = /^(super|sup|s) |anti|energy$/;

function* potionNames(): Generator<[string, string]> {
    for (const [debugname, names] of Object.entries(POTIONS)) {
        for (const name of names) {
            for (const word of [`${name} potion`, `${name} pot`, `${name}pot`, `potion of ${name}`, ...(ONLY_POTIONS.test(name) ? [name] : [])]) {
                for (const doses of [3, 4, 2, 1]) {
                    const full = debugname === '1strength' && doses === 4 ? 'strength4' : `${doses}dose${debugname}`;
                    yield [`${word} ${doses}`, full];
                    yield [`${doses} dose ${word}`, full];
                    yield [`${doses}dose ${word}`, full];
                    if (doses === 3) {
                        yield [word, full];
                    }
                }
            }
        }
    }
}

const RUNES: Record<string, string[]> = {
    air: ['air'],
    water: ['water'],
    earth: ['earth'],
    fire: ['fire'],
    mind: ['mind'],
    body: ['body'],
    cosmic: ['cosmic', 'cos', 'cosmo'],
    chaos: ['chaos'],
    nature: ['nature', 'nat'],
    law: ['law'],
    death: ['death'],
    blood: ['blood'],
    soul: ['soul']
};

function* magicNames(): Generator<[string, string]> {
    for (const [rune, names] of Object.entries(RUNES)) {
        for (const name of names) {
            for (const nickname of [`${name} rune`, `${name}rune`, `rune of ${name}`, name]) {
                yield [nickname, `${rune}rune`];
            }
            for (const nickname of [`${name} talisman`, `${name} tally`, `${name} tali`, `${name} talli`]) {
                yield [nickname, `${rune}_talisman`];
            }
        }
    }
    for (const element of ['air', 'water', 'earth', 'fire']) {
        yield [`${element} staff`, `staff_of_${element}`];
        for (const word of ['battlestaff', 'battle staff', 'bstaff', 'b staff']) {
            yield [`${element} ${word}`, `${element}_battlestaff`];
        }
        for (const word of [`mystic ${element}`, `mystic ${element} staff`, `mystic ${element} battlestaff`, `${element} mystic staff`]) {
            yield [word, `mystic_${element}_staff`];
        }
        yield [`${element} orb`, `${element}_orb`];
    }
}

/** Herbs: name of the clean one, what the dirty and the half-finished ones are called, and what people write. */
const HERBS: [string, string, string[]][] = [
    ['guam_leaf', 'guam', ['guam', 'guam leaf']],
    ['marentill', 'marentill', ['marrentill', 'marentill', 'marr']],
    ['tarromin', 'tarromin', ['tarromin', 'tarr', 'taromin']],
    ['harralander', 'harralander', ['harralander', 'harra', 'harr', 'harlander']],
    ['ranarr_weed', 'ranarr', ['ranarr', 'ranarr weed', 'ranar', 'ran']],
    ['toadflax', 'toadflax', ['toadflax', 'toad flax']],
    ['irit_leaf', 'irit', ['irit', 'irit leaf']],
    ['avantoe', 'avantoe', ['avantoe', 'avan', 'avantoe herb']],
    ['kwuarm', 'kwuarm', ['kwuarm', 'kwu', 'kwarm']],
    ['snapdragon', 'snapdragon', ['snapdragon', 'snap', 'snap dragon']],
    ['cadantine', 'cadantine', ['cadantine', 'cad', 'cadan']],
    ['lantadyme', 'lantadyme', ['lantadyme', 'lant', 'lanta']],
    ['dwarf_weed', 'dwarf_weed', ['dwarf weed', 'dwarfweed']],
    ['torstol', 'torstol', ['torstol', 'tors']]
];

function* herbNames(): Generator<[string, string]> {
    for (const [clean, base, names] of HERBS) {
        for (const name of names) {
            yield [name, clean];
            yield [`clean ${name}`, clean];
            yield [`id ${name}`, clean];
            for (const word of ['unid', 'unidentified', 'unided', 'un id', 'grimy', 'dirty']) {
                yield [`${word} ${name}`, `unidentified_${base}`];
            }
            yield [`unf ${name}`, `${base.replace('_', '')}vial`];
            yield [`${name} unf`, `${base.replace('_', '')}vial`];
        }
    }
}

const FISH: Record<string, string[]> = {
    shrimp: ['shrimp', 'shrimpy'],
    anchovies: ['anchovy', 'ancho', 'anchie', 'anch'],
    sardine: ['sardine', 'sard'],
    herring: ['herring'],
    mackerel: ['mackerel', 'mack'],
    trout: ['trout'],
    cod: ['cod'],
    pike: ['pike'],
    salmon: ['salmon', 'salmo'],
    tuna: ['tuna', 'tunny'],
    lobster: ['lobster', 'lob', 'lobbie', 'lobby', 'lobbys', 'lobbo', 'lobbster'],
    bass: ['bass', 'big bass'],
    swordfish: ['swordfish', 'swordy', 'swordie', 'swordi', 'swordys', 'sword fish'],
    shark: ['shark', 'sharky', 'sharkie'],
    mantaray: ['manta', 'manta ray', 'mantaray', 'ray'],
    seaturtle: ['turtle', 'sea turtle', 'seaturtle', 'turt']
};

const WOODS: Record<string, string[]> = { oak: ['oak'], willow: ['willow', 'will'], maple: ['maple'], yew: ['yew'], magic: ['magic', 'mage'] };
const BOWS: Record<string, string[]> = { longbow: ['longbow', 'long bow', 'long', 'lb'], shortbow: ['shortbow', 'short bow', 'short', 'sb'] };

function* gatheringNames(): Generator<[string, string]> {
    for (const [debugname, names] of Object.entries(FISH)) {
        for (const name of names) {
            yield [name, debugname];
            yield [`cooked ${name}`, debugname];
            yield [`raw ${name}`, `raw_${debugname}`];
            yield [`uncooked ${name}`, `raw_${debugname}`];
        }
    }
    for (const [wood, names] of Object.entries(WOODS)) {
        for (const name of names) {
            yield [name, `${wood}_logs`];
            yield [`${name} log`, `${wood}_logs`];
            for (const [bow, bows] of Object.entries(BOWS)) {
                for (const word of bows) {
                    yield [`${name} ${word}`, `${wood}_${bow}`];
                    for (const unstrung of [`${name} ${word} u`, `${name} ${word} unstrung`, `unstrung ${name} ${word}`, `u ${name} ${word}`]) {
                        yield [unstrung, `unstrung_${wood}_${bow}`];
                    }
                }
            }
        }
    }
    for (const [ore, names] of Object.entries({ copper: ['copper'], tin: ['tin'], silver: ['silver'], iron: ['iron'], mithril: ['mith', 'mithril'], adamantite: ['addy', 'adamantite'], runite: ['runite'] })) {
        for (const name of names) {
            yield [name, `${ore}_ore`];
        }
    }
}

const AMULETS: Record<string, string[]> = { strength: ['strength', 'str'], power: ['power', 'pow'], accuracy: ['accuracy', 'acc'], defence: ['defence', 'defense', 'def'], magic: ['magic', 'mage'], glory: ['glory'] };
const COLOURS = ['red', 'yellow', 'blue', 'green', 'purple', 'white'];
const GEMS: Record<string, string[]> = {
    sapphire: ['sapphire', 'saph', 'sapph', 'saphire'],
    emerald: ['emerald', 'emmy', 'emer'],
    ruby: ['ruby'],
    diamond: ['diamond', 'dia', 'diam'],
    dragonstone: ['dragonstone', 'dragon stone', 'd stone', 'dstone']
};

function* jewelNames(): Generator<[string, string]> {
    for (const [kind, names] of Object.entries(AMULETS)) {
        for (const name of names) {
            for (const word of ['amulet', 'ammy', 'ammie', 'ammi', 'amy', 'neck']) {
                yield [`${name} ${word}`, `amulet_of_${kind}`];
                yield [`${word} of ${name}`, `amulet_of_${kind}`];
            }
        }
    }
    yield ['glory', 'amulet_of_glory'];
    for (const charges of [1, 2, 3, 4]) {
        yield [`glory ${charges}`, `amulet_of_glory_${charges}`];
    }
    for (const [gem, names] of Object.entries(GEMS)) {
        for (const name of names) {
            yield [name, gem];
            yield [`cut ${name}`, gem];
            for (const word of ['uncut', 'unc', 'raw']) {
                yield [`${word} ${name}`, `uncut_${gem}`];
            }
        }
    }
    for (const colour of COLOURS) {
        for (const word of ['phat', 'party hat', 'partyhat', 'p hat', 'paper hat']) {
            yield [`${colour} ${word}`, `${colour}_partyhat`];
        }
        for (const word of ['mask', 'halloween mask', 'hween', 'hween mask', 'h ween', 'h ween mask', 'halloweenmask', 'halloween']) {
            yield [`${colour} ${word}`, `halloweenmask_${colour}`];
        }
        yield [`${colour} cape`, `${colour}_cape`];
    }
    yield ['black cape', 'black_cape'];
    yield ['orange cape', 'orange_cape'];
}

/** Everything that is a story of its own. */
const SINGLE: Names = [
    ['gold', 'coins'],
    ['gp', 'coins'],
    ['gps', 'coins'],
    ['cash', 'coins'],
    ['money', 'coins'],
    ['gold coin', 'coins'],
    ['gold piece', 'coins'],
    ['ess', 'blankrune'],
    ['essence', 'blankrune'],
    ['rune ess', 'blankrune'],
    ['pure ess', 'blankrune'],
    ['pure essence', 'blankrune'],
    ['blank rune', 'blankrune'],
    ['bbone', 'big_bones'],
    ['big bone', 'big_bones'],
    ['giant bone', 'big_bones'],
    ['dbone', 'dragon_bones'],
    ['d bone', 'dragon_bones'],
    ['drag bone', 'dragon_bones'],
    ['baby dragon bone', 'babydragon_bones'],
    ['baby d bone', 'babydragon_bones'],
    ['normal bone', 'bones'],
    ['dds', 'dragon_dagger_p'],
    ['d dagger s', 'dragon_dagger_p'],
    ['msb', 'magic_shortbow'],
    ['hide', 'cow_hide'],
    ['cow hide', 'cow_hide'],
    ['vamb', 'dragon_vambraces'],
    ['chaps', 'leather_chaps'],
    ['tanned hide', 'leather'],
    ['soft leather', 'leather'],
    ['leather top', 'leather_armour'],
    ['leather armour', 'leather_armour'],
    ['studded leather', 'studded_body'],
    ['studded leather body', 'studded_body'],
    ['studded top', 'studded_body'],
    ['studded leg', 'studded_chaps'],
    ['string', 'bow_string'],
    ['bowstring', 'bow_string'],
    ['bow string', 'bow_string'],
    ['shaft', 'arrow_shaft'],
    ['headless', 'headless_arrow'],
    ['arrow', 'bronze_arrow'],
    ['normal arrow', 'bronze_arrow'],
    ['santa', 'santa_hat'],
    ['phat', 'blue_partyhat'],
    ['party hat', 'blue_partyhat'],
    ['partyhat', 'blue_partyhat'],
    ['hween', 'halloweenmask_red'],
    ['h ween', 'halloweenmask_red'],
    ['h ween mask', 'halloweenmask_red'],
    ['hween mask', 'halloweenmask_red'],
    ['cracker', 'christmas_cracker'],
    ['xmas cracker', 'christmas_cracker'],
    ['log', 'logs'],
    ['normal log', 'logs'],
    ['regular log', 'logs'],
    ['coal ore', 'coal'],
    ['steel', 'steel_bar'],
    ['unid', 'unidentified_guam'],
    ['unided herb', 'unidentified_guam'],
    ['unid herb', 'unidentified_guam'],
    ['unidentified herb', 'unidentified_guam'],
    ['limp', 'limpwurt_root'],
    ['limp root', 'limpwurt_root'],
    ['limpwurt', 'limpwurt_root'],
    ['limpwort', 'limpwurt_root'],
    ['limpwort root', 'limpwurt_root'],
    ['newt eye', 'eye_of_newt'],
    ['newt', 'eye_of_newt'],
    ['spider egg', 'red_spiders_eggs'],
    ['red egg', 'red_spiders_eggs'],
    ['red spider egg', 'red_spiders_eggs'],
    ['snape', 'snape_grass'],
    ['water vial', 'vial_water'],
    ['vial water', 'vial_water'],
    ['empty vial', 'vial_empty'],
    ['wine', 'jug_wine'],
    ['zammy wine', 'wine_of_zamorak'],
    ['wine of zammy', 'wine_of_zamorak'],
    ['b staff', 'battlestaff'],
    ['bstaff', 'battlestaff'],
    ['battle staff', 'battlestaff'],
    ['row', 'ring_of_wealth'],
    ['wealth ring', 'ring_of_wealth'],
    ['wealth', 'ring_of_wealth'],
    ['rol', 'ring_of_life'],
    ['life ring', 'ring_of_life'],
    ['recoil', 'ring_of_recoil'],
    ['recoil ring', 'ring_of_recoil'],
    ['duel ring', 'ring_of_dueling_8'],
    ['dueling ring', 'ring_of_dueling_8'],
    ['ring of dueling', 'ring_of_dueling_8'],
    ['forging ring', 'ring_of_forging'],
    ['games neck', 'necklace_of_minigames_8'],
    ['games necklace', 'necklace_of_minigames_8'],
    ['tooth half', 'keyhalf1'],
    ['loop half', 'keyhalf2'],
    ['half key', 'keyhalf1'],
    ['key half', 'keyhalf1'],
    ['c key', 'crystal_key'],
    ['left half', 'dragonshield_a'],
    ['shield left', 'dragonshield_a'],
    ['d shield left', 'dragonshield_a'],
    ['dragon left half', 'dragonshield_a'],
    ['right half', 'dragonshield_b'],
    ['shield right', 'dragonshield_b'],
    ['d shield right', 'dragonshield_b'],
    ['dragon right half', 'dragonshield_b'],
    ['cannon ball', 'mcannonball'],
    ['cball', 'mcannonball'],
    ['c ball', 'mcannonball'],
    ['dfs', 'antidragonbreathshield'],
    ['anti dragon shield', 'antidragonbreathshield'],
    ['antidragon shield', 'antidragonbreathshield'],
    ['anti fire shield', 'antidragonbreathshield'],
    ['antifire shield', 'antidragonbreathshield'],
    ['anti dragonbreath shield', 'antidragonbreathshield'],
    ['ranger boot', 'boots_ranger'],
    ['rangers', 'boots_ranger'],
    ['wizard boot', 'boots_wizard'],
    ['wiz boot', 'boots_wizard'],
    ['robin', 'robinhoodhat'],
    ['robin hood', 'robinhoodhat'],
    ['robin hat', 'robinhoodhat'],
    ['pirate hat', 'piratehat'],
    ['highway mask', 'highwaymanmask'],
    ['zerker helm', 'viking_helmet_crush'],
    ['zerker', 'viking_helmet_crush'],
    ['berserker', 'viking_helmet_crush'],
    ['granite', 'granite_shield'],
    ['g shield', 'granite_shield'],
    ['monk robe', 'monkrobetop'],
    ['monk robe top', 'monkrobetop'],
    ['monk top', 'monkrobetop'],
    ['monk robe bottom', 'monkrobebottom'],
    ['monk bottom', 'monkrobebottom'],
    ['zammy robe', 'zamrobetop'],
    ['zamorak robe', 'zamrobetop'],
    ['zammy robe top', 'zamrobetop'],
    ['zammy top', 'zamrobetop'],
    ['zammy robe bottom', 'zamrobebottom'],
    ['zammy bottom', 'zamrobebottom'],
    ['wizard hat', 'bluewizhat'],
    ['wiz hat', 'bluewizhat'],
    ['blue wizard hat', 'bluewizhat'],
    ['black wizard hat', 'blackwizhat'],
    ['wizard robe', 'wizards_robe'],
    ['blue robe', 'wizards_robe'],
    ['wiz robe', 'wizards_robe'],
    ['fly rod', 'fly_fishing_rod'],
    ['rod', 'fishing_rod'],
    ['fishing net', 'net'],
    ['small net', 'net'],
    ['big net', 'big_net'],
    ['bait', 'fishing_bait'],
    ['lob pot', 'lobster_pot'],
    ['cage', 'lobster_pot'],
    ['tinder', 'tinderbox'],
    ['tinder box', 'tinderbox'],
    ['anchovy pizza', 'anchovie_pizza'],
    ['pizza', 'plain_pizza'],
    ['choc cake', 'chocolate_cake'],
    ['meat', 'cooked_meat'],
    ['chicken', 'cooked_chicken'],
    ['spinach', 'spinach_roll'],
    ['pess', 'blankrune'],
    ['xbow', 'crossbow'],
    ['x bow', 'crossbow'],
    ['cross bow', 'crossbow'],
    ['wolf fur', 'grey_wolf_fur'],
    ['uni horn', 'unicorn_horn'],
    ['blue scale', 'blue_dragon_scale'],
    ['dragon scale', 'blue_dragon_scale']
];

/** All nicknames, the ones that should win first. */
export function itemNicknames(): Names {
    return [...SINGLE, ...metalNames(), ...hideNames(), ...potionNames(), ...magicNames(), ...herbNames(), ...gatheringNames(), ...jewelNames()];
}

/** Things that go by one name but are several: "full rune", "super set". */
export const SETS: Record<string, string[]> = {
    'monk robes set': ['monkrobetop', 'monkrobebottom'],
    'full monk': ['monkrobetop', 'monkrobebottom'],
    'full monk robe': ['monkrobetop', 'monkrobebottom'],
    'full zammy robe': ['zamrobetop', 'zamrobebottom'],
    'zammy robe set': ['zamrobetop', 'zamrobebottom'],
    'super set': ['3dose2attack', '3dose2strength', '3dose2defense'],
    'super pot set': ['3dose2attack', '3dose2strength', '3dose2defense'],
    cannon: ['twpart1', 'twpart2', 'twpart3', 'twpart4'],
    'dwarf cannon': ['twpart1', 'twpart2', 'twpart3', 'twpart4'],
    'cannon set': ['twpart1', 'twpart2', 'twpart3', 'twpart4'],
    ...Object.fromEntries(
        Object.entries(METALS)
            .filter(([metal]) => metal !== 'dragon')
            .flatMap(([metal, names]) =>
                names
                    .filter(name => name.length > 1)
                    .flatMap(name =>
                        [`full ${name}`, `${name} set`, `full ${name} set`, `${name} full set`, `${name} armour`, `${name} armor`, `full ${name} armour`].map(phrase => [
                            phrase,
                            ['full_helm', 'platebody', 'platelegs', 'kiteshield'].map(piece => `${metal}_${piece}`)
                        ])
                    )
            )
    )
};

/** Names for things that look different but are called the same in the game. */
export const TITLES: Record<string, string> = {
    ...Object.fromEntries(
        HIDES.flatMap(([colour, prefix]) => Object.keys(HIDE_PIECES).map(piece => [`${prefix}${piece}`, `${colour} ${piece === 'dragon_vambraces' ? "d'hide vambraces" : piece === 'dragonhide_body' ? "d'hide body" : "d'hide chaps"}`]))
    ),
    ...Object.fromEntries(HIDES.map(([colour]) => [`dragonhide_${colour}`, `${colour} dragonhide`])),
    dragon_leather: 'green dragon leather',
    dragon_leather_blue: 'blue dragon leather',
    dragon_leather_red: 'red dragon leather',
    dragon_leather_black: 'black dragon leather',
    halloweenmask_red: 'red halloween mask',
    halloweenmask_green: 'green halloween mask',
    halloweenmask_blue: 'blue halloween mask',
    ...Object.fromEntries(['red', 'black', 'blue', 'yellow', 'green', 'purple', 'orange'].map(colour => [`${colour}_cape`, `${colour} cape`])),
    ...Object.fromEntries(['', ...Object.keys(WOODS).map(wood => `${wood}_`)].flatMap(wood => Object.keys(BOWS).map(bow => [`unstrung_${wood}${bow}`, `unstrung ${wood.replace('_', ' ')}${bow}`]))),
    monkrobetop: "monk's robe top",
    monkrobebottom: "monk's robe bottom",
    druidrobetop: "druid's robe top",
    druidrobebottom: "druid's robe bottom",
    zamrobetop: 'zamorak robe top',
    zamrobebottom: 'zamorak robe bottom',
    keyhalf1: 'tooth half of a key',
    keyhalf2: 'loop half of a key'
};
