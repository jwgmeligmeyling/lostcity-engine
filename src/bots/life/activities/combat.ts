import { Bank } from '#/bots/atlas/banks.js';
import { Spot } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { Urgency } from '#/bots/cortex/Cortex.js';
import { objId, objName } from '#/bots/ids.js';
import { Activity, Order, Session } from '#/bots/life/Activity.js';
import { placesFor } from '#/bots/life/targets.js';
import { foods } from '#/bots/Lore.js';
import { KING_BLACK_DRAGON, Quarry } from '#/bots/lore/monsters.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { isDone, questById } from '#/bots/persona/quests.js';
import { bankById, Load } from '#/bots/skills/bank.js';
import { devotion, ownedPotion, recharge, stopPraying } from '#/bots/skills/boosts.js';
import { escape, escapeKit } from '#/bots/skills/escape.js';
import { health, rations } from '#/bots/skills/fight.js';
import { bankLoot, bankOf, calledAway, travel } from '#/bots/skills/gather.js';
import { canTakeOn, chooseHunt, describeKills, Ending, Expedition, habitats, HOPELESS, hunting, outlook, planFor, prepare, recover, rethink, standOf, Tally, wishOf } from '#/bots/skills/hunt.js';
import { journey } from '#/bots/skills/journey.js';
import { PlayerStat } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

type Phase = 'preparing' | 'shopping' | 'gathering' | 'travelling' | 'fighting' | 'leaving';

/** What each bot is fighting right now, to be able to tell people. */
interface Campaign {
    trip: Expedition;
    phase: Phase;
    tally: Tally;
}
const campaigns: WeakMap<Bot, Campaign> = new WeakMap();

function describe(bot: Bot, otherwise: string): string {
    const now = campaigns.get(bot);
    if (!now) {
        return otherwise;
    }
    const { hunt, spot } = now.trip;
    const { name } = hunt.quarry;
    switch (now.phase) {
        case 'preparing':
            return `getting your gear and food together to fight ${name}`;
        case 'shopping':
            return `asking the Duke of Lumbridge for a shield against the fire of ${name}`;
        case 'gathering':
            return `waiting at the bank for others to come along to ${spot.name}`;
        case 'travelling':
            return `on your way to ${spot.name} to fight ${name}`;
        case 'leaving':
            return `bringing what you got from ${name} to the bank`;
        case 'fighting':
            return now.tally.waiting ? `waiting for ${name} to show up at ${spot.name}` : `fighting ${name} at ${spot.name}`;
    }
}

const level = (bot: Bot) => bot.player.combatLevel;
const isDead = (bot: Bot) => bot.player.levels[PlayerStat.HITPOINTS] === 0;

// ---- everyday training

/** Works out what to fight and where. Tells the session when there is nothing. */
function choose(bot: Bot, session: Session, wish: Quarry | undefined, except?: Spot): Expedition | null {
    const { order } = session;
    const near = order.place ? ` near ${order.place.name}` : '';
    if (wish) {
        const hunt = planFor(bot, wish, undefined, placesFor(order, habitats(wish)));
        if (!hunt || hunt.merit < HOPELESS) {
            const boss = BOSSES.find(candidate => candidate.quarry === wish);
            session.fail(boss && !objection(bot, boss) ? `${wish.name} are too much for everyday training, that takes a boss trip` : `${wish.name} are too strong for you at combat level ${level(bot)}, with the gear and food you have`);
            return null;
        }
        const trip = chooseHunt(bot, [hunt], order, except);
        if (!trip) {
            session.fail(`you know no way to get to ${wish.name}${near}, or it is too crowded there`);
        }
        return trip;
    }

    const hunts = outlook(bot).filter(hunt => !order.place || placesFor(order, habitats(hunt.quarry)).length > 0);
    const trip = hunts.length > 0 ? chooseHunt(bot, hunts, order, except) : null;
    if (!trip) {
        session.fail(order.place ? `there is nothing worth fighting for you${near}` : 'you know of nothing that you could fight');
    }
    return trip;
}

/** Whether somebody has reasons to bury bones instead of leaving them. */
function isPious(bot: Bot, quarry: Quarry): boolean {
    const { baseLevels } = bot.player;
    // hides and dragon bones are worth too much to be sentimental about
    const precious = quarry.keep?.includes('dragon_bones') ? 0.25 : 1;
    const behind = baseLevels[PlayerStat.PRAYER] < Math.max(baseLevels[PlayerStat.ATTACK], baseLevels[PlayerStat.STRENGTH]) * 0.6;
    return bot.chance((behind ? 0.65 : 0.35) * (bot.persona.tastes['burying bones'] ?? 1) * precious);
}

