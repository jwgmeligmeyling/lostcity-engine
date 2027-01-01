import { invId, objId, varpId } from '#/bots/ids.js';
import { ammoFor, canWear, isTwoHanded, Slot } from '#/bots/lore/equipment.js';
import { worth } from '#/bots/lore/prices.js';
import { bell, between, chance, pick, shuffle, within } from '#/bots/persona/dice.js';
import { Archetype, Persona } from '#/bots/persona/Persona.js';
import { itemType } from '#/bots/persona/things.js';
import { Job } from '#/bots/persona/trades.js';
import type { Scene } from '#/bots/persona/whereabouts.js';
import type { Hunt } from '#/bots/skills/hunt.js';
import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

type Stack = [item: string, count: number];
/** What a level gives access to, lowest first. */
type Ladder = [level: number, item: string][];

/** What somebody owns in total, in coins. The average is what most of them have, the extremes are rare. */
const MEANS: Record<Archetype, [poorest: number, richest: number]> = {
    newbie: [20, 5_000],
    casual: [2_500, 200_000],
    skiller: [15_000, 1_200_000],
    fighter: [20_000, 1_000_000],
    ranger: [15_000, 800_000],
    mage: [15_000, 900_000],
    merchant: [120_000, 9_000_000],
    pker: [40_000, 1_500_000],
    quester: [30_000, 1_000_000],
    veteran: [350_000, 9_000_000],
    legend: [4_000_000, 60_000_000]
};

export function rollMeans(persona: Persona): number {
    const [poorest, richest] = MEANS[persona.archetype];
    return Math.round(Math.exp(bell(Math.log(poorest), Math.log(richest))) * (0.7 + 0.6 * persona.greedy));
}

