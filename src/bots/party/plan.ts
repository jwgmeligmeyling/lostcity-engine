import type Bot from '#/bots/Bot.js';
import { findQuarry, Quarry } from '#/bots/lore/monsters.js';
import { breathesFire } from '#/bots/lore/odds.js';
import { bankedRations, hasWeaponFor, isHungry } from '#/bots/party/company.js';
import { canTakeOn } from '#/bots/skills/hunt.js';
import { canAskForShield, DRAGON_SHIELD } from '#/bots/skills/shield.js';
import NpcType from '#/cache/config/NpcType.js';

/** Where to look for a monster in what somebody is going to do: "kill some cows for hides", "dragon hunting". */
const HUNTS = [/\b(?:hunt|hunting|kill|killing|fight|fighting|slay|slaying|attack|attacking|farm|farming|train on|training on|take on|taking on|go after|going after)\s+(.+)/i, /^(.+?)\s+(?:hunt|hunting|killing|fighting|slaying|training)\b/i];
/** Where, why and with whom, which can sound like a monster as well: "dragons in Taverley". */
const DETAILS = /\s+(?:in|at|near|around|under|by|for|with|from|to|until|together)\b.*$/i;

/** What a plan like "hunt blue dragons together" is after, if it is about fighting something. */
export function quarryIn(plan: string): Quarry | null {
    for (const hunt of HUNTS) {
        const words = plan.match(hunt)?.[1].replace(DETAILS, '').split(/\s+/) ?? [];
        for (let i = 0; i < words.length; i++) {
            const quarry = findQuarry(words.slice(i).join(' '), true);
            if (quarry) {
                return quarry;
            }
        }
    }
    // or only what they are called
    const name = plan.replace(DETAILS, '').replace(/^(?:some|the|more)\s+/i, '');
    const quarry = findQuarry(name, true);
    return quarry && name.split(/\s+/).every(word => quarry.name.includes(word.toLowerCase().replace(/s$/, ''))) ? quarry : null;
}

const typesOf = (quarry: Quarry): NpcType[] => quarry.npcs.map(name => NpcType.getByName(name)).filter(type => type !== null);

/** What we have to wear for a plan, no matter what else we have. */
export const gearFor = (quarry: Quarry | null): readonly string[] => (quarry && typesOf(quarry).some(breathesFire) ? [DRAGON_SHIELD] : []);

/** Whether we lack something for a plan that we could go and get. */
export const lacksShield = (bot: Bot, quarry: Quarry | null): boolean => gearFor(quarry).includes(DRAGON_SHIELD) && !bot.pack.wears(DRAGON_SHIELD) && (bot.pack.owned(DRAGON_SHIELD) > 0 || canAskForShield(bot));

/** What there is to know before we go along with a plan, written to the bot. Null when there is nothing to worry about. */
export function prospects(bot: Bot, quarry: Quarry): string | null {
    const { pack, player } = bot;
    const concerns: string[] = [];
    const level = Math.max(0, ...typesOf(quarry).map(type => type.vislevel));
    if (gearFor(quarry).length > 0 && !pack.wears(DRAGON_SHIELD)) {
        if (pack.owned(DRAGON_SHIELD) > 0) {
            concerns.push('you put on your anti-dragon shield first, from the bank if it is there, and then come back to them');
        } else if (canAskForShield(bot)) {
            concerns.push('you have no anti-dragon shield, so you go and ask the Duke of Lumbridge for one first and then come back to them');
        } else {
            concerns.push(
                `you have no anti-dragon shield and no way to get one, because the Duke of Lumbridge only gives them to those who took on the dragon of Crandor. Without it the fire of ${quarry.name} kills you, so you would have to stay out of the fight`
            );
        }
    }
    const isExposed = gearFor(quarry).some(item => pack.owned(item) === 0);
    if (!isExposed && !canTakeOn(bot, quarry)) {
        concerns.push(`${quarry.name} are level ${level} and you are level ${player.combatLevel}, that is too much for you to take on by yourself`);
    }
    if (!isExposed && gearFor(quarry).length > 0 && !hasWeaponFor(bot, gearFor(quarry))) {
        concerns.push('you have no weapon that you can use with a shield in your other hand');
    }
    if (isHungry(bot)) {
        concerns.push(bankedRations(bot) > 0 ? 'you need food, which you get from the bank on the way' : 'you have no food for it, also not in the bank');
    }
    return concerns.length > 0 ? concerns.map(concern => `${concern[0].toUpperCase()}${concern.slice(1)}`).join('. ') : null;
}
