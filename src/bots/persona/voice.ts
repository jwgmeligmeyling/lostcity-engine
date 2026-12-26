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

const SHORTHAND = [
    'u',
    'ur',
    'r',
    'y',
    'k',
    'plz',
    'pls',
    'thx',
    'ty',
    'np',
    'm8',
    'l8r',
    'gr8',
    'w8',
    'b4',
    '2day',
    '2nite',
    'ne1',
    'any1',
    'some1',
    'sum1',
    'cuz',
    'cos',
    'coz',
    'wat',
    'wut',
    'wot',
    'wats',
    'wanna',
    'gonna',
    'gimme',
    'rly',
    'srsly',
    'dunno',
    'nvm',
    'bout',
    'da',
    'dat',
    'dis',
    'dnt',
    'cya',
    'g2g',
    'brb',
    'tho',
    'prob',
    'def',
    'ofc',
    'alrite',
    'yea',
    'yh',
    'nah',
    'ya',
    'yep',
    'yup',
    'jk',
    'idk',
    'btw',
    'omg',
    'wth',
    'lvl',
    'exp',
    'gp',
    'mats',
    'fav',
    'pic',
    'soz',
    'ta'
];

const MISTAKES = [
    'varock',
    'falidor',
    'lumbrige',
    'edgvile',
    'armer',
    'sheild',
    'amulat',
    'neclace',
    'essance',
    'theif',
    'definatly',
    'wierd',
    'awsome',
    'alot',
    'becuase',
    'freind',
    'recieve',
    'thier',
    'beleive',
    'tommorow',
    'probly',
    'realy',
    'wich',
    'untill',
    'allready',
    'happend',
    'sumthing',
    'minning',
    'smitting',
    'lobstar',
    'sowrd',
    'skelaton',
    'wizzard',
    'dragen',
    'strenth',
    'attak',
    'wepon',
    'sellin',
    'expencive',
    'gaurd',
    'exept',
    'greatfull',
    'allways',
    'preist',
    'potatos',
    'peice'
];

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
    [
        2,
        [
            'You are a chatterbox and tell people more than they asked for.',
            'You talk in long lines, and rarely let one go unanswered.',
            'You ramble and jump from one thing to the next.',
            'You think out loud, so everybody knows what you are doing.',
            'You ask a lot of questions and wait for few answers.'
        ]
    ]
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
    'dramatic',
    'laid back',
    'blunt',
    'enthusiastic',
    'playful',
    'cocky',
    'warm',
    'nervous',
    'matter-of-fact',
    'mysterious',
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
    'You often start a line with "so" or "well".',
    'You end half of your lines with a question.',
    'You say the names of people when you talk to them, but shortened.',
    'You leave out little words like "the" and "a".',
    'You leave out "I" and start with the verb.',
    'You repeat the last word of somebody else when you are surprised.',
    'You write numbers as digits and amounts as 5k or 2m.',
    'You drop the g at the end of words like minin and fishin.',
    'You use the same word twice when you mean it, like very very.',
    'You say "or something" a lot.',
    'You like to put "actually" in places where it does not belong.',
    'You use "xx" when you like somebody.',
    'You write words the way they sound.',
    'You often correct yourself with a star and the right word.',
    'You trail off instead of finishing a thought.',
    'You start with a greeting, always, even in a hurry.',
    'You never greet anybody, you just start talking.',
    'You use old fashioned words for fun now and then.',
    'You shorten the names of places and things: varrock is vrock, scimitar is scimmy.',
    'You use words of your own for things, and expect people to understand.',
    'You type a lone "?" when you do not follow.',
    'You type "hmm" while you think.',
    'You say "ok" to nearly everything.',
    'You agree with "same" and "true" more than with yes.',
    'You exaggerate all numbers.',
    'You use British words like cheers, reckon and bloke.',
    'You like to answer with a joke first and the real answer after.',
    'You talk about yourself by your own name when you are joking.',
    'You never use smileys and find them childish.'
];

const list = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

function spelling(hand: Hand): string[] {
    const sentences: string[] = [];
    const short = chance(hand.shorthand);
    const sloppy = chance(hand.mistakes);

    if (short) {
        const examples = list(shuffle(SHORTHAND).slice(0, between(3, 5)));
        sentences.push(pick([`You cut words short: ${examples}.`, `You write things like ${examples}.`, `You are too lazy for whole words, so it is ${examples}.`, `Your lines are full of ${examples}.`]));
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
        const examples = list(shuffle(MISTAKES).slice(0, between(2, 3)));
        sentences.push(
            pick([
                `You can not spell and do not care: ${examples}.`,
                `You make spelling mistakes like ${examples}, and never fix them.`,
                `You always get the same words wrong, such as ${examples}.`,
                'You type so fast that letters end up in the wrong order, and you do not go back.',
                'You hit the wrong keys all the time and only sometimes correct it.',
                'You forget letters, and spaces too.'
            ])
        );
    } else if (!short) {
        sentences.push(pick(['Your spelling is good.', 'You make a typo now and then, like everybody.', 'You care about spelling, but you do not correct others.', 'You spell well for somebody who types this fast.']));
    }
    return sentences;
}

function punctuation(hand: Hand): string {
    if (chance(hand.shouts)) {
        return pick(['You use far too many exclamation marks!!!', 'Everything you say ends with an exclamation mark!', 'You put ?? behind every question and !! behind everything else.', 'When you are excited you hammer on the exclamation mark.']);
    }
    return pick([
        'You use no punctuation at all.',
        'You never type a full stop, and seldom a question mark.',
        'You only use question marks, never full stops.',
        'You use commas and question marks, but no full stop at the end.',
        'You put dots between everything... like this...',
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
            `You put ${laugh[0]} behind things that are not funny at all.`,
            'You hardly ever laugh in chat, so it means something when you do.',
            `You say ${laugh[0]} a lot.`
        ]);
    }
    const smileys = list(shuffle(SMILEYS).slice(0, between(1, 2)));
    return pick([
        `You use ${smileys} a lot, and ${laugh[0]} when something is funny.`,
        `Your smiley is ${smileys}, and you laugh with ${list(laugh)}.`,
        `You end friendly lines with ${smileys}.`,
        `You soften things with ${smileys} or with ${laugh[0]}.`
    ]);
}

/** How somebody talks, for the language model to imitate. */
export function describeVoice(archetype: Archetype, chatty: number, friendly: number): string {
    const hand = HANDS[drawKey(ODDS[archetype])];
    const talkative = chatty + bell(-0.2, 0.2);
    const sentences = [pick(LENGTHS.find(([limit]) => talkative < limit)![1]), ...spelling(hand), punctuation(hand), feeling(hand)];

    const extras: string[] = [];
    if (chance(hand.stretches)) {
        extras.push(pick(['You stretch words when you mean them: nooo, pleaaase, sooo.', 'You add letters to words when you are happy, like yesss and woooot.', 'You write heyyy with at least three letters y.']));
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
