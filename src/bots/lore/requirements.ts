/** Levels needed to wear something, grouped by requirement. Taken from the `levelrequire` scripts of the content. */
export interface Requirement {
    attack: number;
    defence: number;
    strength: number;
    ranged: number;
    magic: number;
    /** Quest that has to be finished, or an empty string. */
    quest: string;
}

/** attack, defence, strength, ranged, magic, quest, items */
const TABLE: [number, number, number, number, number, string, string][] = [
    [
        0,
        0,
        0,
        1,
        0,
        '',
        'bronze_dart bronze_dart_p bronze_javelin bronze_javelin_p bronze_knife bronze_knife_p bronze_thrownaxe crossbow iron_dart iron_dart_p iron_javelin iron_javelin_p iron_knife iron_knife_p iron_thrownaxe leather_armour leather_boots leather_chaps leather_cowl leather_gloves leather_vambraces longbow shortbow'
    ],
    [
        0,
        1,
        0,
        0,
        0,
        '',
        'bronze_chainbody bronze_full_helm bronze_kiteshield bronze_med_helm bronze_platebody bronze_platelegs bronze_plateskirt bronze_sq_shield elemental_shield iron_chainbody iron_full_helm iron_kiteshield iron_med_helm iron_platebody iron_platelegs iron_plateskirt iron_sq_shield'
    ],
    [
        1,
        0,
        0,
        0,
        0,
        '',
        'bronze_2h_sword bronze_battleaxe bronze_claws bronze_dagger_p bronze_longsword bronze_mace bronze_scimitar bronze_spear bronze_spear_p bronze_sword bronze_warhammer iron_2h_sword iron_axe iron_battleaxe iron_claws iron_dagger iron_dagger_p iron_longsword iron_mace iron_pickaxe iron_scimitar iron_spear iron_spear_p iron_sword iron_warhammer tbwt_bronze_spear_kp tbwt_iron_spear_kp'
    ],
    [1, 0, 0, 0, 1, '', 'magic_staff plainstaff staff_of_air staff_of_earth staff_of_fire staff_of_water'],
    [1, 0, 1, 0, 0, '', 'bronze_halberd iron_halberd'],
    [0, 0, 0, 5, 0, '', 'oak_longbow oak_shortbow steel_dart steel_dart_p steel_javelin steel_javelin_p steel_knife steel_knife_p steel_thrownaxe'],
    [0, 5, 0, 0, 0, '', 'steel_chainbody steel_full_helm steel_kiteshield steel_med_helm steel_platebody steel_platelegs steel_plateskirt steel_sq_shield'],
    [5, 0, 0, 0, 0, '', 'steel_2h_sword steel_axe steel_battleaxe steel_claws steel_dagger steel_dagger_p steel_longsword steel_mace steel_pickaxe steel_scimitar steel_spear steel_spear_p steel_sword steel_warhammer tbwt_steel_spear_kp'],
    [5, 0, 1, 0, 0, '', 'steel_halberd'],
    [0, 0, 0, 10, 0, '', 'black_dart black_dart_p black_knife black_knife_p'],
    [
        0,
        10,
        0,
        0,
        0,
        '',
        'black_chainbody black_full_helm black_full_helm_gold black_full_helm_trim black_kiteshield black_kiteshield_gold black_kiteshield_trim black_med_helm black_platebody black_platebody_gold black_platebody_trim black_platelegs black_platelegs_gold black_platelegs_trim black_plateskirt black_plateskirt_gold black_plateskirt_trim black_sq_shield hardleather_body'
    ],
    [10, 0, 0, 0, 0, '', 'black_2h_sword black_axe black_battleaxe black_claws black_dagger black_dagger_p black_longsword black_mace black_scimitar black_sword black_warhammer'],
    [10, 0, 5, 0, 0, '', 'black_halberd'],
    [0, 0, 0, 0, 20, '', 'boots_wizard'],
    [0, 0, 0, 20, 0, '', 'coif mithril_dart mithril_dart_p mithril_javelin mithril_javelin_p mithril_knife mithril_knife_p mithril_thrownaxe studded_chaps willow_longbow willow_shortbow'],
    [0, 20, 0, 0, 0, '', 'mithril_chainbody mithril_full_helm mithril_kiteshield mithril_med_helm mithril_platebody mithril_platelegs mithril_plateskirt mithril_sq_shield'],
    [
        20,
        0,
        0,
        0,
        0,
        '',
        'excalibur mithril_2h_sword mithril_axe mithril_battleaxe mithril_claws mithril_dagger mithril_dagger_p mithril_longsword mithril_mace mithril_pickaxe mithril_scimitar mithril_spear mithril_spear_p mithril_sword mithril_warhammer tbwt_mithril_spear_kp'
    ],
    [0, 0, 0, 30, 0, '', 'adamant_dart adamant_dart_p adamant_javelin adamant_javelin_p adamant_knife adamant_knife_p adamnt_thrownaxe maple_longbow maple_shortbow ogre_bow'],
    [
        0,
        30,
        0,
        0,
        0,
        '',
        'adamant_chainbody adamant_full_helm adamant_full_helm_gold adamant_full_helm_trim adamant_kiteshield adamant_kiteshield_gold adamant_kiteshield_trim adamant_med_helm adamant_platebody adamant_platebody_gold adamant_platebody_trim adamant_platelegs adamant_platelegs_gold adamant_platelegs_trim adamant_plateskirt adamant_plateskirt_gold adamant_plateskirt_trim adamant_sq_shield'
    ],
    [20, 0, 10, 0, 0, '', 'mithril_halberd'],
    [
        30,
        0,
        0,
        0,
        0,
        '',
        'adamant_2h_sword adamant_axe adamant_battleaxe adamant_claws adamant_dagger adamant_dagger_p adamant_longsword adamant_mace adamant_pickaxe adamant_scimitar adamant_spear adamant_spear_p adamant_sword adamnt_warhammer tbwt_adamant_spear_kp'
    ],
    [0, 0, 0, 40, 0, '', 'boots_ranger dragon_vambraces dragonhide_chaps robinhoodhat rune_dart rune_dart_p rune_javelin rune_javelin_p rune_knife rune_knife_p rune_thrownaxe yew_longbow yew_shortbow'],
    [0, 20, 0, 20, 0, '', 'studded_body'],
    [
        0,
        40,
        0,
        0,
        0,
        '',
        'rune_chainbody rune_full_helm rune_full_helm_gold rune_full_helm_goldplate rune_full_helm_guthix rune_full_helm_saradomin rune_full_helm_trim rune_full_helm_zamorak rune_kiteshield rune_kiteshield_gold rune_kiteshield_goldplate rune_kiteshield_guthix rune_kiteshield_saradomin rune_kiteshield_trim rune_kiteshield_zamorak rune_med_helm rune_platelegs rune_platelegs_gold rune_platelegs_goldplate rune_platelegs_guthix rune_platelegs_saradomin rune_platelegs_trim rune_platelegs_zamorak rune_plateskirt rune_plateskirt_gold rune_plateskirt_goldplate rune_plateskirt_guthix rune_plateskirt_saradomin rune_plateskirt_trim rune_plateskirt_zamorak rune_sq_shield'
    ],
    [0, 40, 0, 0, 0, 'dragon_slayer', 'rune_platebody rune_platebody_gold rune_platebody_goldplate rune_platebody_guthix rune_platebody_saradomin rune_platebody_trim rune_platebody_zamorak'],
    [40, 0, 0, 0, 0, '', 'rune_2h_sword rune_axe rune_battleaxe rune_claws rune_dagger rune_dagger_p rune_longsword rune_mace rune_pickaxe rune_scimitar rune_spear rune_spear_p rune_sword rune_warhammer tbwt_rune_spear_kp'],
    [0, 45, 0, 0, 0, 'viking', 'viking_helmet_crush viking_helmet_magic viking_helmet_range viking_helmet_slash'],
    [30, 0, 15, 0, 0, '', 'adamant_halberd'],
    [0, 0, 0, 50, 0, '', 'blue_dragon_vambraces blue_dragonhide_chaps magic_longbow magic_shortbow'],
    [0, 0, 0, 60, 0, '', 'red_dragon_vambraces red_dragonhide_chaps'],
    [0, 60, 0, 0, 0, '', 'dragon_chainbody dragon_med_helm dragon_platelegs'],
    [0, 60, 0, 0, 0, 'legends', 'dragon_sq_shield'],
    [30, 0, 0, 0, 30, '', 'air_battlestaff battlestaff earth_battlestaff fire_battlestaff lava_battlestaff water_battlestaff'],
    [40, 0, 20, 0, 0, '', 'rune_halberd'],
    [60, 0, 0, 0, 0, '', 'dragon_spear dragon_spear_p tbwt_dragon_spear_kp'],
    [60, 0, 0, 0, 0, 'heroes', 'dragon_battleaxe dragon_mace'],
    [60, 0, 0, 0, 0, 'zanaris', 'dragon_dagger dragon_dagger_p dragon_longsword'],
    [0, 0, 0, 70, 0, '', 'black_dragon_vambraces black_dragonhide_chaps'],
    [0, 40, 0, 0, 40, '', 'splitbark_body splitbark_gauntlets splitbark_greaves splitbark_helm splitbark_legs'],
    [0, 40, 0, 40, 0, 'dragon_slayer', 'dragonhide_body'],
    [40, 0, 0, 0, 40, '', 'mystic_air_staff mystic_earth_staff mystic_fire_staff mystic_lava_staff mystic_water_staff'],
    [0, 40, 0, 50, 0, '', 'blue_dragonhide_body'],
    [60, 0, 30, 0, 0, 'regicide', 'dragon_halberd'],
    [0, 40, 0, 60, 0, '', 'red_dragonhide_body'],
    [0, 50, 50, 0, 0, '', 'granite_shield'],
    [50, 0, 0, 0, 50, '', 'ibanstaff'],
    [0, 40, 0, 70, 0, '', 'black_dragonhide_body']
];

const NOTHING: Requirement = { attack: 1, defence: 1, strength: 1, ranged: 1, magic: 1, quest: '' };

const requirements: Map<string, Requirement> = new Map();
for (const [attack, defence, strength, ranged, magic, quest, items] of TABLE) {
    for (const item of items.split(' ')) {
        requirements.set(item, { attack, defence, strength, ranged, magic, quest });
    }
}

/** What it takes to wear an item, by debug name. */
export function requirementOf(item: string): Requirement {
    return requirements.get(item) ?? NOTHING;
}