/** Whether there is anything on us that belongs in a bank. */
const hasLoot = (bot: Bot): boolean => bot.pack.items(type => !foods.has(type.id)).length > 4;

const training: Activity = {
    name: 'training',
    tags: ['combat', 'fighting', 'danger'],
    skill: PlayerStat.STRENGTH,

    targets: bot => [...new Set(outlook(bot).map(hunt => hunt.quarry.name))].slice(0, 10),
    appeal: bot => (outlook(bot).length > 0 ? 1 : 0),
    describe: bot => describe(bot, 'getting ready for a fight'),

    *run(bot, session) {
        const { order } = session;
        const wish = wishOf(order);
        if (wish === null) {
            return session.fail(`you have no idea what "${order.target}" is or where to find it`);
        }
        let trip = choose(bot, session, wish);
        if (!trip) {
            return;
        }

        const tally: Tally = { kills: 0, waiting: false };
        const buries = isPious(bot, trip.hunt.quarry);
        const summary = () => `you killed ${describeKills(tally.kills, trip!.hunt.quarry)} at ${trip!.spot.name}`;
        let moves = 0;
        try {
            while (session.going) {
                campaigns.set(bot, { trip, phase: 'preparing', tally });
                if (!(yield* prepare(bot, session, trip))) {
                    break;
                }
                const ending = yield* sally(bot, session, trip, tally, buries);
                if (ending === 'done' || !session.going) {
                    break;
                }
                if (ending === 'gone' && isDead(bot)) {
                    session.fail(`you died while fighting ${trip.hunt.quarry.name} at ${trip.spot.name}`);
                    break;
                }

                rethink(bot);
                if (ending === 'crowded') {
                    if (++moves > 2) {
                        session.enough(`${summary()}, and left because it was too crowded`);
                        break;
                    }
                    bot.cortex.journal.add(`you leave ${trip.spot.name}, there are not enough ${trip.hunt.quarry.name} for everybody`);
                    const next = choose(bot, session, wish, trip.spot);
                    if (!next) {
                        break;
                    }
                    trip = next;
                } else {
                    // levels, gear and what is left in the bank have changed since we started
                    const hunt = planFor(bot, trip.hunt.quarry, undefined, [trip.spot]);
                    if (!hunt || hunt.merit < HOPELESS) {
                        session.fail(`you do not have the food or gear to go on fighting ${trip.hunt.quarry.name}`);
                        break;
                    }
                    trip = { hunt, spot: trip.spot };
                }
            }
            yield* wrapUp(bot, session, trip, tally);
        } finally {
            campaigns.delete(bot);
        }
        session.enough(summary());
    }
};

/** Goes there and fights until something runs out. */
function* sally(bot: Bot, session: Session, trip: Expedition, tally: Tally, buries: boolean): Flow<Ending> {
    const { spot } = trip;
    const campaign = campaigns.get(bot)!;
    campaign.phase = 'travelling';
    if (!(yield* travel(bot, session, standOf(spot), standOf(spot) === spot ? Math.max(3, spot.radius - 4) : 1))) {
        if (!calledAway(session) && !isDead(bot)) {
            session.fail(`you could not get to ${spot.name}`);
        }
        return isDead(bot) ? 'gone' : 'done';
    }
    campaign.phase = 'fighting';
    const ending = yield* hunting(bot, session, trip, tally, { buries });
    campaign.phase = 'leaving';
    if (ending === 'supplies' && health(bot) < 0.5 && rations(bot) === 0) {
        // the way back can be as dangerous as the place itself
        yield* escape(bot);
    }
    return ending;
}

/** Brings the spoils to the bank, unless somebody is waiting for us. */
function* wrapUp(bot: Bot, session: Session, trip: Expedition, tally: Tally): Flow<void> {
    yield* stopPraying(bot);
    if (tally.kills > 0 && !calledAway(session) && !isDead(bot) && hasLoot(bot)) {
        campaigns.get(bot)!.phase = 'leaving';
        yield* bankLoot(bot, [], bankOf(bot, trip.spot));
    }
}

// ---- boss trips

