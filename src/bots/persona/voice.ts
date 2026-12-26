import { bell, between, chance, drawKey, pick, shuffle } from '#/bots/persona/dice.js';
import { Archetype } from '#/bots/persona/Persona.js';

/*
 * How somebody types. The chatbox does not know capitals or fancy characters, so what sets people apart is spelling,
 * length, punctuation, smileys and tone. These are descriptions, never lines to repeat.
 */

/** How well people type depends on how long they have been at it. The numbers are chances. */
interface Hand {
    shorthand: number;
    mistakes: number;
    stretches: number;
    smileys: number;
    splits: number;
    shouts: number;
}

const HANDS: Record<'eager' | 'quick' | 'brisk' | 'careful', Hand> = {
    eager: { shorthand: 0.85, mistakes: 0.85, stretches: 0.5, smileys: 0.5, splits: 0.35, shouts: 0.5 },
    quick: { shorthand: 0.75, mistakes: 0.45, stretches: 0.3, smileys: 0.45, splits: 0.35, shouts: 0.25 },
    brisk: { shorthand: 0.6, mistakes: 0.25, stretches: 0.1, smileys: 0.2, splits: 0.1, shouts: 0.1 },
    careful: { shorthand: 0.2, mistakes: 0.08, stretches: 0.05, smileys: 0.35, splits: 0.2, shouts: 0.05 }
};

const ODDS: Record<Archetype, Partial<Record<keyof typeof HANDS, number>>> = {
    newbie: { eager: 75, quick: 20, careful: 5 },
    casual: { eager: 25, quick: 55, brisk: 10, careful: 10 },
    skiller: { eager: 8, quick: 45, brisk: 17, careful: 30 },
    fighter: { eager: 12, quick: 63, brisk: 15, careful: 10 },
    ranger: { eager: 10, quick: 55, brisk: 15, careful: 20 },
    mage: { eager: 10, quick: 45, brisk: 15, careful: 30 },
    merchant: { eager: 5, quick: 20, brisk: 65, careful: 10 },
    pker: { eager: 10, quick: 75, brisk: 12, careful: 3 },
    quester: { eager: 5, quick: 30, brisk: 10, careful: 55 },
    veteran: { quick: 20, brisk: 15, careful: 65 },
    legend: { quick: 30, brisk: 20, careful: 50 }
};

/** How people write what. Only words that can take the place of another one: a model that is told to say "alrite" says it in every line. */
const SHORTHAND: Record<string, string> = {
    u: 'you',
    ur: 'your',
    r: 'are',
    y: 'why',
    plz: 'please',
    pls: 'please',
    thx: 'thanks',
    ty: 'thank you',
    l8r: 'later',
    gr8: 'great',
    w8: 'wait',
    b4: 'before',
    '2day': 'today',
    '2nite': 'tonight',
    ne1: 'anyone',
    any1: 'anyone',
    some1: 'someone',
    sum1: 'someone',
    cuz: 'because',
    cos: 'because',
    coz: 'because',
    wat: 'what',
    wut: 'what',
    wot: 'what',
    wats: 'what is',
    wanna: 'want to',
    gonna: 'going to',
    rly: 'really',
    da: 'the',
    dat: 'that',
    dis: 'this',
    dnt: 'do not',
    tho: 'though',
    lvl: 'level'
};

const SMILEYS = [':)', ':D', ':P', '=)', '=D', '=P', ';)', ':(', 'xD', ':o', ':S', '(:', ':))', '8)', ':]'];

const LAUGHS = ['lol', 'haha', 'hehe', 'heh', 'lmao', 'rofl', 'lolol', 'hahaha', 'hah', 'ha', 'ahaha', 'lawl', 'hihi'];

const ADDRESSES = ['mate', 'm8', 'dude', 'man', 'bro', 'buddy', 'pal', 'friend', 'guys', 'lads', 'all', 'boss', 'sir', 'mister', 'bud', 'chief'];

