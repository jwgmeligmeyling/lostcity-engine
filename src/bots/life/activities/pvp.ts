import { Bank } from '#/bots/atlas/banks.js';
import Crowd from '#/bots/atlas/Crowd.js';
import { Spot, spot as spotCalled, spotsOf } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { distance, Place } from '#/bots/body/Eyes.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { findPlayer, isHuman } from '#/bots/cortex/people.js';
import { Activity, Order, Session } from '#/bots/life/Activity.js';
import { leaveWilderness, patchUp } from '#/bots/life/events/escape.js';
import { sizeUp } from '#/bots/life/events/odds.js';
import { placesFor } from '#/bots/life/targets.js';
import { foods } from '#/bots/Lore.js';
import { isArena, isPit } from '#/bots/lore/arena.js';
import { CombatStyle, Slot } from '#/bots/lore/equipment.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { roundPrice, worth } from '#/bots/lore/prices.js';
import { isWilderness } from '#/bots/nav/WorldNav.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { isDown, isMulti, isSkulled, opponentOf, wildernessLevel } from '#/bots/party/assist.js';
import { bankById, closeBank, depositAll, Load, openBank, restock } from '#/bots/skills/bank.js';
import { battlePrayers, boostUp, devotion, ownedPotion, potionsFor, pray, stopPraying } from '#/bots/skills/boosts.js';
import { bout, vigour } from '#/bots/skills/bout.js';
import { fortune } from '#/bots/skills/deals.js';
import { adversary, arrange, challengers, DuelResult, duellingWith, pocketMoney, seeNurse, Terms } from '#/bots/skills/duels.js';
import { attackers, fight, health, isInCombat, rations, take, wants } from '#/bots/skills/fight.js';
import { bankLoot, bankOf, calledAway, getSupplies, travel } from '#/bots/skills/gather.js';
import { autocast, bestOutfit, chooseStyle, dress, fillQuiver, Kit, kitFor, styleOf, undress, weakestAim } from '#/bots/skills/gear.js';
import { journey } from '#/bots/skills/journey.js';
import { eatUp, packFood } from '#/bots/skills/provisions.js';
import { chooseSpot } from '#/bots/skills/spots.js';
import ObjType from '#/cache/config/ObjType.js';
import Npc from '#/engine/entity/Npc.js';
import type Obj from '#/engine/entity/Obj.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';

/** Below this fraction of our own level it is not a fight but a slaughter. */
const MERCY = 0.8;
/** Ticks without anybody to fight after which we call it a day. */
const BOREDOM = 700;

type Phase = 'preparing' | 'gathering' | 'travelling' | 'prowling' | 'fighting' | 'leaving';

/** A trip into the wilderness. */
interface Raid {
    spot: Spot;
    phase: Phase;
    kills: number;
    foe: string;
    /** Username, when it has to be somebody in particular. */
    wanted: string | null;
    /** People we leave alone for the time being, until when. */
    spared: Map<string, number>;
    /** People the game does not let us fight for now, because of their level or because somebody else was first. */
    barred: Map<string, number>;
    /** What we think of our chances against somebody, and when that was. */
    judged: Map<string, { at: number; ok: boolean }>;
    /** Whether others came along because we asked them to. */
    leads: boolean;
    /** How often somebody chased us out of the wilderness. */
    scares: number;
}

const raids: WeakMap<Bot, Raid> = new WeakMap();

const pking: Activity = {
    name: 'pking',
    tags: ['pvp', 'combat', 'fighting', 'danger'],

    appeal(bot) {
        const { player, persona, pack } = bot;
        const larder = [pack.inventory, pack.bank].flatMap(inventory => inventory.items).reduce((total, item) => total + (item ? (foods.get(item.id) ?? 0) * item.count : 0), 0);
        if (player.combatLevel < 20 || larder < player.baseLevels[PlayerStat.HITPOINTS] * 2 || !armoury(bot, expendable(bot))) {
            return 0;
        }
        return 0.3 + 0.5 * persona.bravery;
    },

    describe(bot) {
        const raid = raids.get(bot);
        if (!raid) {
            return 'thinking about going into the wilderness to fight other players';
        }
        const { spot } = raid;
        switch (raid.phase) {
            case 'preparing':
                return 'getting gear and food for a trip into the wilderness to fight other players';
            case 'gathering':
                return `waiting for others who want to come along to ${spot.name} to fight other players`;
            case 'travelling':
                return `on your way to ${spot.name} to fight other players`;
            case 'prowling':
                return `looking for players to fight at ${spot.name}, in the wilderness`;
            case 'fighting':
                return `fighting ${raid.foe} in the wilderness at ${spot.name}`;
            case 'leaving':
                return 'getting out of the wilderness';
        }
    },

    *run(bot, session) {
        const { order } = session;
        const wanted = someoneInParticular(bot, order);
        if (typeof wanted === 'string') {
            return session.fail(wanted);
        }
        const spot = chooseGround(bot, order);
        if (!spot) {
            return session.fail(order.place ? `${order.place.name} is not in the wilderness, or you can not get there` : 'you know no way into the wilderness from here');
        }

        const raid: Raid = { spot, phase: 'preparing', kills: 0, foe: '', wanted: wanted?.username ?? null, spared: new Map(), barred: new Map(), judged: new Map(), leads: false, scares: 0 };
        raids.set(bot, raid);
        try {
            yield* roam(bot, session, raid);
        } finally {
            raids.delete(bot);
            if (raid.leads) {
                bot.party.leave();
            }
        }
    }
};