/** Something that takes preparation, courage and preferably friends. */
interface Boss {
    quarry: Quarry;
    /** Combat level at which people start to think about it. */
    level: number;
    /** Everybody can hit it at the same time, so people go there together. */
    crew: boolean;
    /** Bank to meet at. */
    bank: string;
    /** Opens the way to it. */
    key?: string;
}

const quarryOf = (name: string): Quarry => wishOf({ target: name })!;
const BOSSES: Boss[] = [
    { quarry: KING_BLACK_DRAGON, level: 90, crew: true, bank: 'edgeville' },
    { quarry: quarryOf('black dragons'), level: 95, crew: false, bank: 'falador_west', key: 'dusty_key' },
    { quarry: quarryOf('black demons'), level: 88, crew: false, bank: 'falador_west', key: 'dusty_key' },
    { quarry: quarryOf('red dragons'), level: 88, crew: false, bank: 'ardougne_south' },
    { quarry: quarryOf('blue dragons'), level: 75, crew: false, bank: 'falador_west', key: 'dusty_key' }
];

/** A group of players that goes after a boss together. */
interface Raid {
    boss: Boss;
    spot: Spot;
    /** Usernames of those who come along. */
    members: Set<string>;
    /** Tick at which they leave the bank. */
    departure: number;
}
const raids: Raid[] = [];

/** More than this and nobody gets a share of the loot. */
const CREW = 7;
const MUSTER = { least: 120, most: 260 };

/** A raid that we could still join. Those who come too late just follow the others. */
function openRaid(boss?: Boss): Raid | undefined {
    return raids.find(raid => (!boss || raid.boss === boss) && raid.members.size > 0 && raid.members.size < CREW);
}

/** Food for a boss: a full load of the good stuff. */
function feast(bot: Bot): number {
    let total = 0;
    for (const [id, heal] of foods) {
        total += heal >= 12 ? bot.pack.owned(id) * heal : 0;
    }
    return total;
}

const DRAGON_SHIELD = 'antidragonbreathshield';
const needsShield = (bot: Bot, boss: Boss) => /dragon/.test(boss.quarry.name) && bot.pack.owned(DRAGON_SHIELD) === 0;

/** Where the duke lives, who has a shield for everybody who once took on the dragon of Crandor. */
const DUKE = { x: 3210, z: 3222, level: 1 };

function* askForShield(bot: Bot, session: Session): Flow<boolean> {
    const { eyes, hands, pack } = bot;
    if (pack.isFull) {
        yield* bankLoot(bot, []);
    }
    for (let attempt = 0; attempt < 4 && session.going && !pack.has(DRAGON_SHIELD); attempt++) {
        if (!(yield* travel(bot, session, DUKE, 4))) {
            return false;
        }
        const duke = eyes.npc('duke_of_lumbridge');
        if (duke && hands.useNpc(duke, 1)) {
            yield* until(() => bot.player.modalChat !== -1, 12);
            yield* talk(bot, ['I seek a shield'], 30);
        }
        yield* rest(1);
    }
    return pack.has(DRAGON_SHIELD);
}

/** The nearest lair of a boss that we know how to get into. */
const lairOf = (bot: Bot, boss: Boss, order: Order): Spot | undefined => placesFor(order, habitats(boss.quarry)).find(spot => journey(bot, spot, bankById(boss.bank) ?? undefined));

/** Why somebody should not go after a boss, or null when they are up for it. */
function objection(bot: Bot, boss: Boss): string | null {
    const { player, pack } = bot;
    if (level(bot) < boss.level) {
        return `you need to be about combat level ${boss.level} to take on ${boss.quarry.name}, and you are ${level(bot)}`;
    }
    if (needsShield(bot, boss) && !isDone(player, questById('dragon'))) {
        return 'you have no anti-dragon shield, and without one the fire of a dragon kills you';
    }
    if (boss.key && pack.owned(boss.key) === 0) {
        return `you need a ${objName(objId(boss.key)).toLowerCase()} to get to the ${boss.quarry.name}`;
    }
    if (player.baseLevels[PlayerStat.ATTACK] < 60 || player.baseLevels[PlayerStat.STRENGTH] < 60) {
        return 'your attack and strength are not good enough for something that big';
    }
    if (feast(bot) < 250) {
        return 'you do not have enough good food for a trip like that, a dozen swordfish or sharks at least';
    }
    // nobody takes on the king of dragons alone, so there it depends on how many come along
    return !boss.crew && !canTakeOn(bot, boss.quarry) ? `${boss.quarry.name} are too strong for you` : null;
}