const AXES: Ladder = [
    [1, 'bronze_axe'],
    [1, 'iron_axe'],
    [6, 'steel_axe'],
    [6, 'black_axe'],
    [21, 'mithril_axe'],
    [31, 'adamant_axe'],
    [41, 'rune_axe']
];
const PICKAXES: Ladder = [
    [1, 'bronze_pickaxe'],
    [1, 'iron_pickaxe'],
    [6, 'steel_pickaxe'],
    [21, 'mithril_pickaxe'],
    [31, 'adamant_pickaxe'],
    [41, 'rune_pickaxe']
];
const LOGS: Ladder = [
    [1, 'logs'],
    [15, 'oak_logs'],
    [30, 'willow_logs'],
    [45, 'maple_logs'],
    [60, 'yew_logs'],
    [75, 'magic_logs']
];
const ORES: Ladder = [
    [1, 'copper_ore'],
    [1, 'tin_ore'],
    [1, 'clay'],
    [15, 'iron_ore'],
    [20, 'silver_ore'],
    [30, 'coal'],
    [40, 'gold_ore'],
    [55, 'mithril_ore'],
    [70, 'adamantite_ore'],
    [85, 'runite_ore']
];
const BARS: Ladder = [
    [1, 'bronze_bar'],
    [15, 'iron_bar'],
    [20, 'silver_bar'],
    [30, 'steel_bar'],
    [40, 'gold_bar'],
    [50, 'mithril_bar'],
    [70, 'adamantite_bar'],
    [85, 'runite_bar']
];
const RAW_FISH: Ladder = [
    [1, 'raw_shrimp'],
    [5, 'raw_sardine'],
    [10, 'raw_herring'],
    [15, 'raw_anchovies'],
    [20, 'raw_trout'],
    [30, 'raw_salmon'],
    [35, 'raw_tuna'],
    [40, 'raw_lobster'],
    [50, 'raw_swordfish'],
    [76, 'raw_shark']
];
const FOOD: Ladder = [
    [1, 'shrimp'],
    [1, 'cooked_chicken'],
    [1, 'bread'],
    [5, 'herring'],
    [15, 'trout'],
    [25, 'salmon'],
    [30, 'tuna'],
    [35, 'cake'],
    [40, 'lobster'],
    [55, 'swordfish'],
    [80, 'shark']
];
const COOKED: Ladder = [
    [1, 'shrimp'],
    [5, 'herring'],
    [15, 'trout'],
    [25, 'salmon'],
    [30, 'tuna'],
    [40, 'lobster'],
    [45, 'swordfish'],
    [80, 'shark']
];
const BOWS: Ladder = [
    [5, 'arrow_shaft'],
    [5, 'headless_arrow'],
    [10, 'unstrung_longbow'],
    [20, 'oak_shortbow'],
    [25, 'oak_longbow'],
    [35, 'willow_shortbow'],
    [40, 'willow_longbow'],
    [50, 'maple_shortbow'],
    [55, 'maple_longbow'],
    [65, 'yew_shortbow'],
    [70, 'yew_longbow'],
    [80, 'magic_shortbow']
];
const CRAFTS: Ladder = [
    [1, 'cow_hide'],
    [1, 'leather_gloves'],
    [7, 'leather_boots'],
    [14, 'leather'],
    [20, 'uncut_sapphire'],
    [27, 'uncut_emerald'],
    [34, 'uncut_ruby'],
    [43, 'uncut_diamond'],
    [57, 'dragon_leather'],
    [63, 'dragonhide_body']
];
const HERBS: Ladder = [
    [3, 'unidentified_guam'],
    [5, 'unidentified_marentill'],
    [11, 'unidentified_tarromin'],
    [20, 'unidentified_harralander'],
    [25, 'unidentified_ranarr'],
    [40, 'unidentified_irit'],
    [48, 'unidentified_avantoe'],
    [54, 'unidentified_kwuarm'],
    [65, 'unidentified_cadantine']
];
const POTIONS: Ladder = [
    [3, '3dose1attack'],
    [12, '3dose1strength'],
    [22, '3dosestatrestore'],
    [38, '3doseprayerrestore'],
    [45, '3dose2attack'],
    [55, '3dose2strength']
];
const RUNES: Ladder = [
    [1, 'mindrune'],
    [1, 'airrune'],
    [1, 'waterrune'],
    [5, 'earthrune'],
    [10, 'firerune'],
    [17, 'chaosrune'],
    [21, 'naturerune'],
    [27, 'cosmicrune'],
    [31, 'lawrune'],
    [41, 'deathrune'],
    [60, 'bloodrune']
];
const RUNES_MADE: Ladder = [
    [1, 'airrune'],
    [2, 'mindrune'],
    [5, 'waterrune'],
    [9, 'earthrune'],
    [14, 'firerune'],
    [20, 'bodyrune'],
    [27, 'cosmicrune'],
    [35, 'chaosrune'],
    [44, 'naturerune'],
    [54, 'lawrune']
];
const BONES: Ladder = [
    [1, 'bones'],
    [20, 'big_bones'],
    [55, 'babydragon_bones'],
    [70, 'dragon_bones']
];

const JUNK =
    'bucket_empty pot_empty jug_empty bowl_empty cabbage potato onion tomato cheese egg bones spade rope silk ball_of_wool wool beer beer_glass bread cake_tin knife hammer tinderbox chisel needle ashes feather flax redberries jug_wine kebab chocolate_bar leather cow_hide bronze_dagger iron_dagger wooden_shield leather_gloves leather_boots brown_apron white_apron unlit_candle cadavaberries eye_of_newt vial_empty burnt_bread burntfish1 gold_ring bronze_arrow reddye bluedye yellowdye'.split(
        ' '
    );
const GOODS =
    'coal iron_ore steel_bar lobster swordfish yew_logs willow_logs naturerune lawrune deathrune chaosrune cow_hide big_bones flax bow_string feather dragonhide_green iron_bar gold_bar mithril_bar blankrune limpwurt_root snape_grass steel_arrow adamant_arrow amulet_of_strength amulet_of_power rune_med_helm rune_scimitar rune_longsword rune_full_helm rune_kiteshield rune_chainbody rune_platelegs rune_axe adamant_platebody mithril_platebody sapphire diamond'.split(
        ' '
    );

/** Prices have gaps: what nobody buys is still worth the trouble of picking it up. */
const value = (item: string): number => {
    const type = itemType(item);
    return type ? Math.max(1, worth(type.id)) : 1;
};

const upTo = (ladder: Ladder, level: number): string[] => ladder.filter(([needed]) => needed <= level).map(([, item]) => item);