const LENGTHS: [limit: number, text: string[]][] = [
    [
        0.25,
        ['You rarely say more than three words at a time.', 'You are short with words. One or two will usually do.', 'You type as little as possible.', 'You answer with a single word when you can.', 'You mostly react to others and leave it at that.']
    ],
    [
        0.5,
        [
            'You keep it short, four or five words is a lot for you.',
            'You use few words, and most of them are to the point.',
            'You say what you have to say in half a sentence.',
            'You do not waste words.',
            'You type in fragments and leave the rest to others.'
        ]
    ],
    [
        0.75,
        [
            'Your lines are short but you have plenty of them.',
            'You chat easily, a handful of words at a time.',
            'You like a conversation going back and forth in quick little lines.',
            'You talk in normal, loose sentences.',
            'You always add something to what others say.'
        ]
    ],
    [2, ['You are a chatterbox and tell people more than they asked for.', 'You talk in long lines, and rarely let one go unanswered.', 'You like to know everything about others.']]
];

const TONES = [
    'cheerful',
    'sarcastic',
    'dry',
    'grumpy',
    'bossy',
    'polite',
    'boastful',
    'curious',
    'laid back',
    'blunt',
    'enthusiastic',
    'playful',
    'cocky',
    'warm',
    'nervous',
    'matter-of-fact',
    'impatient',
    'silly',
    'gentle',
    'suspicious',
    'proud',
    'modest',
    'sleepy',
    'teasing'
];

const HABITS = [
    'You say the names of people when you talk to them, but shortened.',
    'You leave out little words like "the" and "a".',
    'You leave out "I" and start with the verb.',
    'You write numbers as digits and amounts as 5k or 2m.',
    'You drop the g at the end of words like minin and fishin.',
    'You never greet anybody, you just start talking.',
    'You shorten the names of places and things: varrock is vrock, scimitar is scimmy.',
    'You type a lone "?" when you do not follow.',
    'You use British words like cheers, reckon and bloke.',
    'You never use smileys and find them childish.'
];

const list = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** "You write u for you and wat for what." */
function shortened(words: readonly string[]): string {
    const known = words.filter(word => word in SHORTHAND && !words.some(other => other < word && SHORTHAND[other] === SHORTHAND[word]));
    return `You write ${list((known.length > 0 ? known : ['u', 'r']).map(word => `${word} for ${SHORTHAND[word]}`))}.`;
}

function spelling(hand: Hand): string[] {
    const sentences: string[] = [];
    const short = chance(hand.shorthand);
    const sloppy = chance(hand.mistakes);

    if (short) {
        sentences.push(shortened(shuffle(Object.keys(SHORTHAND)).slice(0, between(3, 5))));
    } else {
        sentences.push(
            pick([
                'You write words out in full.',
                'You hardly ever abbreviate anything, except lol.',
                'You type proper words, even when you are in a hurry.',
                'You find shortened words ugly and do not use them.',
                'You only shorten the words that everybody shortens.'
            ])
        );
    }
    if (sloppy) {
        sentences.push(pick(['You make spelling mistakes and do not care.', 'You can not spell, and never fix it.', 'You make a typo now and then.']));
    } else if (!short) {
        sentences.push(pick(['Your spelling is good.', 'You make a typo now and then, like everybody.', 'You care about spelling, but you do not correct others.', 'You spell well for somebody who types this fast.']));
    }
    return sentences;
}

function punctuation(hand: Hand): string {
    if (chance(hand.shouts)) {
        return pick(['You like exclamation marks!', 'You put ?? behind every question and !! behind everything else.', 'When you are excited you hammer on the exclamation mark.']);
    }
    return pick([
        'You use no punctuation at all.',
        'You never type a full stop, and seldom a question mark.',
        'You only use question marks, never full stops.',
        'You use commas and question marks, but no full stop at the end.',
        'You use double question marks when you want an answer.',
        'You leave out every apostrophe.',
        'You use punctuation, but only in longer lines.'
    ]);
}

function feeling(hand: Hand): string {
    const laugh = shuffle(LAUGHS).slice(0, chance(0.35) ? 2 : 1);
    if (!chance(hand.smileys)) {
        return pick([
            `You laugh with ${list(laugh)} and do not use smileys.`,
            `A joke gets nothing more than ${laugh[0]} from you.`,
            'You hardly ever laugh in chat, so it means something when you do.',
            `You say ${laugh[0]} when something is funny.`
        ]);
    }
    const smileys = list(shuffle(SMILEYS).slice(0, between(1, 2)));
    return pick([
        `You use ${smileys} now and then, and ${laugh[0]} when something is funny.`,
        `Your smiley is ${smileys}, and you laugh with ${list(laugh)}.`,
        `You end friendly lines with ${smileys}.`,
        `You soften things with ${smileys} or with ${laugh[0]}.`
    ]);
}