/** What people think they can handle does not change by the minute, and working it out takes a while. */
interface Ambition {
    until: number;
    bosses: Boss[];
    /** Those that we tried to find a way to and could not, and until when not to try that again. */
    lost: Map<Boss, number>;
}
const ambitions: WeakMap<Bot, Ambition> = new WeakMap();

function ambitionOf(bot: Bot): Ambition {
    let known = ambitions.get(bot);
    if (!known || known.until <= World.currentTick) {
        known = { until: World.currentTick + bot.between(250, 400), bosses: BOSSES.filter(boss => objection(bot, boss) === null), lost: known?.lost ?? new Map() };
        ambitions.set(bot, known);
    }
    return known;
}

function bossesFor(bot: Bot): Boss[] {
    const { bosses, lost } = ambitionOf(bot);
    return bosses.filter(boss => (lost.get(boss) ?? 0) < World.currentTick);
}

/** Picks a boss and a lair that we know the way to. Tells the session when there is none. */
function chooseBoss(bot: Bot, session: Session): { boss: Boss; lair: Spot } | null {
    const { order } = session;
    const wish = wishOf(order);
    const wanted = wish && BOSSES.find(boss => boss.quarry === wish);
    if (wish === null || (wish && !wanted)) {
        session.fail(`${wish?.name ?? order.target} are not the kind of thing you organise a trip for`);
        return null;
    }
    if (wanted) {
        const lair = lairOf(bot, wanted, order);
        const reason = objection(bot, wanted) ?? (lair ? null : `you do not know how to get to ${wanted.quarry.name}${order.place ? ` near ${order.place.name}` : ''}`);
        if (reason) {
            session.fail(reason);
        }
        return reason ? null : { boss: wanted, lair: lair! };
    }

    const options = bossesFor(bot);
    if (options.length === 0) {
        session.fail(objection(bot, BOSSES[0]) ?? 'there is no boss that you could handle');
        return null;
    }
    // it is more fun with others, and there is one that everybody wants to see dead
    const score = (boss: Boss) => (openRaid(boss) ? 2 : 0) + (boss.crew && bot.chance(0.75) ? 1 : 0) + bot.random();
    const ranked = options.map(boss => ({ boss, score: score(boss) })).sort((a, b) => b.score - a.score);
    for (const { boss } of ranked) {
        const lair = lairOf(bot, boss, order);
        if (lair) {
            return { boss, lair };
        }
        ambitionOf(bot).lost.set(boss, World.currentTick + 5000);
    }
    session.fail('you know no way to get to anything that is worth the trouble');
    return null;
}

/** Joins the people who are going after a boss, or starts gathering some. */
function enlist(bot: Bot, boss: Boss, spot: Spot): Raid {
    const { username } = bot.player;
    for (const raid of raids) {
        raid.members.delete(username);
    }
    raids.splice(0, raids.length, ...raids.filter(raid => raid.members.size > 0));

    const known = boss.crew ? openRaid(boss) : undefined;
    if (known) {
        known.members.add(username);
        return known;
    }
    const raid: Raid = { boss, spot, members: new Set([username]), departure: World.currentTick + (boss.crew ? bot.between(MUSTER.least, MUSTER.most) : 0) };
    raids.push(raid);
    return raid;
}

const peersOf = (bot: Bot, raid: Raid) => bot.eyes.players(other => raid.members.has(other.username));

/** Waits at the bank until it is time to go. */
function* gather(bot: Bot, session: Session, raid: Raid, bank: Bank): Flow<void> {
    const { cortex } = bot;
    campaigns.get(bot)!.phase = 'gathering';
    const { name } = raid.boss.quarry;
    const others = peersOf(bot, raid).map(other => other.displayName);
    cortex.journal.add(`you are at ${bank.name} for a trip to the ${name}${others.length > 0 ? `, together with ${others.join(', ')}` : ', and hope that others will join you'}`);
    cortex.ponder(`You are about to leave for the ${name}. ${others.length > 0 ? `${others.join(' and ')} ${others.length > 1 ? 'are' : 'is'} coming along.` : 'More people would make it a lot easier.'}`, Urgency.BANTER, bot.between(3, 20));

    while (session.going && World.currentTick < raid.departure) {
        // nobody stands on the same spot for minutes
        if (bot.chance(0.3)) {
            const [x, z] = bot.pick(bank.tiles);
            yield* bot.legs.goTo({ x, z, level: bank.level }, { radius: 3, timeout: 20 });
        }
        yield* until(() => !session.going || World.currentTick >= raid.departure, bot.between(15, 45));
    }
    // some are quicker than others
    yield* rest(bot.between(0, 5));
}