/** The best things a level allows, best first, leaving out what is too expensive. */
const best = (ladder: Ladder, level: number, budget: number): string[] => {
    const known = upTo(ladder, level).reverse();
    const affordable = known.filter(item => value(item) <= budget);
    return affordable.length > 0 ? affordable : known.slice(-1);
};

/** Nobody carries hundreds of helmets around, no matter how rich they are. */
const mostOf = (item: string): number => {
    const type = itemType(item);
    return type && type.wearpos !== -1 && !type.stackable ? between(2, 15) : 5000;
};

/** Fills the pockets and the bank of somebody. */
export class Belongings {
    private readonly levels: Uint8Array;

    constructor(
        private readonly player: Player,
        private readonly persona: Persona,
        private readonly means: number
    ) {
        this.levels = player.baseLevels;
    }

    private put(inv: string, stacks: Stack[]): void {
        for (const [item, count] of stacks) {
            const type = itemType(item);
            if (type && count >= 1) {
                this.player.invAdd(invId(inv), type.id, Math.floor(count));
            }
        }
    }

    private axe(): string {
        return best(AXES, this.levels[PlayerStat.WOODCUTTING], this.means * 0.12)[0];
    }

    private pickaxe(): string {
        return best(PICKAXES, this.levels[PlayerStat.MINING], this.means * 0.12)[0];
    }

    /** The higher you are, the better you eat. */
    private food(): string {
        const level = Math.max(this.levels[PlayerStat.HITPOINTS] * 0.9, this.levels[PlayerStat.COOKING] * 0.8);
        return pick(best(FOOD, level, this.means * 0.004 + 15).slice(0, 2));
    }

    private wields(item: string): boolean {
        return this.player.getInventory(InvType.WORN)!.items.some(worn => worn !== null && ObjType.get(worn.id).debugname === item);
    }

    /** What somebody has on them for what they are doing, and enough in the bank to go on with it. */
    pocket(scene: Scene | null): void {
        const { means } = this;
        const { combatLevel } = this.player;
        const isTrading = scene?.activity === 'merchanting';
        this.put('inv', [['coins', isTrading ? means * within(0.05, 0.3) : Math.min(means * 0.1, within(5, 200) * (1 + combatLevel / 4))]]);
        scene?.fare.forEach((amount, item) => {
            const short = amount - this.carried(item);
            if (item === 'coins') {
                this.put('inv', [['coins', short]]);
            } else {
                this.take(item, short);
            }
        });

        if (scene?.hunt) {
            this.arm(scene.hunt);
        } else if (scene?.job) {
            this.work(scene.activity, scene.job);
        } else if (scene?.activity === 'high alching') {
            this.put('inv', [
                ['naturerune', between(20, Math.max(30, Math.min(800, means / 3000)))],
                ['firerune', this.wearsStaff('fire') ? 0 : between(100, 3000)],
                [chance(0.6) ? 'cert_yew_longbow' : 'cert_steel_platebody', between(10, 200)]
            ]);
        } else if (scene?.activity === 'pking' || scene?.activity === 'duelling') {
            this.put('inv', [
                ['dragon_dagger_p', this.canUse('dragon_dagger_p') && means > 250_000 ? 1 : 0],
                ['3dose2strength', combatLevel >= 45 && means > 60_000 ? 1 : 0],
                [this.food(), between(8, 18)]
            ]);
        } else if (scene?.activity === 'agility' || scene?.activity === 'thieving') {
            this.put('inv', [[this.food(), between(0, 8)]]);
        } else {
            this.put('inv', this.wares(isTrading ? between(2, 5) : between(0, 2)));
        }
    }

    /** Tools and materials, some of it used up already. */
    private work(activity: string, { tools = {}, needs, product }: Job): void {
        const tool = activity === 'woodcutting' ? this.axe() : activity === 'mining' ? this.pickaxe() : null;
        if (tool && !this.wields(tool)) {
            this.fetch(tool, 1);
        }
        Object.entries(tools).forEach(([item, amount]) => this.fetch(item, Math.ceil(amount * within(0.2, 1))));
        if (!needs) {
            this.put('inv', [[product, between(0, 20)]]);
            return;
        }
        const parts = Object.entries(needs);
        const runs = Math.floor((this.player.getInventory(InvType.INV)!.freeSlotCount - 1) / parts.reduce((total, [, amount]) => total + amount, 0));
        const done = activity === 'runecrafting' ? 0 : between(0, runs - 1);
        this.put('inv', [[product, done], ...parts.map(([item, amount]): Stack => [item, amount * (runs - done)])]);
        // a few more loads are waiting in the bank
        const cost = parts.reduce((total, [item, amount]) => total + value(item) * amount * runs, 0);
        const loads = Math.max(1, Math.min(15, (this.means * 0.15) / cost)) * within(0.5, 1);
        this.put(
            'bank',
            parts.map(([item, amount]) => [item, amount * runs * loads])
        );
    }

