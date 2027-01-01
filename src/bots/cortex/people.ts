import type Bot from '#/bots/Bot.js';
import BotPlayer from '#/bots/BotPlayer.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';
import * as rsbuf from '#/network/rsbuf/index.js';
import { toDisplayName } from '#/util/JString.js';

/** Somebody of flesh and blood. Only to decide who goes first: bots are never told. */
export function isHuman(player: Player): boolean {
    return !(player instanceof BotPlayer) || player.bot.numb;
}

/** Finds the player somebody means: by full name, or by the part of it that people use. */
export function findPlayer(bot: Bot, name: string, anywhere: boolean = false): Player | null {
    const wanted = simplify(name);
    if (!wanted) {
        return null;
    }
    // those in sight go first, but somebody who is really called that goes before anybody else
    const candidates = [...bot.eyes.players(), ...(anywhere ? [...World.playerLoop.all()].filter(player => player !== bot.player) : [])];
    return candidates.find(player => simplify(player.displayName) === wanted) ?? (wanted.length >= 3 ? candidates.find(player => simplify(player.displayName).startsWith(wanted)) : undefined) ?? null;
}

/** The same for the name of somebody we know, who does not have to be online. */
export function findAcquaintance(bot: Bot, name: string): string | null {
    const player = findPlayer(bot, name, true);
    return player && simplify(player.displayName) === simplify(name) ? player.displayName : (bot.memory.recall(toDisplayName(name))?.name ?? player?.displayName ?? null);
}

function simplify(name: string): string {
    return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Whether somebody calls another player who is around by name. We may not see that player ourselves. */
export function addressesAnother(from: Player, text: string, me: Player): boolean {
    return !mentions(text, me.displayName) && [...rsbuf.visiblePlayers(from.slot)].some(slot => slot !== me.slot && slot !== from.slot && mentions(text, World.getPlayer(slot)?.displayName ?? '?'));
}

/**
 * Whether a line of text mentions a name, the way people do: without the number at the end, or only the first part of it,
 * as in "hey axe" for Axe Lord 44.
 */
export function mentions(text: string, name: string): boolean {
    const line = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
    const words = name.toLowerCase().split(/[^a-z0-9]+/);
    const spoken = words.map(word => word.replace(/\d+$/, '')).filter(Boolean);
    if ([words.join(' '), spoken.join(''), spoken.length > 1 ? spoken.join(' ') : ''].some(full => full.length >= 3 && !isCommon(full) && line.includes(` ${full} `))) {
        return true;
    }
    const nickname = spoken[0] ?? '';
    return nickname.length >= 3 && line.includes(` ${nickname} `) && (!isCommon(nickname) || GREETING.test(line.slice(0, line.indexOf(` ${nickname} `) + 1)));
}

/** All that can come before a word that is also something else, for it to be a name. */
const GREETING = /^ (hey|hi|hello|hiya|heya|yo|oi|sup|ty|thx|thanks|ok|gz|bye|cya|np) $/;

let gameWords: Set<string> | null = null;

/** Whether people use a word for something else than a name. */
function isCommon(word: string): boolean {
    gameWords ??= new Set([...ObjType.configs, ...NpcType.configs].flatMap(type => type?.name?.toLowerCase().split(/[^a-z0-9]+/) ?? []));
    return COMMON.has(word) || gameWords.has(word);
}

/** Words that people use all the time, besides the names of everything in the game. */
const COMMON = new Set(
    [
        'the just some where follow not ask lost one big full free hot red long air fire left tiny major random yes you',
        'lord sir king aunt uncle mrs ghost star jug pizza bank run trade selling buying anyone help nice cool',
        'afk brb lol pker addy mith scim edge fally draynor varrock lumby',
        // from names that are a sentence, like "Out of arrow" and "Got lobs"
        'ate need nap out oops wrong too bring got more gone back hold broke still who dont forgot sry look wildy str hill max tank lazy sleepy happy quiet almost half took'
    ].flatMap(words => words.split(' '))
);

/** Whether there are any humans in the world at all. */
export function anyHumanOnline(): boolean {
    for (const player of World.playerLoop.all()) {
        if (isHuman(player)) {
            return true;
        }
    }
    return false;
}
