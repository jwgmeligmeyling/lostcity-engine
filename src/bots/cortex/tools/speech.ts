import type Bot from '#/bots/Bot.js';
import { resembles, vary } from '#/bots/cortex/echo.js';
import { pretendsToBeHuman } from '#/bots/cortex/honesty.js';
import { findPlayer } from '#/bots/cortex/people.js';
import { nonsenseIn } from '#/bots/cortex/sense.js';
import { did, didNot, Input, parameters, SAY, text, Tool, unsaid } from '#/bots/cortex/Tool.js';
import { EMOTES } from '#/bots/Lore.js';
import WordEnc from '#/cache/wordenc/WordEnc.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

/** Ticks after which it is fine to say the same thing to somebody again: half an hour. */
const MEMORY = 3000;
/** The same when we have thought about it over and over, and anything else is fine. */
const FRESH = 500;
/** Characters that fit on a line and a bit. */
const LONG = 90;

/** What people put in front of a line to make it stand out. */
export const TEXT_EFFECTS = ['red', 'green', 'cyan', 'purple', 'flash1', 'flash2', 'glow1', 'glow3', 'wave', 'flash1:wave', 'glow1:wave', 'scroll'];

const say: Tool = {
    name: 'say',
    // whatever they write is said
    hidden: true,
    description: 'Say something. Everybody near you hears it, unless you whisper it to one player. For longer thoughts, call this twice.',
    parameters: parameters(
        {
            text: text('What you type, at most 80 characters.'),
            to: text('Only to whisper: name of the player. They can be anywhere in the world.'),
            effect: text('Rarely used, mostly by sellers and show-offs: colour and movement of the text above your head.', TEXT_EFFECTS)
        },
        'text'
    ),
    run(bot, input) {
        const { cortex, mouth } = bot;
        const line = vary(clean(input.text('text'), bot.name), mouth.recent);
        if (!line) {
            return did();
        }
        const to = input.text('to') || cortex.whisperer;
        const receiver = to ? findPlayer(bot, to, true) : null;
        if (to && !receiver) {
            return didNot(`${to} is not online`);
        }
        const flaw = flawIn(bot, line, receiver);
        if (flaw) {
            // nobody is waiting for a remark that was not worth making
            return cortex.isExpected ? unsaid(`You wanted to say "${line}", but ${flaw}.`) : did();
        }
        const [colour, effect] = splitEffect(input.text('effect'));
        const options = { colour, effect, headStart: cortex.headStart, about: cortex.subject };
        if (receiver) {
            mouth.whisper(receiver.username, line, options);
        } else {
            mouth.say(line, options);
        }
        return did();
    }
};

/** Why we should not say something, or null when there is nothing wrong with it. */
function flawIn(bot: Bot, line: string, receiver: Player | null): string | null {
    const { cortex, mouth } = bot;
    if (pretendsToBeHuman(line)) {
        return 'that is not true: you are a computer player, and you never deny that. Say something true instead';
    }
    if (WordEnc.filter(line).includes('*')) {
        return 'part of that would come out as ****, so say it differently';
    }
    const partner = receiver?.displayName ?? cortex.subject?.name ?? null;
    const heard = partner !== null && cortex.isExpected ? cortex.lately(partner) : [];
    const question = heard.at(-1) ?? '';
    const nonsense = nonsenseIn(bot, line, partner === null ? null : bot.eyes.player(partner), question);
    if (nonsense) {
        return `that makes no sense: ${nonsense}`;
    }
    // "yea" is a fine answer to one question after the other, and whoever asks the same thing twice can get the same answer
    const isAskedAgain = question.split(' ').length > 2 && heard.slice(0, -1).some(line => resembles(question, line));
    const since = line.split(' ').length <= 2 || isAskedAgain ? cortex.headStart : cortex.isInsisting ? FRESH : MEMORY;
    return mouth.toldAt(line, partner, cortex.isExpected) >= World.currentTick - since ? 'you already said about the same thing, so say something else' : null;
}