/** Who we are after, if anybody in particular, or why that is not going to happen. */
function someoneInParticular(bot: Bot, { target }: Order): Player | string | null {
    if (!target) {
        return null;
    }
    const found = findPlayer(bot, target, true);
    if (!found) {
        return VAGUE.test(target) ? null : `there is nobody called ${target} in the game`;
    }
    return scruple(bot, found) ?? found;
}

const VAGUE = /\b(?:any|anyone|anybody|every\w*|some\w*|who\w*|players?|people|pkers?|noobs?|others?|all)\b/i;

/** Somewhere in the wilderness that suits us: near the edge for most, deeper for those who know no fear. */
function chooseGround(bot: Bot, order: Order): Spot | null {
    const { player, persona } = bot;
    const { place } = order;
    const grounds = placesFor(order, spotsOf('pvp'));
    if (place && grounds.length === 0) {
        const depth = wildernessLevel(place);
        const somewhere: Spot = { ...spotCalled('pvp_edge_ditch'), id: `pvp_${place.x}_${place.z}`, name: place.name, x: place.x, z: place.z, level: place.level, wilderness: depth, counts: {}, radius: 12 };
        return depth > 0 && bot.legs.canReach(somewhere) ? somewhere : null;
    }
    // level 20 is as deep as you can go and still teleport out
    const dares = 3 + 22 * Math.max(0, persona.bravery - 0.4) * Math.min(1, player.combatLevel / 60);
    return chooseSpot(bot, grounds, {
        capacity: () => 24,
        // there is no point in going where nobody else is
        weight: spot => (place ? 1 : spot.wilderness <= dares && player.combatLevel >= spot.minLevel ? 1 + Crowd.at(spot.id) : 0)
    });
}

function* roam(bot: Bot, session: Session, raid: Raid): Flow<void> {
    const { spot } = raid;
    const bank = bankOf(bot, spot);
    const summary = () => `you killed ${raid.kills === 0 ? 'nobody' : raid.kills === 1 ? '1 player' : `${raid.kills} players`} in the wilderness at ${spot.name}`;

    while (session.going) {
        raid.phase = 'preparing';
        if (!(yield* equip(bot, session, bank))) {
            return;
        }
        raid.phase = 'gathering';
        yield* findCompany(bot, raid);
        raid.phase = 'travelling';
        if (!(yield* enter(bot, session, spot))) {
            return session.going ? session.fail(`you could not get to ${spot.name}`) : undefined;
        }

        raid.phase = 'prowling';
        const ending = yield* prowl(bot, session, raid);
        if (ending === 'died') {
            return session.enough(`${summary()}, and then somebody killed you`);
        }
        if (calledAway(session)) {
            return;
        }
        raid.phase = 'leaving';
        yield* bot.mind.shielded(Priority.PARTY, leaveWilderness(bot));
        if (ending === 'bored' || ending === 'chased') {
            yield* bankLoot(bot, [], bank);
            return session.enough(`${summary()}, and left because ${ending === 'bored' ? 'there was nobody to fight' : 'you kept being chased away'}`);
        }
        if (ending === 'done') {
            yield* bankLoot(bot, [], bank);
            break;
        }
        yield* patchUp(bot);
    }
    session.enough(summary());
}

// ---- getting ready

/** What suits us best of the ways of fighting that we have the gear for. */
function armoury(bot: Bot, accept: (type: ObjType) => boolean): Kit | null {
    const { baseLevels } = bot.player;
    const skill: Record<CombatStyle, number> = { melee: (baseLevels[PlayerStat.ATTACK] + baseLevels[PlayerStat.STRENGTH]) / 2, ranged: baseLevels[PlayerStat.RANGED], magic: baseLevels[PlayerStat.MAGIC] * 0.9 };
    let best: Kit | null = null;
    for (const style of ['melee', 'ranged', 'magic'] as const) {
        if (!best || skill[style] > skill[best.style]) {
            const kit = kitFor(bot, style, [], () => false);
            if (kit && bestOutfit(bot, style, 'everything', kit.must, accept).has(Slot.WEAPON)) {
                best = kit;
            }
        }
    }
    return best;
}

