import Crowd from '#/bots/atlas/Crowd.js';
import { SPOTS } from '#/bots/atlas/spots.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import type Bot from '#/bots/Bot.js';
import { Flow, until } from '#/bots/nervous/Flow.js';
import World from '#/engine/World.js';

/** How far somebody wants to walk for some peace and quiet. */
const FAR_ENOUGH = 130;

/** Dungeons are left by the way up, so what counts is how far it is from there. */
const onMap = ({ x, z, level }: Place): Place => ({ x, z: z % 6400, level });

/**
 * Finds a good moment and a good place to log out: not in the middle of a fight, which the game does not allow, and
 * preferably not in front of people who would wonder why somebody dissolves into thin air. Gives up after a while:
 * players did log out in the middle of the street, just not all of them.
 */
export function* slipAway(bot: Bot): Flow<void> {
    const { player } = bot;
    const isWatched = () => Crowd.inSight(player);
    const isPestered = () => World.currentTick < player.preventLogoutUntil;

    // finish what we were doing and saying first
    yield* until(() => !isPestered() && !bot.cortex.inConversation && !bot.mouth.isBusy, 40);
    if (!isWatched() && !isPestered()) {
        return;
    }

    const here = onMap(player);
    const havens = SPOTS.filter(spot => spot.level === 0 && !['monster', 'pvp'].includes(spot.kind) && spot.wilderness === 0 && distance(here, onMap(spot)) <= FAR_ENOUGH && !Crowd.inSight(spot, 30)).sort(
        (a, b) => distance(here, onMap(a)) - distance(here, onMap(b))
    );
    const haven = havens.slice(0, 5).find(spot => bot.legs.canReach(spot));
    if (haven) {
        bot.trace('activity', `going to log out near ${haven.name}`);
        yield* bot.legs.goTo(haven, { radius: 5, timeout: 300, unless: () => !isWatched() && !isPestered() });
    }
}
