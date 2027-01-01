import InvType from '#/cache/config/InvType.js';
import { Inventory } from '#/engine/Inventory.js';

interface ShopStock {
    inv: Inventory;
    settledTick: number; // restocking has been applied up to and including this tick
}

/**
 * Every player has their own stock in every shop, so nobody competes for supply.
 *
 * Stock is kept by username in the world, not on the player, so logging out can't refill a shop.
 * It isn't saved: restarting the world resets every shop.
 *
 * Restocking is caught up when a stock is next read instead of on every tick, so the cost follows
 * the shops people have open rather than players x shops.
 */
export class ShopStocks {
    private static readonly SOLD_RATE: number = 100; // 1m for what players sell to a general store
    private static readonly PRUNE_RATE: number = 1000; // 10m

    private readonly stocks: Map<string, Map<number, ShopStock>> = new Map();
    private readonly touched: Set<Inventory> = new Set(); // read this tick, so tracking needs a reset

    get(username: string, type: number, tick: number): Inventory {
        let shops = this.stocks.get(username);
        if (!shops) {
            shops = new Map();
            this.stocks.set(username, shops);
        }

        let stock = shops.get(type);
        if (!stock) {
            stock = { inv: Inventory.fromType(type), settledTick: tick - 1 };
            shops.set(type, stock);
        }

        // a tick's restock lands at the end of that tick, so the current one hasn't happened yet
        ShopStocks.restock(stock, tick - 1);
        this.touched.add(stock.inv);
        return stock.inv;
    }

    /** End of tick: the changes made this tick have been sent to anyone looking at the shop. */
    cleanup(tick: number): void {
        if (tick % ShopStocks.PRUNE_RATE === 0) {
            this.prune(tick);
        }

        for (const inv of this.touched) {
            inv.resetTracking();
        }
        this.touched.clear();
    }

    clear(): void {
        this.stocks.clear();
        this.touched.clear();
    }

    /** Forget stocks that are back to normal: a fresh one would be identical. */
    private prune(tick: number): void {
        for (const [username, shops] of this.stocks) {
            for (const [type, stock] of shops) {
                if (this.touched.has(stock.inv)) {
                    continue; // may be on someone's screen
                }

                ShopStocks.restock(stock, tick);
                if (ShopStocks.isNormal(stock.inv)) {
                    shops.delete(type);
                }
            }

            if (shops.size === 0) {
                this.stocks.delete(username);
            }
        }
    }

    /** Move each item one towards its normal stock for every multiple of its rate since last time. */
    private static restock(stock: ShopStock, tick: number): void {
        const { inv, settledTick } = stock;
        if (tick <= settledTick) {
            return;
        }
        stock.settledTick = tick;

        const type = InvType.get(inv.type);
        for (let slot = 0; slot < inv.capacity; slot++) {
            const item = inv.get(slot);
            if (!item) {
                continue;
            }

            const normal = type.stockcount?.[slot];
            const target = normal ?? 0;
            let rate = type.stockrate?.[slot] || Infinity; // 0 never restocks
            if (type.allstock && target === 0) {
                // what a general store normally has none of was sold by the player, and drains away
                rate = Math.min(rate, ShopStocks.SOLD_RATE);
            }

            const steps = Math.floor(tick / rate) - Math.floor(settledTick / rate);
            if (steps <= 0) {
                continue; // not due yet
            }

            const count = item.count < target ? Math.min(target, item.count + steps) : Math.max(target, item.count - steps);
            if (count === 0 && normal === undefined) {
                inv.delete(slot);
            } else if (count !== item.count) {
                inv.set(slot, { id: item.id, count });
            }
        }
    }

    private static isNormal(inv: Inventory): boolean {
        const type = InvType.get(inv.type);
        return inv.items.every((item, slot) => {
            const normal = type.stockcount?.[slot];
            return normal === undefined ? item === null : item?.id === type.stockobj![slot] && item.count === normal;
        });
    }
}