/** What makes a small model say things that are not true, things that make no sense, or the same thing in every line. */
const QUIRKS = new RegExp(
    `You (?:${[
        'exaggerate all numbers',
        'say "ok" to nearly everything',
        'start with a greeting, always',
        'use words of your own',
        'talk about yourself by your own name',
        'often correct yourself with a star',
        'repeat the last word',
        'say "or something"',
        'like to put "actually"',
        'often start a line with "so"',
        'use "xx"',
        'like to answer with a joke first',
        'end half of your lines with a question',
        'think out loud, so everybody',
        'ramble and jump',
        'put dots between everything',
        'use the same word twice',
        'write words the way they sound',
        'trail off instead',
        'use old fashioned words',
        'type "hmm"',
        'put \\S+ behind things that are not funny',
        'type so fast that letters',
        'hit the wrong keys',
        'forget letters',
        'write heyyy',
        'agree with "same"',
        'use far too many exclamation marks',
        'ask a lot of questions'
    ].join('|')})[^.!]*(?:\\.\\.\\.[^.!]*)*[.!]+ ?`,
    'g'
);

/** Takes the edges off how somebody talks, for those who were here before we knew what a small model makes of it. */
export function soften(voice: string): string {
    return voice
        .replace(QUIRKS, '')
        .replace(/(?:You cut words short:|You write things like|You are too lazy for whole words, so it is|Your lines are full of) ([^.]+)\./g, (_, words: string) => shortened(words.split(/, | and /)))
        .replace(/(?:You can not spell and do not care:|You make spelling mistakes like|You always get the same words wrong, such as) [^.]+\./g, 'You make spelling mistakes.')
        .replace(/Everything you say ends with an exclamation mark! ?/g, '')
        .replace(/\b(You (?:use|say) \S+(?: and \S+)?) a lot\b/g, '$1 now and then')
        .replace(/like yesss and woooot/g, 'like yesss')
        .replace(/\bdramatic\b/g, 'lively')
        .replace(/\bmysterious\b/g, 'calm')
        .trim();
}

/** How somebody talks, for the language model to imitate. */
export function describeVoice(archetype: Archetype, chatty: number, friendly: number): string {
    const hand = HANDS[drawKey(ODDS[archetype])];
    const talkative = chatty + bell(-0.2, 0.2);
    const sentences = [pick(LENGTHS.find(([limit]) => talkative < limit)![1]), ...spelling(hand), punctuation(hand), feeling(hand)];

    const extras: string[] = [];
    if (chance(hand.stretches)) {
        extras.push(pick(['You stretch a word when you mean it, like nooo or pleaaase.', 'You add letters to words when you are very happy, like yesss.']));
    }
    if (chance(hand.splits)) {
        extras.push(pick(['You break one thought into two or three lines.', 'You press enter halfway through a sentence and finish it in the next line.', 'You often send a second line because you forgot something.']));
    }
    if (chance(0.4)) {
        const address = pick(ADDRESSES);
        extras.push(pick([`You call people ${address}.`, `Everybody is "${address}" to you.`, `You say ${address} to strangers, and names to friends.`]));
    }
    extras.push(...shuffle(HABITS).slice(0, between(1, 2)));
    sentences.push(...shuffle(extras).slice(0, between(1, 3)));

    const tones = shuffle(friendly > 0.65 ? TONES.filter(tone => !['grumpy', 'blunt', 'bossy', 'suspicious', 'cocky'].includes(tone)) : TONES);
    sentences.push(
        chance(0.6) ? `Your tone is ${tones[0]}.` : pick([`You sound ${tones[0]}, and a little ${tones[1]}.`, `You come across as ${tones[0]}, even when you do not mean to.`, `You are ${tones[0]} at first and ${tones[1]} once you get going.`])
    );

    // somebody without smileys does not use them, whatever else we said
    const strict = sentences.some(sentence => sentence.includes('find them childish'));
    return (strict ? sentences.filter(sentence => !SMILEYS.some(smiley => sentence.includes(smiley))) : sentences).join(' ');
}
