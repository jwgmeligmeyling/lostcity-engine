import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { comId, objDebugName } from '#/bots/ids.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import World from '#/engine/World.js';

const MODELS = ['macro_cube:center_shape_model', 'macro_cube:side_shape_model', 'macro_cube:top_shape_model'];

/**
 * The strange box shows three shapes and asks for the colour of one of them, or the other way around. The answers are
 * listed in the same order as the shapes, so it is a matter of looking for the right one.
 */
function answer(bot: Bot): number {
    const { texts, pictures } = bot.senses;
    const question = (texts.get(comId('macro_cube:question')) ?? '').toLowerCase();
    const matches = MODELS.map(model => {
        // "macro_cube_redtriangle"
        const shape = /^macro_cube_(red|blue|yellow)(\w+)$/.exec(objDebugName(pictures.get(comId(model))?.obj ?? -1));
        return shape !== null && (question.includes(shape[1]) || question.includes(shape[2]));
    });
    return matches.indexOf(true);
}

/** Opens strange boxes and answers what they ask, until there are none left. */
export function* solveBoxes(bot: Bot): Flow<void> {
    const { hands, pack, cortex } = bot;
    // it is explained in a dialogue first
    yield* talk(bot);

    const deadline = World.currentTick + 400;
    let solved = 0;
    while (pack.has('macro_cube') && World.currentTick < deadline) {
        yield* hands.free();
        const before = pack.count('macro_cube');
        hands.useItem(pack.slot('macro_cube'), 'open');
        yield* until(() => hands.isOpen('macro_cube'), 4);
        if (!hands.isOpen('macro_cube')) {
            continue;
        }
        // takes a good look, and sometimes gets it wrong anyway
        yield* rest(bot.between(3, 7));
        const right = answer(bot);
        const choice = right === -1 || bot.chance(0.06) ? bot.between(0, 2) : right;
        hands.press(`macro_cube:answer_button${choice + 1}`);
        yield* until(() => pack.count('macro_cube') !== before, 3);
        if (pack.count('macro_cube') < before) {
            solved++;
        }
        yield* rest(bot.between(1, 3));
    }
    if (solved > 0 && !pack.has('macro_cube')) {
        cortex.journal.add('somebody gave you a strange box with a riddle and you solved it for a small prize');
    }
}