    /** Armed to the teeth, with the best of what they own. */
    private arm({ kit }: Hunt): void {
        const worn = this.player.getInventory(InvType.WORN)!;
        for (const [slot, type] of kit.outfit) {
            const old = worn.get(slot);
            const count = Math.min(this.banked(type.id), type.stackable ? between(80, 400) : 1);
            if (old?.id !== type.id && count > 0) {
                this.player.invDel(invId('bank'), type.id, count);
                worn.set(slot, { id: type.id, count });
                if (old) {
                    this.player.invAdd(invId('bank'), old.id, old.count);
                }
            }
        }
        const weapon = worn.get(Slot.WEAPON);
        const shield = worn.get(Slot.SHIELD);
        if (shield && weapon && isTwoHanded(ObjType.get(weapon.id))) {
            worn.delete(Slot.SHIELD);
            this.player.invAdd(invId('bank'), shield.id, shield.count);
        }

        for (const { item, amount } of kit.supplies) {
            this.take(item, amount);
        }
        const isStrong = this.player.combatLevel >= 45 && this.means > 60_000;
        if (kit.style === 'melee' && isStrong && chance(0.4)) {
            this.put('inv', [
                ['3dose2attack', 1],
                ['3dose2strength', 1]
            ]);
        }
        // room for what they find
        const room = this.player.getInventory(InvType.INV)!.freeSlotCount - 9;
        this.put('inv', [[this.food(), Math.min(room, this.player.combatLevel < 10 ? between(0, 5) : between(9, 17))]]);
    }

    private canUse(item: string): boolean {
        const type = itemType(item);
        return type !== null && canWear(this.player, type);
    }

    private wearsStaff(element: string): boolean {
        return this.wields(`staff_of_${element}`) || this.wields(`${element}_battlestaff`) || this.wields(`mystic_${element}_staff`);
    }

    private banked = (id: number): number => this.player.getInventory(invId('bank'))!.getItemCount(id);
    private carried = (item: string): number => this.player.getInventory(InvType.INV)!.getItemCount(itemType(item)?.id ?? -1);

    /** Gets something out of the bank, or as much of it as there is. */
    private take(item: string, amount: number): void {
        const id = itemType(item)?.id ?? -1;
        const count = Math.min(amount, this.banked(id));
        if (count > 0) {
            this.player.invDel(invId('bank'), id, count);
            this.player.invAdd(invId('inv'), id, count);
        }
    }

    /** The same, but finds the rest somewhere else. */
    private fetch(item: string, amount: number): void {
        this.take(item, amount - this.carried(item));
        this.put('inv', [[item, amount - this.carried(item)]]);
    }

    /** Spells do not cast themselves. */
    private spellRunes(): Stack[] {
        const magic = this.levels[PlayerStat.MAGIC];
        if (this.persona.archetype !== 'mage') {
            return [];
        }
        const catalyst = magic >= 41 && this.means > 100_000 ? 'deathrune' : magic >= 17 ? 'chaosrune' : 'mindrune';
        const casts = between(100, 900);
        return [
            [catalyst, casts],
            ['airrune', casts * 3],
            ['firerune', casts * 4],
            ['waterrune', casts * 2],
            ['earthrune', casts * 2]
        ];
    }

    /** Things to sell, noted, as you would carry them to a busy bank. */
    private wares(kinds: number): Stack[] {
        const affordable = GOODS.filter(item => value(item) <= this.means * 0.2);
        return shuffle(affordable.length > 0 ? affordable : ['cow_hide', 'logs', 'bones'])
            .slice(0, kinds)
            .map(item => {
                const type = itemType(item)!;
                const count = Math.max(1, Math.min(mostOf(item), (this.means * within(0.03, 0.15)) / value(item)));
                return [type.stackable || count < 2 ? item : `cert_${item}`, count];
            });
    }

