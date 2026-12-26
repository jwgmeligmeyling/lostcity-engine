import type Bot from '#/bots/Bot.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { isHuman } from '#/bots/cortex/people.js';
import { itemName } from '#/bots/cortex/situation.js';
import { npcName } from '#/bots/ids.js';
import { withArticle } from '#/bots/life/events/odds.js';
import { makeRoom } from '#/bots/life/events/visitors.js';
import { worth } from '#/bots/lore/prices.js';
import { isWilderness } from '#/bots/nav/WorldNav.js';
import { Flow, rest } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { StimulusOf } from '#/bots/nervous/Stimulus.js';
import { isInCombat, take } from '#/bots/skills/fight.js';
import { isPresentOf, ownersAt } from '#/bots/social/piles.js';
import NpcType from '#/cache/config/NpcType.js';
import ObjType from '#/cache/config/ObjType.js';
import { EntityLifeCycle } from '#/engine/entity/EntityLifeCycle.js';
import type Npc from '#/engine/entity/Npc.js';
import Obj from '#/engine/entity/Obj.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

/** Things people would push each other over for. */
const FORTUNE = 100000;
/** Who is running for what, so that not the whole forest jumps on the same coins. */
const claims: WeakMap<Obj, Set<Bot>> = new WeakMap();

/** Notices what is lying around: a dropped rune helmet is worth putting down the axe for. */
export default class Finds {
    private nextGlance: number = 0;
    /** Things we decided to leave, or could not get. */
    private refused: WeakSet<Obj> = new WeakSet();
    private readonly sights: Set<number> = new Set();

    constructor(private readonly bot: Bot) {}

    reset(): void {
        this.refused = new WeakSet();
        this.sights.clear();
    }

    /** Something fell on the ground. Returns true when that is not worth thinking about. */
    perceive(loot: StimulusOf<'loot'>): boolean {
        const value = worth(loot.obj, loot.count);
        if (loot.mine) {
            // most of what lands at our own feet are logs that we just dropped
            return value < 5000;
        }
        // look at it now, instead of the next time we happen to look around
        this.nextGlance = Math.min(this.nextGlance, World.currentTick + 1);
        return value < 200;
    }

    /** A monster that people take a screenshot of. */
    marvel(npc: Npc): void {
        const { vislevel } = NpcType.get(npc.type);
        if (vislevel >= 80 && vislevel > this.bot.player.combatLevel * 1.2 && !this.sights.has(npc.type)) {
            this.sights.add(npc.type);
            this.bot.cortex.journal.add(`you see ${withArticle(npcName(npc.type).toLowerCase())} (level ${vislevel})`);
        }
    }

    /** Looks around now and then. Things that somebody dropped only become visible to others after a minute. */
    tick(): void {
        const { bot } = this;
        const now = World.currentTick;
        if (now < this.nextGlance) {
            return;
        }
        this.nextGlance = now + bot.between(12, 25);
        const { player, mind } = bot;
        if (mind.rank >= Priority.CURIOSITY || player.modalMain !== -1 || player.delayed || bot.attention.isAway) {
            return;
        }
        const found = bot.eyes.objs(obj => this.isTempting(obj), bot.legs.isTravelling ? 7 : 12);
        if (found.length === 0) {
            return;
        }
        const best = found.reduce((a, b) => (worth(b.type, b.count) > worth(a.type, a.count) ? b : a));
        const value = worth(best.type, best.count);
        if (isInCombat(bot) && value < 5000) {
            return;
        }
        const fortune = value >= FORTUNE;
        mind.interrupt({ name: 'find', priority: fortune ? Priority.EVENT - 1 : Priority.CURIOSITY, ttl: 5, flow: () => this.fetch(best, value) });
        if (fortune) {
            bot.cortex.ponder(`There is a ${itemName(best.type, best.count)} on the ground, for whoever gets there first! You are already running.`, Urgency.BANTER);
        }
    }

    private isTempting(obj: Obj): boolean {
        const { player, persona, pack } = this.bot;
        if (obj.receiver64 !== Obj.NO_RECEIVER || obj.lifecycle !== EntityLifeCycle.DESPAWN || this.refused.has(obj) || isPresentOf(player, obj)) {
            return false;
        }
        const value = worth(obj.type, obj.count);
        const threshold = Math.max(150, Math.min(5000, pack.wealth * 0.003)) * (1.5 - persona.greedy);
        if (value < threshold || (isWilderness(obj.x, obj.z) && !isWilderness(player.x, player.z))) {
            return false;
        }
        const rivals = claims.get(obj);
        return (!rivals || rivals.has(this.bot) || rivals.size < (value >= 10000 ? 3 : 1)) && !this.isOffLimits(obj);
    }

    /** People come back for their things. Taking them anyway is what some players are like. */
    private isOffLimits(obj: Obj): boolean {
        const { party, memory, persona, player } = this.bot;
        const respects = (owner: Player) => party.isMember(owner) || memory.isFriend(owner.displayName) || persona.friendly > (isHuman(owner) ? 0.2 : 0.5) || persona.greedy < 0.6;
        return ownersAt(obj).some(owner => owner !== player && respects(owner));
    }

    private *fetch(obj: Obj, value: number): Flow<void> {
        const { bot } = this;
        const { pack, eyes, legs, cortex } = bot;
        const { type, count } = obj;
        const name = itemName(type, count);
        const rivals = claims.get(obj) ?? new Set();
        claims.set(obj, rivals.add(bot));
        this.refused.add(obj);

        try {
            yield* rest(bot.between(0, 2));
            const place = { x: obj.x, z: obj.z, level: obj.level };
            if (!obj.isActive || legs.distanceTo(place) > 30) {
                return;
            }
            const fits = () => !pack.isFull || (ObjType.get(obj.type).stackable && pack.has(obj.type));
            if (!fits() && !(yield* makeRoom(bot, 1, value))) {
                return;
            }
            if (!eyes.canSee(obj)) {
                yield* legs.goTo(place, { radius: 1, timeout: 60, unless: () => !obj.isActive });
            }
            for (let attempt = 0; attempt < 3 && obj.isActive; attempt++) {
                if (yield* take(bot, obj)) {
                    // what we were too busy to pick up right after a fight is there for everybody a minute later
                    bot.party.gained(type, count);
                    cortex.journal.add(`you saw ${name} on the ground and picked it up`);
                    bot.trace('event', `found ${name}`);
                    return;
                }
            }
            if (!obj.isActive) {
                cortex.journal.add(`somebody else was faster to pick up the ${name} on the ground`);
            }
        } finally {
            rivals.delete(bot);
        }
    }
}
