import Shops from '#/bots/atlas/shops.js';
import type { Bank } from '#/bots/atlas/banks.js';
import type Bot from '#/bots/Bot.js';
import { foods } from '#/bots/Lore.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { closeBank, nearestBank, openBank, withdraw } from '#/bots/skills/bank.js';
import { health, rations } from '#/bots/skills/fight.js';
import { goBuy, priceAt, shopSelling } from '#/bots/skills/shop.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';

/** Nobody walks around the world for a loaf of bread. */
const WORTH_THE_WALK = 220;

/** The food in our bank that suits us: not the sharks when a trout fills us up, not the last two cabbages either. */
function fromBank(bot: Bot, wanted: number): number {
    const max = bot.player.baseLevels[PlayerStat.HITPOINTS];
    let best = -1;
    let bestScore = 0;
    for (const [id, heal] of foods) {
        const count = bot.pack.banked(id);
        if (count === 0) {
            continue;
        }
        const waste = heal > max / 2 ? 0.5 : 1;
        const score = Math.min(1, (count * heal) / wanted) * Math.min(heal, max / 3) * waste;
        if (score > bestScore) {
            best = id;
            bestScore = score;
        }
    }
    return best;
}

/** The most filling food that is sold around here for a price that does not hurt. */
function fromShops(bot: Bot, wanted: number): number {
    const { player, pack } = bot;
    const budget = pack.wealth * 0.4;
    const options: { id: number; score: number }[] = [];
    for (const [id, heal] of foods) {
        const price = ObjType.get(id).cost * 1.3;
        const amount = Math.ceil(wanted / heal);
        if (price * amount > budget || amount > 20) {
            continue;
        }
        const away = Math.min(...Shops.selling(id).map(shop => (shop.level === player.level ? Math.max(Math.abs(shop.x - player.x), Math.abs(shop.z - player.z)) : Infinity)));
        if (away <= WORTH_THE_WALK) {
            options.push({ id, score: heal / (30 + away) });
        }
    }
    options.sort((a, b) => b.score - a.score);
    return options.slice(0, 3).find(({ id }) => shopSelling(bot, id, WORTH_THE_WALK) !== null)?.id ?? -1;
}

/**
 * Makes sure we carry food worth this many hitpoints: from the bank when there is some, otherwise from a shop nearby.
 * Returns whether we have at least half of it, which is where most people stop worrying.
 */
export function* packFood(bot: Bot, wanted: number, bank?: Bank | null): Flow<boolean> {
    const { pack } = bot;
    const missing = () => wanted - rations(bot);
    if (missing() <= 0) {
        return true;
    }

    const stored = fromBank(bot, missing());
    if (stored !== -1 && (yield* openBank(bot, bank ?? nearestBank(bot)))) {
        yield* rest(1);
        for (let id = stored; id !== -1 && missing() > 0 && !pack.isFull; id = fromBank(bot, missing())) {
            if ((yield* withdraw(bot, id, Math.min(pack.free, Math.ceil(missing() / foods.get(id)!)))) === 0) {
                break;
            }
        }
        yield* closeBank(bot);
    }
    if (missing() <= wanted / 2) {
        return true;
    }

    const sold = fromShops(bot, missing());
    if (sold === -1) {
        return false;
    }
    const amount = Math.min(pack.free, Math.ceil(missing() / foods.get(sold)!));
    const price = Math.ceil(priceAt(bot, shopSelling(bot, sold)!, sold) * amount * 1.3);
    if (pack.coins < price && (yield* openBank(bot, bank ?? nearestBank(bot)))) {
        yield* withdraw(bot, 'coins', price - pack.coins);
        yield* closeBank(bot);
    }
    yield* goBuy(bot, sold, amount, WORTH_THE_WALK * 2);
    return missing() <= wanted / 2;
}

/** Eats until we feel this good again, as a fraction of our hitpoints, without wasting any. */
export function* eatUp(bot: Bot, fraction: number): Flow<void> {
    const { hands, pack, player } = bot;
    for (let guard = 0; guard < 28 && health(bot) < fraction; guard++) {
        yield* hands.free();
        const missing = player.baseLevels[PlayerStat.HITPOINTS] - player.levels[PlayerStat.HITPOINTS];
        const bites = pack.items(type => foods.has(type.id)).sort((a, b) => foods.get(b.id)! - foods.get(a.id)!);
        const bite = bites.find(item => foods.get(item.id)! <= missing) ?? (health(bot) < 0.5 ? bites[bites.length - 1] : undefined);
        if (!bite) {
            return;
        }
        const before = pack.inventory.getItemCount(bite.id);
        hands.useItem(bite.slot, 'eat');
        yield* until(() => pack.count(bite.id) < before, 3);
        yield* rest(bot.between(2, 3));
    }
}