    /** Everything they put away over time. */
    bank(): void {
        const { levels, means, persona } = this;
        const fond = (activity: string) => persona.tastes[activity] ?? 1;
        const stacks: Stack[] = [];

        /** Some of the best of a kind, more of it when they like the work and have the money. */
        const hoard = (stat: PlayerStat, ladder: Ladder, liking: number, kinds: number, cap: number) => {
            const level = levels[stat];
            if (level < 5 || liking < 0.3) {
                return;
            }
            const purse = means * 0.03 * Math.min(3, liking) * within(0.2, 1);
            for (const item of shuffle(best(ladder, level, purse).slice(0, kinds + 1)).slice(0, kinds)) {
                // nobody works for more than a few weeks on the same pile
                stacks.push([item, Math.min(purse / value(item), cap * liking * within(0.2, 1), level * level * 0.5)]);
            }
        };

        stacks.push(['coins', means * within(0.25, 0.6)]);
        hoard(PlayerStat.WOODCUTTING, LOGS, fond('woodcutting'), 2, 700);
        hoard(PlayerStat.MINING, ORES, fond('mining'), 3, 600);
        hoard(PlayerStat.SMITHING, BARS, fond('smithing'), 2, 300);
        hoard(PlayerStat.FISHING, RAW_FISH, fond('fishing'), 2, 500);
        hoard(PlayerStat.COOKING, COOKED, fond('cooking'), 2, 400);
        hoard(PlayerStat.FLETCHING, BOWS, fond('fletching'), 2, 250);
        hoard(PlayerStat.CRAFTING, CRAFTS, fond('crafting'), 2, 150);
        hoard(PlayerStat.HERBLORE, HERBS, fond('herblore'), 3, 60);
        hoard(PlayerStat.HERBLORE, POTIONS, fond('herblore'), 1, 40);
        hoard(PlayerStat.RUNECRAFT, RUNES_MADE, fond('runecrafting'), 2, 2500);
        hoard(PlayerStat.MAGIC, RUNES, Math.max(1, fond('high alching') / 2), 5, 800);
        hoard(PlayerStat.PRAYER, BONES, fond('burying bones') / 2, 1, 60);

        const tools: [number, string[]][] = [
            [levels[PlayerStat.WOODCUTTING], [this.axe()]],
            [levels[PlayerStat.MINING], [this.pickaxe()]],
            [levels[PlayerStat.FISHING], levels[PlayerStat.FISHING] >= 40 ? ['lobster_pot', 'harpoon', 'fly_fishing_rod'] : levels[PlayerStat.FISHING] >= 20 ? ['fly_fishing_rod', 'net'] : ['net']],
            [levels[PlayerStat.SMITHING], ['hammer']],
            [levels[PlayerStat.FIREMAKING], ['tinderbox']],
            [levels[PlayerStat.FLETCHING], ['knife']],
            [levels[PlayerStat.CRAFTING], ['needle', 'chisel']],
            [levels[PlayerStat.HERBLORE], ['pestle_and_mortar']]
        ];
        for (const [level, items] of tools) {
            for (const item of items) {
                if (level >= 5 && chance(0.9) && this.owned(item) === 0) {
                    stacks.push([item, 1]);
                }
            }
        }
        if (levels[PlayerStat.FISHING] >= 20 && fond('fishing') >= 1 && chance(0.6)) {
            stacks.push(['feather', between(20, 60) * levels[PlayerStat.FISHING] * 0.5]);
        }
        if (levels[PlayerStat.CRAFTING] >= 10) {
            stacks.push(['thread', between(5, 200)]);
        }
        if (this.player.vars[varpId('runemysteries')] >= 6 && levels[PlayerStat.RUNECRAFT] > 1) {
            stacks.push(
                ['blankrune', chance(0.5) ? between(0, 300) * Math.min(3, fond('runecrafting')) : 0],
                ...upTo(
                    [
                        [1, 'air_talisman'],
                        [2, 'mind_talisman'],
                        [9, 'earth_talisman'],
                        [14, 'fire_talisman'],
                        [44, 'nature_talisman']
                    ],
                    levels[PlayerStat.RUNECRAFT]
                ).map((item): Stack => [item, chance(0.6) ? 1 : 0])
            );
        }

        if (this.player.combatLevel >= 10) {
            stacks.push([this.food(), Math.min((means * 0.04) / value(this.food()), between(10, 400))]);
        }
        if (this.player.combatLevel >= 55 && persona.archetype !== 'skiller') {
            // for the dragons of Taverley
            stacks.push(['dusty_key', chance(0.35) ? 1 : 0], ['antidragonbreathshield', chance(0.5) ? 1 : 0]);
        }
        stacks.push(...this.hoardedArmour(), ...this.spellRunes());
        if (persona.archetype === 'merchant' || persona.tastes.merchanting >= 3) {
            for (const item of shuffle(GOODS.filter(item => value(item) <= means * 0.1)).slice(0, between(5, 14))) {
                stacks.push([item, Math.min(mostOf(item), (means * within(0.01, 0.08)) / value(item))]);
            }
        }
        for (const item of shuffle(JUNK).slice(0, persona.archetype === 'newbie' ? between(0, 5) : between(2, 12))) {
            stacks.push([item, chance(0.7) ? 1 : between(2, 25)]);
        }
        this.put('bank', stacks);
    }

