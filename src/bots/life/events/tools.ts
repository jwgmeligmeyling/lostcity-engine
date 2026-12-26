import type Bot from '#/bots/Bot.js';
import { talk } from '#/bots/body/dialogue.js';
import { Place } from '#/bots/body/Eyes.js';
import { objDebugName, objId } from '#/bots/ids.js';
import { Slot } from '#/bots/lore/equipment.js';
import { worth } from '#/bots/lore/prices.js';
import { Flow, rest, until } from '#/bots/nervous/Flow.js';
import { closeBank, openBank, withdraw } from '#/bots/skills/bank.js';
import { regainTool } from '#/bots/skills/gather.js';
import { undress, wear } from '#/bots/skills/gear.js';

/** What an ent leaves of your axe, or an exploding rock of your pickaxe. */
export const BROKEN = /^macro_broken_([a-z]+)_(hatchet|pickaxe)$/;
/** What is left when the head flies off. */
export const HANDLE = /^macro_(hatchet|pickaxe)handle$/;
const HEAD = /^macro_([a-z]+)_(hatchet|pickaxe)head$/;

interface Repairman extends Place {
    npc: string;
    name: string;
    /** What he asks, by metal. */
    fees: Record<string, number>;
}

const REPAIRMEN: Record<string, Repairman> = {
    hatchet: { npc: 'bob', name: 'Bob', x: 3231, z: 3203, level: 0, fees: { black: 10, mithril: 18, adamant: 43, rune: 427 } },
    pickaxe: { npc: 'nurmof', name: 'Nurmof', x: 2998, z: 9844, level: 0, fees: { steel: 17, mithril: 43, adamant: 107, rune: 1100 } }
};

const toolOf = (metal: string, kind: string): string => `${metal}_${kind === 'hatchet' ? 'axe' : kind}`;
const inWords = (tool: string): string => tool.replace('_', ' ');

/** Brings a broken tool to somebody who can fix it, or throws it away when that is not worth the walk. */
export function* repair(bot: Bot, broken: string): Flow<void> {
    const { pack, hands, eyes, legs, cortex } = bot;
    const [, metal, kind] = BROKEN.exec(broken)!;
    const tool = toolOf(metal, kind);
    const smith = REPAIRMEN[kind];
    const fee = smith.fees[metal] ?? 0;
    const has = () => pack.has(tool) || pack.wears(tool);
    const wielded = pack.wears(broken);

    yield* rest(bot.between(2, 6));
    const value = worth(objId(tool));
    const away = legs.distanceTo(smith);
    if (away > (value > 5000 ? 1500 : 400) || pack.wealth < fee) {
        cortex.journal.add(`your ${inWords(tool)} broke and it is not worth repairing, so you threw it away`);
        yield* throwAway(bot, broken);
        return;
    }

    cortex.journal.add(`your ${inWords(tool)} broke, you are going to ask ${smith.name} to repair it`);
    if (wielded) {
        yield* undress(bot, Slot.WEAPON);
    }
    if (pack.coins < fee && (yield* openBank(bot))) {
        yield* withdraw(bot, 'coins', fee - pack.coins);
        yield* closeBank(bot);
    }
    for (let attempt = 0; attempt < 5 && !has() && pack.has(broken); attempt++) {
        yield* legs.goTo(smith, { radius: 4 });
        yield* hands.free();
        const npc = eyes.npc(smith.npc);
        if (!npc || !hands.useItemOnNpc(pack.slot(broken), npc)) {
            yield* rest(3);
            continue;
        }
        yield* until(() => hands.canContinue, 10);
        yield* talk(bot, ['yes'], 40);
    }
    if (has()) {
        cortex.journal.add(`${smith.name} repaired your ${inWords(tool)}`);
        if (wielded) {
            yield* wear(bot, tool);
        }
    } else {
        yield* throwAway(bot, broken);
    }
}

function* throwAway(bot: Bot, item: string): Flow<void> {
    if (bot.pack.wears(item)) {
        yield* undress(bot, Slot.WEAPON);
    }
    yield* bot.hands.free();
    bot.hands.useItem(bot.pack.slot(item), 'drop');
    yield* rest(1);
}

/** Puts the head of an axe or pickaxe back on, or gives up on it when it is nowhere to be seen. */
export function* mend(bot: Bot, handle: string): Flow<void> {
    const { pack, eyes, cortex } = bot;
    const wielded = pack.wears(handle);
    const kind = HANDLE.exec(handle)![1];
    const fits = (name: string) => HEAD.exec(name)?.[2] === kind;
    const carried = pack.items(type => fits(type.debugname ?? ''))[0];
    const head = carried ? objDebugName(carried.id) : objDebugName(eyes.obj(obj => fits(objDebugName(obj.type)), 12)?.type ?? -1);

    if (!HEAD.test(head)) {
        cortex.journal.add(`the head of your ${kind === 'hatchet' ? 'axe' : kind} flew off and you could not find it anymore`);
        yield* throwAway(bot, handle);
        return;
    }
    const tool = toolOf(HEAD.exec(head)![1], kind);
    if (yield* regainTool(bot, tool)) {
        cortex.journal.add(`the head of your ${inWords(tool)} flew off, but you found it and put it back on`);
        if (wielded) {
            yield* wear(bot, tool);
        }
    }
}
