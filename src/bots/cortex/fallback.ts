import type Bot from '#/bots/Bot.js';
import { wishIn } from '#/bots/cortex/hints.js';
import { isHelpful, presentFor } from '#/bots/skills/kit.js';
import type Player from '#/engine/entity/Player.js';

/*
 * A small model regularly has nothing usable to say. When somebody of flesh and blood is waiting, anything is better than
 * silence, as long as it is true and people really say it.
 */

/** Lines that a conversation can end with. */
const CLOSERS = /^\W*(?:k+|ok+|okay|kk|lol+|haha+|hehe+|rofl|lmao|np|ty|thx|thanks|thank (?:u|you)|nice|cool|xd|yea+h?|yep|ya|alright|gg|gz|cya|bye|sec|1 sec|brb)?\W*$/i;
const NOT_HUMAN = '(?:bots?|npcs?|ai|human|robots?|real|computer|script\\w*|auto\\w*|macro\\w*)';
/** "are u a bot", "is this guy real", or just "bot?", but not "which npc sells runes". */
const ASKS_ABOUT_US = new RegExp(
    `\\b(?:u|you|ur|youre|you're|he|she|hes|shes|this|that|they|these|those|everyone|every1|all)\\b(?: \\w+)?(?: (?:a|an|really|rly|just|even|all|some|another|like|actual|actually))* ${NOT_HUMAN}\\b|^\\W*(?:\\w+ )?${NOT_HUMAN}\\W*$`,
    'i'
);
const GREETING = /^\W*(?:hey+|hi+|hello|hiya|heya|yo+|sup|oi)\b/i;
const REQUEST = /\b(?:pls|plz|please|help|give|gimme|follow|come|trade|show|take me|bring|join|lend|borrow|spare|(?:can|could|may) i|(?:can|could|will) (?:u|you) (?!tell|explain|say))\b/i;
const HELP = /\b(?:help|noob|nub|newb|new here|show me how|teach me)\b/i;
const QUESTION = /\?|^(?:what|wat|wot|where|who|how|why|when|can|could|do|does|did|are|r|is|will|wana|wanna|want|got|have|any)\b/i;

/** Whether it would be strange to say nothing after this. */
export const expectsAnswer = (line: string): boolean => !CLOSERS.test(line);

/** What to say when we have no idea, best first. */
export function fallbackFor(bot: Bot, line: string, other: Player | null = null): string[] {
    if (ASKS_ABOUT_US.test(line)) {
        return ['yea im one of the computer players', 'yep, computer player here'];
    }
    const wish = wishIn(line);
    if (other && isHelpful(bot, other) && (wish ? presentFor(bot, other, wish).length > 0 : HELP.test(line))) {
        return shuffle(bot, wish ? ['sure, trade me', 'k trade me', 'yea sure, trade me'] : ['sure, wat do u need', 'k wat do u need', 'yea sure, with wat']);
    }
    if (REQUEST.test(line)) {
        return shuffle(bot, ['hmm maybe later', 'bit busy atm sry', 'not now m8, sry']);
    }
    if (QUESTION.test(line)) {
        return shuffle(bot, ['not sure tbh', 'dunno', 'no idea m8', 'hmm good question', 'wat do u mean']);
    }
    return shuffle(bot, GREETING.test(line) ? ['hey', 'yo', 'hiya'] : ['hehe', 'yea', 'ok', 'true', 'i see']);
}

/** What to say when they are waiting for something that did not work out. */
export const refusalsFor = (bot: Bot): string[] => shuffle(bot, ['cant sry', 'sry cant do that', 'nah that wont work sry']);

/** What people say while they do something, when all they could think of is to do it. */
export function wordsFor(bot: Bot, deed: string): string[] {
    const words: Record<string, string[]> = {
        team_up: ['sure', 'k lets go', 'ok coming'],
        follow: ['sure', 'k lead the way'],
        give: ['here u go', 'sec, il trade u', 'k trade me'],
        trade: ['k', 'sure, trade', 'ok sec'],
        go: ['k omw', 'ok going'],
        stop: ['k', 'ok il wait'],
        attack: ['k got it', 'on it'],
        leave_team: ['k cya', 'ok, was fun'],
        look_up: ['hmm not sure']
    };
    return shuffle(bot, words[deed] ?? ['k', 'ok', 'sure']);
}

const shuffle = (bot: Bot, lines: readonly string[]): string[] =>
    lines
        .map(line => ({ line, order: bot.random() }))
        .sort((a, b) => a.order - b.order)
        .map(({ line }) => line);
