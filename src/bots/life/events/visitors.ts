import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { itemName } from '#/bots/cortex/situation.js';
import { npcDebugName, objId } from '#/bots/ids.js';
import { foods } from '#/bots/Lore.js';
import { worth } from '#/bots/lore/prices.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { health, take } from '#/bots/skills/fight.js';
import ObjType from '#/cache/config/ObjType.js';
import type Npc from '#/engine/entity/Npc.js';
import { PlayerStatMap } from '#/engine/entity/PlayerStat.js';
import World from '#/engine/World.js';

/** People who drop by to see whether anybody is there, by what players call them. */
export const VISITORS: Record<string, string> = {
    macro_geni: 'a genie',
    macro_dwarf: 'a drunken dwarf',
    macro_mage: 'a mysterious old man'
};

/** Everything they hand out. */
const PRESENTS = ['macro_genilamp', 'kebab', 'beer', 'spinach_roll', 'casket'];

/** Whether this visitor came for us. They keep their eyes on whoever they want to talk to. */
export const isForUs = (bot: Bot, npc: Npc): boolean => npc.target === bot.player || npc.faceEntity === bot.player.slot + 32768;

/** Drops the cheapest thing we carry until there is this much room. Returns false when everything is precious. */
export function* makeRoom(bot: Bot, slots: number = 1, value: number = Infinity): Flow<boolean> {
    const { pack, hands } = bot;
    for (let guard = 0; guard < 10 && pack.free < slots; guard++) {
        const cheapest = pack.items(type => type.iop[4]?.toLowerCase() === 'drop' && type.tradeable).sort((a, b) => worth(a.id, a.count) - worth(b.id, b.count))[0];
        if (!cheapest || worth(cheapest.id, cheapest.count) >= value) {
            return false;
        }
        yield* hands.free();
        hands.useItem(cheapest.slot, 'drop');
        yield* rest(1);
    }
    return pack.free >= slots;
}

/** Has a word with somebody who came to see us, and sees what we got for it. Returns false when we did not get to them. */
export function* greet(bot: Bot, npc: Npc): Flow<boolean> {
    const { hands, pack, player, cortex } = bot;
    const who = VISITORS[npcDebugName(npc.type)];
    const before = new Map(PRESENTS.map(name => [name, pack.count(name)]));
    const coins = pack.coins;

    let spoken = false;
    for (let attempt = 0; attempt < 8 && !spoken && npc.isActive; attempt++) {
        yield* hands.free();
        if (!hands.useNpc(npc, 'talk-to')) {
            yield* rest(1);
            continue;
        }
        yield* until(() => hands.canContinue, 6);
        if (hands.canContinue) {
            spoken = true;
            yield* talk(bot);
        }
    }
    if (!spoken) {
        return false;
    }

    // with a full inventory it ends up at our feet
    for (const name of PRESENTS) {
        const id = objId(name);
        const obj = bot.eyes.obj(candidate => candidate.type === id && candidate.receiver64 === player.hash64, 2);
        if (obj && (yield* makeRoom(bot))) {
            yield* take(bot, obj);
        }
    }

    const got = PRESENTS.filter(name => pack.count(name) > before.get(name)!).map(name => itemName(objId(name)));
    if (pack.coins > coins) {
        got.push(`${pack.coins - coins} coins`);
    }
    cortex.journal.add(`${who} came to see you${got.length > 0 ? ` and gave you: ${got.join(', ')}` : ''}`);
    yield* rest(bot.between(1, 3));
    yield* enjoy(bot);
    return true;
}

/** Uses up what random events give us, before it sits in the inventory for the rest of the day. */
function* enjoy(bot: Bot): Flow<void> {
    const { pack, hands } = bot;
    if (pack.has('macro_genilamp')) {
        yield* rubLamp(bot);
    }
    if (pack.has('casket')) {
        hands.useItem(pack.slot('casket'), 'open');
        yield* until(() => hands.canContinue, 4);
        yield* talk(bot);
    }
    for (const name of ['beer', 'kebab', 'spinach_roll']) {
        if (pack.has(name) && (foods.has(objId(name)) || name === 'beer') && (health(bot) < 1 || bot.chance(0.6))) {
            yield* hands.free();
            hands.useItem(pack.slot(name), ObjType.get(objId(name)).iop[0] ?? 1);
            yield* rest(3);
        }
    }
}

