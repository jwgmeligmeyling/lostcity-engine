import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { placeName } from '#/bots/cortex/situation.js';
import { npcDebugName, npcName } from '#/bots/ids.js';
import { leaveWilderness, patchUp, runFrom } from '#/bots/life/events/escape.js';
import { betterWeapon, sizeUp, sizeUpAll, withArticle } from '#/bots/life/events/odds.js';
import { greet } from '#/bots/life/events/visitors.js';
import { isWilderness } from '#/bots/nav/WorldNav.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { fightPlayer, isDown } from '#/bots/party/assist.js';
import { nearestBank } from '#/bots/skills/bank.js';
import { attackers, fight, health, isInCombat, loot, opponentOf, rations } from '#/bots/skills/fight.js';
import { wear } from '#/bots/skills/gear.js';
import LocType from '#/cache/config/LocType.js';
import NpcType from '#/cache/config/NpcType.js';
import Npc from '#/engine/entity/Npc.js';
import Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

type Foe = Npc | Player;

/** A place where we keep getting hurt. */
interface Grudge extends Place {
    /** How often we had to run. */
    times: number;
    at: number;
    /** Until when we stay away, or -1 when we have not given up on it. */
    until: number;
    radius: number;
}

/** Sent by the game to people who have been doing the same thing for too long. They come for one person only. */
export const isRandomEvent = (npc: Npc): boolean => npcDebugName(npc.type).startsWith('macro_');

/** Being attacked while busy with something else. */
export default class Trouble {
    private grudges: Grudge[] = [];
    /** Whoever hurt us last, for the epitaph. */
    lastFoe: { foe: Foe; at: number } | null = null;

    constructor(private readonly bot: Bot) {}

    /** The player who hit us in the last few seconds. We do not forget about them when they stop to eat, or lose us for a moment. */
    get assailant(): Player | null {
        const { bot, lastFoe } = this;
        const isFresh = lastFoe !== null && World.currentTick - lastFoe.at < 8;
        return isFresh && lastFoe.foe instanceof Player && bot.eyes.sees(lastFoe.foe) && !isDown(lastFoe.foe) ? lastFoe.foe : null;
    }

    reset(): void {
        this.grudges = [];
        this.lastFoe = null;
    }

    /** Whether we learned the hard way to stay away from a place. */
    shuns(place: Place): boolean {
        const now = World.currentTick;
        return this.grudges.some(grudge => grudge.until > now && grudge.level === place.level && distance(grudge, place) <= grudge.radius);
    }

    /** Stays away from a place for half an hour. */
    shun(place: Place, radius: number = 16): void {
        this.grudges = this.grudges.filter(grudge => grudge.until > World.currentTick || World.currentTick - grudge.at < 2000);
        this.grudges.push({ x: place.x, z: place.z, level: place.level, times: 0, at: World.currentTick, until: World.currentTick + 3000, radius });
    }

    /** We got hurt. Is there something that we have to do about it? */
    perceive(): void {
        const { bot } = this;
        const foes = attackers(bot);
        if (foes.length > 0) {
            this.lastFoe = { foe: foes.find(foe => foe instanceof Player) ?? foes[0], at: World.currentTick };
        }
        if (bot.mind.has('trouble') || bot.mind.rank >= Priority.DANGER || isDown(bot.player)) {
            return;
        }
        const foe = foes.find(foe => !this.isExpected(foe));
        if (foe) {
            bot.mind.interrupt({ name: 'trouble', priority: Priority.DANGER, ttl: 5, flow: () => (foe instanceof Npc ? this.faceMonster(foe) : this.facePlayer(foe)) });
        } else if (foes.length === 0) {
            this.leaveTheSmoke();
        }
    }