/** Which of our things we would take into the wilderness, where we could lose all of them. A good weapon is worth a bit more risk. */
function expendable(bot: Bot): (type: ObjType) => boolean {
    const total = fortune(bot);
    let limit = Math.max(1500, total * 0.12 * (0.6 + 0.8 * bot.persona.bravery));
    const accept = (type: ObjType) => worth(type.id) <= limit * (type.wearpos === Slot.WEAPON ? 1.5 : 1);
    for (let attempt = 0; attempt < 6; attempt++) {
        const risk = [...bestOutfit(bot, 'melee', 'everything', [], accept).values()].reduce((sum, type) => sum + worth(type.id), 0);
        if (risk <= Math.max(5000, total * 0.4)) {
            break;
        }
        limit *= 0.6;
    }
    return accept;
}

/** Hitpoints worth of food for a trip. Leaves some room for what the others were carrying. */
const appetite = (bot: Bot): number => bot.player.baseLevels[PlayerStat.HITPOINTS] * 3;

/** Dresses in what we can afford to lose, leaves the rest in the bank and packs food and potions. */
function* equip(bot: Bot, session: Session, bank: Bank | null): Flow<boolean> {
    const { pack } = bot;
    const accept = expendable(bot);
    const kit = armoury(bot, accept);
    if (!kit) {
        session.fail('you have no weapon that you can afford to lose');
        return false;
    }

    const outfit = [...bestOutfit(bot, kit.style, 'everything', kit.must, accept).values()];
    const precious = () => pack.worn.items.flatMap((item, slot) => (item && !accept(ObjType.get(item.id)) ? [slot] : []));
    const ready = outfit.every(type => pack.wears(type.id)) && precious().length === 0 && rations(bot) >= appetite(bot) * 0.6 && pack.free >= 5 && pack.coins < 5000;
    if (!ready) {
        if (!bank || !(yield* travel(bot, session, bank, 3)) || !(yield* openBank(bot, bank))) {
            if (!calledAway(session)) {
                session.fail('you could not get to a bank to prepare for the wilderness');
            }
            return false;
        }
        yield* rest(bot.between(1, 3));
        if (precious().length > 0) {
            yield* depositAll(bot);
            yield* closeBank(bot);
            for (const slot of precious()) {
                yield* undress(bot, slot);
            }
            yield* openBank(bot, bank);
        }
        yield* dress(bot, kit.style, kit.must, accept);
        if (!(yield* restock(bot, luggage(bot, kit), bank))) {
            session.fail('you could not get what you need from the bank');
            return false;
        }
        yield* packFood(bot, appetite(bot), bank);
    }

    yield* fillQuiver(bot);
    yield* eatUp(bot, 0.85);
    if (rations(bot) < bot.player.baseLevels[PlayerStat.HITPOINTS]) {
        session.fail('you do not have enough food to go into the wilderness');
        return false;
    }
    if (kit.spell) {
        yield* autocast(bot, kit.spell);
    } else {
        yield* bot.hands.free();
        chooseStyle(bot, kit.style === 'melee' ? weakestAim(bot) : 'ranged');
    }
    return true;
}

function luggage(bot: Bot, kit: Kit): Load[] {
    const { pack } = bot;
    const loads: Load[] = kit.supplies.map(({ item, amount }) => ({ item, amount, optional: true }));
    for (const potion of potionsFor(kit.style)) {
        const vial = ownedPotion(bot, potion);
        if (vial) {
            loads.push({ item: vial, amount: 1, optional: true });
        }
    }
    // the food that we have with us can stay where it is
    for (const id of new Set(pack.items(type => foods.has(type.id)).map(item => item.id))) {
        loads.push({ item: id, amount: Math.min(18, pack.count(id)), optional: true });
    }
    return loads;
}

/** Waits for a moment to see whether somebody at the bank is going the same way. More people hit harder. */
function* findCompany(bot: Bot, raid: Raid): Flow<void> {
    const { party, eyes, player } = bot;
    const isCandidate = (other: Player): boolean => {
        const mind = isHuman(other) ? null : (other as Player & { bot: Bot }).bot;
        const plan = mind && raids.get(mind);
        return plan !== null && plan !== undefined && plan.phase === 'gathering' && plan.spot.id === raid.spot.id && !raid.spared.has(other.username) && mind!.party.members.size === 0 && Math.abs(other.combatLevel - player.combatLevel) <= 8;
    };
    if (party.members.size > 0 || isWilderness(player.x, player.z) || !bot.chance(0.2 + bot.persona.friendly * 0.8)) {
        return;
    }
    const mates = () => eyes.players(isCandidate);
    yield* until(() => party.members.size > 0 || mates().length > 0, bot.between(25, 70));
    if (party.members.size > 0) {
        return;
    }
    for (const mate of mates().slice(0, 2)) {
        (mate as Player & { bot: Bot }).bot.party.join(player);
        raid.leads = true;
    }
}

