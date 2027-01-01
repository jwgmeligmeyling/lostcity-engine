import type Bot from '#/bots/Bot.js';
import { Place } from '#/bots/body/Eyes.js';
import { npcDebugName } from '#/bots/ids.js';
import InvType from '#/cache/config/InvType.js';
import NpcType from '#/cache/config/NpcType.js';
import { ParamHelper } from '#/cache/config/ParamHelper.js';
import ParamType from '#/cache/config/ParamType.js';
import { Inventory } from '#/engine/Inventory.js';
import World from '#/engine/World.js';

export interface Shop extends Place {
    /** Name of the shop's inventory. */
    id: string;
    inv: number;
    /** Npc types that trade with option 3. */
    keepers: number[];
    /** Buys anything, not only what it sells. */
    general: boolean;
}

/** Shops behind doors that not everybody gets through, or that need a quest. */
const CLOSED: ReadonlySet<string> = new Set([
    'championshop',
    'runiteshop',
    'runeplateshop',
    'magicguildshop',
    'magearena_runeshop',
    'dragonswordshop',
    'dragonaxeshop',
    'fishingguild',
    'archeryshop3',
    'generalshop8',
    'shilogeneralstore',
    'legendsguildshop',
    'viking_fishmonger',
    'misc_fishmonger',
    'etc_fishmonger'
]);

/** All the shops in the world, found by looking for npcs that own one. */
class Shops {
    private readonly shops: Map<number, Shop> = new Map();

    init(): void {
        this.shops.clear();
        const param = ParamType.getByName('owned_shop');
        if (!param) {
            return;
        }
        for (const npc of World.npcs) {
            const type = NpcType.get(npc.type);
            const inv = ParamHelper.getIntParam(param.id, type, -1);
            if (inv === -1 || !type.op || type.op[2]?.toLowerCase() !== 'trade') {
                continue;
            }
            const known = this.shops.get(inv);
            if (known) {
                known.keepers.push(npc.type);
                continue;
            }
            const config = InvType.get(inv);
            this.shops.set(inv, { id: config.debugname ?? `inv_${inv}`, inv, keepers: [npc.type], general: config.allstock, x: npc.startX, z: npc.startZ, level: npc.startLevel });
        }
    }

    get all(): Shop[] {
        return [...this.shops.values()];
    }

    get(id: string): Shop | null {
        return this.all.find(shop => shop.id === id) ?? null;
    }

    /** What a shop has for this bot. Ask the player and not the world, because everybody can have their own stock. */
    stock(bot: Bot, shop: Shop): Inventory | null {
        return bot.player.getInventory(shop.inv);
    }

    isOpenTo(_bot: Bot, shop: Shop): boolean {
        return !CLOSED.has(shop.id);
    }

    /** Shops that normally have an item in stock. */
    selling(obj: number): Shop[] {
        return this.all.filter(shop => InvType.get(shop.inv).stockobj?.some((id, index) => id === obj && (InvType.get(shop.inv).stockcount?.[index] ?? 0) > 0));
    }

    /** Shops that take an item. */
    buying(obj: number): Shop[] {
        return this.all.filter(shop => shop.general || InvType.get(shop.inv).stockobj?.includes(obj));
    }

    toString(): string {
        return this.all.map(shop => `${shop.id} ${shop.keepers.map(npcDebugName).join('/')} ${shop.x},${shop.z}`).join('\n');
    }
}

export default new Shops();
