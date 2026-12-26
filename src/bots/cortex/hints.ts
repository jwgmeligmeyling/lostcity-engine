/** Words for things that people ask of each other, and that somebody could have agreed to without doing anything about it. */
export const COMPANY = /\b(?:help|com(?:e|ing)|follow|join|together|team|with (?:me|u|you)|lets|let'?s|hunt|show (?:me|u|you)|take (?:me|u|you)|bring me|duo|party|on my way|omw|lead the way)\b/i;
/** What we say when it is our own idea to do something with them. */
export const OFFER = /\b(?:follow me|come (?:with|along|on)|join me|lets|let'?s|il help|i'?ll help|i (?:can|could) (?:help|show|take)|with me|together|team up)\b/i;
export const LEADING = /\b(?:with (?:u|you)|follow (?:u|you)|show me|take me|bring me|follow me|come with me)\b/i;
export const SHARE = /\b(?:share|loot|split|part|half|drops?|owe)\b/i;
export const TRADE = /\b(?:trade|buy|sell\w*|offer|deal|swap)\b/i;
export const STAY = /\b(?:wait|stay|stop|hold on|stand|brb)\b/i;
export const LEAVE = /\b(?:bye|cya|leave|leaving|alone|gtg|go away|later)\b/i;
export const DESTINATION = /\b(?:to|at|in|near) ((?:the )?[a-z' ]{4,30})/i;

const FOOD = /\b(?:food|lobs?|lobbies|lobsters?|swordies|swordfish|sharks?|tuna|trout|salmon|fish)\b/i;
const MONEY = /\b(?:money|gold|coins?|cash)\b|(?:\b|\d)gp\b/i;
const GEAR = /\b(?:gear|armou?rs?|weapons?|swords?|scim\w*|longs?|shields?|helm\w*|legs|plate\w*|items?|stuff|something for)\b/i;
const WISH = /\b(?:spare|free|gimme|give (?:me|us)|(?:can|could|may) (?:i|u|you)|lend|need|want|wana|wanna|got|have|any|help)\b/i;
/** What makes it an offer, a bargain or a refusal instead. */
const BUSINESS = [
    /\b(?:sell\w*|buy\w*|trade (?:u|you)|price|how much|each|for (?:this|that|it|my|\d+)|got \d+ ?k?|\d+ ?(?:k|gp) (?:each|ea|for))\b/i,
    /(?<!\b(?:can|could|may) )\bi (?:got|have|give)\b(?! (?:no|nothing|nothin|only|just)\b)/i,
    /\b(?:i'?ll? give|(?:u|you) can have|(?:for|to) (?:u|you)|(?:dont|don't|do not) (?:need|want))\b/i,
    /^\W*(?:do )?(?:u |you )?(?:want|wana|wanna|need|like) (?:some|any|a|my)\b.*\?/i
];

/** What somebody can ask for. */
export type Wish = 'food' | 'money' | 'gear';

/** What somebody asks us for as a present, or null when they do not: "got any spare gear for a noob?" */
export function wishIn(line: string): Wish | null {
    if (!WISH.test(line) || BUSINESS.some(pattern => pattern.test(line))) {
        return null;
    }
    return GEAR.test(line) ? 'gear' : FOOD.test(line) ? 'food' : MONEY.test(line) ? 'money' : null;
}

/** Whether a line is about a bargain, so that whatever they asked for before is not what this is about. */
export const isBusiness = (line: string): boolean => (GEAR.test(line) || FOOD.test(line) || MONEY.test(line)) && BUSINESS.some(pattern => pattern.test(line));

const PLEA = /\b(?:noob|nub|newb\w*|new here|just started|poor|broke)\b/i;
const PROMISE = /\b(?:il|i'?ll|i will|i (?:can|could|got|have)|got|here|take|give|spare|lemme|let me)\b/i;

/** Whether they could use something, or we told them that we have something. What comes of that is worth a thought. */
export const isAboutGear = ({ mine, text }: { mine: boolean; text: string }): boolean => (mine ? PROMISE.test(text) && (GEAR.test(text) || FOOD.test(text) || MONEY.test(text)) : wishIn(text) !== null || PLEA.test(text));
