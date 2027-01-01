import { Bank, BANKS } from '#/bots/atlas/banks.js';
import type Bot from '#/bots/Bot.js';
import { distance } from '#/bots/body/Eyes.js';
import { objId, objName } from '#/bots/ids.js';
import { Activity, Session } from '#/bots/life/Activity.js';
import { findTarget } from '#/bots/life/targets.js';
import { foods } from '#/bots/Lore.js';
import { canWear } from '#/bots/lore/equipment.js';
import { worth } from '#/bots/lore/prices.js';
import { castsLeft, HIGH_ALCHEMY, runesFor, Spell, stavesFor, TELEPORTS } from '#/bots/lore/spells.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Load, nearestBank, restock } from '#/bots/skills/bank.js';
import { bankLoot, calledAway, travel } from '#/bots/skills/gather.js';
import { bestOutfit, wear } from '#/bots/skills/gear.js';
import ObjType from '#/cache/config/ObjType.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';

const level = (bot: Bot) => bot.player.baseLevels[PlayerStat.MAGIC];

/** The staff we own that saves the most runes on a spell, when it is allowed in our hands. */
function staffFor(bot: Bot, spell: Spell): string | null {
    const [rune] = Object.entries(spell.runes).sort((a, b) => b[1] - a[1])[0];
    return stavesFor(rune).find(name => bot.pack.owned(name) > 0 && canWear(bot.player, ObjType.get(objId(name)))) ?? null;
}

/** Everything it takes to cast a spell a number of times. */
function equipment(bot: Bot, spell: Spell, casts: number, staff: string | null): Load[] {
    const loads: Load[] = Object.entries(runesFor(spell, casts, staff)).map(([item, amount]) => ({ item, amount }));
    if (staff && !bot.pack.wears(staff)) {
        loads.push({ item: staff, amount: 1 });
    }
    return loads;
}

// ---- turning things into gold

/** Something that is worth more as gold than as itself. */
interface Surplus {
    type: ObjType;
    count: number;
    /** What the spell pays. */
    pays: number;
}

/** Things we would never throw into the fire. */
const TOOLS = /(?:_axe|_pickaxe|rune|coins|tinderbox|hammer|harpoon|cage)$/;

/** What we own that alchemy pays a decent price for, the best deals first. */
function surplus(bot: Bot): Surplus[] {
    const { pack } = bot;
    const wardrobe = new Set([...bestOutfit(bot, 'melee').values(), ...bestOutfit(bot, 'ranged').values(), ...bestOutfit(bot, 'magic').values()].map(type => type.id));
    const seen: Set<number> = new Set();
    const found: Surplus[] = [];
    for (const { items } of [pack.bank, pack.inventory]) {
        for (const item of items) {
            const type = item && ObjType.get(item.id);
            const plain = type && type.certtemplate !== -1 ? ObjType.get(type.certlink) : type;
            if (!plain || seen.has(plain.id)) {
                continue;
            }
            seen.add(plain.id);
            const notes = plain.certlink !== -1 && plain.certtemplate === -1 ? pack.count(plain.certlink) : 0;
            const count = pack.banked(plain.id) + pack.count(plain.id) + notes - (wardrobe.has(plain.id) ? 1 : 0);
            const pays = Math.floor(plain.cost * 0.6);
            if (count > 0 && pays >= 150 && plain.tradeable && !foods.has(plain.id) && !TOOLS.test(plain.debugname ?? '') && pays >= worth(plain.id) * 0.75) {
                found.push({ type: plain, count, pays });
            }
        }
    }
    bot.spend(20);
    return found.sort((a, b) => b.pays * Math.min(b.count, 100) - a.pays * Math.min(a.count, 100));
}

const nameOf = (type: ObjType) => objName(type.id).toLowerCase();
const plural = (type: ObjType) => nameOf(type).replace(/([^s])$/, '$1s');

