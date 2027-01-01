import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { distance } from '#/bots/body/Eyes.js';
import { Slot } from '#/bots/lore/equipment.js';
import { castsLeft, runesFor, TELEPORTS } from '#/bots/lore/spells.js';
import { foods } from '#/bots/Lore.js';
import { Flow, until } from '#/bots/nervous/Flow.js';
import { Load } from '#/bots/skills/bank.js';
import { undress, wear } from '#/bots/skills/gear.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import Environment from '#/util/Environment.js';

/** Where a rubbed amulet drops us off. */
const EDGEVILLE = { x: 3087, z: 3496, level: 0 };
const CHARGED = /^amulet_of_glory_\d$/;

const isCharged = (type: ObjType | null) => CHARGED.test(type?.debugname ?? '');

/** The teleport spell that we could do with the runes we have. Lumbridge has no bank, so nobody in a hurry goes there. */
function wayOut(bot: Bot, from: 'inventory' | 'everything', staff?: string | null): (typeof TELEPORTS)[number] | undefined {
    const level = bot.player.baseLevels[PlayerStat.MAGIC];
    return TELEPORTS.find(spell => spell.name !== 'lumbridge_teleport' && spell.level <= level && (!spell.members || Environment.node.members) && castsLeft(bot, spell, from, staff) > 0);
}

/** What to take along to get home in the blink of an eye: an amulet of glory, or else the runes for a teleport. */
export function escapeKit(bot: Bot): Load[] {
    const { pack } = bot;
    const glory = [4, 3, 2, 1].map(charges => `amulet_of_glory_${charges}`).find(name => pack.owned(name) > 0);
    if (glory) {
        return pack.wears(glory) ? [] : [{ item: glory, amount: 1, optional: true }];
    }
    // a staff would save runes, but that is not what people hold when they fight a dragon
    const spell = wayOut(bot, 'everything', null);
    return spell ? Object.entries(runesFor(spell, 1, null)).map(([item, amount]) => ({ item, amount, optional: true })) : [];
}

/** Teleports to the neighbourhood of a bank. Returns false when we have nothing to do that with, or when it does not work here. */
export function* escape(bot: Bot): Flow<boolean> {
    return (yield* rubGlory(bot)) || (yield* castTeleport(bot));
}

function* rubGlory(bot: Bot): Flow<boolean> {
    const { hands, pack, player } = bot;
    const worn = isCharged(pack.wornAt(Slot.FRONT));
    if (!worn && pack.find(isCharged) === -1) {
        return false;
    }
    if (worn) {
        yield* hands.free();
        if (pack.isFull && !(yield* makeRoomFor(bot))) {
            return false;
        }
        if (!(yield* undress(bot, Slot.FRONT))) {
            return false;
        }
    }
    const arrived = () => distance(player, EDGEVILLE) < 12;
    // whatever is hitting us can get in between
    for (let attempt = 0; attempt < 3 && !arrived() && player.levels[PlayerStat.HITPOINTS] > 0; attempt++) {
        yield* hands.free();
        const slot = pack.find(isCharged);
        if (slot === -1 || !hands.useItem(slot, 4)) {
            break;
        }
        yield* talk(bot, ['Edgeville'], 12);
        yield* until(arrived, 6);
    }
    const amulet = pack.find(type => type.debugname?.startsWith('amulet_of_glory'));
    if (worn && amulet !== -1) {
        yield* wear(bot, pack.at(amulet)!.id);
    }
    return arrived();
}

/** Eats or drops something, because an amulet can not be rubbed while it hangs around our neck. */
function* makeRoomFor(bot: Bot): Flow<boolean> {
    const { hands, pack } = bot;
    const slot = pack.find(type => foods.has(type.id));
    if (slot === -1 || !hands.useItem(slot, 'eat')) {
        return false;
    }
    yield* until(() => !pack.isFull, 3);
    return !pack.isFull;
}

function* castTeleport(bot: Bot): Flow<boolean> {
    const { hands, player } = bot;
    const spell = wayOut(bot, 'inventory');
    if (!spell) {
        return false;
    }
    const arrived = () => distance(player, spell.to) < 12;
    for (let attempt = 0; attempt < 3 && !arrived() && castsLeft(bot, spell) > 0 && player.levels[PlayerStat.HITPOINTS] > 0; attempt++) {
        yield* hands.free();
        hands.press(`magic:${spell.name}`);
        yield* until(arrived, 8);
    }
    return arrived();
}
