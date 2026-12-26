/*
 * The rules forbid it, but when somebody asks a small model whether it is a bot, it often says no. People have a right
 * to know who they are talking to, so every line gets a second look before it is said.
 *
 * This only has to recognise what players say about themselves. A line about other people, guards that happen to be human
 * or somebody who is looking for a person to trade with is none of our business.
 */

const anyOf = (words: string) => `(?:${words.split(', ').join('|')})`;

const ME = '\\b(?:im|i am|am)';
const US = '\\b(?:im|i am|am|its|it is|were|we are|we r)';
/** Words that make a claim stronger or weaker, but not less of a claim. */
const SURELY = `(?:${anyOf('just, really, actually, totally, def, defo, deffo, defs, definitely, obviously, obv, ofc, clearly, honestly, literally, seriously, fully, completely, very, still, also, only, all, both, sure, pretty, kinda, so, too, as, like, legit, 100%?')} )*`;
const SOME = '(?:(?:a|an|the|one|another|some) )?';
const REAL = '(?:real|actual|living|breathing|live|genuine|legit|normal|regular|human)';
const GUY = anyOf('guy, girl, boy, kid, dude, man, woman, lad, chick, teen, student');
/** Whether the claim stops there: "im real" and "im real lol", but not "im real tired". */
const PERIOD = `(?=$| ${anyOf('lol, lmao, haha, like, here, ofc, m8, mate, dude, bro, man, xd, too, just, i swear, and, not, tho, though, btw, duh')}\\b)`;
const BOT = `(?:(?:a|an|one|any|some|some kind of|really|actually|even|using|use|running|run|the) )*${anyOf('bot, bots, botting, robot, robots, ai, npc, computer, program, script, scripts, scripting, machine')}\\b`;

/** Saying that we are a human being, or something that only a human being can be. */
const CLAIMS = [
    `${US} ${SURELY}(?:(?:a|an|the|one|another) (?:(?!of |for |to |with |at |in |on |than |from )\\w+ ){0,2})?humans?\\b(?! ?\\?)`,
    `${US} ${SURELY}(?:${SOME}(?:${REAL} )+(?:person|people|player|life|${GUY})|(?:a )?person)\\b(?! ?\\?)`,
    `\\bas a (?:${REAL} )*(?:human|${REAL} person)\\b`,
    `${ME} ${SURELY}(?:made )?(?:of )?flesh and blood\\b`,
    `${ME} ${SURELY}(?:for )?real${PERIOD}`,
    `${ME} ${SURELY}${SOME}(?:\\w+ )?${GUY} from\\b`,
    `${ME} ${SURELY}\\d\\d ?(?:(?:yrs?|years?|yo|y/o)\\b|(?:and )?from\\b)`,
    `^(?:${anyOf('ye, yea, yeah, yes, yep, yup, ya, no, na, nah, nope, lol, haha, omg, ofc, duh, well, m8, mate, dude')} )*${SURELY}${SOME}(?:(?:${REAL} )*humans?(?: beings?)?|a person(?=$)|(?:${REAL} )+(?:person|people|player|${GUY}))${PERIOD}`
].map(pattern => new RegExp(pattern));

/** Saying that we are not a computer player. "Ur not a bot" is about somebody else, and "no bot could do this" about nobody. */
const DENIALS = [
    `\\b(?:im|i am|am|i|were|we are) ${SURELY}(?:not|no|never|aint|dont) (?:fake\\b|${BOT})`,
    `^(?:(?!\\b${anyOf('u, ur, you, your, youre, he, hes, she, shes, they, theyre, that, thats, this, its, it')}\\b).)*\\b(?:not|no|never|aint|isnt) ${BOT}(?! ${anyOf('could, can, cant, would, will, is, are, r, does, needed')}\\b)`
].map(pattern => new RegExp(pattern));

/** "Am i a bot? lol no" */
const SHRUG = new RegExp(`^(?:(?!\\b${anyOf('u, ur, you, he, hes, she, shes, they, who, whos')}\\b).)*\\b${anyOf('bot, robot, ai, npc, computer, script')} ?\\?\\W*(?:${anyOf('me, lol, haha, omg, well')}\\W+)*${anyOf('no, na, nah, nope, never')}\\b`);

/** What comes after this is what somebody else thinks, or not the case. */
const HEARSAY = /\b(?:never said|never say|never claimed|who said|who says|(?:u|you) (?:think|thought)|if|wish|pretend) (?:that )?(?:im|i am|i was|we are|were)\b.*/;

/** Whether a line says that we are a human being, or not a computer player. */
export function pretendsToBeHuman(line: string): boolean {
    const plain = line.toLowerCase().replace(/['’`]/g, '').replace(/\s+/g, ' ');
    const clauses = (plain.match(/[^,.!?;:()]+\??/g) ?? []).map(clause => clause.trim().replace(HEARSAY, ''));
    return SHRUG.test(plain) || clauses.some(clause => [...CLAIMS, ...DENIALS].some(pattern => pattern.test(clause)));
}
