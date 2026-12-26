import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { foods } from '#/bots/Lore.js';
import WorldNav, { isWilderness } from '#/bots/nav/WorldNav.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { closeBank, nearestBank, openBank, withdraw } from '#/bots/skills/bank.js';
import { attackers, health, isInCombat } from '#/bots/skills/fight.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** How close a straight line between two places gets to a third one. */
function clearance(from: Place, to: Place, danger: Place): number {
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const along = Math.max(0, Math.min(1, ((danger.x - from.x) * dx + (danger.z - from.z) * dz) / Math.max(1, dx * dx + dz * dz)));
    return distance({ x: from.x + along * dx, z: from.z + along * dz }, danger);
}

/** The closest place that is at least `radius` tiles away from a danger. */
export function refuge(bot: Bot, danger: Place, radius: number): Place | null {
    const { player, legs } = bot;
    const bank = nearestBank(bot);
    const options: { place: Place; detour: number }[] = [];
    for (let i = 0; i < 24; i++) {
        const angle = (i / 24) * 2 * Math.PI;
        const reach = radius + (i % 3) * 2;
        // a square around the danger, because that is how distances work here
        const stretch = reach / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
        const place = { x: danger.x + Math.round(Math.cos(angle) * stretch), z: danger.z + Math.round(Math.sin(angle) * stretch), level: danger.level };
        if (!WorldNav.canStand(place.x, place.z, place.level) || (isWilderness(place.x, place.z) && !isWilderness(danger.x, danger.z))) {
            continue;
        }
        let detour = distance(player, place);
        if (WorldNav.dangerAt(place.x, place.z, place.level) * 2 >= player.combatLevel) {
            // out of the frying pan, into the fire
            detour += 12;
        }
        if (bank && clearance(place, bank, danger) < radius * 0.7) {
            // everywhere we may want to go from there leads past it again
            detour += 8;
        }
        options.push({ place, detour });
    }
    options.sort((a, b) => a.detour - b.detour);
    return options.slice(0, 8).find(({ place }) => legs.distanceTo(place) <= radius * 2 + 12)?.place ?? null;
}

/** Runs until we are out of reach of whatever lives here. Returns false when there is nowhere to go. */
export function* runFrom(bot: Bot, danger: Place, radius: number): Flow<boolean> {
    const outside = () => bot.player.level !== danger.level || distance(bot.player, danger) >= radius;
    for (let attempt = 0; attempt < 3 && !outside(); attempt++) {
        const place = refuge(bot, danger, radius);
        if (!place) {
            return false;
        }
        yield* bot.legs.goTo(place, { timeout: radius * 3, unless: outside });
    }
    return outside();
}

/** Ways out of the wilderness, from west to east. */
const EXITS: Place[] = [
    { x: 2955, z: 3513, level: 0 },
    { x: 3016, z: 3514, level: 0 },
    { x: 3087, z: 3505, level: 0 },
    { x: 3138, z: 3512, level: 0 },
    { x: 3197, z: 3511, level: 0 },
    { x: 3244, z: 3511, level: 0 },
    // the dungeon of Edgeville
    { x: 3097, z: 9905, level: 0 }
];

/** Runs south, where nobody can touch us. */
export function* leaveWilderness(bot: Bot): Flow<boolean> {
    const { player, legs } = bot;
    const nearest = EXITS.map(place => ({ place, away: legs.distanceTo(place) })).reduce((best, next) => (next.away < best.away ? next : best));
    const outside = () => !isWilderness(player.x, player.z);
    return nearest.away < Infinity && ((yield* legs.goTo(nearest.place, { radius: 3, timeout: nearest.away * 3 + 20, unless: () => outside() && !attackers(bot).length })) || outside());
}

/** Eats until we feel better. */
function* munch(bot: Bot, enough: number): Flow<void> {
    const { pack, hands, player } = bot;
    for (let guard = 0; guard < 12 && health(bot) < enough && player.levels[PlayerStat.HITPOINTS] > 0; guard++) {
        const food = pack.items(type => foods.has(type.id)).sort((a, b) => foods.get(a.id)! - foods.get(b.id)!)[0];
        if (!food) {
            return;
        }
        yield* hands.free();
        hands.useItem(food.slot, 'eat');
        yield* rest(3);
    }
}

/** Catches our breath: eats what we have, and gets something from a bank around the corner when that is not enough. */
export function* patchUp(bot: Bot): Flow<void> {
    yield* until(() => !isInCombat(bot), 12);
    yield* munch(bot, 0.7);
    if (health(bot) >= 0.5) {
        return;
    }
    const meal = bot.pack.bank.items.find(item => item && foods.has(item.id));
    const bank = meal && !bot.pack.isFull ? nearestBank(bot) : null;
    if (!meal || !bank || bot.legs.distanceTo(bank) > 80) {
        return;
    }
    if (yield* openBank(bot, bank)) {
        yield* withdraw(bot, meal.id, Math.min(5, bot.pack.free));
        yield* closeBank(bot);
        yield* munch(bot, 0.9);
    }
}
