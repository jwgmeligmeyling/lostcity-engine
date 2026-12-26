import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { distance } from '#/bots/body/Eyes.js';
import { locDebugName } from '#/bots/ids.js';
import { Link } from '#/bots/nav/links.js';
import LocType from '#/cache/config/LocType.js';
import World from '#/engine/World.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';

/** Climbs the ladder, takes the boat, pays the toll. Returns whether we got to the other side. */
export function* useLink(bot: Bot, link: Link): Flow<boolean> {
    const { player, hands, eyes } = bot;
    // a door only moves us one tile, so there the exact tile matters
    const slack = Math.max(Math.abs(link.from.x - link.to.x), Math.abs(link.from.z - link.to.z)) <= 2 && link.from.level === link.to.level ? 0 : 3;
    const arrived = () => player.level === link.to.level && distance(player, link.to) <= slack && !player.delayed;

    for (let attempt = 0; attempt < 5; attempt++) {
        if (arrived()) {
            return true;
        }

        if (link.door && !World.getLoc(link.from.x, link.from.z, link.from.level, LocType.getId(link.loc![0]))) {
            // it is open already
            hands.walk(link.to.x, link.to.z);
            if ((yield* until(arrived, 4)) === 'disturbed') {
                return false;
            }
            continue;
        }

        if (link.first) {
            yield* link.first(bot);
        }

        let clicked = false;
        if (link.loc) {
            const loc = eyes.locs(candidate => link.loc!.includes(locDebugName(candidate.type)) && candidate.x === link.from.x && candidate.z === link.from.z, 6)[0];
            const item = typeof link.item === 'function' ? link.item(bot) : link.item;
            clicked = loc !== undefined && (item ? hands.useItemOnLoc(bot.pack.slot(item), loc) : hands.useLoc(loc, link.option));
        } else if (link.npc) {
            const npc = eyes.npc(link.npc);
            clicked = npc !== null && hands.useNpc(npc, link.option);
        }
        if (!clicked) {
            yield* rest(2);
            continue;
        }

        if (link.answers) {
            yield* until(() => arrived() || hands.canContinue, 12);
            yield* talk(bot, link.answers);
        }

        // opening a hatch is quick, a boat takes a while
        const wake = yield* until(arrived, link.patience ?? (link.answers ? 25 : link.door ? 2 : 5));
        if (wake === 'ready' || arrived()) {
            if (hands.canContinue) {
                yield* talk(bot);
            }
            return true;
        }
        if (wake === 'disturbed') {
            return false;
        }
    }
    return false;
}
