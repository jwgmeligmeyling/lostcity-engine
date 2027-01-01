import type Bot from '#/bots/Bot.js';
import { Danger, dangerOf, isHurt, isInDanger } from '#/bots/lore/danger.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { wildernessLevel } from '#/bots/party/assist.js';
import NpcType from '#/cache/config/NpcType.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat, PlayerStatEnabled, PlayerStatNameMap } from '#/engine/entity/PlayerStat.js';

/*
 * A language model writes what sounds good, and in most stories goblins are scary and heroes are level 99. Here everybody
 * can see how strong somebody is, so what a player says about that has to be true.
 */

const VERB = '(?:kill|eat|murder|slaughter|destroy|own|crush|smash)';
const VICTIM = '(?:us|me|you|u|ur|everyone|every1|both of us|all of us|we)';
/** Fear of something that is here right now. */
const ALARM = new RegExp(
    [
        `\\b(?:gonna|going to|gona|will|ll|bout to|about to|might|could|can|want to|wants to|wana|wanna|trying to|tryna) ${VERB} ${VICTIM}\\b`,
        `\\b(?:killing|eating|slaughtering|owning) ${VICTIM}\\b`,
        '\\b(?:we|i|ill|im|were|you|u|ur) (?:r |are |am |all )*(?:gonna|going to|will|gona|bout to|about to) die\\b',
        '\\b(?:we|were|i|im|ur|u) (?:r |are |am )?(?:all )?(?:doomed|dying|in danger|not safe|under attack|surrounded)\\b',
        '\\bwe (?:r |are )?(?:all )?dead\\b',
        '\\b(?:way )?too strong for (?:us|me|you|u)\\b|\\bwont survive\\b|\\bcoming for (?:us|me|you|u)\\b',
        '\\brun for (?:ur|your|our) li(?:fe|ves)\\b|\\b(?:save|protect) (?:me|us|urself|yourself)\\b',
        '\\b(?:watch out|look out|beware|careful)\\b|\\bthey ?re (?:coming|everywhere)\\b',
        '\\b(?:is|are|r|its|theyre|thats|too|so|very|rly|really) (?:dangerous|deadly|scary)\\b',
        '\\b(?:scared|terrified)\\b|\\b(?:barely|nearly|almost) (?:made|survived|died)\\b'
    ].join('|')
);
/** What takes the fear out of it again, right in front of it. */
const RELIEF = /\b(?:not|never|aint|isnt|arent|wont|cant|cannot|dont|doesnt|nothing|nobody|no ?one|no way|hardly|if|when|unless|as if)\b[^,.!?;]*$/;
/** "im gonna kill u" is about the wilderness, not about a monster. */
const OURSELVES = /\b(?:i|im|ill|il|ima|we|well)(?: (?:r|are|am|just|rly))*\s*$/;
/** More of an opinion than an alarm, so it can be about any place in the world. */
const OPINION = /dangerous|deadly|scary|scared|terrified|too strong|watch out|look out|beware|careful/;
const ELSEWHERE = /\b(?:if|when|there)\b/;
const STORY = /\b(?:was|were|got|last|once|yesterday|earlier|used to)\b/;
const ASKED = /^\W*(?:(?:so|hey|but|yo|lol|omg|and|wait|hmm|ok) )*(?:are|r|is|will|would|do|does|did|can|could|what|wat|how|why|who|think|u|you|ur|arent|isnt|wont|am|were|was)\b/;
/** Where it is other players who are to be feared. */
const PLAYERS = /\b(?:wildy|wilderness|pk\w*|players?|scam\w*|lur(?:e|er|ers|ing))\b/;
/** Meant for whoever listens. */
const ADVICE = /\b(?:u|ur|you|your|urself|yourself|careful|watch out|look out|beware)\b/;

