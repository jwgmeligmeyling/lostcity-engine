import { ammoFor, canWear, isTwoHanded, questDone, Slot } from '#/bots/lore/equipment.js';
import { worth } from '#/bots/lore/prices.js';
import { between, chance, draw, pick, shuffle } from '#/bots/persona/dice.js';
import { Persona } from '#/bots/persona/Persona.js';
import { itemType } from '#/bots/persona/things.js';
import IdkType from '#/cache/config/IdkType.js';
import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

// ---- looks

/** Haircuts, beards and clothes to choose from, by part of the body. Women come after the men, and have no beards. */
const kits: number[][] = [];

function kitsFor(part: number): number[] {
    if (kits.length === 0) {
        for (let id = 0; id < IdkType.count; id++) {
            const kit = IdkType.get(id);
            if (!kit.disable && kit.type >= 0) {
                (kits[kit.type] ??= []).push(id);
            }
        }
    }
    return kits[part] ?? [];
}

const PARTS = 7;
const JAW = 1;

/** Picks a face, a haircut and something to wear under the armour. */
export function chooseLooks(player: Player, persona: Persona): void {
    const { gender } = persona;
    player.gender = gender;
    // beginners often click straight through the design screen
    const lazy = chance(persona.archetype === 'newbie' ? 0.35 : 0.05);
    if (!lazy || gender === 1) {
        player.body = Array.from({ length: PARTS }, (_, part) => (gender === 1 && part === JAW ? -1 : pick(kitsFor(part + gender * PARTS))));
    }
    if (!lazy) {
        const colours = Player.DESIGN_BODY_COLORS.map(options => options.length);
        const skin = draw([...Array(colours[4]).keys()], tone => 1 / (1 + tone))!;
        player.colors = [between(0, colours[0] - 1), between(0, colours[1] - 1), between(0, colours[2] - 1), between(0, colours[3] - 1), skin];
    }
}

/** Whether a body can be drawn. */
export function isValidLook(player: Player): boolean {
    return (
        player.body.every((kit, part) => (player.gender === 1 && part === JAW ? kit === -1 : kitsFor(part + player.gender * PARTS).includes(kit))) &&
        player.colors.every((colour, part) => colour >= 0 && colour < Player.DESIGN_BODY_COLORS[part].length)
    );
}

// ---- clothes

const METALS = ['dragon', 'rune', 'adamant', 'mithril', 'black', 'steel', 'iron', 'bronze'];
const HIDES: [body: string, legs: string, hands: string][] = [
    ['black_dragonhide_body', 'black_dragonhide_chaps', 'black_dragon_vambraces'],
    ['red_dragonhide_body', 'red_dragonhide_chaps', 'red_dragon_vambraces'],
    ['blue_dragonhide_body', 'blue_dragonhide_chaps', 'blue_dragon_vambraces'],
    ['dragonhide_body', 'dragonhide_chaps', 'dragon_vambraces'],
    ['studded_body', 'studded_chaps', 'leather_vambraces'],
    ['leather_armour', 'leather_chaps', 'leather_vambraces']
];
const CAPES = ['black_cape', 'black_cape', 'red_cape', 'blue_cape', 'green_cape', 'purple_cape', 'yellow_cape', 'orange_cape'];
const NORTHERN_CAPES = ['viking_cloak_black', 'viking_cloak_red', 'viking_cloak_ocean', 'viking_cloak_green', 'viking_cloak_grey'];
const HELMETS = ['viking_helmet_crush', 'viking_helmet_slash'];
const FUN_HATS = [
    'blackwizhat',
    'bluewizhat',
    'leather_cowl',
    'chefs_hat',
    'gnome_hat_blue',
    'gnome_hat_green',
    'eye_patch',
    'headband_red',
    'headband_black',
    'berret_black',
    'berret_blue',
    'cavalier_brown',
    'cavalier_black',
    'highwaymanmask',
    'piratehat'
];
const CLOTHES: [top: string, bottom: string][] = [
    ['wizards_robe', 'blue_skirt'],
    ['black_robe', 'black_skirt'],
    ['priest_gown', 'priest_robe'],
    ['monkrobetop', 'monkrobebottom'],
    ['zamrobetop', 'zamrobebottom'],
    ['desert_shirt', 'desert_robe'],
    ['white_apron', 'leather_chaps'],
    ['brown_apron', 'leather_chaps'],
    ['leather_armour', 'leather_chaps'],
    ['hardleather_body', 'leather_chaps'],
    ['gnome_robetop_green', 'gnome_robebottoms_green'],
    ['gnome_robetop_blue', 'gnome_robebottoms_blue'],
    ['viking_top_darkbrown', 'vikingrobebottom']
];

export type Style = 'melee' | 'ranged' | 'magic' | 'plain';