/** What bots are up to, to be able to tell people. */
const doings: WeakMap<Bot, string> = new WeakMap();

/** Remembers what there is to melt down for a while, because counting everything in the bank is no small job. */
const inventories: WeakMap<Bot, { until: number; items: Surplus[] }> = new WeakMap();

function stock(bot: Bot): Surplus[] {
    const known = inventories.get(bot);
    if (known && known.until > World.currentTick) {
        return known.items;
    }
    const items = surplus(bot);
    inventories.set(bot, { until: World.currentTick + bot.between(200, 400), items });
    return items;
}

const alching: Activity = {
    name: 'high alching',
    tags: ['magic', 'skilling', 'calm', 'money'],
    skill: PlayerStat.MAGIC,

    targets: bot =>
        stock(bot)
            .slice(0, 8)
            .map(item => plural(item.type)),
    appeal(bot) {
        if (level(bot) < HIGH_ALCHEMY.level || castsLeft(bot, HIGH_ALCHEMY, 'everything', staffFor(bot, HIGH_ALCHEMY)) < 15) {
            return 0;
        }
        const count = stock(bot).reduce((total, item) => total + item.count, 0);
        return count < 5 ? 0 : Math.min(1, count / 40);
    },
    describe: bot => doings.get(bot) ?? 'getting your runes together for some alching',

    *run(bot, session) {
        const { pack, player } = bot;
        const { order } = session;
        if (level(bot) < HIGH_ALCHEMY.level) {
            return session.fail(`you need level ${HIGH_ALCHEMY.level} magic for high alchemy and have ${level(bot)}`);
        }
        const items = surplus(bot);
        const wish = order.target ? findTarget(items, item => nameOf(item.type), order.target) : null;
        if (order.target && !wish) {
            return session.fail(`you have no ${order.target} to spare, or they are worth more than what high alchemy pays`);
        }
        const chosen = wish ? [wish] : items.slice(0, 4);
        if (chosen.length === 0) {
            return session.fail('you have nothing that is worth more as gold');
        }

        const staff = staffFor(bot, HIGH_ALCHEMY);
        const casts = Math.min(
            castsLeft(bot, HIGH_ALCHEMY, 'everything', staff),
            order.amount ?? 600,
            chosen.reduce((total, item) => total + item.count, 0)
        );
        if (casts < 1) {
            return session.fail('you have no nature runes or fire runes left');
        }

        const bank = (order.place && BANKS.find(candidate => candidate.name === order.place!.name)) ?? nearestBank(bot, order.place ?? player);
        const loads = equipment(bot, HIGH_ALCHEMY, casts, staff);
        for (const { type, count } of chosen) {
            loads.push({ item: type.id, amount: Math.min(count, casts), noted: type.certlink !== -1, optional: true });
        }
        if (!(yield* stand(bot, session, bank, loads))) {
            return session.fail('you could not get your runes and things from the bank');
        }
        if (staff) {
            yield* wear(bot, staff);
        }

        let done = 0;
        let misses = 0;
        const before = pack.coins;
        const carried = () => pack.items(type => chosen.some(item => type.id === item.type.id || type.id === item.type.certlink));
        while (session.going && done < casts && misses < 5) {
            const target = carried()[0];
            if (!target || castsLeft(bot, HIGH_ALCHEMY) === 0) {
                break;
            }
            doings.set(bot, `casting high alchemy on ${plural(target.type.certtemplate !== -1 ? ObjType.get(target.type.certlink) : target.type)} at ${bank!.name}`);
            yield* bot.hands.free();
            const had = pack.count(target.id);
            bot.hands.castOnItem(`magic:${HIGH_ALCHEMY.name}`, target.slot);
            yield* until(() => pack.count(target.id) < had, 5);
            if (pack.count(target.id) < had) {
                done++;
                misses = 0;
            } else {
                misses++;
            }
            // it takes three clicks, and a mind that wanders
            yield* rest(bot.chance(0.04) ? bot.between(6, 30) : 1 + Math.floor(bot.random() * 2));
        }
        const earned = pack.coins - before;
        doings.set(bot, 'putting your gold in the bank');
        if (!calledAway(session)) {
            yield* bankLoot(bot, [], bank);
        }
        doings.delete(bot);
        inventories.delete(bot);
        if (done === 0) {
            return session.fail('the spell did not work');
        }
        session.enough(`you cast high alchemy ${done} times and got ${earned} coins for it`);
    }
};