/** Walks into the wilderness, past the sign that warns people about it. */
function* enter(bot: Bot, session: Session, spot: Spot): Flow<boolean> {
    const { player, hands, legs, eyes } = bot;
    const warned = () => hands.isOpen('wilderness_warning');
    // everything that lives along the way takes a swing at people who walk by, that is no reason to stop
    const ambushed = () => isWilderness(player.x, player.z) && assailants(bot).length > 0;
    for (let attempt = 0; attempt < 4 && session.going; attempt++) {
        const arrived = yield* legs.goTo(spot, { radius: Math.min(8, spot.radius), unless: () => calledAway(session) || warned() || ambushed() });
        if (arrived || ambushed()) {
            return true;
        }
        if (warned()) {
            yield* rest(bot.between(1, 4));
            hands.closeInterface();
            yield* rest(1);
        }
    }
    return eyes.at(spot, spot.radius);
}

// ---- looking for trouble

/** Why we would not lay a hand on somebody, written to the bot. Null when they are fair game. */
function scruple(bot: Bot, other: Player): string | null {
    const name = other.displayName;
    if (other === bot.player) {
        return 'you can not fight yourself';
    }
    if (bot.party.isMember(other)) {
        return `${name} is on your team`;
    }
    if (bot.memory.isFriend(name)) {
        return `${name} is a friend of yours`;
    }
    if (!Environment.bots.pvp && isHuman(other)) {
        return `you leave ${name} alone`;
    }
    if (other.combatLevel < bot.player.combatLevel * MERCY) {
        return `${name} is only level ${other.combatLevel}, that would not be a fair fight`;
    }
    return null;
}

/** Whether the game lets us attack somebody here: the difference in level can not be more than how deep we both are. */
const isInReach = (one: Player, other: Player): boolean => Math.abs(one.combatLevel - other.combatLevel) <= Math.min(wildernessLevel(one), wildernessLevel(other));

/** Whether nobody else is fighting them. Does not matter where everybody can hit everybody. */
function isFree(bot: Bot, other: Player): boolean {
    if (isMulti(other)) {
        return true;
    }
    const opponent = opponentOf(other);
    return (opponent === null || opponent === bot.player) && bot.eyes.players(third => third !== other && opponentOf(third) === other).length === 0;
}

/** How good our chances have to be to start something. */
const nerve = (bot: Bot): number => (1.35 - 0.7 * bot.persona.bravery) / (1 + 0.5 * bot.party.members.size);

function dares(bot: Bot, raid: Raid, other: Player): boolean {
    const now = World.currentTick;
    const known = raid.judged.get(other.username);
    if (known && now - known.at < 15) {
        return known.ok;
    }
    const ok = raid.wanted === other.username || sizeUp(bot, other).ratio >= nerve(bot);
    raid.judged.set(other.username, { at: now, ok });
    return ok;
}

/** Somebody to attack. The closest one that we have a chance against. */
function findVictim(bot: Bot, raid: Raid): Player | null {
    const { player, eyes } = bot;
    if (!isWilderness(player.x, player.z) || rations(bot) < player.baseLevels[PlayerStat.HITPOINTS] * 0.4) {
        return null;
    }
    const now = World.currentTick;
    return eyes.nearest(
        eyes.players(
            other =>
                eyes.distanceTo(other) <= 13 &&
                (raid.wanted === null || raid.wanted === other.username) &&
                (raid.spared.get(other.username) ?? 0) < now &&
                (raid.barred.get(other.username) ?? 0) < now &&
                !isDown(other) &&
                isInReach(player, other) &&
                scruple(bot, other) === null &&
                isFree(bot, other) &&
                dares(bot, raid, other)
        )
    );
}

type Ending = 'done' | 'bored' | 'chased' | 'supplies' | 'died';

/** People who are attacking us, or did a moment ago. Not those who would like to but are not allowed to. */
function assailants(bot: Bot): Player[] {
    const foes: Set<Npc | Player | null> = new Set([...attackers(bot), bot.events.assailant]);
    return [...foes].filter(foe => foe instanceof Player && isInReach(bot.player, foe) && !bot.party.isMember(foe)) as Player[];
}

/** A monster that bothers us and that is easily dealt with. We walk away from the others. */
const pest = (bot: Bot): Npc | undefined => attackers(bot).find(foe => foe instanceof Npc && sizeUp(bot, foe).ratio > 1.5) as Npc | undefined;