/** How somebody likes to fight, or that they do not. */
export function chooseStyle(player: Player, persona: Persona): Style {
    const { baseLevels } = player;
    const melee = Math.max(baseLevels[PlayerStat.ATTACK], baseLevels[PlayerStat.STRENGTH]);
    switch (persona.archetype) {
        case 'ranger':
            return 'ranged';
        case 'mage':
            return 'magic';
        case 'skiller':
            return player.combatLevel < 20 || chance(0.6) ? 'plain' : 'melee';
        case 'merchant':
            return chance(0.25) ? 'plain' : 'melee';
        default:
            if (melee < 8) {
                return chance(0.3) ? 'plain' : 'melee';
            }
            if (baseLevels[PlayerStat.RANGED] >= melee * 0.9 && chance(0.3)) {
                return 'ranged';
            }
            return baseLevels[PlayerStat.MAGIC] >= melee * 0.95 && chance(0.15) ? 'magic' : 'melee';
    }
}

/** The magic in an amulet comes on top of what the amulet itself costs. */
const price = (name: string): number => Math.max(...[name, name.replace(/_\d$/, '')].map(name => itemType(name)).map(type => (type ? worth(type.id) : 0)));

/** Somebody getting dressed, with an eye on their purse. */
export class Outfitter {
    /** What they spent on it so far. */
    spent: number = 0;

    constructor(
        private readonly player: Player,
        private readonly persona: Persona,
        private readonly means: number
    ) {}

    private get worn() {
        return this.player.getInventory(InvType.WORN)!;
    }

    private wears(slot: number): boolean {
        return this.worn.get(slot) !== null;
    }

    /** Whether they could and would own something. */
    suits(name: string, share: number = 0.25): boolean {
        const type = itemType(name);
        return type !== null && canWear(this.player, type) && price(name) <= this.means * share + 40;
    }

    /** Puts on the first of these that fits their levels, their purse and what they already wear. */
    wear(names: readonly string[], share?: number, count: number = 1): ObjType | null {
        const name = names.find(name => this.suits(name, share));
        const type = name ? itemType(name)! : null;
        if (!type || this.wears(type.wearpos) || (isTwoHanded(type) && this.wears(Slot.SHIELD))) {
            return null;
        }
        const weapon = this.worn.get(Slot.WEAPON);
        if (type.wearpos === Slot.SHIELD && weapon && isTwoHanded(ObjType.get(weapon.id))) {
            return null;
        }
        this.worn.set(type.wearpos, { id: type.id, count });
        this.spent += price(name!) * count;
        return type;
    }

    dress(style: Style): void {
        const { persona, player, means } = this;
        if (style === 'ranged') {
            this.ranged();
        } else if (style === 'magic') {
            this.magic();
        } else if (style === 'plain') {
            this.plain();
        } else {
            this.melee();
        }

        // finishing touches
        const rich = means > 400_000;
        if (questDone(player, 'legends') && chance(0.8)) {
            this.wear(['cape_of_legends']);
        } else if (chance(persona.archetype === 'newbie' ? 0.35 : 0.8)) {
            this.wear([questDone(player, 'viking') && chance(0.35) ? pick(NORTHERN_CAPES) : pick(CAPES)]);
        }
        if (chance(persona.archetype === 'newbie' ? 0.2 : 0.6)) {
            this.wear(rich && chance(0.25) ? ['death_climbingboots'] : ['leather_boots']);
        }
        if (!this.wears(Slot.HANDS) && chance(0.4)) {
            this.wear(['leather_gloves']);
        }
        if (rich && chance(0.25)) {
            this.wear([pick(['ring_of_wealth', 'ring_of_recoil', 'ring_of_life', 'ruby_ring', 'diamond_ring', 'dragonstone_ring'])], 0.05);
        }
    }