/** Goes to a bank and takes what we need, to stay there. */
function* stand(bot: Bot, session: Session, bank: Bank | null, loads: Load[]): Flow<boolean> {
    return bank !== null && (yield* travel(bot, session, bank, 3)) && (yield* restock(bot, loads, bank));
}

// ---- spending law runes

/** Law runes that people keep for when they really need to be somewhere else. */
const RESERVE = 20;

/** The teleport that gives the most experience, out of those that we can do often enough to be worth the trouble. */
function bestTeleport(bot: Bot): (typeof TELEPORTS)[number] | null {
    const spells = TELEPORTS.filter(spell => spell.level <= level(bot) && (!spell.members || Environment.node.members));
    return spells.reverse().find(spell => castsLeft(bot, spell, 'everything', staffFor(bot, spell)) >= RESERVE * 2) ?? null;
}

const teleporting: Activity = {
    name: 'teleport training',
    tags: ['magic', 'skilling'],
    skill: PlayerStat.MAGIC,

    targets: bot => TELEPORTS.filter(spell => spell.level <= level(bot)).map(spell => spell.name.replace('_teleport', '')),
    // expensive, and not much to look at for the one who does it
    appeal: bot => (bestTeleport(bot) ? (bot.persona.archetype === 'mage' ? 0.4 : 0.08) : 0),
    describe: bot => doings.get(bot) ?? 'getting your runes together for some teleporting',

    *run(bot, session) {
        const { player } = bot;
        const { order } = session;
        const wish = order.target ? findTarget(TELEPORTS, spell => spell.name.replace('_', ' '), order.target) : bestTeleport(bot);
        if (!wish) {
            return session.fail(order.target ? `you do not know a spell to teleport to ${order.target}` : 'you do not have the runes to teleport all day');
        }
        if (wish.level > level(bot)) {
            return session.fail(`you need level ${wish.level} magic for that teleport and have ${level(bot)}`);
        }
        const staff = staffFor(bot, wish);
        const casts = Math.min(castsLeft(bot, wish, 'everything', staff), order.amount ?? 300);
        if (casts < 1) {
            return session.fail('you do not have the runes for that teleport');
        }
        if (!(yield* stand(bot, session, nearestBank(bot), equipment(bot, wish, casts, staff)))) {
            return session.fail('you could not get your runes from the bank');
        }
        if (staff) {
            yield* wear(bot, staff);
        }

        const town = wish.name.replace('_teleport', '');
        doings.set(bot, `casting the ${town} teleport over and over for the magic experience`);
        let done = 0;
        let misses = 0;
        while (session.going && done < casts && misses < 5 && castsLeft(bot, wish) > 0) {
            yield* bot.hands.free();
            const experience = player.stats[PlayerStat.MAGIC];
            bot.hands.press(`magic:${wish.name}`);
            yield* until(() => player.stats[PlayerStat.MAGIC] > experience && !player.delayed && distance(player, wish.to) < 12, 10);
            if (player.stats[PlayerStat.MAGIC] > experience) {
                done++;
                misses = 0;
            } else {
                misses++;
            }
            yield* rest(bot.chance(0.05) ? bot.between(6, 25) : bot.between(1, 3));
        }
        doings.delete(bot);
        if (done === 0) {
            return session.fail('the teleport did not work');
        }
        session.enough(`you teleported to ${town} ${done} times`);
    }
};

export default [alching, teleporting];
