import { Activity } from '#/bots/life/Activity.js';
import { TOWNS } from '#/bots/nav/places.js';
import { rest } from '#/bots/nervous/Flow.js';

/** Hanging around in town, looking at people. */
const hangOut: Activity = {
    name: 'hanging out',
    tags: ['social'],
    appeal: () => 0.15,
    describe: () => 'hanging around',
    *run(bot, session) {
        const town = TOWNS[bot.persona.home] ?? TOWNS.varrock;
        const hangouts = session.order.place ? [session.order.place] : town.hangouts;
        while (session.going) {
            const spot = bot.pick(hangouts);
            yield* bot.legs.goTo(spot, { radius: 4 });
            yield* rest(bot.between(30, 150));
        }
    }
};

export default [hangOut];
