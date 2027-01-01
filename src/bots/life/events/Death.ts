import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { itemName, placeName } from '#/bots/cortex/situation.js';
import { npcName, objId } from '#/bots/ids.js';
import { patchUp, runFrom } from '#/bots/life/events/escape.js';
import { sizeUp, withArticle } from '#/bots/life/events/odds.js';
import type Trouble from '#/bots/life/events/Trouble.js';
import { canWear, Slot } from '#/bots/lore/equipment.js';
import { worth } from '#/bots/lore/prices.js';
import WorldNav from '#/bots/nav/WorldNav.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { closeBank, openBank, withdraw } from '#/bots/skills/bank.js';
import { attackers, health, isInCombat, take } from '#/bots/skills/fight.js';
import { bestOutfit, dress, styleOf, wear } from '#/bots/skills/gear.js';
import { goBuy, priceAt, shopSelling } from '#/bots/skills/shop.js';
import { plainOf } from '#/bots/skills/trade.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import Npc from '#/engine/entity/Npc.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

/** Getting your things back comes before following friends around, but not before a genie or somebody with a sword. */
const RECOVERY = Priority.PARTY + 5;
/** How long our things stay where we died. */
const PILE_LIFE = 200;
/** Things to hit with, for somebody who has nothing left. Best first. */
const BASICS = ['iron_scimitar', 'iron_sword', 'bronze_scimitar', 'bronze_sword', 'bronze_dagger'];

/** What we had, and how we lost it. */
interface Loss {
    at: Place;
    tick: number;
    killer: Npc | Player | null;
    /** Everything we carried and wore, by item. */
    belongings: Map<number, number>;
    outfit: number[];
    /** What we were busy with, for in a sentence. */
    doing: string;
    /** Whether we went looking for a fight. */
    asked: boolean;
}

/** Dying, and everything that comes after. */
export default class Death {
    private readonly recent: number[] = [];
    /** What we lost and did not get back yet. */
    private loss: Loss | null = null;

    constructor(
        private readonly bot: Bot,
        private readonly trouble: Trouble
    ) {}

    /** Our hitpoints reached zero. We are still lying there, with everything we have. */
    perceive(): void {
        const { bot } = this;
        const { pack, mind, life } = bot;
        const now = World.currentTick;
        const { lastFoe } = this.trouble;
        // that was that for the things we were on our way to
        this.writeOff();

        const belongings: Map<number, number> = new Map();
        for (const inventory of [pack.inventory, pack.worn]) {
            for (const item of inventory.items) {
                if (item) {
                    belongings.set(item.id, (belongings.get(item.id) ?? 0) + item.count);
                }
            }
        }
        const loss: Loss = {
            at: bot.legs.here,
            tick: now,
            killer: lastFoe && now - lastFoe.at < 30 ? lastFoe.foe : null,
            belongings,
            outfit: pack.worn.items.flatMap(item => (item ? [item.id] : [])),
            doing: life.activity ? ` while you were ${life.doing}` : '',
            asked: (life.activity?.tags ?? []).some(tag => tag === 'combat' || tag === 'pvp')
        };

        while (this.recent.length > 0 && now - this.recent[0] > 1500) {
            this.recent.shift();
        }
        this.recent.push(now);

        // whatever we were worried about does not matter anymore
        for (const name of ['trouble', 'grave', 'find', 'visitor', 'plant', 'repair']) {
            mind.cancel(name);
        }
        mind.interrupt({ name: 'death', priority: Priority.DEATH, flow: () => this.rise(loss) });
    }

    /** Waits until we are back on our feet. */
    private *rise(loss: Loss): Flow<void> {
        const { bot } = this;
        const { player } = bot;
        yield* until(() => player.levels[PlayerStat.HITPOINTS] > 0 && !player.delayed && (player.level !== loss.at.level || distance(player, loss.at) > 3), 30);
        this.loss = loss;
        // stare at the screen for a moment
        yield* rest(bot.between(2, 5));

        const lost = this.missing(loss);
        const who = loss.killer instanceof Player ? loss.killer.displayName : loss.killer ? `${withArticle(npcName(loss.killer.type).toLowerCase())} (level ${NpcType.get(loss.killer.type).vislevel})` : 'something';
        const items = [...lost].sort((a, b) => worth(b[0], b[1]) - worth(a[0], a[1]));
        const names = items.slice(0, 4).map(([id, count]) => itemName(id, count));
        bot.cortex.journal.add(`${who} killed you at ${placeName(loss.at)}${loss.doing}. ${names.length > 0 ? `You lost ${names.join(', ')}${items.length > 4 ? ' and more' : ''}` : 'You did not lose anything'}`);
        bot.mind.interrupt({ name: 'grave', priority: RECOVERY, flow: () => this.recover(loss) });
    }

    /** What we had when we died and do not have now. */
    private missing(loss: Loss): Map<number, number> {
        const { pack } = this.bot;
        const missing: Map<number, number> = new Map();
        for (const [id, count] of loss.belongings) {
            const have = pack.count(id) + pack.worn.getItemCount(id);
            if (have < count) {
                missing.set(id, count - have);
            }
        }
        return missing;
    }

    /** Whoever was in on the loot that we did not get back lost their share of it along with ours. */
    private writeOff(): void {
        if (this.loss) {
            this.bot.memory.haul.writeOff([...this.missing(this.loss)].map(([id, count]) => [plainOf(id), count]));
            this.loss = null;
        }
    }

    reset(): void {
        this.writeOff();
    }

    private valueOf(items: Map<number, number>): number {
        return [...items].reduce((total, [id, count]) => total + worth(id, count), 0);
    }