const plain = (line: string) => line.toLowerCase().replace(/[’`]/g, "'").replace(/'/g, '').replace(/\s+/g, ' ');

/** The part of a line around a certain position, with the sign that it ends with. */
function clauseAt(line: string, at: number): string {
    const start = Math.max(...[...',.!?;'].map(sign => line.lastIndexOf(sign, at - 1))) + 1;
    return line
        .slice(start)
        .match(/^[^,.!?;]*[,.!?;]*/)![0]
        .trim();
}

/** Monsters with one of these names, the ones around us if there are any. Some names go from level 20 to 160, and people mean the usual one. */
function meant(bot: Bot, names: readonly string[]): NpcType[] {
    const types = names.map(name => NpcType.getByName(name)).filter(type => type !== null);
    const near = new Set(bot.eyes.npcs(npc => types.some(({ id }) => id === npc.type)).map(({ type }) => type));
    const fighters = types.filter(({ vislevel }) => vislevel > 0).sort((a, b) => a.vislevel - b.vislevel);
    return near.size > 0 ? types.filter(({ id }) => near.has(id)) : fighters.slice(fighters.length >> 1, (fighters.length >> 1) + 1);
}

/** Why there is nothing to be afraid of, when a line says that there is. The question that it is an answer to says what it is about when the line does not. */
function needlessFear(bot: Bot, line: string, question: string, listener: Player | null): string | null {
    const cry = line.match(ALARM);
    if (!cry || PLAYERS.test(line) || wildernessLevel(bot.player) > 0 || isHurt(bot)) {
        return null;
    }
    const before = line.slice(0, cry.index);
    const clause = clauseAt(line, cry.index!);
    if (RELIEF.test(before) || (new RegExp(VERB).test(cry[0]) && OURSELVES.test(before)) || (/\?$/.test(clause) && ASKED.test(clause))) {
        return null;
    }
    // "man, that was close"
    const monsterIn = (text: string) => Lexicon.findMonster(text.replace(/^(?:\w+ )?man\b|(?<!\b(?:a|the|that|this|old|some) )\bman\b/g, ''), true);
    const named = monsterIn(line);
    const monster = named ?? monsterIn(question);
    // what is nothing to us can be a lot for somebody who just started
    const isAboutThem = ADVICE.test(clause) || (!named && !/\b(?:us|we|me|were)\b/.test(clause));
    const players = listener && isAboutThem ? [bot.player, listener] : [bot.player];
    const isWorse = (types: readonly NpcType[], than: number) => types.some(type => players.some(player => dangerOf(type, player) >= than));
    if (monster) {
        return isWorse(meant(bot, monster.value), Danger.SOME) ? null : `${monster.words} are no danger to a level ${bot.player.combatLevel} like you`;
    }
    if (OPINION.test(cry[0]) || ELSEWHERE.test(line) || STORY.test(line) || PLAYERS.test(question) || isInDanger(bot)) {
        return null;
    }
    const around = bot.eyes.npcs(npc => bot.eyes.distanceTo(npc) <= 10).map(({ type }) => NpcType.get(type));
    return isWorse(around, Danger.SOME) ? null : 'there is nothing around here that is a danger to you';
}

const SKILL =
    '(?:cb|combat|total|attack|att|atk|strength|str|defence|defense|def|hitpoints|hp|ranged|range|magic|mage|prayer|pray|cooking|cook|woodcutting|wc|fletching|fletch|fishing|fish|firemaking|fm|crafting|craft|smithing|smith|mining|mine|herblore|herb|agility|agil|thieving|thief|runecrafting|rc)';
/** Those that can not be taken for something that somebody carries: "i got 12 fish". */
const LEVEL = '(?:cb|combat|total|attack|att|atk|strength|str|defence|defense|def|hitpoints|hp|ranged|magic|prayer|pray|cooking|woodcutting|wc|fletching|fishing|firemaking|fm|crafting|smithing|mining|herblore|agility|agil|thieving|runecrafting|rc)';
const GOODS = '(?! (?:pots?|potions?|logs?|longs?|shorts?|bows?|runes?|seeds?|capes?|robes?|gear|kits?|xp|exp|on me|left|for|in))';
/** "im lvl 80", "i have 70 str", "my wc is 60". */
const BOASTS = [
    new RegExp('\\b(?:im|i am) (?:a |only |just |like )*(?:(?:lvl|level|lv|cb|combat)(?: lvl| level)? )(\\d{1,3})\\b'),
    new RegExp(`(?:\\b(?:i have|i got|ive got|i just got|im|i am)|^\\W*(?:(?:lol|omg|yay|woot|yes|hehe|haha) )*(?:just )?got) (?:a |only |just |like )*(\\d{1,3}) (${LEVEL})\\b${GOODS}`),
    new RegExp(`\\bmy (${SKILL})(?: lvl| level)? (?:is |= ?)?(?:only |just |like )*(\\d{1,3})\\b`)
];
/** "cant wait til im lvl 60". */
const NOT_YET = /\b(?:when|once|til+|until|if|wish|before|after|soon|almost|want|need|goal)\b/;

/** Why a line about our own levels is not true. */
function idleBoast(bot: Bot, line: string): string | null {
    const { player } = bot;
    const total = player.baseLevels.reduce((sum, level, stat) => sum + (PlayerStatEnabled[stat] ? level : 0), 0);
    const known = new Set([player.combatLevel, total, player.levels[PlayerStat.HITPOINTS], ...player.baseLevels]);
    for (const pattern of BOASTS) {
        const match = line.match(pattern);
        if (!match || NOT_YET.test(clauseAt(line, match.index!))) {
            continue;
        }
        const number = Number(/^\d/.test(match[1]) ? match[1] : match[2]);
        const skill = [match[1], match[2]].find(part => part && !/^\d/.test(part));
        const stat = skill && !/^(?:cb|combat|total)$/.test(skill) ? Lexicon.findSkill(skill) : null;
        if (stat !== null) {
            if (player.baseLevels[stat] !== number && player.levels[stat] !== number) {
                return `your ${PlayerStatNameMap.get(stat)?.toLowerCase()} is ${player.baseLevels[stat]}`;
            }
        } else if (!known.has(number)) {
            return `your combat level is ${player.combatLevel}`;
        }
    }
    return null;
}

/** Why a line makes no sense coming from us, as an answer to a question if there was one. Written to the bot, or null when it does. */
export function nonsenseIn(bot: Bot, text: string, listener: Player | null = null, question: string = ''): string | null {
    const line = plain(text);
    return needlessFear(bot, line, plain(question), listener) ?? idleBoast(bot, line);
}