/** Whether it is time to go back to the bank: hurt, hungry, or carrying too much to lose. */
function isSpent(bot: Bot): boolean {
    const { pack, player } = bot;
    const value = pack.items(type => !foods.has(type.id)).reduce((total, item) => total + worth(item.id, item.count), 0);
    return rations(bot) < player.baseLevels[PlayerStat.HITPOINTS] * 0.5 || pack.free === 0 || value > Math.max(10000, fortune(bot) * 0.15);
}

/** Walks around in the wilderness and fights whoever comes along. */
function* prowl(bot: Bot, session: Session, raid: Raid): Flow<Ending> {
    const { player, eyes, senses } = bot;
    const amount = session.order.amount ?? Infinity;
    // when the game does not let us hit them, they can not hit us either: it must be something else that hurts
    const threat = () => assailants(bot).find(foe => (raid.barred.get(foe.username) ?? 0) < World.currentTick);
    const retreated = (): Ending => (isDown(player) ? 'died' : ++raid.scares >= 3 ? 'chased' : 'supplies');
    const since = World.currentTick;
    let quietSince = since;
    let turn = -1;
    while (true) {
        if (turn === World.currentTick) {
            // whatever we tried was over before it began
            yield* rest(1);
        }
        turn = World.currentTick;
        if (isDown(player) || senses.wasTold(/^oh dear,? you are dead/i, World.currentTick - since)) {
            return 'died';
        }
        if (!eyes.at(raid.spot, 120)) {
            // something took us away from here, so start over
            return 'supplies';
        }
        if (!session.going || raid.kills >= amount) {
            return 'done';
        }

        const assailant = threat();
        if (assailant && !stands(bot, assailant)) {
            yield* flee(bot, assailant);
            return retreated();
        }
        const foe = assailant ?? findVictim(bot, raid);
        if (foe) {
            const outcome = yield* bot.mind.shielded(Priority.PARTY, assault(bot, session, raid, foe, foe === assailant));
            raid.phase = 'prowling';
            quietSince = World.currentTick;
            if (outcome === 'beaten') {
                return retreated();
            }
            continue;
        }

        const beast = pest(bot);
        if (beast) {
            yield* fight(bot, beast, { unless: () => calledAway(session) || threat(), patience: 15 });
            continue;
        }
        if (isSpent(bot)) {
            return 'supplies';
        }
        if (World.currentTick - quietSince > BOREDOM) {
            return 'bored';
        }
        yield* wander(bot, session, raid);
    }
}

/** Whether we fight back when somebody attacks us, or run. */
function stands(bot: Bot, assailant: Player): boolean {
    if (rations(bot) === 0 && health(bot) < 0.4) {
        return false;
    }
    return sizeUp(bot, assailant).ratio >= nerve(bot) * 0.75;
}

/** Shows our face somewhere else. The deeper we go, the more people we can attack. */
function* wander(bot: Bot, session: Session, raid: Raid): Flow<void> {
    const { legs, eyes, persona } = bot;
    const { spot, wanted } = raid;
    const distracted = () => calledAway(session) || assailants(bot).length > 0 || pest(bot) || findVictim(bot, raid) !== null;
    if (!isInCombat(bot) && bot.chance(0.4)) {
        yield* until(distracted, bot.between(4, 15));
        return;
    }
    const target = wanted ? World.getPlayerByUsername(wanted) : undefined;
    const north = spot.wilderness < 10 ? 10 + Math.round(35 * persona.bravery) : spot.radius;
    let goal: Place = { x: spot.x + bot.between(-spot.radius, spot.radius), z: Math.max(3523, spot.z + bot.between(-spot.radius, north)), level: spot.level };
    if (target && wildernessLevel(target) > 0 && distance(target, spot) < 60) {
        goal = { x: target.x, z: target.z, level: target.level };
    } else if (!eyes.at(spot, Math.max(spot.radius, north))) {
        // a fight took us away from where we wanted to be
        goal = spot;
    }
    // around a building is fine, but not when the only way there is through a dungeon
    if (goal === spot || legs.distanceTo(goal) <= distance(bot.player, goal) * 2 + 60) {
        yield* legs.goTo(goal, { radius: 3, timeout: 80, unless: distracted });
    }
    yield* until(distracted, bot.between(1, 4));
}

// ---- the fight

/** Whether it is over for us unless we run now. Those who smell blood stay for the last blow. */
function isBeaten(bot: Bot, foe: Player): boolean {
    const { player, reflexes, persona } = bot;
    const almost = vigour(foe) < 0.15 && persona.bravery > 0.4;
    return rations(bot) === 0 && player.levels[PlayerStat.HITPOINTS] <= reflexes.panicLevel && !almost;
}