    /** Metal, as much of the same kind as possible. */
    private melee(): void {
        const { persona, player, means } = this;
        const { archetype } = persona;
        const skirt = chance(persona.gender === 1 ? 0.65 : 0.07);
        const chain = chance(archetype === 'pker' ? 0.35 : 0.2);
        // beginners wear whatever they found, others are not done upgrading
        const patchy = archetype === 'newbie' ? 0.5 : archetype === 'casual' ? 0.2 : 0.06;

        const bodies = (metal: string) => (chain ? [`${metal}_chainbody`, `${metal}_platebody`] : [`${metal}_platebody`, `${metal}_chainbody`]);
        let theme = METALS.findIndex(metal => bodies(metal).some(body => this.suits(body, 0.3)));
        if (theme === -1) {
            return this.plain();
        }
        if (chance(0.15) && theme < METALS.length - 1) {
            theme++;
        }
        const finery = means > 3_000_000 && METALS[theme] === 'rune' && chance(0.3) ? pick(['_trim', '_gold', '_zamorak', '_saradomin', '_guthix']) : '';
        const from = (forms: string[], first: number = theme) => METALS.slice(Math.max(0, first)).flatMap(metal => forms.map(form => `${metal}_${form}`));
        const matching = (forms: string[]) => [...(finery ? forms.map(form => `rune_${form}${finery}`) : []), ...from(forms)];

        // a good weapon comes before good armour
        const family = draw(
            [
                ['scimitar', 45],
                ['longsword', 17],
                ['2h_sword', archetype === 'pker' ? 25 : 12],
                ['battleaxe', 10],
                ['mace', 5],
                ['sword', archetype === 'newbie' ? 20 : 3],
                ['warhammer', 3],
                ['dagger', archetype === 'newbie' ? 8 : 1]
            ] as [string, number][],
            ([, odds]) => odds
        )![0];
        const special = shuffle(['dragon_longsword', 'dragon_battleaxe', 'dragon_mace', 'dragon_dagger']).filter(() => chance(0.7));
        this.wear([...special, ...from([family, 'scimitar', 'sword'], theme - 1)], 0.35);

        if (chance(1 - patchy / 2)) {
            this.wear(matching(chain ? ['chainbody', 'platebody'] : ['platebody', 'chainbody']), 0.3);
        }
        if (chance(1 - patchy)) {
            this.wear(matching(skirt ? ['plateskirt', 'platelegs'] : ['platelegs', 'plateskirt']), 0.3);
        }
        if (chance(1 - patchy)) {
            this.wear([...(means > 200_000 && chance(0.6) ? shuffle(HELMETS) : []), ...matching(chance(0.8) ? ['full_helm', 'med_helm'] : ['med_helm', 'full_helm'])], 0.25);
        }
        if (chance(1 - patchy)) {
            this.wear([...(chance(0.3) ? ['granite_shield'] : []), ...matching(chance(0.8) ? ['kiteshield', 'sq_shield'] : ['sq_shield', 'kiteshield']), 'wooden_shield'], 0.25);
        }
        const amulets = ['amulet_of_glory_4', 'amulet_of_power', 'amulet_of_strength', 'amulet_of_accuracy'];
        if (chance(archetype === 'newbie' ? 0.2 : 0.85)) {
            this.wear(player.combatLevel > 25 ? amulets : amulets.slice(3), 0.15);
        }
    }

    private ranged(): void {
        const { player } = this;
        const bows = ['magic_shortbow', 'yew_shortbow', 'maple_shortbow', 'willow_shortbow', 'oak_shortbow', 'shortbow'];
        const bow = this.wear(chance(0.8) ? bows : bows.map(name => name.replace('short', 'long')), 0.3);
        if (bow) {
            const count = between(80, player.baseLevels[PlayerStat.RANGED] * 12);
            // the good arrows are for special occasions
            this.wear(ammoFor(bow).slice(chance(0.3) ? 0 : 1), 0.1 / count, count);
        }
        const set = HIDES.slice(chance(0.2) ? 1 : 0);
        const bodies = set.map(([body]) => body);
        // some keep their defence low, and shoot from behind a tree in leather
        this.wear(bodies, 0.3);
        this.wear(
            set.map(([, legs]) => legs),
            0.3
        );
        this.wear(
            set.map(([, , hands]) => hands),
            0.2
        );
        this.wear(['coif', 'leather_cowl'], 0.3);
        this.wear(['amulet_of_glory_4', 'amulet_of_power', 'amulet_of_accuracy'], 0.15);
        this.wear(['leather_boots']);
    }

    private magic(): void {
        const { player, means } = this;
        const elements = shuffle(['fire', 'air', 'water', 'earth']);
        this.wear([...(chance(0.5) ? elements.map(element => `mystic_${element}_staff`) : []), ...elements.map(element => `${element}_battlestaff`), ...elements.map(element => `staff_of_${element}`)], 0.3);
        if (means > 300_000 && this.suits('splitbark_body') && chance(0.5)) {
            ['splitbark_body', 'splitbark_legs', 'splitbark_helm', 'splitbark_greaves', 'splitbark_gauntlets'].forEach(piece => this.wear([piece]));
        }
        const [top, bottom, hat] = pick([
            ['wizards_robe', 'blue_skirt', 'bluewizhat'],
            ['black_robe', 'black_skirt', 'blackwizhat'],
            ['zamrobetop', 'zamrobebottom', 'blackwizhat'],
            ['wizards_robe', 'zamrobebottom', 'bluewizhat']
        ]);
        this.wear([top]);
        this.wear([bottom]);
        this.wear([hat]);
        if (player.baseLevels[PlayerStat.MAGIC] >= 20 && means > 60_000) {
            this.wear(['boots_wizard']);
        }
        this.wear(means > 1_000_000 ? ['amulet_of_glory_4', 'amulet_of_magic'] : ['amulet_of_magic'], 0.15);
    }

    /** Clothes, because nothing around here bites. */
    private plain(): void {
        const { persona, means } = this;
        if (chance(0.75)) {
            const [top, bottom] = pick(CLOTHES);
            if (chance(0.8)) {
                this.wear([top]);
            }
            if (chance(0.7)) {
                this.wear([bottom]);
            }
        }
        if (chance(0.45)) {
            const hats = persona.tastes.cooking >= 2 && chance(0.6) ? ['chefs_hat'] : FUN_HATS;
            this.wear([pick(hats)], means > 100_000 ? 0.1 : 0.05);
        }
        if (chance(0.35)) {
            this.wear(['amulet_of_glory_4', 'gold_necklace', 'sapphire_necklace', 'strung_gold_amulet'].slice(chance(0.5) ? 0 : 1), 0.1);
        }
    }
}