    /** Whether this fight is part of the plan, so that whoever made the plan deals with it. */
    private isExpected(foe: Foe): boolean {
        const { bot } = this;
        const tags = bot.life.activity?.tags ?? [];
        const inCompany = bot.mind.focus?.priority === Priority.PARTY;
        if (foe instanceof Player) {
            // outside the wilderness people only hit each other when they agreed on it
            return inCompany || tags.includes('pvp') || !isWilderness(bot.player.x, bot.player.z);
        }
        if (isRandomEvent(foe)) {
            return opponentOf(bot) === foe;
        }
        if (inCompany || opponentOf(bot) !== null) {
            return true;
        }
        if (tags.includes('combat') && (tags.includes('social') || sizeUp(bot, foe).ratio >= 0.7)) {
            // whoever goes out to fight knows what to expect there, and those who go after something big do so together
            return true;
        }
        // whoever is passing through, or came to pick something up, keeps running
        return (bot.legs.isTravelling || bot.mind.focus?.name === 'grave') && health(bot) > 0.25;
    }

    /** A trapped chest fills the air around it with gas for a minute. */
    private leaveTheSmoke(): void {
        const { bot } = this;
        const gas = LocType.getId('chest_macro_gas');
        const chest = bot.eyes.loc(loc => loc.type === gas, 1);
        if (chest) {
            bot.mind.interrupt({
                name: 'trouble',
                priority: Priority.DANGER,
                ttl: 5,
                *flow() {
                    bot.cortex.journal.add('the chest was trapped, there is poisonous gas coming out of it');
                    yield* runFrom(bot, { x: chest.x, z: chest.z, level: chest.level }, 4);
                    yield* until(() => !chest.isActive || chest.type !== gas, 110);
                }
            });
        }
    }

    // ---- monsters

    private *faceMonster(npc: Npc): Flow<void> {
        const { bot } = this;
        const { journal } = bot.cortex;
        const type = NpcType.get(npc.type);
        const event = isRandomEvent(npc);
        const who = type.vislevel > 0 ? `${withArticle(npcName(npc.type).toLowerCase())} (level ${type.vislevel})` : withArticle(npcName(npc.type).toLowerCase());
        const { doing } = this;
        const chances = () => sizeUpAll(bot, [npc, ...attackers(bot).filter(foe => foe !== npc)]);
        const outlook = chances();
        bot.trace('trouble', `${npcDebugName(npc.type)} at ${health(bot).toFixed(2)} health, chances ${outlook.toFixed(2)}`);

        if (npcDebugName(npc.type) === 'macro_dwarf') {
            // he is only angry because we did not talk to him
            yield* greet(bot, npc);
            return;
        }

        yield* rest(bot.between(1, 2));
        if (outlook >= this.nerve) {
            journal.add(`${who} attacked you${doing}, so you fight back`);
            const weapon = betterWeapon(bot);
            if (weapon) {
                yield* wear(bot, weapon.id);
            }
            // some of them are hard to hit, and a dozen misses in a row are no reason to run
            const result = yield* fight(bot, npc, { patience: 60, unless: () => health(bot) < 0.4 && rations(bot) === 0 && chances() < this.nerve });
            if (result === 'won') {
                journal.add(`you killed the ${npcName(npc.type).toLowerCase()} that attacked you`);
                yield* loot(bot, { radius: 3, corpse: npc });
                yield* patchUp(bot);
                return;
            }
            if (!isInCombat(bot)) {
                return;
            }
        }

        journal.add(`${who} attacked you${doing} and you ran for it`);
        yield* this.outrun(npc, event);
        if (!event && !isDown(bot.player)) {
            this.blame({ x: npc.startX, z: npc.startZ, level: npc.startLevel }, npcName(npc.type).toLowerCase(), outlook);
        }
    }

    /** What they caught us at, for in a sentence. */
    private get doing(): string {
        const { life } = this.bot;
        return life.activity ? ` while you were ${life.doing}` : '';
    }

    /** How good our chances have to be before we stand our ground. */
    private get nerve(): number {
        return 2 - this.bot.persona.bravery;
    }

