import type Bot from '#/bots/Bot.js';
import Crowd from '#/bots/atlas/Crowd.js';
import { Spot } from '#/bots/atlas/spots.js';
import Environment from '#/util/Environment.js';

export interface SpotOptions {
    /** How many bots fit before it gets silly. Defaults to a guess from what there is to do. */
    capacity?: (spot: Spot) => number;
    /** Extra preference, 1 is neutral, 0 rules a spot out. */
    weight?: (spot: Spot) => number;
}

/** Room for this many bots, judging by the number of trees, rocks or monsters. */
export function capacityOf(spot: Spot): number {
    const things = Object.values(spot.counts).reduce((total, count) => total + count, 0);
    return Math.max(3, Math.min(14, Math.ceil(things * (spot.kind === 'monster' ? 0.7 : 1))));
}

/**
 * Picks somewhere to go: near where we are, known by everybody, close to other people, but not packed. Remembers the
 * choice, so that others know we are there; the claim is dropped when the bot picks another spot or logs out.
 */
export function chooseSpot(bot: Bot, spots: readonly Spot[], options: SpotOptions = {}): Spot | null {
    const { player, persona } = bot;
    const candidates: { spot: Spot; weight: number }[] = [];
    for (const spot of spots) {
        if (spot.members && !Environment.node.members) {
            continue;
        }
        const preference = options.weight?.(spot) ?? 1;
        const crowded = Crowd.at(spot.id) / (options.capacity?.(spot) ?? capacityOf(spot));
        if (preference <= 0 || crowded >= 1) {
            continue;
        }
        const away = Math.max(Math.abs(spot.x - player.x), Math.abs((spot.z % 6400) - (player.z % 6400)));
        const nearby = 1 / (1 + away / 150);
        candidates.push({ spot, weight: preference * nearby * (spot.famous ? 1 : 0.35) * Crowd.pull(spot) * (1 - crowded * 0.6) * (0.5 + bot.random()) * (spot.id.includes(persona.home) ? 1.5 : 1) * (bot.events.shuns(spot) ? 0.01 : 1) });
    }

    candidates.sort((a, b) => b.weight - a.weight);
    for (const { spot } of candidates.slice(0, 6)) {
        // working out the route is the expensive part, so that comes last
        if (bot.legs.canReach(spot)) {
            Crowd.join(spot.id, player.username);
            return spot;
        }
    }
    return null;
}
