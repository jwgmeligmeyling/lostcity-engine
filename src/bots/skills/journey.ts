import type Bot from '#/bots/Bot.js';
import { Place } from '#/bots/body/Eyes.js';
import { Link } from '#/bots/nav/links.js';
import WorldNav from '#/bots/nav/WorldNav.js';

export interface Journey {
    /** Roughly how many tiles it is. */
    tiles: number;
    /** What to have on you to get past the toll gates, boats and locked doors, there and back. By debug name. */
    fare: Map<string, number>;
}

/** Whether we could use a ladder, boat or door with the things that we own, wherever those are. */
function couldUse(bot: Bot, link: Link): boolean {
    if (!link.when) {
        return true;
    }
    if (!link.needs) {
        return link.when(bot);
    }
    const needs = link.needs(bot);
    return needs !== null && Object.entries(needs).every(([item, amount]) => bot.pack.owned(item) >= amount);
}

/**
 * How to get somewhere when we take what we need from the bank first. {@link Legs.goTo} only looks at what we have in
 * our pockets, which is right when we are on our way but not when we are still thinking about where to go.
 */
export function journey(bot: Bot, to: Place, from: Place = bot.legs.here): Journey | null {
    const { combatLevel } = bot.player;
    const legs = WorldNav.plan(from, to, { combatLevel, canUse: link => couldUse(bot, link), fearless: false });
    if (!legs) {
        return null;
    }
    const fare: Map<string, number> = new Map();
    for (const { link } of legs) {
        for (const [item, amount] of Object.entries(link?.needs?.(bot) ?? {})) {
            // coins are spent twice, a key opens the door for as long as you have it
            fare.set(item, item === 'coins' ? (fare.get(item) ?? 0) + amount * 2 : amount);
        }
    }
    return { tiles: WorldNav.length(legs), fare };
}
