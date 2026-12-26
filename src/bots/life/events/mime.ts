import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { seqId } from '#/bots/ids.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

/** What the mime does, in the order of the buttons from com_2 onwards. */
const ACTS = ['emote_cry', 'emote_think', 'emote_laugh', 'emote_dance', 'emote_climbing_rope', 'emote_mime_lean', 'emote_glass_wall', 'emote_glass_box'];

/** Whether somebody is on the stage. */
export const isOnStage = (player: Player): boolean => player.x >> 6 === 31 && player.z >> 6 === 74;

/** Copies the mime until the audience is happy. Walking around only gets in the way: the spotlight moves us. */
export function* copyMime(bot: Bot): Flow<void> {
    const { player, hands, senses, eyes, cortex } = bot;
    const buttons = new Map(ACTS.map((name, index) => [seqId(name), index + 2]));
    cortex.journal.add('a mysterious old man took you to a theatre, where you have to copy what a mime does');

    const deadline = World.currentTick + 1500;
    let seen = -1;
    try {
        while (isOnStage(player) && World.currentTick < deadline) {
            if (hands.canContinue) {
                yield* talk(bot, [], 10);
            }
            senses.studied ??= eyes.npc('macro_mime');
            const button = buttons.get(senses.gesture);
            if (button !== undefined) {
                seen = button;
            }
            senses.gesture = -1;

            if (hands.isOpen('macro_mime_emotes')) {
                yield* rest(bot.between(2, 5));
                // nobody remembers everything
                const choice = seen === -1 || bot.chance(0.05) ? bot.between(2, 9) : seen;
                hands.press(`macro_mime_emotes:com_${choice}`);
                seen = -1;
                yield* until(() => !hands.isOpen('macro_mime_emotes'), 5);
            }
            yield* until(() => !isOnStage(player) || hands.canContinue || senses.gesture !== -1 || hands.isOpen('macro_mime_emotes'), 40);
        }
    } finally {
        senses.studied = null;
        senses.gesture = -1;
    }
    if (!isOnStage(player)) {
        cortex.journal.add('you copied the mime well enough and were sent back');
    }
}