// ---- the plant

/**
 * Waits for the fruit of a strange plant, and picks it before the plant loses its patience. Returns false when we did
 * not get it and the plant is still waiting for us.
 */
export function* pickFruit(bot: Bot, plant: Npc): Flow<boolean> {
    const { hands, pack, senses, player } = bot;
    const fruit = objId('macro_triffidfruit');
    const before = pack.count(fruit);
    const picked = () => pack.count(fruit) > before || bot.eyes.obj(obj => obj.type === fruit && obj.receiver64 === player.hash64, 1) !== null;
    const deadline = World.currentTick + 70;
    while (World.currentTick < deadline && (picked() || (plant.isActive && npcDebugName(plant.type) === 'macro_triffidseed'))) {
        yield* hands.free();
        if (!picked()) {
            hands.useNpc(plant, 'pick');
            yield* until(() => picked() || senses.wasTold(/not here for you|ready to be picked/i, 1), 6);
        }
        if (picked()) {
            bot.cortex.journal.add('a strange plant grew next to you and you picked its fruit, which cures poison');
            return true;
        }
        if (senses.wasTold('not here for you', 3)) {
            return true;
        }
        yield* rest(bot.between(5, 9));
    }
    return false;
}

// ---- the lamp

const LAMP_SKILLS = ['attack', 'strength', 'defence', 'ranged', 'magic', 'prayer', 'agility', 'herblore', 'thieving', 'crafting', 'runecraft', 'mining', 'smithing', 'fishing', 'cooking', 'firemaking', 'woodcutting', 'fletching'];

/** Skills that the genie knows nothing about until you have done a quest, which shows in having trained them. */
const LOCKED: ReadonlySet<string> = new Set(['herblore', 'runecraft']);

/** What to wish for: more of what we are doing, or else something we like and are good at. */
function wish(bot: Bot): string {
    const { player, life, persona } = bot;
    const levelOf = (skill: string) => player.baseLevels[PlayerStatMap.get(skill.toUpperCase())!];
    const options = LAMP_SKILLS.filter(skill => !LOCKED.has(skill) || levelOf(skill) > 3);
    const current = options.find(skill => PlayerStatMap.get(skill.toUpperCase()) === life.activity?.skill);
    if (current && bot.chance(0.7)) {
        return current;
    }
    const scores = options.map(skill => ({ skill, score: levelOf(skill) * (persona.tastes[skill] ?? 1) * (0.5 + bot.random()) }));
    return scores.reduce((best, next) => (next.score > best.score ? next : best)).skill;
}

/** Makes a wish. The lamp gives more experience to whoever is already good at something. */
export function* rubLamp(bot: Bot): Flow<boolean> {
    const { hands, pack, cortex } = bot;
    const lamps = pack.count('macro_genilamp');
    for (let attempt = 0; attempt < 3; attempt++) {
        yield* hands.free();
        hands.useItem(pack.slot('macro_genilamp'), 'rub');
        yield* until(() => hands.isOpen('xplamp'), 4);
        const skill = wish(bot);
        yield* rest(bot.between(2, 5));
        if (!hands.isOpen('xplamp') || !hands.press(`xplamp:${skill}`)) {
            continue;
        }
        yield* rest(bot.between(1, 2));
        hands.press('xplamp:confirm');
        yield* until(() => pack.count('macro_genilamp') < lamps, 3);
        if (pack.count('macro_genilamp') < lamps) {
            cortex.journal.add(`you used the lamp of the genie for ${skill} experience`);
            yield* until(() => hands.canContinue, 3);
            yield* talk(bot);
            return true;
        }
        hands.closeInterface();
        yield* rest(1);
    }
    return false;
}
