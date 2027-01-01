import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { isDone, questById } from '#/bots/persona/quests.js';
import { bankLoot } from '#/bots/skills/gather.js';

/** Without this, the fire of a dragon is the end of anybody. */
export const DRAGON_SHIELD = 'antidragonbreathshield';

/** Where the duke lives, who has a shield for everybody who once took on the dragon of Crandor. */
const DUKE = { x: 3210, z: 3222, level: 1 };

export const canAskForShield = (bot: Bot): boolean => isDone(bot.player, questById('dragon'));

/** Gets a shield from the Duke of Lumbridge. Returns whether that worked. */
export function* askForShield(bot: Bot, unless: () => unknown): Flow<boolean> {
    const { eyes, hands, legs, pack } = bot;
    if (pack.isFull) {
        yield* bankLoot(bot, []);
    }
    for (let attempt = 0; attempt < 4 && !unless() && !pack.has(DRAGON_SHIELD); attempt++) {
        if (!(yield* legs.goTo(DUKE, { radius: 4, unless }))) {
            return false;
        }
        const duke = eyes.npc('duke_of_lumbridge');
        if (duke && hands.useNpc(duke, 1)) {
            yield* until(() => bot.player.modalChat !== -1, 12);
            yield* talk(bot, ['I seek a shield'], 30);
        }
        yield* rest(1);
    }
    return pack.has(DRAGON_SHIELD);
}
