import type Bot from '#/bots/Bot.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import Component from '#/cache/config/Component.js';

const MENUS = ['multi2', 'multi3', 'multi4', 'multi5'];

export interface Menu {
    /** Component and text of each answer, in order. */
    options: { com: number; text: string }[];
}

/** The choices currently on screen, or null when the game is not asking anything. */
export function readMenu(bot: Bot): Menu | null {
    const { player, senses } = bot;
    const index = MENUS.findIndex(name => Component.getId(name) === player.modalChat);
    if (player.modalChat === -1 || index === -1) {
        return null;
    }

    const options: Menu['options'] = [];
    for (let i = 1; i <= index + 2; i++) {
        const com = Component.getId(`${MENUS[index]}:com_${i}`);
        options.push({ com, text: senses.texts.get(com) ?? '' });
    }
    return { options };
}

/** Everything currently written in the chatbox dialogue, on one line. */
export function readDialogue(bot: Bot): string {
    const { player, senses } = bot;
    if (player.modalChat === -1) {
        return '';
    }
    const lines: string[] = [];
    for (const [com, text] of senses.texts) {
        if (Component.get(com)?.rootLayer === player.modalChat) {
            lines.push(text);
        }
    }
    return lines.join(' ');
}

/**
 * Works through a dialogue until it is over. `answers` are matched against the choices in order of preference, case
 * insensitive and partially; without a match the last option is taken, which is usually "no thanks".
 * Returns false when it was cut short.
 */
export function* talk(bot: Bot, answers: readonly (string | RegExp)[] = [], timeout: number = 100): Flow<boolean> {
    const { player, hands } = bot;
    const before = bot.inDialogue;
    bot.inDialogue = true;
    try {
        let quiet = 0;
        for (let spent = 0; spent < timeout;) {
            const menu = readMenu(bot);
            if (menu) {
                const choice = choose(menu, answers);
                yield* rest(1 + Math.floor(bot.random() * 2));
                hands.press(choice.com);
                quiet = 0;
                spent += 2;
            } else if (hands.canContinue) {
                yield* rest(1 + Math.floor(bot.random() * 2));
                hands.continueDialogue();
                quiet = 0;
                spent += 2;
            } else if (player.modalChat === -1 && !player.delayed && ++quiet > 2) {
                return true;
            }

            const wake = yield* until(() => readMenu(bot) !== null || hands.canContinue, 2);
            spent += 1;
            if (wake === 'disturbed') {
                return false;
            }
        }
        return false;
    } finally {
        bot.inDialogue = before;
    }
}

function choose(menu: Menu, answers: readonly (string | RegExp)[]): { com: number; text: string } {
    for (const answer of answers) {
        const match = menu.options.find(option => (typeof answer === 'string' ? option.text.toLowerCase().includes(answer.toLowerCase()) : answer.test(option.text)));
        if (match) {
            return match;
        }
    }
    return menu.options[menu.options.length - 1];
}
