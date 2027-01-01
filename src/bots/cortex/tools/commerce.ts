import type Bot from '#/bots/Bot.js';
import { wishIn } from '#/bots/cortex/hints.js';
import { pretendsToBeHuman } from '#/bots/cortex/honesty.js';
import { findPlayer, isHuman } from '#/bots/cortex/people.js';
import { did, didNot, didSaying, Input, integer, parameters, PLAYER, SAY, text, Tool } from '#/bots/cortex/Tool.js';
import { clean, splitEffect, TEXT_EFFECTS } from '#/bots/cortex/tools/speech.js';
import { wearingTakes } from '#/bots/cortex/tools/knowledge.js';
import { canWear } from '#/bots/lore/equipment.js';
import Lexicon, { Goods } from '#/bots/lore/lexicon.js';
import { valueOf, writePrice } from '#/bots/lore/prices.js';
import { rest, until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { allowance, carries, carriedOf, dealingWith, describeDebt, fetchGoods, FETCHING, objection, ownedOf, propose, shareOf } from '#/bots/skills/deals.js';
import { wear } from '#/bots/skills/gear.js';
import { presentFor } from '#/bots/skills/kit.js';
import { stallOf } from '#/bots/skills/market.js';
import { nearestBank } from '#/bots/skills/bank.js';
import { noteOf, plainOf } from '#/bots/skills/trade.js';
import { markPresent } from '#/bots/social/piles.js';
import ObjType from '#/cache/config/ObjType.js';
import WordEnc from '#/cache/wordenc/WordEnc.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

/** Which of our things somebody means: a potion with any number of doses in it will do. */
function mine(bot: Bot, id: number, count: number): number {
    const kin = Lexicon.kin(plainOf(id));
    return kin.find(other => ownedOf(bot, other) >= count) ?? kin.find(other => ownedOf(bot, other) > 0) ?? plainOf(id);
}

/** Somebody near us, or somebody we go to when they are not: those we are in a team with or owe something. */
function findPartner(bot: Bot, name: string): Player | null {
    const partner = findPlayer(bot, name, true);
    return partner && (bot.eyes.sees(partner) || bot.party.isMember(partner) || bot.memory.haul.dueTo(partner.username) >= 1) ? partner : null;
}

/** What we would hand over, or why that is not possible. */
function toGive(bot: Bot, partner: Player, words: string): Goods[] | string {
    if (/\b(share|loot)\b/i.test(words)) {
        const share = shareOf(bot, partner.username);
        return share.length > 0 ? share : (describeDebt(bot, partner.username) ?? `there is nothing to share: you have no loot from fights together with ${partner.displayName}, or they had their part already`);
    }
    const { goods, unknown } = Lexicon.readGoods(words);
    if (unknown) {
        return `you do not know what "${unknown}" is. Write what you give like "100 lobster" or "20k"`;
    }
    const giving: Goods[] = [];
    for (const { id: named, count: wanted, noted } of goods) {
        const id = mine(bot, named, wanted === Infinity ? 1 : wanted);
        const owned = ownedOf(bot, id);
        if (owned === 0 || (wanted !== Infinity && owned < wanted)) {
            return owned === 0 ? `you have no ${Lexicon.nameOf(id)}` : `you only have ${Lexicon.writeGoods([{ id, count: owned }])}`;
        }
        giving.push({ id, count: wanted === Infinity ? owned : wanted, noted });
    }
    return giving.filter(({ count }) => count > 0);
}

function toGet(words: string): Goods[] | string {
    const { goods, unknown } = Lexicon.readGoods(words);
    if (unknown) {
        return `you do not know what "${unknown}" is. Write what you want like "100 lobster" or "20k"`;
    }
    const vague = goods.find(({ count }) => count === Infinity);
    return vague ? `you have to say how many ${Lexicon.nameOf(vague.id)} you want` : goods.filter(({ count }) => count > 0);
}

const trade: Tool = {
    name: 'trade',
    description: 'Exchange things with them, for a price that you agreed on. Call it again to change the deal.',
    parameters: parameters(
        {
            ...SAY,
            give: text('What you give in total, for example "100 lobster" or "20k".'),
            want: text('What you want for it in total.'),
            ...PLAYER
        },
        'say'
    ),
    run(bot, input) {
        const partner = findPartner(bot, input.text('player'));
        if (!partner) {
            return didNot(`you do not see anybody called ${input.text('player') || 'that'} around here`);
        }
        const name = partner.displayName;
        const current = dealingWith(bot);
        if (current && current !== partner.username) {
            return didNot(`you are still trading with ${World.getPlayerByUsername(current)?.displayName ?? current}. Finish that first, or use stop`);
        }
        const give = toGive(bot, partner, input.text('give'));
        if (typeof give === 'string') {
            return didNot(`${give}, so there was no trade with ${name}`);
        }
        const want = toGet(input.text('want'));
        if (typeof want === 'string') {
            return didNot(want);
        }
        if (current && give.length === 0 && want.length === 0) {
            // what we agreed on before still stands
            return did(`you are trading with ${name} already`);
        }
        const reason = objection(bot, partner, { give, want });
        if (reason) {
            return didNot(`you did not go through with that trade with ${name}: ${reason}`);
        }

        propose(bot, partner, { give, want });
        const debt = want.length === 0 && describeDebt(bot, partner.username, give);
        const deal = give.length === 0 && want.length === 0 ? 'to see what they put up' : `you give ${Lexicon.writeGoods(give)} and want ${want.length > 0 ? Lexicon.writeGoods(want) : 'nothing for it'}${debt ? `. After that ${debt}` : ''}`;
        if (current) {
            return did(`you changed the deal with ${name}: ${deal}`);
        }
        if (!carries(bot, give)) {
            const missing = Lexicon.writeGoods(give.filter(({ id, count }) => carriedOf(bot, id) < count));
            const bank = nearestBank(bot);
            const steps = bank ? Math.round(bot.legs.distanceTo(bank)) : 0;
            const fetching = `you are getting ${missing} from the bank${steps > 15 ? `, ${steps} steps away,` : ''} for the trade with ${name}: ${deal}`;
            // "here you go" while we run away is not what anybody expects to see
            return isHuman(partner) ? didSaying(fetching, FETCHING) : did(fetching);
        }
        return did(`you go and trade with ${name}: ${deal}`);
    }
};

const give: Tool = {
    name: 'give',
    description: 'Give them something for nothing. You walk up to them and open a trade.',
    parameters: parameters({ ...SAY, items: text('For example "iron scimitar and 5 lobster" or "500 coins". Or "share": their part of what you got together.'), ...PLAYER }, 'items'),
    run(bot, input) {
        const partner = findPartner(bot, input.text('player'));
        const items = input.text('items');
        // people are not that precise about what they have lying around
        const kit = partner && typeof toGive(bot, partner, items || 'something') === 'string' && !/\b(share|loot)\b/i.test(items) ? presentFor(bot, partner, wishIn(`give me ${items}`) ?? 'gear') : [];
        return trade.run(bot, new Input({ player: input.text('player'), give: kit.length > 0 ? Lexicon.writeGoods(kit) : items }));
    }
};

const drop: Tool = {
    name: 'drop',
    hidden: true,
    description: 'Drop something that you have on the ground, where others can pick it up: to share food, or to throw a drop party. To give something to one player, use trade.',
    parameters: parameters({ item: text('What to drop, for example "lobster".'), amount: integer('How many. Leave out for one.') }, 'item'),
    run(bot, input) {
        const amount = input.number('amount');
        const found = Lexicon.findItem(input.text('item'));
        if (!found) {
            return didNot(`you do not know what "${input.text('item')}" is`);
        }
        const id = mine(bot, found.value, amount ?? 1);
        const form = [id, noteOf(id)].find(candidate => bot.pack.has(candidate)) ?? id;
        const name = Lexicon.nameOf(id);
        if (ownedOf(bot, id) === 0) {
            return didNot(`you have no ${name}`);
        }
        const have = bot.pack.count(form);
        // a pile can not be split
        const stack = ObjType.get(form).stackable;
        const count = Math.min(Math.max(1, amount ?? 1), have > 0 ? have : ownedOf(bot, id), 28);
        if (stack && have > 0 && (amount ?? 1) < have) {
            return didNot(`you can only drop all ${have} ${name} at once, because they are in one pile`);
        }
        const goods: Goods[] = [{ id, count: stack && have > 0 ? have : count, noted: false }];
        const value = valueOf(goods);
        if (value > allowance(bot, null)) {
            return didNot(`${Lexicon.writeGoods(goods)} is worth about ${writePrice(value)}, that is too much to throw away`);
        }
        const here = { x: bot.player.x, z: bot.player.z, level: bot.player.level };
        bot.mind.cancel('dropping something');
        bot.mind.interrupt({
            name: 'dropping something',
            priority: Priority.SOCIAL,
            *flow() {
                if (!carries(bot, goods) && !((yield* fetchGoods(bot, goods)) && (yield* bot.legs.goTo(here, { radius: 1 })))) {
                    return bot.cortex.journal.add(`you could not get ${Lexicon.writeGoods(goods)} from the bank`);
                }
                let dropped = 0;
                for (let guard = 0; guard < 60 && dropped < goods[0].count; guard++) {
                    yield* bot.hands.free();
                    const slot = [id, noteOf(id)].map(candidate => bot.pack.slot(candidate)).find(candidate => candidate !== -1);
                    if (slot === undefined) {
                        break;
                    }
                    const before = carriedOf(bot, id);
                    markPresent(bot.player, bot.pack.at(slot)!.id);
                    bot.hands.useItem(slot, 'drop');
                    yield* until(() => carriedOf(bot, id) < before, 3);
                    dropped += before - carriedOf(bot, id);
                    yield* rest(bot.between(0, 1));
                }
                if (dropped > 0) {
                    bot.memory.give('', valueOf([{ id, count: dropped }]));
                    bot.cortex.journal.add(`you dropped ${Lexicon.writeGoods([{ id, count: dropped }])} on the ground`);
                }
            }
        });
        return did();
    }
};

const putOn: Tool = {
    name: 'wear',
    description: 'Put on something that you have.',
    parameters: parameters({ ...SAY, item: text('What.') }, 'item'),
    run(bot, input) {
        const found = Lexicon.findItem(input.text('item'));
        if (!found) {
            return didNot(`you do not know what "${input.text('item')}" is`);
        }
        const id = mine(bot, found.value, 1);
        const type = ObjType.get(id);
        const name = Lexicon.nameOf(id);
        if (bot.pack.wears(id)) {
            return did(`you are already wearing your ${name}`);
        }
        if (type.wearpos === -1) {
            return didNot(`${name} is not something you can wear`);
        }
        if (ownedOf(bot, id) === 0) {
            return didNot(`you have no ${name}`);
        }
        if (!canWear(bot.player, type)) {
            return didNot(`you can not wear ${name}, because that takes ${wearingTakes(type)}`);
        }
        bot.mind.cancel('changing clothes');
        bot.mind.interrupt({
            name: 'changing clothes',
            priority: Priority.SOCIAL,
            *flow() {
                const count = type.stackable ? ownedOf(bot, id) : 1;
                const ready = bot.pack.has(id) || (yield* fetchGoods(bot, [{ id, count, noted: false }]));
                const worn = ready && (yield* wear(bot, id));
                bot.cortex.journal.add(worn ? `you put on your ${name}` : `you could not put on your ${name}`);
            }
        });
        return did(bot.pack.has(id) ? '' : `you are getting your ${name} from the bank to put it on`);
    }
};

const advertise: Tool = {
    name: 'advertise',
    hidden: true,
    description: 'Only while you are merchanting: the line that you will repeat every couple of seconds from now on, to tell everybody what you buy or sell and for how much.',
    parameters: parameters({ text: text('The line, at most 80 characters, the way traders shout.'), effect: text('Colour and movement of the text, which many traders use to stand out.', TEXT_EFFECTS) }, 'text'),
    run(bot, input) {
        const stall = stallOf(bot);
        if (!stall) {
            return didNot('you are not at a trading place with something to buy or sell. Use do with merchanting for that, or say to say something once');
        }
        const line = clean(input.text('text'), bot.name).slice(0, 80);
        if (!line) {
            return did();
        }
        if (pretendsToBeHuman(line)) {
            return didNot(`you wanted to shout "${line}", but that is not true: you are a computer player, and you never deny that. Write something true instead`);
        }
        if (WordEnc.filter(line).includes('*')) {
            return didNot(`you wanted to shout "${line}", but part of that would come out as ****, so write it differently`);
        }
        const [colour, effect] = splitEffect(input.text('effect'));
        stall.advert = { text: line, colour, effect };
        return did(`you keep shouting: ${line}`);
    }
};

export default [give, trade, drop, putOn, advertise];
