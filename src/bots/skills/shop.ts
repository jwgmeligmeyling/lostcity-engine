import type Bot from '#/bots/Bot.js';
import Shops, { Shop } from '#/bots/atlas/shops.js';
import { ItemRef } from '#/bots/body/Pack.js';
import { objId } from '#/bots/ids.js';
import { bonus } from '#/bots/lore/equipment.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import InvType from '#/cache/config/InvType.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';

const SCREEN = 'shop_template';

const idOf = (item: ItemRef) => (typeof item === 'string' ? objId(item) : item);

/** Nearest shop (on foot) out of a list that we can get to. */
function nearest(bot: Bot, shops: Shop[], maxDistance: number): Shop | null {
    let best: Shop | null = null;
    let bestDistance = maxDistance;
    const guess = (shop: Shop) => Math.max(Math.abs(shop.x - bot.player.x), Math.abs((shop.z % 6400) - (bot.player.z % 6400)));
    for (const shop of [...shops].sort((a, b) => guess(a) - guess(b)).slice(0, 5)) {
        const distance = Shops.isOpenTo(bot, shop) ? bot.legs.distanceTo(shop) : Infinity;
        if (distance < bestDistance) {
            best = shop;
            bestDistance = distance;
        }
    }
    return best;
}

/** Where to buy something, if there is any left. */
export function shopSelling(bot: Bot, item: ItemRef, maxDistance: number = Infinity): Shop | null {
    const id = idOf(item);
    return nearest(
        bot,
        Shops.selling(id).filter(shop => (Shops.stock(bot, shop)?.getItemCount(id) ?? 0) > 0),
        maxDistance
    );
}

/** Where to sell something for a decent price. Specialists pay better than general stores. */
export function shopBuying(bot: Bot, item: ItemRef, maxDistance: number = Infinity): Shop | null {
    const shops = Shops.buying(idOf(item));
    return (
        nearest(
            bot,
            shops.filter(shop => !shop.general),
            maxDistance
        ) ?? nearest(bot, shops, maxDistance)
    );
}

/** What a shop asks or pays for one of an item when it has a certain number of them, the way the game works it out. */
function quote(shop: Shop, id: number, stock: number, side: 'asks' | 'pays'): number {
    const keeper = NpcType.get(shop.keepers[0]);
    const config = InvType.get(shop.inv);
    const index = config.stockobj?.indexOf(id) ?? -1;
    const surplus = stock - (index !== -1 ? (config.stockcount?.[index] ?? 0) : 0);
    const change = Math.min(1000, Math.max(-5000, surplus * bonus(keeper, 'shop_delta')));
    const rate = Math.max(100, bonus(keeper, side === 'asks' ? 'shop_sell_multiplier' : 'shop_buy_multiplier') - change);
    return Math.floor((ObjType.get(id).cost * rate) / 1000);
}

const stockOf = (bot: Bot, shop: Shop, id: number) => Shops.stock(bot, shop)?.getItemCount(id) ?? 0;

/** What a shop asks for the next one of an item. */
export function priceAt(bot: Bot, shop: Shop, item: ItemRef): number {
    const id = idOf(item);
    return Math.max(1, quote(shop, id, stockOf(bot, shop, id), 'asks'));
}

/** What a number of them cost. Every single one makes the next one more expensive. */
export function costOf(bot: Bot, shop: Shop, item: ItemRef, amount: number): number {
    const id = idOf(item);
    const stock = stockOf(bot, shop, id);
    let total = 0;
    for (let i = 0; i < amount; i++) {
        total += Math.max(1, quote(shop, id, stock - i, 'asks'));
    }
    return total;
}

/** What a shop pays for a number of them. Every single one makes it less interested in the next one. */
export function takingsOf(bot: Bot, shop: Shop, item: ItemRef, amount: number): number {
    const id = idOf(item);
    const stock = stockOf(bot, shop, id);
    let total = 0;
    for (let i = 0; i < amount; i++) {
        total += quote(shop, id, stock + i, 'pays');
    }
    return total;
}