    /** Gets away from a monster. They do not go far from where they live. */
    private *outrun(npc: Npc, event: boolean): Flow<void> {
        const { bot } = this;
        const type = NpcType.get(npc.type);
        const lair = { x: npc.startX, z: npc.startZ, level: npc.startLevel };
        const radius = event ? 12 : Math.min(25, Math.max(8, type.maxrange + type.attackrange + 3));
        const gone = () => !npc.isActive || npc.target !== bot.player;

        if (!(yield* runFrom(bot, lair, radius)) && !gone()) {
            // nowhere to hide around here, so all the way to where people are
            const bank = nearestBank(bot);
            if (!bank || !(yield* bot.legs.goTo(bank, { radius: 3, unless: () => gone() && !isInCombat(bot) }))) {
                // with our back against the wall
                yield* fight(bot, npc);
            }
        }
        yield* patchUp(bot);
        if (event) {
            // it only gives up when we stay away for a while
            yield* until(() => !npc.isActive, 45);
        }
    }

    /** Remembers where we got hurt, and gives up on a place where that keeps happening. */
    private blame(lair: Place, name: string, chances: number): void {
        const { bot } = this;
        const now = World.currentTick;
        const known = this.grudges.find(grudge => grudge.level === lair.level && distance(grudge, lair) <= 12 && now - grudge.at < 2000);
        const grudge = known ?? { ...lair, times: 0, at: now, until: -1, radius: 16 };
        if (!known) {
            this.grudges.push(grudge);
        }
        grudge.times++;
        grudge.at = now;
        // there is no point in coming back for more when we never had a chance
        const patience = chances < 0.25 ? 0 : Math.round(bot.persona.bravery) + (chances > 0.5 ? 1 : 0);
        if (grudge.times > patience || health(bot) < 0.6) {
            grudge.until = now + 3000;
            grudge.times = 0;
            this.giveUp(`${plural(name)} keep attacking you at ${placeName(lair)}, so you gave up on that place: it is too dangerous for you`);
        }
    }

    private giveUp(why: string): void {
        const { bot } = this;
        bot.trace('trouble', why);
        bot.cortex.journal.add(why);
        bot.life.stop();
    }

    // ---- players

    private *facePlayer(foe: Player): Flow<void> {
        const { bot } = this;
        const { cortex, eyes } = bot;
        const name = foe.displayName;
        const { doing } = this;
        const chances = sizeUp(bot, foe);
        bot.trace('trouble', `${name} at ${health(bot).toFixed(2)} health, chances ${chances.ratio.toFixed(2)}`);

        // some people have to prove themselves, others are gone before they know who it was
        const stands = chances.ratio >= 1.7 - bot.persona.bravery * 1.2;
        cortex.journal.add(`${name} (level ${foe.combatLevel}) attacked you in the wilderness${doing}, so you ${stands ? 'fight back' : 'run'}`);
        cortex.ponder(`${name} (level ${foe.combatLevel}, you are level ${bot.player.combatLevel}) just attacked you in the wilderness. You are already ${stands ? 'fighting back' : 'running away'}.`, Urgency.ALARM);
        bot.memory.feel(name, -0.3);

        yield* rest(1);
        if (stands) {
            const weapon = betterWeapon(bot);
            if (weapon) {
                yield* wear(bot, weapon.id);
            }
            const losing = () => health(bot) < 0.45 && rations(bot) === 0 && sizeUp(bot, foe).ratio < 1.2 - bot.persona.bravery;
            if ((yield* fightPlayer(bot, foe, losing)) === 'won') {
                cortex.journal.add(`you killed ${name}, who had attacked you`);
                cortex.ponder(`You just killed ${name}, who had attacked you.`, Urgency.ALARM, { delay: 1 });
                yield* until(() => !eyes.sees(foe) || !isDown(foe), 10);
                yield* loot(bot, { radius: 3 });
                yield* patchUp(bot);
                return;
            }
        }

        if (attackers(bot).length === 0 && !eyes.sees(foe)) {
            return;
        }
        if (yield* leaveWilderness(bot)) {
            cortex.journal.add(`you got away from ${name}`);
            yield* patchUp(bot);
            this.shun(bot.legs.here, 60);
            this.giveUp(`you stay away from there for now, because ${name} is still around`);
        }
    }
}

const plural = (name: string): string => (name.endsWith('s') ? name : `${name}s`.replace(/([^f])fs$/, '$1ves'));
