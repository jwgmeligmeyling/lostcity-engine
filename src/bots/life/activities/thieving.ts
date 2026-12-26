import { Spot, spot as spotCalled, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { locId, npcDebugName } from '#/bots/ids.js';
import { Activity, Session } from '#/bots/life/Activity.js';
import { findTarget, placesFor } from '#/bots/life/targets.js';
import WorldNav from '#/bots/nav/WorldNav.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { nearestBank } from '#/bots/skills/bank.js';
import { attackers, fight, health, rations } from '#/bots/skills/fight.js';
import { bankLoot, bankOf, isAtSpot } from '#/bots/skills/gather.js';
import { eatUp, packFood } from '#/bots/skills/provisions.js';
import { chooseSpot } from '#/bots/skills/spots.js';
import NpcType from '#/cache/config/NpcType.js';
import Loc from '#/engine/entity/Loc.js';
import Npc from '#/engine/entity/Npc.js';
import { NpcMode } from '#/engine/entity/NpcMode.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import { isLineOfSight, reachedLoc } from '#/engine/GameMap.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';

/** Somebody or something to steal from. */
interface Mark {
    name: string;
    /** Other things that people call it. */
    aka?: string[];
    level: number;
    /** What we are doing, to follow "you are". */
    doing: string;
    /** People with pockets, by debug name. */
    pockets?: string[];
    /** Most hitpoints lost when they notice. */
    slap?: number;
    /** A market stall, and who should not be looking. */
    stall?: { loc: string; owner: string; guards: string[] };
    /** A chest that is trapped, and where it stands. */
    chest?: { loc: string; at: Spot };
}

const MARKET_GUARDS = ['ardougne_guard', 'knight_of_ardougne', 'knight_of_ardougne2'];
const PALADINS = ['paladin', 'ardougne_paladin2'];
const stall = (loc: string, owner: string, guards: string[]) => ({ loc: `${loc}_stealing`, owner, guards });

/** Chests that somebody left in the locked houses next to the market. */
const chest = (loc: string, house: string, x: number, z: number, level: number) => ({
    loc,
    at: { ...spotCalled('thieve_ardougne_stalls'), id: `thieve_${loc}`, name: `the ${house} house next to the Ardougne market`, x, z, level, radius: 2, counts: { [loc]: 1 }, famous: false }
});

/** Hardest first. */
const MARKS: Mark[] = [
    { name: 'heroes', aka: ['hero'], level: 80, doing: 'pickpocketing heroes', pockets: ['hero'], slap: 4 },
    { name: 'gem stall', level: 75, doing: 'stealing from the gem stall', stall: stall('gem_stall', 'gem_merchant', [...MARKET_GUARDS, ...PALADINS]) },
    { name: 'paladins', level: 70, doing: 'pickpocketing paladins', pockets: PALADINS, slap: 3 },
    { name: 'watchmen', aka: ['watchman'], level: 65, doing: 'pickpocketing watchmen', pockets: ['yanille_watchman'], slap: 3 },
    { name: 'spice stall', level: 65, doing: 'stealing from the spice stall', stall: stall('spice_stall', 'spice_merchant', [...MARKET_GUARDS, ...PALADINS]) },
    { name: 'knights of Ardougne', aka: ['ardougne knight'], level: 55, doing: 'pickpocketing knights', pockets: ['knight_of_ardougne', 'knight_of_ardougne2'], slap: 3 },
    { name: 'silver stall', level: 50, doing: 'stealing from the silver stall', stall: stall('silver_stall', 'silver_merchant', [...MARKET_GUARDS, ...PALADINS]) },
    { name: 'chest with 50 coins', aka: ['50 coin chest'], level: 43, doing: 'robbing a chest', chest: chest('chest_50_coins', 'southern', 2672, 3299, 1) },
    { name: 'guards', level: 40, doing: 'pickpocketing guards', pockets: ['guard1', 'guard2', 'ardougne_guard'], slap: 2 },
    { name: 'fur stall', level: 35, doing: 'stealing from the fur stall', stall: stall('fur_stall', 'fur_merchant', MARKET_GUARDS) },
    { name: 'nature rune chest', aka: ['nat chest', 'nature chest'], level: 28, doing: 'robbing the nature rune chest', chest: chest('chest_nature_rune', 'southern', 2672, 3301, 1) },
    { name: 'Al Kharid warriors', aka: ['warriors'], level: 25, doing: 'pickpocketing warriors', pockets: ['al_kharid_warrior'], slap: 2 },
    { name: 'silk stall', level: 20, doing: 'stealing silk', stall: stall('silk_stall', 'silk_merchant', MARKET_GUARDS) },
    { name: 'coin chest', aka: ['trapped chest', '10 coin chest'], level: 13, doing: 'robbing a chest', chest: chest('chest_10_coins', 'northern', 2674, 3307, 0) },
    { name: 'farmers', level: 10, doing: 'pickpocketing farmers', pockets: ['farmer1'], slap: 1 },
    { name: 'cake stall', aka: ['bakers stall', 'bread stall'], level: 5, doing: 'stealing cakes', stall: stall('bakers_stall', 'baker_merchant', ['ardougne_guard']) },
    { name: 'tea stall', level: 5, doing: 'stealing tea', stall: { loc: 'tea_stall', owner: 'tea_seller', guards: [] } },
    { name: 'men and women', aka: ['men', 'man', 'women', 'woman', 'people'], level: 1, doing: 'pickpocketing people', pockets: ['man', 'man2', 'man3', 'woman', 'woman2', 'woman3'], slap: 1 }
];

const BY_NAME = MARKS.flatMap(mark => [mark.name, ...(mark.aka ?? [])].map(name => ({ name, mark })));

/** Where there is anything to steal of this kind. */
function spotsFor(mark: Mark): Spot[] {
    if (mark.pockets) {
        return [...spotsOf('thieve', ...mark.pockets), ...spotsOf('monster', ...mark.pockets)].filter((spot, index, all) => !spot.wilderness && all.findIndex(other => other.x === spot.x && other.z === spot.z) === index);
    }
    return mark.chest ? [mark.chest.at] : spotsOf('thieve', mark.stall!.loc);
}

const level = (bot: Bot) => bot.player.baseLevels[PlayerStat.THIEVING];
const marksFor = (bot: Bot) => (Environment.node.members ? MARKS.filter(mark => mark.level <= level(bot)) : []);

/** What each bot is after, to be able to tell people. */
const stealing: WeakMap<Bot, { mark: Mark; place: string }> = new WeakMap();

const thieving: Activity = {
    name: 'thieving',
    tags: ['skilling', 'money'],
    skill: PlayerStat.THIEVING,

    targets: bot => marksFor(bot).map(mark => mark.name),
    appeal: () => (Environment.node.members ? 0.8 : 0),
    describe(bot) {
        const now = stealing.get(bot);
        return now ? `${now.mark.doing} at ${now.place}` : 'looking for somebody to rob';
    },

    *run(bot, session) {
        const { order } = session;
        if (!Environment.node.members) {
            return session.fail('thieving is only for members');
        }

        const options = marksFor(bot);
        if (order.target) {
            const wish = findTarget(
                BY_NAME.filter(({ mark }) => options.includes(mark)),
                ({ name }) => name,
                order.target
            );
            const dream = wish ?? findTarget(BY_NAME, ({ name }) => name, order.target);
            if (!dream) {
                return session.fail(`you can not steal from "${order.target}", but you could try ${options.map(mark => mark.name).join(', ')}`);
            }
            if (!wish) {
                return session.fail(`you need level ${dream.mark.level} thieving for ${dream.mark.name} and have ${level(bot)}`);
            }
            options.splice(0, options.length, wish.mark);
        } else if (options.length > 1 && bot.chance(0.35)) {
            // the hardest ones pay best, the ones below that hurt less
            options.unshift(...options.splice(1, 1));
        }

        for (const mark of options.slice(0, 4)) {
            const spot = chooseSpot(bot, placesFor(order, spotsFor(mark)));
            if (spot) {
                stealing.set(bot, { mark, place: spot.name });
                yield* rob(bot, session, mark, spot);
                stealing.delete(bot);
                return;
            }
        }
        session.fail(`there is nobody to rob${order.place ? ` near ${order.place.name}` : ''}, or it is too crowded`);
    }
};

/** Keeps stealing from the same people until we have had enough. */
function* rob(bot: Bot, session: Session, mark: Mark, spot: Spot): Flow<void> {
    const { pack } = bot;
    const { order } = session;
    const bank = bankOf(bot, spot);
    let taken = 0;
    let misfortune = 0;

    if (mark.level >= 25 && rations(bot) < 40) {
        yield* packFood(bot, 60);
    }

    while (session.going && taken < (order.amount ?? Infinity)) {
        if (yield* dealWithTrouble(bot)) {
            continue;
        }
        if (isFrail(bot, mark)) {
            yield* recover(bot);
            if (isFrail(bot, mark)) {
                return session.enough(`you stole ${times(taken)} while ${mark.doing} at ${spot.name}, and stopped because you were almost dead and out of food`);
            }
        }
        if (pack.free < (mark.stall ? 1 : 2)) {
            if (!(yield* bankLoot(bot, [], bank)) || pack.isFull) {
                return session.fail('your inventory is full and you could not get to a bank');
            }
        }
        if (!isAtSpot(bot, spot) && !(yield* bot.legs.goTo(spot, { radius: Math.min(spot.radius, 8) }))) {
            return session.fail(`you could not get to ${spot.name}`);
        }

        const outcome = yield* mark.pockets ? pickPocket(bot, mark.pockets, spot) : mark.stall ? raidStall(bot, mark.stall, spot) : robChest(bot, mark.chest!.loc, spot);
        if (outcome === 'got it') {
            taken++;
            misfortune = 0;
        } else if (outcome === 'nothing' && ++misfortune > 60) {
            return session.fail(`you were ${mark.doing} at ${spot.name}, but there was nothing to get there`);
        }
        yield* rest(bot.chance(0.05 + bot.attention.absorption * 0.1) ? bot.between(3, 7) : 1);
    }

    if (mark.stall && !pack.isFull && pack.items().length > 0) {
        yield* bankLoot(bot, [], bank);
    }
    session.enough(`you stole ${times(taken)} while ${mark.doing} at ${spot.name}`);
}

const times = (count: number) => (count === 0 ? 'nothing' : count === 1 ? 'once' : `${count} times`);

/** What came of one attempt. 'caught' has its own cure: wait. */
type Outcome = 'got it' | 'caught' | 'nothing';

function* pickPocket(bot: Bot, pockets: string[], spot: Spot): Flow<Outcome> {
    const { eyes, hands, senses, legs } = bot;
    const victim = eyes.npc(npc => pockets.includes(npcDebugName(npc.type)) && eyes.isAlive(npc) && distance(npc, spot) <= spot.radius + 6 && !isFighting(npc) && (eyes.canSee(npc) || eyes.distanceTo(npc) <= 6));
    if (!victim) {
        // they wander, so let us do the same
        yield* legs.goTo({ x: spot.x + bot.between(-4, 4), z: spot.z + bot.between(-4, 4), level: spot.level }, { radius: 3, timeout: 20 });
        yield* rest(bot.between(1, 4));
        return 'nothing';
    }

    yield* hands.free();
    const clicked = World.currentTick;
    const told = (what: RegExp) => senses.wasTold(what, World.currentTick - clicked);
    if (!hands.useNpc(victim, 'pickpocket')) {
        yield* rest(1);
        return 'nothing';
    }
    yield* until(() => told(/you pick |you fail to pick|can't pickpocket|too late|can't reach|you need level/i), eyes.distanceTo(victim) * 2 + 6);

    if (told(/you pick /i)) {
        return 'got it';
    }
    if (told(/you fail to pick/i)) {
        // seeing stars. Clicking does not help, though most people try
        yield* rest(bot.between(8, 11));
        return 'caught';
    }
    if (told(/can't reach/i)) {
        yield* legs.goTo({ x: victim.x, z: victim.z, level: victim.level }, { radius: 1, timeout: 30 });
    } else if (told(/during combat/i)) {
        yield* rest(3);
    }
    return 'nothing';
}

const isFighting = (npc: Npc) => npc.target !== null && npc.targetOp === NpcMode.OPPLAYER2;

function* raidStall(bot: Bot, { loc, owner, guards }: NonNullable<Mark['stall']>, spot: Spot): Flow<Outcome> {
    const { eyes, legs, player } = bot;
    const type = locId(loc);
    const stalls = eyes.locs(candidate => candidate.type === type, spot.radius + 4, spot);
    if (stalls.length === 0) {
        // sold out, or rather: robbed
        yield* rest(bot.between(1, 3));
        return 'caught';
    }

    const watched = (place: Place) => isWatched(bot, place, owner, guards);
    const ways = stalls.flatMap(candidate => standsAt(candidate).map(place => ({ candidate, place })));
    const way = ways.filter(({ place }) => !watched(place)).reduce<(typeof ways)[number] | null>((best, next) => (!best || eyes.distanceTo(next.place) < eyes.distanceTo(best.place) ? next : best), null);
    if (!way) {
        // act natural
        yield* rest(bot.between(2, 5));
        return 'caught';
    }
    if (!(yield* legs.goTo(way.place, { timeout: 60, unless: () => watched(way.place) || !eyes.stillThere(way.candidate, type) }))) {
        yield* rest(1);
        return 'caught';
    }
    if (watched(player)) {
        yield* rest(bot.between(1, 3));
        return 'caught';
    }
    return yield* tryLoc(bot, way.candidate);
}

/** The tiles from which we can reach into a stall. */
function standsAt(loc: Loc): Place[] {
    const places: Place[] = [];
    for (let x = loc.x - 1; x <= loc.x + loc.width; x++) {
        for (let z = loc.z - 1; z <= loc.z + loc.length; z++) {
            if (WorldNav.canStand(x, z, loc.level) && reachedLoc(loc.level, x, z, loc.x, loc.z, loc.width, loc.length, 1, loc.angle, loc.shape, 0)) {
                places.push({ x, z, level: loc.level });
            }
        }
    }
    return places;
}

/** Whether the owner or a guard would see us steal from here. They look no further than five tiles. */
function isWatched(bot: Bot, place: Place, owner: string, guards: string[]): boolean {
    return bot.eyes.npcs(npc => distance(npc, place) <= 5 && (npcDebugName(npc.type) === owner || guards.includes(npcDebugName(npc.type))) && isLineOfSight(place.level, npc.x, npc.z, place.x, place.z)).length > 0;
}

function* robChest(bot: Bot, chest: string, spot: Spot): Flow<Outcome> {
    const type = locId(chest);
    const loc = bot.eyes.loc(candidate => candidate.type === type, spot.radius + 4, spot);
    if (!loc) {
        // it has to be filled again first
        yield* rest(bot.between(2, 5));
        return 'caught';
    }
    const way = bot.eyes.nearest(standsAt(loc).filter(place => bot.legs.canReach(place)));
    if (!way || !(yield* bot.legs.goTo(way, { timeout: 100 }))) {
        return 'nothing';
    }
    return yield* tryLoc(bot, loc);
}

/** Puts our hand in a stall or chest, and waits to see whether that was worth it. */
function* tryLoc(bot: Bot, loc: Loc): Flow<Outcome> {
    const { hands, player } = bot;
    const before = player.stats[PlayerStat.THIEVING];
    const robbed = () => player.stats[PlayerStat.THIEVING] > before;
    yield* hands.free();
    if (!hands.useLoc(loc, 2)) {
        yield* rest(1);
        return 'nothing';
    }
    yield* until(() => robbed() || (player.target !== loc && !player.delayed), 16);
    yield* hands.free();
    return robbed() ? 'got it' : 'nothing';
}

/** Whether the next slap in the face could be the last. */
function isFrail(bot: Bot, mark: Mark): boolean {
    return bot.player.levels[PlayerStat.HITPOINTS] <= Math.max((mark.slap ?? 0) + 2, bot.player.baseLevels[PlayerStat.HITPOINTS] * 0.15);
}

/** Eats something, gets something to eat, or else takes a break until it stops hurting. */
function* recover(bot: Bot): Flow<void> {
    yield* eatUp(bot, 0.8);
    if (health(bot) < 0.5 && (yield* packFood(bot, bot.player.baseLevels[PlayerStat.HITPOINTS] * 1.5))) {
        yield* eatUp(bot, 0.8);
    }
    if (health(bot) < 0.4) {
        yield* until(() => health(bot) >= 0.5, bot.between(150, 300));
    }
}

/** Handles guards that caught us. Returns whether there was anything to handle. */
function* dealWithTrouble(bot: Bot): Flow<boolean> {
    const { player, senses, legs } = bot;
    const foe = attackers(bot).find(other => other instanceof Npc) as Npc | undefined;
    if (!foe) {
        return false;
    }

    const strong = player.combatLevel > NpcType.get(foe.type).vislevel * 1.3 + 5;
    if (strong && health(bot) > 0.4) {
        yield* fight(bot, foe, { unless: () => health(bot) < 0.3 && rations(bot) === 0, patience: 12 });
        return true;
    }
    // they lose interest when we run far enough
    const bank = nearestBank(bot);
    if (bank) {
        yield* legs.goTo(bank, { radius: 6, timeout: 80, unless: () => World.currentTick - senses.lastHurt > 8 });
    }
    yield* rest(bot.between(4, 9));
    return true;
}

export default [thieving];