    /** Weapons and armour they grew out of, or keep for another day. */
    private hoardedArmour(): Stack[] {
        const { levels, means } = this;
        const metals: Ladder = [
            [1, 'bronze'],
            [1, 'iron'],
            [5, 'steel'],
            [10, 'black'],
            [20, 'mithril'],
            [30, 'adamant'],
            [40, 'rune']
        ];
        const old: Stack[] = [];
        const amount = this.player.combatLevel < 6 ? 0 : between(1, 7);
        for (let i = 0; i < amount; i++) {
            const weapon = chance(0.4);
            const metal = pick(upTo(metals, levels[weapon ? PlayerStat.ATTACK : PlayerStat.DEFENCE]));
            const item = `${metal}_${pick(weapon ? ['scimitar', 'longsword', 'sword', '2h_sword', 'battleaxe', 'mace', 'dagger'] : ['full_helm', 'med_helm', 'chainbody', 'platebody', 'platelegs', 'kiteshield', 'sq_shield'])}`;
            if (itemType(item) && value(item) <= means * 0.08 + 60) {
                old.push([item, 1]);
            }
        }
        if (levels[PlayerStat.RANGED] >= 10 && chance(0.7)) {
            const bow = pick(
                best(
                    [
                        [1, 'shortbow'],
                        [5, 'oak_shortbow'],
                        [20, 'willow_shortbow'],
                        [30, 'maple_shortbow'],
                        [40, 'yew_shortbow'],
                        [50, 'magic_shortbow']
                    ],
                    levels[PlayerStat.RANGED],
                    means * 0.05
                ).slice(0, 2)
            );
            const arrows = ammoFor(itemType(bow) ?? ObjType.get(objId('shortbow'))).filter(arrow => value(arrow) < means * 0.0005 + 25);
            old.push([bow, 1], [arrows[0] ?? 'bronze_arrow', between(20, 100) * (1 + levels[PlayerStat.RANGED] / 20)]);
        }
        return old;
    }

    private owned(item: string): number {
        const id = itemType(item)?.id ?? -1;
        return this.player.getInventory(InvType.INV)!.getItemCount(id) + this.player.getInventory(InvType.WORN)!.getItemCount(id);
    }

    /** The one thing they are known for. On their head when there is somebody to see it, in the bank when there is not. */
    showOff(treasure: string, scene: Scene | null): void {
        const type = itemType(treasure);
        if (!type) {
            return;
        }
        const worn = this.player.getInventory(InvType.WORN)!;
        if (scene?.spot.kind === 'hub' && type.wearpos !== -1 && canWear(this.player, type)) {
            const other = worn.get(type.wearpos);
            if (other) {
                this.player.invAdd(invId('bank'), other.id, other.count);
            }
            worn.set(type.wearpos, { id: type.id, count: 1 });
        } else {
            this.player.invAdd(invId('bank'), type.id, 1);
        }
    }
}