function* assault(bot: Bot, session: Session, raid: Raid, foe: Player, provoked: boolean): Flow<'over' | 'beaten'> {
    const { player, cortex, eyes } = bot;
    const name = foe.displayName;
    const urgency = isHuman(foe) ? Urgency.HUMAN : Urgency.BANTER;
    const levels = `level ${foe.combatLevel}, you are level ${player.combatLevel}`;
    raid.foe = name;
    raid.phase = 'fighting';
    bot.trace('pvp', `${provoked ? 'attacked by' : 'attacks'} ${name}, level ${foe.combatLevel}`);
    cortex.journal.add(provoked ? `${name} (${levels}) attacks you in the wilderness and you fight back` : `you attack ${name} (${levels}) in the wilderness`);
    cortex.ponder(`You are fighting ${name} (${levels}) in the wilderness. ${provoked ? `${name} attacked you.` : 'You attacked first.'}`, urgency);

    if (!provoked && eyes.distanceTo(foe) > 3) {
        yield* boostUp(bot, styleOf(bot));
    }
    if (devotion(bot) >= 15) {
        yield* pray(bot, battlePrayers(bot, styleOf(bot)));
    }
    const wasSkulled = isSkulled(player);
    const result = yield* bout(bot, foe, { unless: () => calledAway(session) || isBeaten(bot, foe) });
    const { x, z, level } = foe;
    bot.trace('pvp', `fight with ${name}: ${result}`);
    yield* stopPraying(bot);
    if (isSkulled(player) && !wasSkulled) {
        cortex.journal.add('you have a skull above your head because you attacked somebody, so you lose everything you carry if you die');
    }

    const now = World.currentTick;
    switch (result) {
        case 'won':
            raid.spared.set(foe.username, now + (isHuman(foe) ? 1500 : 400));
            yield* triumph(bot, raid, foe, { x, z, level });
            return 'over';
        case 'refused':
            raid.barred.set(foe.username, now + 25);
            yield* rest(2);
            return 'over';
        case 'gone':
            raid.spared.set(foe.username, now + 60);
            cortex.journal.add(`${name} got away`);
            return 'over';
        case 'lost':
            return 'beaten';
        case 'stopped':
            if (!isBeaten(bot, foe)) {
                return 'over';
            }
            // once bitten, twice shy
            raid.spared.set(foe.username, now + 800);
            yield* flee(bot, foe);
            return 'beaten';
    }
}

/** Runs south until nobody can touch us anymore. */
function* flee(bot: Bot, foe: Player): Flow<void> {
    const { cortex, player } = bot;
    const name = foe.displayName;
    bot.trace('pvp', `runs from ${name} at ${player.levels[PlayerStat.HITPOINTS]} hitpoints`);
    cortex.journal.add(`you run from ${name}, with ${player.levels[PlayerStat.HITPOINTS]} hitpoints left`);
    const safe = yield* bot.mind.shielded(Priority.DANGER, leaveWilderness(bot));
    if (safe && !isDown(player)) {
        cortex.journal.add(`you got away from ${name}`);
        cortex.ponder(`You just ran out of the wilderness to get away from ${name}, and made it.`, isHuman(foe) ? Urgency.HUMAN : Urgency.BANTER, { delay: 2 });
        yield* patchUp(bot);
    }
}

/** They are dead: takes what they had, and remembers this. */
function* triumph(bot: Bot, raid: Raid, foe: Player, grave: { x: number; z: number; level: number }): Flow<void> {
    const { cortex, memory, pack } = bot;
    const name = foe.displayName;
    raid.kills++;
    bot.trace('pvp', `killed ${name}`);
    memory.meet(name);
    memory.note(name, 'you killed them in the wilderness');
    memory.record(`killed ${name} (level ${foe.combatLevel}) in the wilderness`);

    const before = new Map(pack.items().map(item => [item.id, pack.count(item.id)]));
    yield* plunder(bot, foe, grave);
    const gained = [...new Set(pack.items(type => !foods.has(type.id)).map(item => item.id))].map(id => ({ id, count: pack.count(id) - (before.get(id) ?? 0) })).filter(({ count }) => count > 0);
    const got = gained.sort((a, b) => worth(b.id, b.count) - worth(a.id, a.count)).slice(0, 4);
    const text = `you killed ${name} in the wilderness${got.length > 0 ? ` and got ${Lexicon.writeGoods(got)}` : ''}`;
    cortex.journal.add(text);
    cortex.ponder(`${text.charAt(0).toUpperCase()}${text.slice(1)}.`, isHuman(foe) ? Urgency.HUMAN : Urgency.BANTER);
}

