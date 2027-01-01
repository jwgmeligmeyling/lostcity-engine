import type Bot from '#/bots/Bot.js';
import { objId } from '#/bots/ids.js';
import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import { Inventory } from '#/engine/Inventory.js';

export type ItemRef = string | number;

const idOf = (item: ItemRef): number => (typeof item === 'string' ? objId(item) : item);

/** What a bot carries, wears and has in the bank. Reading only; use {@link Hands} and the bank flows to change it. */
export default class Pack {
    constructor(private readonly bot: Bot) {}

    get inventory(): Inventory {
        return this.bot.player.getInventory(InvType.INV)!;
    }

    get worn(): Inventory {
        return this.bot.player.getInventory(InvType.WORN)!;
    }

    get bank(): Inventory {
        return this.bot.player.getInventory(InvType.getId('bank'))!;
    }

    at(slot: number): { id: number; count: number } | null {
        return this.inventory.get(slot);
    }

    get free(): number {
        return this.inventory.freeSlotCount;
    }

    get isFull(): boolean {
        return this.free === 0;
    }

    count(item: ItemRef): number {
        return this.inventory.getItemCount(idOf(item));
    }

    has(item: ItemRef, amount: number = 1): boolean {
        return this.count(item) >= amount;
    }

    /** Slot of the first of these items that we carry, or -1. */
    slot(...items: ItemRef[]): number {
        for (const item of items) {
            const index = this.inventory.getItemIndex(idOf(item));
            if (index !== -1) {
                return index;
            }
        }
        return -1;
    }

    /** Slot of the first carried item that matches, or -1. */
    find(match: (type: ObjType, count: number) => unknown): number {
        this.bot.spend();
        return this.inventory.items.findIndex(item => item && match(ObjType.get(item.id), item.count));
    }

    /** Everything we carry, with its slot. */
    items(match?: (type: ObjType) => unknown): { slot: number; id: number; count: number; type: ObjType }[] {
        this.bot.spend();
        const found: { slot: number; id: number; count: number; type: ObjType }[] = [];
        this.inventory.items.forEach((item, slot) => {
            if (item) {
                const type = ObjType.get(item.id);
                if (!match || match(type)) {
                    found.push({ slot, id: item.id, count: item.count, type });
                }
            }
        });
        return found;
    }

    wears(item: ItemRef): boolean {
        return this.worn.getItemIndex(idOf(item)) !== -1;
    }

    wornAt(wearpos: number): ObjType | null {
        const item = this.worn.get(wearpos);
        return item ? ObjType.get(item.id) : null;
    }

    banked(item: ItemRef): number {
        return this.bank.getItemCount(idOf(item));
    }

    /** How many of an item we own in total: carried, worn and banked. */
    owned(item: ItemRef): number {
        const id = idOf(item);
        return this.inventory.getItemCount(id) + this.worn.getItemCount(id) + this.bank.getItemCount(id);
    }

    get coins(): number {
        return this.count('coins');
    }

    /** Coins carried and banked. */
    get wealth(): number {
        return this.owned('coins');
    }
}
