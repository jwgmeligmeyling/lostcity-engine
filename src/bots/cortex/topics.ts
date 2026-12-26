import type Bot from '#/bots/Bot.js';
import { isHuman } from '#/bots/cortex/people.js';
import { itemName } from '#/bots/cortex/situation.js';
import { rate, Slot } from '#/bots/lore/equipment.js';
import { worth, writePrice } from '#/bots/lore/prices.js';
import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import { getExpByLevel } from '#/engine/entity/Player.js';
import { PlayerStatEnabled, PlayerStatNameMap } from '#/engine/entity/PlayerStat.js';

/** Something that is true right now and that people would mention. */
export interface Subject {
    /** What it is about, so that it does not come up twice. */
    key: string;
    text: string;
}

/**
 * What there is to talk about out of the blue. Asked for "anything that comes to mind", a small model has the same thing
 * on its mind every time, so there has to be something real to talk about. When there is not, people play in silence.
 */
export function subjectFor(bot: Bot, isOld: (key: string) => boolean): Subject | null {
    const { player, eyes, memory, pack } = bot;
    const subjects: Subject[] = [];

    // the skill that we are working on, when it is almost time for fireworks
    player.baseLevels.forEach((level, stat) => {
        if (!PlayerStatEnabled[stat] || level < 10 || level >= 99 || bot.senses.trained !== stat) {
            return;
        }
        const [from, to] = [getExpByLevel(level), getExpByLevel(level + 1)];
        const progress = (player.stats[stat] - from) / (to - from);
        const skill = PlayerStatNameMap.get(stat)?.toLowerCase();
        if (progress >= 0.85) {
            subjects.push({ key: `almost ${stat} ${level + 1}`, text: `You are very close to level ${level + 1} ${skill}` });
        }
    });

    // somebody who makes others look twice
    for (const other of eyes.players(other => eyes.distanceTo(other) <= 7)) {
        const { displayName: name, combatLevel } = other;
        if (combatLevel >= player.combatLevel + 25 && combatLevel >= 70) {
            subjects.push({ key: `level of ${name}`, text: `${name} is standing close to you and is level ${combatLevel}, much stronger than you with your level ${player.combatLevel}` });
        }
        const weapon = other.getInventory(InvType.WORN)?.get(Slot.WEAPON);
        const type = weapon && ObjType.get(weapon.id);
        const mine = pack.worn.get(Slot.WEAPON);
        if (type && worth(type.id) >= 20000 && rate(type, 'melee') > (mine ? rate(ObjType.get(mine.id), 'melee') : 0)) {
            subjects.push({ key: `weapon of ${name}`, text: `${name} next to you has a ${itemName(type.id)}, which is better than what you have` });
        }
        if (isHuman(other) && !memory.recall(name)?.talks) {
            subjects.push({ key: `meet ${name}`, text: `${name} (level ${combatLevel}) has been around you for a while, and the two of you never talked` });
        }
    }

    // the best thing that we are carrying home
    const find = pack.items(type => worth(type.id) >= 5000 && type.debugname !== 'coins').sort((a, b) => worth(b.id) - worth(a.id))[0];
    if (find && memory.haul.has(find.id)) {
        subjects.push({ key: `find ${find.id}`, text: `You have a ${itemName(find.id)} from a fight, worth about ${writePrice(worth(find.id))}` });
    }
    if (memory.goal) {
        subjects.push({ key: `goal ${memory.goal}`, text: `You are working towards this: ${memory.goal}` });
    }

    const fresh = subjects.filter(({ key }) => !isOld(key));
    return fresh.length > 0 ? bot.pick(fresh) : null;
}