/** Picks up what somebody left behind, the best things first. Eats or throws away food to make room for it. */
function* plunder(bot: Bot, victim: Player, grave: { x: number; z: number; level: number }): Flow<void> {
    const { eyes, pack, player, hands } = bot;
    const refused: Set<Obj> = new Set();
    const pile = () => eyes.objs(obj => !refused.has(obj) && obj.receiver64 === player.hash64 && distance(obj, grave) <= 1 && wants(bot, obj), 12).sort((a, b) => worth(b.type, b.count) - worth(a.type, a.count));
    const threatened = () => assailants(bot).some(foe => foe !== victim);
    // they have to finish dying first
    yield* until(() => pile().length > 0 || threatened(), 14);
    // the things do not all land at once
    yield* rest(1);

    for (let guard = 0; guard < 28 && !isDown(player); guard++) {
        const [best] = pile();
        if (!best || threatened()) {
            return;
        }
        if (pack.isFull && !(ObjType.get(best.type).stackable && pack.has(best.type))) {
            const scraps = pack.items(type => foods.has(type.id) && worth(type.id) < worth(best.type, best.count)).sort((a, b) => foods.get(a.id)! - foods.get(b.id)!);
            if (scraps.length === 0) {
                return;
            }
            yield* hands.free();
            hands.useItem(scraps[0].slot, health(bot) < 1 ? 'eat' : 'drop');
            yield* rest(2);
            continue;
        }
        const { type, count } = best;
        if (yield* take(bot, best)) {
            bot.party.gained(type, count);
        } else {
            refused.add(best);
        }
    }
}

// ---- the duel arena

const ARENA = 'mini_duel_arena';

/** How duelling is going for each bot. */
interface Season {
    fought: number;
    won: number;
    money: number;
}

const seasons: WeakMap<Bot, Season> = new WeakMap();
/** When we last asked somebody for a duel, by name. */
const asked: WeakMap<Bot, Map<string, number>> = new WeakMap();

const duelling: Activity = {
    name: 'duelling',
    tags: ['fighting', 'minigame', 'social'],

    appeal: bot => (Environment.node.members && bot.player.combatLevel >= 15 ? 0.35 : 0),

    describe(bot) {
        const opponent = duellingWith(bot);
        if (opponent) {
            return `${isPit(bot.player) ? 'fighting' : 'arranging'} a duel with ${opponent.displayName} at the duel arena`;
        }
        const season = seasons.get(bot);
        const record = season && season.fought > 0 ? `, you won ${season.won} of ${season.fought} so far` : '';
        return isArena(bot.player) ? `looking for somebody to duel at the duel arena${record}` : 'on your way to the duel arena in Al Kharid';
    },

    *run(bot, session) {
        const { order } = session;
        const arena = spotCalled(ARENA);
        if (!Environment.node.members) {
            return session.fail('there are no duels in this world, they are only for members');
        }
        if (placesFor(order, [arena]).length === 0) {
            return session.fail('people only duel at the duel arena in Al Kharid');
        }
        const rival = order.target ? findPlayer(bot, order.target, true) : null;
        if (order.target && !rival && !VAGUE.test(order.target)) {
            return session.fail(`there is nobody called ${order.target} in the game`);
        }

        const season: Season = { fought: 0, won: 0, money: 0 };
        seasons.set(bot, season);
        Crowd.join(arena.id, bot.player.username);
        try {
            if (yield* attend(bot, session, arena)) {
                yield* compete(bot, session, season, arena, rival);
            }
        } finally {
            seasons.delete(bot);
        }
    }
};

/** Goes to the arena in our best clothes. Nobody loses those there. */
function* attend(bot: Bot, session: Session, arena: Spot): Flow<boolean> {
    if (isPit(bot.player) || (isArena(bot.player) && bot.pack.wornAt(Slot.WEAPON))) {
        return true;
    }
    const trip = journey(bot, arena);
    const fare = trip && [...trip.fare].map(([item, amount]) => ({ item, amount }));
    if (!fare || !(yield* getSupplies(bot, session, fare)) || !(yield* travel(bot, session, arena, 8))) {
        if (session.going) {
            session.fail('you could not get to the duel arena');
        }
        return false;
    }

    const kit = armoury(bot, () => true);
    const bank = bankById(arena.bank);
    if (kit && bank && (yield* openBank(bot, bank))) {
        yield* rest(bot.between(1, 3));
        yield* dress(bot, kit.style, kit.must);
        const purse = Math.min(bot.pack.wealth, Math.max(100, Math.floor(bot.pack.wealth * 0.05)));
        yield* restock(bot, [{ item: 'coins', amount: purse, optional: true }, ...kit.supplies.map(({ item, amount }) => ({ item, amount, optional: true }))], bank);
        yield* packFood(bot, bot.player.baseLevels[PlayerStat.HITPOINTS] * 0.8, bank);
        yield* fillQuiver(bot);
        if (kit.spell) {
            yield* autocast(bot, kit.spell);
        } else {
            chooseStyle(bot, kit.style === 'melee' ? weakestAim(bot) : 'ranged');
        }
    }
    return session.going;
}

