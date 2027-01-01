import Crowd from '#/bots/atlas/Crowd.js';
import { Spot, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { distance } from '#/bots/body/Eyes.js';
import { objDebugName, objId, objName } from '#/bots/ids.js';
import { Activity, Session } from '#/bots/life/Activity.js';
import { findTarget, placesFor } from '#/bots/life/targets.js';
import { findQuarry } from '#/bots/lore/monsters.js';
import { Flow, rest } from '#/bots/nervous/Flow.js';
import { nearestBank, restock } from '#/bots/skills/bank.js';
import { buryBones, fight, findPrey, loot, take } from '#/bots/skills/fight.js';
import { bankTrip, calledAway, travel } from '#/bots/skills/gather.js';
import { HOPELESS, planFor } from '#/bots/skills/hunt.js';
import { chooseSpot } from '#/bots/skills/spots.js';
import type Obj from '#/engine/entity/Obj.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

/** Everything worth burying, the best first. */
const BONES = ['dragon_bones', 'babydragon_bones', 'big_bones', 'bat_bones', 'wolf_bones', 'bones'];
/** Where people kill things all day without looking at what is left of them. */
const FIELDS = ['cows', 'chickens', 'goblins'];

const level = (bot: Bot) => bot.player.baseLevels[PlayerStat.PRAYER];
const nameOf = (bone: string) => objName(objId(bone)).toLowerCase();
const ownedBones = (bot: Bot) => BONES.filter(bone => bot.pack.owned(bone) > 0);

const doings: WeakMap<Bot, string> = new WeakMap();

const burying: Activity = {
    name: 'burying bones',
    tags: ['prayer', 'skilling', 'calm'],
    skill: PlayerStat.PRAYER,

    targets: bot => [...new Set([...ownedBones(bot), 'bones'])].map(nameOf),
    appeal(bot) {
        const stored = ownedBones(bot).reduce((total, bone) => total + bot.pack.owned(bone), 0);
        if (stored >= 10) {
            // protection from melee is what everybody wants, after that it is a matter of taste
            return Math.min(1, stored / 40) * (level(bot) < 43 ? 1 : 0.35);
        }
        return level(bot) < 20 && bot.player.combatLevel < 40 ? 0.15 : 0;
    },
    describe: bot => doings.get(bot) ?? 'looking for bones to bury',

    *run(bot, session) {
        const { pack } = bot;
        const { order } = session;
        const wish = order.target ? findTarget(BONES, nameOf, order.target) : null;
        if (order.target && !wish) {
            return session.fail(`you can not bury ${order.target}`);
        }
        const kinds = (wish ? [wish] : BONES).filter(bone => pack.owned(bone) > 0);
        const before = bot.player.stats[PlayerStat.PRAYER];
        let buried = 0;
        try {
            if (kinds.reduce((total, bone) => total + pack.owned(bone), 0) >= Math.min(10, order.amount ?? 10)) {
                buried = yield* buryStock(bot, session, kinds);
            } else if (wish && wish !== 'bones') {
                return session.fail(`you have no ${nameOf(wish)}, and nobody leaves those lying around`);
            } else {
                buried = yield* collect(bot, session);
            }
        } finally {
            doings.delete(bot);
        }
        if (buried > 0) {
            session.enough(`you buried ${buried} bones for ${Math.round((bot.player.stats[PlayerStat.PRAYER] - before) / 10)} prayer experience`);
        } else if (!calledAway(session)) {
            session.fail('you did not find any bones');
        }
    }
};

/** Buries what is in the bank, load by load, right in front of it. */
function* buryStock(bot: Bot, session: Session, kinds: readonly string[]): Flow<number> {
    const { pack } = bot;
    const limit = session.order.amount ?? Infinity;
    const carried = () => kinds.reduce((total, bone) => total + pack.count(bone), 0);
    let buried = 0;
    while (session.going && buried < limit) {
        if (carried() === 0) {
            const bank = nearestBank(bot);
            const next = kinds.find(bone => pack.banked(bone) > 0);
            if (!next || !bank) {
                break;
            }
            doings.set(bot, `getting ${nameOf(next)} from the bank`);
            if (!(yield* travel(bot, session, bank, 3)) || !(yield* restock(bot, [{ item: next, amount: limit - buried < 28 ? limit - buried : 'fill' }], bank))) {
                break;
            }
        }
        doings.set(bot, `burying ${nameOf(kinds.find(bone => pack.has(bone)) ?? 'bones')}`);
        const count = yield* buryBones(bot, { limit: limit - buried, unless: () => !session.going });
        if (count === 0) {
            break;
        }
        buried += count;
        yield* rest(bot.between(1, 4));
    }
    return buried;
}

/** Follows in the footsteps of those who kill cows for their hides, and lends a hand when nobody does. */
function* collect(bot: Bot, session: Session): Flow<number> {
    const { eyes, pack } = bot;
    const { order } = session;
    const limit = order.amount ?? Infinity;
    const quarries = FIELDS.map(name => findQuarry(name)!).filter(quarry => (planFor(bot, quarry)?.merit ?? 0) >= HOPELESS);
    const herds = quarries.flatMap(quarry => quarry.npcs);
    const fields = placesFor(order, spotsOf('monster', ...herds));
    // the more people are busy killing, the more there is to find
    const spot = chooseSpot(bot, fields, { capacity: () => 1000, weight: field => 0.2 + Crowd.at(field.id) });
    if (!spot) {
        session.fail('there is no good place to look for bones');
        return 0;
    }
    // this is not about the monsters, so do not take up their space
    Crowd.leave(bot.player.username);

    const isBone = (obj: Obj) => BONES.includes(objDebugName(obj.type));
    const refused: Set<Obj> = new Set();
    let buried = 0;
    let found = World.currentTick;
    while (session.going && buried < limit && World.currentTick - found <= 250) {
        if (pack.free < 5 && !BONES.some(bone => pack.has(bone))) {
            doings.set(bot, 'putting your things in the bank to have room for bones');
            if (!(yield* bankTrip(bot, session, []))) {
                if (session.going) {
                    session.fail('you could not get to a bank');
                }
                break;
            }
            found = World.currentTick;
        }
        doings.set(bot, `picking up bones at ${spot.name} to bury them`);
        if (!eyes.at(spot, spot.radius + 5)) {
            if (!(yield* travel(bot, session, spot, Math.max(3, spot.radius - 5)))) {
                break;
            }
            found = World.currentTick;
        }

        const near = pack.isFull ? null : eyes.obj(obj => isBone(obj) && !refused.has(obj) && distance(obj, spot) <= spot.radius + 5 && bot.legs.canReach(obj), 15);
        if (near) {
            if (yield* fetch(bot, session, near)) {
                found = World.currentTick;
            } else {
                refused.add(near);
            }
        } else if (!pack.isFull) {
            const prey = World.currentTick - found > 25 ? findPrey(bot, herds, spot.radius, spot) : null;
            if (prey && (yield* fight(bot, prey, { unless: () => !session.going })) === 'won') {
                yield* loot(bot, { corpse: prey, match: isBone });
                found = World.currentTick;
            } else if (!prey) {
                yield* wanderAbout(bot, spot);
            }
        }
        // some do it one by one, others wait until their pockets are full
        if (pack.isFull || !near || bot.chance(0.4)) {
            buried += yield* buryBones(bot, { limit: limit - buried, unless: () => !session.going });
        }
        yield* rest(1);
    }
    return buried;
}

/** Picks up something from the ground, also when there is a gate to open on the way there. */
function* fetch(bot: Bot, session: Session, obj: Obj): Flow<boolean> {
    const isOver = () => !session.going || !obj.isValid(bot.player.hash64);
    return (yield* take(bot, obj)) || (!isOver() && (yield* bot.legs.goTo(obj, { timeout: 60, unless: isOver })) && (yield* take(bot, obj)));
}

function* wanderAbout(bot: Bot, spot: Spot): Flow<void> {
    const reach = Math.max(2, spot.radius - 3);
    const corner = { x: spot.x + bot.between(-reach, reach), z: spot.z + bot.between(-reach, reach), level: spot.level };
    yield* bot.legs.goTo(bot.legs.canReach(corner) ? corner : spot, { radius: 2, timeout: 30 });
    yield* rest(bot.between(2, 8));
}

export default [burying];