    /** Gets us going again: with our own things if we can get to them, or else with what is in the bank. */
    private *recover(loss: Loss): Flow<void> {
        const { bot } = this;
        const { cortex, life } = bot;
        const before = this.valueOf(this.missing(loss));

        if (this.isWorthGoingBack(loss)) {
            cortex.journal.add(`you are running back to ${placeName(loss.at)} to pick up your things`);
            yield* this.fetch(loss);
        }
        yield* this.dressAgain(loss);

        const lost = this.valueOf(this.missing(loss));
        this.writeOff();
        const recovered = lost <= before * 0.2;
        bot.trace('event', `back from the dead, lost ${lost} of ${before} coins worth of items`);
        if (before > 0) {
            cortex.journal.add(recovered ? 'you got your things back' : lost < before ? 'you got some of your things back' : 'your things are gone');
        }

        if (!loss.asked && loss.killer instanceof Npc && !NpcType.get(loss.killer.type).debugname?.startsWith('macro_')) {
            this.trouble.shun(loss.at);
            life.stop();
        } else if (!recovered || (before > 0 && this.recent.length > 1)) {
            life.stop();
        }
        if (!recovered && loss.asked) {
            yield* this.startOver(loss);
        }
    }

    /** Whether our things are still there, are worth the walk, and do not lie at the feet of what killed us. */
    private isWorthGoingBack(loss: Loss): boolean {
        const { bot } = this;
        const { player, persona, pack } = bot;
        const value = this.valueOf(this.missing(loss));
        if (value < Math.max(100, Math.min(20000, pack.wealth * 0.01)) * (1.5 - persona.greedy) || loss.killer instanceof Player || this.recent.length > 2) {
            return false;
        }
        const tiles = bot.legs.distanceTo(loss.at);
        // dying at least gives your energy back
        const ticks = Math.min(tiles, 250) * 0.55 + Math.max(0, tiles - 250);
        if (ticks > loss.tick + PILE_LIFE - World.currentTick - 5) {
            return false;
        }
        if (!(loss.killer instanceof Npc) || !loss.killer.isActive || !this.isAggressive(loss.killer)) {
            return true;
        }
        // in and out: a few seconds for the way, and one for every item
        const bites = sizeUp(bot, loss.killer).pain * (8 + this.missing(loss).size);
        return bites < player.baseLevels[PlayerStat.HITPOINTS] * (0.35 + persona.bravery * 0.35);
    }

    private isAggressive(npc: Npc): boolean {
        const { vislevel } = NpcType.get(npc.type);
        return WorldNav.dangerAt(npc.startX, npc.startZ, npc.startLevel) > 0 && this.bot.player.combatLevel <= vislevel * 2;
    }

    /** Runs to where we died and grabs what is left, the best things first. */
    private *fetch(loss: Loss): Flow<void> {
        const { bot } = this;
        const { legs, eyes } = bot;
        const deadline = loss.tick + PILE_LIFE + 5;
        if (!(yield* legs.goTo(loss.at, { radius: 1, timeout: deadline - World.currentTick, unless: () => World.currentTick > deadline }))) {
            return;
        }
        for (let failures = 0; failures < 3 && !bot.pack.isFull;) {
            const lost = this.missing(loss);
            const pile = eyes.objs(obj => (lost.get(obj.type) ?? 0) > 0, 2).sort((a, b) => worth(b.type, b.count) - worth(a.type, a.count));
            if (pile.length === 0 || (isInCombat(bot) && health(bot) < 0.4)) {
                break;
            }
            failures = (yield* take(bot, pile[0])) ? 0 : failures + 1;
        }
        if (attackers(bot).length > 0 || (loss.killer instanceof Npc && loss.killer.isActive && this.isAggressive(loss.killer))) {
            yield* runFrom(bot, loss.at, 14);
            yield* patchUp(bot);
        }
    }

    /** Puts on what we were wearing, as far as we have it. */
    private *dressAgain(loss: Loss): Flow<void> {
        const { pack } = this.bot;
        for (const id of loss.outfit) {
            if (pack.has(id) && !pack.wears(id)) {
                yield* wear(this.bot, id);
            }
        }
    }

    /** For those who fight: gets the spare set from the bank, or at least something to hit with. */
    private *startOver(loss: Loss): Flow<void> {
        const { bot } = this;
        const { pack, player } = bot;
        const style = styleOf(bot);
        const spare = [...bestOutfit(bot, style).values()].some(type => !pack.wears(type.id) && !pack.has(type.id));
        if (spare && (yield* openBank(bot))) {
            yield* dress(bot, style);
            yield* closeBank(bot);
        }
        if (pack.wornAt(Slot.WEAPON) || !loss.outfit.some(id => ObjType.get(id).wearpos === Slot.WEAPON)) {
            return;
        }
        for (const weapon of BASICS) {
            const shop = canWear(player, ObjType.get(objId(weapon))) ? shopSelling(bot, weapon, 400) : null;
            const price = shop ? Math.ceil(priceAt(bot, shop, weapon) * 1.1) : Infinity;
            if (price > pack.wealth) {
                continue;
            }
            if (pack.coins < price && (yield* openBank(bot))) {
                yield* withdraw(bot, 'coins', price - pack.coins);
                yield* closeBank(bot);
            }
            if ((yield* goBuy(bot, weapon, 1)) > 0) {
                yield* wear(bot, weapon);
                bot.cortex.journal.add(`you bought ${withArticle(itemName(objId(weapon)))} to start over with`);
                return;
            }
        }
    }
}