/** Walks to a shop and starts trading with whoever runs it. */
export function* openShop(bot: Bot, shop: Shop): Flow<boolean> {
    const { hands, eyes } = bot;
    for (let attempt = 0; attempt < 8; attempt++) {
        if (hands.isOpen(SCREEN)) {
            return true;
        }
        const keeper = eyes.npc(npc => shop.keepers.includes(npc.type) && eyes.isAlive(npc), 12);
        if (!keeper) {
            if (!(yield* bot.legs.goTo(shop, { radius: 3 }))) {
                return false;
            }
            yield* rest(2);
            continue;
        }
        // shopkeepers wander, sometimes to the wrong side of a wall
        if (!eyes.canSee(keeper) && !(yield* bot.legs.goTo({ x: keeper.x, z: keeper.z, level: keeper.level }, { radius: 1, timeout: 60 }))) {
            yield* bot.legs.goTo(shop, { radius: 2 });
        }
        if (hands.useNpc(keeper, 3)) {
            yield* until(() => hands.isOpen(SCREEN), 12);
        } else {
            yield* rest(2);
        }
    }
    return hands.isOpen(SCREEN);
}

export function* closeShop(bot: Bot): Flow<void> {
    if (bot.hands.isOpen(SCREEN)) {
        bot.hands.closeInterface();
        yield* until(() => !bot.hands.isOpen(SCREEN), 3);
    }
}

/** Buys up to `amount` of an item from an open shop. Returns how many we got. */
export function* buy(bot: Bot, shop: Shop, item: ItemRef, amount: number): Flow<number> {
    const { hands, pack } = bot;
    const id = idOf(item);
    const before = pack.count(id);

    while (hands.isOpen(SCREEN)) {
        const missing = amount - (pack.count(id) - before);
        const slot = Shops.stock(bot, shop)?.getItemIndex(id) ?? -1;
        if (missing <= 0 || slot === -1) {
            break;
        }
        const had = pack.count(id);
        // a few clicks per tick when it is a lot, one at a time otherwise
        const clicks = Math.max(1, Math.min(3, Math.floor(missing / 10)));
        for (let i = 0; i < clicks; i++) {
            hands.pressItem(`${SCREEN}:inv`, slot, missing >= 10 ? 4 : missing >= 5 ? 3 : 2);
        }
        yield* until(() => pack.count(id) > had, 2);
        if (pack.count(id) === had) {
            break;
        }
    }
    return pack.count(id) - before;
}

/** Sells up to `amount` of an item to an open shop. Returns how many it took. */
export function* sell(bot: Bot, item: ItemRef, amount: number = Infinity): Flow<number> {
    const { hands, pack } = bot;
    const id = idOf(item);
    const before = pack.count(id);

    while (hands.isOpen(SCREEN)) {
        const missing = Math.min(amount - (before - pack.count(id)), pack.count(id));
        const slot = pack.slot(id);
        if (missing <= 0 || slot === -1) {
            break;
        }
        const had = pack.count(id);
        hands.pressItem(`${SCREEN}_side:inv`, slot, missing >= 10 ? 4 : missing >= 5 ? 3 : 2);
        yield* until(() => pack.count(id) < had, 2);
        if (pack.count(id) === had) {
            break;
        }
    }
    return before - pack.count(id);
}

/** Goes to the nearest shop that has an item and buys it with the coins we carry. Returns how many we got. */
export function* goBuy(bot: Bot, item: ItemRef, amount: number, maxDistance: number = Infinity): Flow<number> {
    const shop = shopSelling(bot, item, maxDistance);
    if (!shop || !(yield* openShop(bot, shop))) {
        return 0;
    }
    yield* rest(bot.between(1, 3));
    const bought = yield* buy(bot, shop, item, amount);
    yield* closeShop(bot);
    return bought;
}

/** Goes to the nearest shop that takes an item and sells what we carry of it. Returns how many were sold. */
export function* goSell(bot: Bot, item: ItemRef, amount: number = Infinity, maxDistance: number = Infinity): Flow<number> {
    const id = idOf(item);
    const plain = ObjType.get(id).certtemplate !== -1 ? ObjType.get(id).certlink : id;
    const shop = shopBuying(bot, plain, maxDistance);
    if (!shop || !(yield* openShop(bot, shop))) {
        return 0;
    }
    yield* rest(bot.between(1, 3));
    const sold = yield* sell(bot, id, amount);
    yield* closeShop(bot);
    return sold;
}
