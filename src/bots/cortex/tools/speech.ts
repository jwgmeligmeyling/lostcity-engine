import { pretendsToBeHuman } from '#/bots/cortex/honesty.js';
import { findPlayer } from '#/bots/cortex/people.js';
import { did, didNot, parameters, text, Tool } from '#/bots/cortex/Tool.js';
import { EMOTES } from '#/bots/Lore.js';
import WordEnc from '#/cache/wordenc/WordEnc.js';
import World from '#/engine/World.js';

/** Ticks after which it is fine to say the same thing to somebody again. */
const MEMORY = 300;

/** What people put in front of a line to make it stand out. */
export const TEXT_EFFECTS = ['red', 'green', 'cyan', 'purple', 'flash1', 'flash2', 'glow1', 'glow3', 'wave', 'flash1:wave', 'glow1:wave', 'scroll'];

const say: Tool = {
    name: 'say',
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
        const line = clean(input.text('text'), bot.name);
        if (!line) {
            return did();
        }
        if (pretendsToBeHuman(line)) {
            return didNot(`you wanted to say "${line}", but that is not true: you are a computer player, and you never deny that. Say something true instead`);
        }
        if (WordEnc.filter(line).includes('*')) {
            return didNot(`you wanted to say "${line}", but part of that would come out as ****, so say it differently or not at all`);
        }
        const { cortex, mouth } = bot;
        const to = input.text('to') || cortex.whisperer;
        const receiver = to ? findPlayer(bot, to, true) : null;
        if (to && !receiver) {
            return didNot(`${to} is not online`);
        }
        // "yea" is a fine answer to one question after the other, and for whoever insists on it so is anything else
        const since = cortex.isInsisting || line.split(' ').length <= 2 ? cortex.headStart : MEMORY;
        if (mouth.toldAt(line, receiver?.displayName ?? cortex.subject?.name ?? null) >= World.currentTick - since) {
            return cortex.isExpected ? didNot(`you already said "${line}", so say something else or leave it at that`) : did();
        }
        const [colour, effect] = splitEffect(input.text('effect'));
        const options = { colour, effect, headStart: cortex.headStart, about: cortex.subject };
        if (!receiver) {
            mouth.say(line, options);
            return did();
        }
        mouth.whisper(receiver.username, line, options);
        return did();
    }
};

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
    return unnamed.replace(/^"(.*)"$/, '$1').slice(0, 160);
}

export function splitEffect(value: string): [string | undefined, string | undefined] {
    const parts = value.split(':');
    const movements = ['wave', 'wave2', 'shake', 'scroll', 'slide'];
    return [parts.find(part => part && !movements.includes(part)), parts.find(part => movements.includes(part))];
}

const emote: Tool = {
    name: 'emote',
    description: 'Make a gesture that everybody around you can see.',
    parameters: parameters({ emote: text('Which gesture.', Object.keys(EMOTES)) }, 'emote'),
    run(bot, input) {
        const button = EMOTES[input.text('emote')];
        if (!button) {
            return didNot(`there is no emote called ${input.text('emote')}`);
        }
        bot.hands.press(button);
        return did(`you did the ${input.text('emote')} emote`);
    }
};

export default [say, emote];
