import type Bot from '#/bots/Bot.js';
import { distance } from '#/bots/body/Eyes.js';
import BotPlayer from '#/bots/BotPlayer.js';
import { isHuman } from '#/bots/cortex/people.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';
import * as rsbuf from '#/network/rsbuf/index.js';

/** Who a line without a name in it is meant for. */
interface Address {
    at: number;
    bots: readonly Bot[];
    /** Whether it was to everybody around, more than to somebody they were talking with. */
    isOpen: boolean;
}

/** Further than this people call out a name. */
const EARSHOT = 15;
/** Ticks for which it stays decided who a line is for. Not everybody hears it at the same moment. */
const MOMENT = 5;

const decided: Map<string, Address> = new Map();

/**
 * Finds out which bots should answer a human who does not call anybody by name. In a crowd everybody would think that
 * somebody else is going to respond, so this is the same decision for all of them: the people in their team, else
 * whoever they are talking with, else whoever they are following, else whoever is closest.
 */
export function addresseesOf(from: Player, text: string): Address {
    const now = World.currentTick;
    const key = `${from.username}:${text}`;
    const known = decided.get(key);
    if (known && now - known.at < MOMENT) {
        return known;
    }
    for (const [line, { at }] of decided) {
        if (now - at >= MOMENT) {
            decided.delete(line);
        }
    }
    const address = { at: now, ...decide(from) };
    decided.set(key, address);
    return address;
}

function decide(from: Player): Omit<Address, 'at'> {
    const around = [...rsbuf.visiblePlayers(from.slot)].map(slot => World.getPlayer(slot)).filter(player => !!player && player !== from) as Player[];
    const near = around.filter(player => player.level === from.level && distance(player, from) <= EARSHOT).sort((a, b) => distance(a, from) - distance(b, from));
    const bots = near.filter(player => player instanceof BotPlayer && !isHuman(player)).map(player => (player as BotPlayer).bot);

    const team = bots.filter(({ party }) => party.isMember(from));
    if (team.length > 0) {
        return { bots: team, isOpen: false };
    }
    const talking = bots.filter(({ cortex }) => cortex.isTalkingWith(from)).sort((a, b) => b.cortex.lastTalk(from) - a.cortex.lastTalk(from));
    if (talking.length > 0) {
        return { bots: talking.slice(0, 1), isOpen: false };
    }
    const followed = bots.find(({ player }) => from.target === player);
    if (followed) {
        return { bots: [followed], isOpen: false };
    }
    const closest = bots.find(({ cortex }) => !cortex.isLeftBy(from));
    // two people of flesh and blood next to each other do not need us
    const other = near.find(isHuman);
    if (!closest || (other && distance(other, from) <= Math.min(5, distance(closest.player, from)))) {
        return { bots: [], isOpen: true };
    }
    const isAlone = distance(closest.player, from) <= 5 && near.filter(player => distance(player, from) <= 7).length === 1;
    return { bots: [closest], isOpen: !isAlone };
}