/** Fights one duel after the other, with whoever is there. */
function* compete(bot: Bot, session: Session, season: Season, arena: Spot, rival: Player | null): Flow<void> {
    const amount = session.order.amount ?? Infinity;
    const canThink = () => World.bots?.tank.isAvailable ?? false;
    const summary = () => `you fought ${season.fought === 1 ? '1 duel' : `${season.fought} duels`} at the duel arena and won ${season.won}`;
    let quietSince = World.currentTick;
    while (session.going && season.fought < amount) {
        if (!isArena(bot.player) && !isPit(bot.player) && !(yield* travel(bot, session, arena, 8))) {
            return session.going ? session.fail('you could not get back to the duel arena') : undefined;
        }
        const unfinished = adversary(bot);
        if (health(bot) < 0.9 && !unfinished) {
            yield* seeNurse(bot);
        }

        // what to say to somebody of flesh and blood is not up to us
        const challenger = challengers(bot).find(other => !isHuman(other) || !canThink());
        const opponent = unfinished ?? challenger ?? (rival ? approachable(bot, rival) : findRival(bot));
        if (opponent) {
            const result = yield* face(bot, opponent, propose(bot));
            quietSince = result === 'ignored' ? quietSince : World.currentTick;
            season.fought += result === 'won' || result === 'lost' ? 1 : 0;
            season.won += result === 'won' ? 1 : 0;
            continue;
        }
        if (World.currentTick - quietSince > BOREDOM) {
            return session.enough(`${summary()}. ${rival ? `${rival.displayName} was not there` : 'Nobody else wanted to fight you'}`);
        }
        yield* watch(bot, session, arena);
    }
    session.enough(summary());
}

/** Our idea of a good match: mostly for fun, now and then for some coins. */
function propose(bot: Bot): Terms {
    const purse = pocketMoney(bot);
    return { stake: purse >= 100 && bot.chance(0.3) ? roundPrice(Math.floor(purse * (0.2 + 0.8 * bot.random()))) : 0, upTo: purse };
}

/** Challenges somebody and waits until that is over, one way or the other. */
function* face(bot: Bot, opponent: Player, terms: Terms): Flow<DuelResult> {
    const names = asked.get(bot) ?? new Map<string, number>();
    asked.set(bot, names.set(opponent.username, World.currentTick));
    const duel = arrange(bot, opponent, terms);
    while (bot.mind.has(duel.name)) {
        yield* rest(1);
    }
    return duel.result ?? 'ignored';
}

/** Whether somebody looks like they have time for us. Nobody likes to be asked over and over again. */
function approachable(bot: Bot, other: Player): Player | null {
    const since = World.currentTick - (asked.get(bot)?.get(other.username) ?? -10000);
    const isIdle = other.target === null && !other.hasWaypoints() && !other.containsModalInterface() && !other.delayed;
    return bot.eyes.sees(other) && isArena(other) && isIdle && since > (isHuman(other) ? 1000 : 120) ? other : null;
}

/** Somebody of our own size who came here for the same reason. */
function findRival(bot: Bot): Player | null {
    const { eyes, player } = bot;
    const isKeen = (other: Player) => {
        const mind = isHuman(other) ? null : (other as Player & { bot: Bot }).bot;
        return mind === null || (seasons.has(mind) && duellingWith(mind) === null);
    };
    const isMatch = (other: Player) => Math.abs(other.combatLevel - player.combatLevel) <= Math.max(8, player.combatLevel * 0.2);
    const rivals = eyes.players(other => isMatch(other) && isKeen(other) && approachable(bot, other) !== null);
    // do not jump on everybody who walks in
    return rivals.length > 0 && bot.chance(0.25) ? bot.pick(rivals) : null;
}

/** Hangs around with the others until somebody is up for it. */
function* watch(bot: Bot, session: Session, arena: Spot): Flow<void> {
    const { legs } = bot;
    const invited = () => calledAway(session) || challengers(bot).length > 0;
    if (bot.chance(0.12)) {
        const place = { x: arena.x + bot.between(-8, 8), z: arena.z + bot.between(-5, 7), level: arena.level };
        if (isArena(place) && legs.canReach(place)) {
            yield* legs.goTo(place, { radius: 1, timeout: 30, unless: invited });
        }
    }
    yield* until(invited, bot.between(3, 10));
}

export { duel } from '#/bots/skills/duels.js';
export default [pking, duelling];