/** Everything that makes a hard fight go well, as far as we have it. */
function provisions(bot: Bot, boss: Boss): Load[] {
    const loads: Load[] = escapeKit(bot);
    const vial = ownedPotion(bot, 'prayer');
    if (vial && bot.player.baseLevels[PlayerStat.PRAYER] >= 40) {
        loads.push({ item: vial, amount: 3, optional: true });
    }
    const antifire = /dragon/.test(boss.quarry.name) ? ownedPotion(bot, 'dragonfire') : null;
    if (antifire) {
        loads.push({ item: antifire, amount: 1, optional: true });
    }
    return loads;
}

const bossTrip: Activity = {
    name: 'boss trip',
    tags: ['combat', 'fighting', 'danger', 'social'],
    skill: PlayerStat.STRENGTH,
    minutes: 40,

    targets: bot => bossesFor(bot).map(boss => boss.quarry.name),
    appeal(bot) {
        // most people are nowhere near ready for this
        if (level(bot) < 75) {
            return 0;
        }
        const options = bossesFor(bot);
        if (options.length === 0) {
            return 0;
        }
        return options.some(boss => boss.crew && openRaid(boss)) ? 1.5 : 0.5;
    },
    describe: bot => describe(bot, 'getting ready to fight something big'),

    *run(bot, session) {
        const { player, cortex } = bot;
        const choice = chooseBoss(bot, session);
        if (!choice) {
            return;
        }
        const { boss, lair } = choice;
        const raid = enlist(bot, boss, lair);
        const bank = bankById(boss.bank)!;

        const tally: Tally = { kills: 0, waiting: false };
        const hunt = planFor(bot, boss.quarry, 'melee')!;
        let trip: Expedition = { hunt, spot: raid.spot };
        campaigns.set(bot, { trip, phase: 'preparing', tally });
        try {
            if (needsShield(bot, boss)) {
                campaigns.get(bot)!.phase = 'shopping';
                if (!(yield* askForShield(bot, session)) && session.going) {
                    session.fail('the Duke of Lumbridge did not give you an anti-dragon shield');
                }
            }
            for (let round = 0; session.going; round++) {
                campaigns.get(bot)!.phase = 'preparing';
                if (devotion(bot) < player.baseLevels[PlayerStat.PRAYER] * 0.6) {
                    yield* recover(bot);
                    yield* recharge(bot);
                }
                if (feast(bot) < 200) {
                    session.enough(`you are out of good food after ${describeKills(tally.kills, boss.quarry)}`);
                    break;
                }
                if (!session.going || !(yield* prepare(bot, session, trip, { extra: provisions(bot, boss), food: 380, bank }))) {
                    break;
                }
                if (round === 0 && boss.crew) {
                    yield* gather(bot, session, raid, bank);
                }
                campaigns.get(bot)!.phase = 'travelling';
                if (!(yield* travel(bot, session, raid.spot, Math.max(3, raid.spot.radius - 5)))) {
                    if (isDead(bot)) {
                        session.fail(`you died on the way to ${raid.spot.name}`);
                    } else if (!calledAway(session)) {
                        session.fail(`you could not get to ${raid.spot.name}`);
                    }
                    break;
                }
                campaigns.get(bot)!.phase = 'fighting';
                cortex.ponder(`You are at ${raid.spot.name}.`, Urgency.MUSING, 2);
                const ending = yield* hunting(bot, session, trip, tally, { buries: false, allOut: true, patience: 400 });
                yield* stopPraying(bot);
                campaigns.get(bot)!.phase = 'leaving';
                if (ending === 'gone' && isDead(bot)) {
                    session.fail(`you died while fighting ${boss.quarry.name}`);
                    break;
                }
                if (!calledAway(session) && !isDead(bot)) {
                    yield* escape(bot);
                }
                if (ending === 'done' || ending === 'crowded') {
                    break;
                }
                rethink(bot);
                trip = { hunt: planFor(bot, boss.quarry, 'melee') ?? trip.hunt, spot: raid.spot };
            }
            yield* wrapUp(bot, session, trip, tally);
        } finally {
            raid.members.delete(player.username);
            campaigns.delete(bot);
        }
        session.enough(`you were at ${raid.spot.name} and killed ${describeKills(tally.kills, boss.quarry)}`);
    }
};

export default [training, bossTrip];
