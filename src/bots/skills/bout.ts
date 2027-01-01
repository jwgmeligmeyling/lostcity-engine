import type Bot from '#/bots/Bot.js';
import { PlayerOption } from '#/bots/body/Hands.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { isDown } from '#/bots/party/assist.js';
import { canSpecial, isWarCry, pressSpecial } from '#/bots/skills/gear.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

export type BoutResult =
    /** They are dead. */
    | 'won'
    /** We are. */
    | 'lost'
    /** We stopped because the caller wanted to. */
    | 'stopped'
    /** The game does not let us, because of the difference in level or because somebody else was first. */
    | 'refused'
    /** They got away, or nothing has happened for a while. */
    | 'gone';

export interface BoutOptions {
    /** Stop fighting when this becomes true. */
    unless?: () => unknown;
    /** Whether special attacks are allowed. */
    special?: boolean;
    /** Give up when nobody lands a blow for this many ticks. */
    patience?: number;
}

const REFUSAL = /already under attack|already fighting your opponent|level difference is too|deeper into the wilderness|aren't in the wilderness|can only attack your opponent|cannot attack players/i;

/** How healthy somebody looks, from the bar above their head. */
export const vigour = (player: Player): number => player.levels[PlayerStat.HITPOINTS] / player.baseLevels[PlayerStat.HITPOINTS];

/** Whether this is the moment for a special attack: a war cry at the start, anything else when it could finish them. */
const isMoment = (bot: Bot, foe: Player): boolean => canSpecial(bot) && bot.eyes.distanceTo(foe) <= 8 && (isWarCry(bot) ? vigour(foe) > 0.7 : vigour(foe) < 0.65);

/**
 * Fights another player for as long as the game allows it. Whether that is a good idea is up to the caller. Eating
 * happens by reflex, after which we simply attack again.
 */
export function* bout(bot: Bot, foe: Player, options: BoutOptions = {}): Flow<BoutResult> {
    const { hands, eyes, legs, player, senses } = bot;
    const patience = options.patience ?? 30;
    const since = World.currentTick;
    let lastBlow = since;

    while (true) {
        const now = World.currentTick;
        if (isDown(foe)) {
            return 'won';
        }
        if (isDown(player)) {
            return 'lost';
        }
        if (options.unless?.()) {
            return 'stopped';
        }
        if (!eyes.sees(foe) || now - lastBlow > patience) {
            return 'gone';
        }

        if (options.special !== false && isMoment(bot, foe)) {
            pressSpecial(bot);
        }
        if (legs.isBlocked) {
            yield* legs.goAround(foe);
            continue;
        }
        if (player.target !== foe && !player.delayed && !hands.usePlayer(foe, PlayerOption.ATTACK)) {
            yield* rest(1);
            continue;
        }

        const hitpoints = foe.levels[PlayerStat.HITPOINTS];
        yield* until(() => isDown(foe) || isDown(player) || player.target !== foe || legs.isBlocked || options.unless?.(), 4);
        if (senses.wasTold(REFUSAL, Math.min(2, World.currentTick - since))) {
            return 'refused';
        }
        if (foe.levels[PlayerStat.HITPOINTS] < hitpoints || senses.lastXp >= World.currentTick - 4 || senses.lastHurt >= World.currentTick - 4) {
            lastBlow = World.currentTick;
        }
    }
}