/** Brackets that are a face. */
const FACE = /(?:[:;=]|(?<![a-z0-9])[x8])['-]?\(|\((?=[:;=])/gi;
/** Something for a computer, like a tool that was written down in a way that nobody understands. */
const MARKUP = /^\s*(?:[{[`]|<(?!3)|\w+\s*\(\s*\w+\s*=|\w+(?:_\w+)+\W*$)|"\s*:/;

/** Leaves out what stands in brackets: what happens in the game is, and small models like to write their own. */
const withoutNotes = (line: string): string =>
    line
        .replace(FACE, face => face.replace('(', '\u0001'))
        .replace(/\([^()]{12,}\)|\((?=[a-z])[^()]{12,}$/gi, ' ')
        .replaceAll('\u0001', '(');

/** What to put in the chat box when a model just writes something: a line or two, without everything that belongs to a book. */
export function linesIn(answer: string, name: string): string[] {
    const lines: string[] = [];
    for (const written of answer.split(/\n+/)) {
        if (MARKUP.test(written)) {
            continue;
        }
        const line = clean(withoutNotes(written).replace(/^\s*(?:say\b\s*[:("]+|you:|[-#>*]+\s)/i, ''), name);
        if (/[a-z0-9?!]/i.test(line) && !/^\W*(?:nothing|no response|silence|none|ok(?=\)))\W*$/i.test(line)) {
            lines.push(shorten(line));
        }
    }
    return lines.slice(0, 2);
}

/** Nobody reads a story in the chat box: the first sentences that fit on a line or so. */
function shorten(line: string): string {
    if (line.length <= LONG) {
        return line;
    }
    let short = '';
    for (const [sentence] of line.matchAll(/[^.!?]+[.!?]*\s*/g)) {
        if (short && short.length + sentence.length > LONG) {
            break;
        }
        short += sentence;
    }
    short = short.trim() || line;
    return short.length <= 2 * LONG ? short : short.slice(0, 2 * LONG).replace(/\s+\S*$/, '');
}

const whisper: Tool = {
    name: 'whisper',
    description: 'Send a private message to a player anywhere in the world.',
    parameters: parameters({ player: text('Name of the player.'), text: text('What you type.') }, 'player', 'text'),
    run: (bot, input) => say.run(bot, new Input({ text: input.text('text'), to: input.text('player') }))
};

/** What people type for a word that the game turns into stars. */
const EUPHEMISMS: Record<string, string> = { noob: 'nub', noobs: 'nubs', n00b: 'nub', n00bs: 'nubs', damn: 'darn', crap: 'rubbish', sucks: 'stinks', suck: 'stink', wtf: 'wth', butt: 'bum' };
const CENSORED = new RegExp(`\\b(?:${Object.keys(EUPHEMISMS).join('|')})\\b`, 'gi');

/** Models like to add quotes, their own name, or characters that did not exist in chat. */
export function clean(line: string, name: string): string {
    const plain = line
        .normalize('NFKD')
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201c\u201d]/g, '"')
        .replace(/[\u2013\u2014]/g, '-')
        .replace(/\u2026/g, '...')
        .replace(/[^\x20-\x7e\u00a3]/g, ' ')
        .replace(/\*[^*]*\*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const unnamed = plain.toLowerCase().startsWith(`${name.toLowerCase()}:`) ? plain.slice(name.length + 1).trim() : plain;
    return unnamed
        .replace(/^"(.*)"$/, '$1')
        .replace(CENSORED, word => EUPHEMISMS[word.toLowerCase()])
        .slice(0, 160);
}

export function splitEffect(value: string): [string | undefined, string | undefined] {
    const parts = value.split(':');
    const movements = ['wave', 'wave2', 'shake', 'scroll', 'slide'];
    return [parts.find(part => part && !movements.includes(part)), parts.find(part => movements.includes(part))];
}

const emote: Tool = {
    name: 'emote',
    description: 'Make a gesture.',
    parameters: parameters({ ...SAY, emote: text('Which one.', Object.keys(EMOTES)) }, 'emote'),
    run(bot, input) {
        const button = EMOTES[input.text('emote')];
        if (!button) {
            return didNot(`there is no emote called ${input.text('emote')}`);
        }
        bot.hands.press(button);
        return did(`you did the ${input.text('emote')} emote`);
    }
};

export default [say, whisper, emote];
