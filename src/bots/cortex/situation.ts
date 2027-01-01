import { BANKS } from '#/bots/atlas/banks.js';
import { SPOTS } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { ago, clock, TICK } from '#/bots/clock.js';
import { distance } from '#/bots/body/Eyes.js';
import Journal, { type Entry } from '#/bots/cortex/Journal.js';
import { isHuman } from '#/bots/cortex/people.js';
import { npcName, varpId } from '#/bots/ids.js';
import { describeMonsters } from '#/bots/lore/danger.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { worth, writePrice } from '#/bots/lore/prices.js';
import { TOWNS } from '#/bots/nav/places.js';
import { describeDebt, ownedOf, shareOf } from '#/bots/skills/deals.js';
import { describeSpare, isHelpful, isNewcomer, spareFor } from '#/bots/skills/kit.js';
import { describeTable } from '#/bots/skills/trade.js';
import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import Npc from '#/engine/entity/Npc.js';
import Player, { getExpByLevel } from '#/engine/entity/Player.js';
import { PlayerStat, PlayerStatEnabled, PlayerStatNameMap } from '#/engine/entity/PlayerStat.js';
import type { Inventory } from '#/engine/Inventory.js';
import World from '#/engine/World.js';
import { toSafeName } from '#/util/JString.js';

/** Name of the best known place near somewhere. */
export function placeName(at: { x: number; z: number }): string {
    let best = { name: 'the middle of nowhere', score: Infinity };
    const consider = (name: string, place: { x: number; z: number }, handicap: number) => {
        const away = distance(at, place);
        if (away <= 45 && away + handicap < best.score) {
            best = { name: away <= 12 ? name : `near ${name}`, score: away + handicap };
        }
    };
    for (const bank of BANKS) {
        consider(bank.name, bank, 0);
    }
    for (const spot of SPOTS) {
        consider(spot.name, spot, spot.famous ? 0 : 8);
    }
    for (const town of Object.values(TOWNS)) {
        for (const hangout of town.hangouts) {
            consider(town.name, hangout, 4);
        }
    }
    return best.name;
}

/** Where something is, to follow "you are": "at Lumbridge", "near Lumbridge", "in the middle of nowhere". */
export function whereabouts(at: { x: number; z: number }): string {
    const name = placeName(at);
    return name.startsWith('near ') ? name : `${name.startsWith('the middle') ? 'in' : 'at'} ${name}`;
}

/** "3 lobster, 1200 coins, rune scimitar" */
function listItems(inventory: Inventory | null, max: number = 12): string {
    const counts: Map<number, number> = new Map();
    for (const item of inventory?.items ?? []) {
        if (item) {
            counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
        }
    }
    const items = [...counts].sort((a, b) => worth(b[0], b[1]) - worth(a[0], a[1]));
    const names = items.slice(0, max).map(([id, count]) => itemName(id, count));
    if (items.length > max) {
        names.push(`${items.length - max} other things`);
    }
    return names.join(', ') || 'nothing';
}

export function itemName(id: number, count: number = 1): string {
    const type = ObjType.get(id);
    const plain = type.certtemplate !== -1 ? ObjType.get(type.certlink) : type;
    const name = `${(plain.name ?? 'something').toLowerCase()}${type.certtemplate !== -1 ? ' (noted)' : ''}`;
    return count === 1 ? name : `${count >= 10000 ? writePrice(count) : count} ${name}`;
}

/** What somebody is up to, as far as you can tell by looking. */
function activityOf(player: Player): string {
    const { target } = player;
    if (target instanceof Npc) {
        return `, busy with a ${npcName(target.type).toLowerCase()}`;
    }
    if (target instanceof Player) {
        return `, busy with ${target.displayName}`;
    }
    return player.hasWaypoints() ? ', walking' : '';
}

function describePlayer(bot: Bot, player: Player): string {
    const { memory, party } = bot;
    const known = memory.recall(player.displayName);
    const relation = party.isMember(player) ? 'on your team' : known?.friend ? 'your friend' : known && known.talks > 0 ? 'you talked before' : null;
    const notes = known?.notes.length ? ` You remember: ${known.notes.join('; ')}.` : '';
    return `- ${player.displayName}, combat level ${player.combatLevel}, ${bot.eyes.distanceTo(player)} steps away, wearing ${listItems(player.getInventory(InvType.WORN), 6)}${activityOf(player)}${relation ? ` (${relation})` : ''}.${notes}`;
}

function describeSkills(player: Player): string {
    const skills: string[] = [];
    for (const [stat, name] of PlayerStatNameMap) {
        if (PlayerStatEnabled[stat] && player.baseLevels[stat] > 1) {
            skills.push(`${name.toLowerCase()} ${player.baseLevels[stat]}`);
        }
    }
    return skills.join(', ') || 'all level 1';
}

/** What people like to know about their account: how far it is to the next level, and the total. */
function describeProgress(bot: Bot): string {
    const { player, life } = bot;
    const total = player.baseLevels.reduce((sum, base, stat) => sum + (PlayerStatEnabled[stat] ? base : 0), 0);
    const parts = [`Total level ${total}, ${player.getVar(varpId('qp'))} quest points.`];
    const skill = life.activity?.skill;
    if (skill !== undefined && player.baseLevels[skill] < 99) {
        const missing = Math.ceil((getExpByLevel(player.baseLevels[skill] + 1) - player.stats[skill]) / 10);
        parts.push(`${missing} xp to go to level ${player.baseLevels[skill] + 1} ${PlayerStatNameMap.get(skill)?.toLowerCase()}.`);
    }
    return parts.join(' ');
}

/** Things that were said or happened a while ago, under a line that says when. */
function writeHistory(entries: readonly { at: number; text: string }[]): string[] {
    const lines: string[] = [];
    let when = '';
    for (const { at, text } of entries) {
        if (ago(at) !== when) {
            when = ago(at);
            lines.push(`${when.charAt(0).toUpperCase()}${when.slice(1)}:`);
        }
        lines.push(`- ${text}`);
    }
    return lines;
}

/** What we have for somebody who could use a hand, so that we do not have to think of that ourselves. */
function describeSpares(bot: Bot, other: Player): string[] {
    const name = other.displayName;
    const spare = isHuman(other) && isNewcomer(bot, other) ? describeSpare(bot, spareFor(bot, other)) : '';
    return [
        ...(isHelpful(bot, other) ? [`${name} just started playing. You remember what that was like, so when ${name} asks for help you say yes, whatever mood you are in.`] : []),
        ...(spare ? [`Things that you do not need and ${name} could use: ${spare}.`] : [])
    ];
}

/** Everything we know about somebody that can not be seen from here, and what we said to each other before what just happened. */
function describeBond(bot: Bot, name: string, before: number): string[] {
    const { memory, eyes } = bot;
    const known = memory.recall(name);
    if (!known) {
        return [];
    }
    const lines: string[] = [];
    const username = toSafeName(name);
    if (known.notes.length > 0 && !eyes.player(name)) {
        lines.push(`You remember: ${known.notes.join('; ')}.`);
    }
    const share = shareOf(bot, username);
    const debt = describeDebt(bot, username, share);
    if (share.length > 0) {
        const loot = memory.haul.left(id => ownedOf(bot, id));
        lines.push(
            `${loot.length > 0 ? `Loot that you picked up with others and did not divide yet: ${Lexicon.writeGoods(loot)}` : 'You used or sold the loot that you got together'}. ${debt ? `A part of the share of ${known.name} that you can give now` : `A fair share for ${known.name}`} is ${Lexicon.writeGoods(share)}: to hand that over, call trade and give "share".${debt ? ` After that ${debt}.` : ''}`
        );
    } else if (debt) {
        lines.push(`${debt.charAt(0).toUpperCase()}${debt.slice(1)}.`);
    }
    const said = memory.conversation(name, 16, before);
    if (said.length > 0) {
        lines.push('What you said to each other before, oldest first.', ...writeHistory(said.map(({ at, mine, text, whispered }) => ({ at, text: `${mine ? 'you' : known.name}${whispered ? ', in private' : ''}: ${text}` }))));
    }
    return lines.length > 0 ? ['', `# You and ${known.name}`, ...lines] : [];
}

/**
 * Everything a bot is aware of at this moment, for the language model to read. What was said to somebody that it is
 * `about`, or by them, since a certain moment is left out: that is a part of the conversation itself.
 */
export function describeSituation(bot: Bot, { about = null, before = Infinity }: { about?: string | null; before?: number } = {}): string {
    const { player, pack, eyes, life, party, cortex, memory } = bot;
    const lines: string[] = [];

    lines.push('# You');
    lines.push(`You are ${bot.loggedInAt === -1 ? '' : `${whereabouts(player)}, `}${party.doing ?? life.doing}${life.activity && !party.doing ? ` (started ${ago(clock.now() - (World.currentTick - life.since) * TICK)})` : ''}.`);
    if (bot.mind.focus && bot.mind.focus.name !== 'life' && bot.mind.focus.name !== 'company' && bot.mind.focus.name !== 'talking') {
        lines.push(`Right now you are interrupted by something else: ${bot.mind.focus.name}.`);
    }
    const table = describeTable(bot);
    if (table) {
        lines.push(table);
    }
    lines.push(`Combat level ${player.combatLevel}, ${player.levels[PlayerStat.HITPOINTS]} of ${player.baseLevels[PlayerStat.HITPOINTS]} hitpoints. Skills: ${describeSkills(player)}. ${describeProgress(bot)}`);
    lines.push(`Wearing: ${listItems(pack.worn)}. Carrying: ${listItems(pack.inventory)}. In the bank: ${listItems(pack.bank, 10)}.`);
    if (party.members.size > 0) {
        lines.push(`You are teamed up with ${[...party.members].map(name => World.getPlayerByUsername(name)?.displayName ?? name).join(', ')}. ${party.describe()}`);
    }

    const somebody = about ?? party.human;
    const interest = (other: Player) => (other.displayName === somebody ? 2 : Number(party.isMember(other)));
    const people = eyes
        .players()
        .sort((a, b) => interest(b) - interest(a) || eyes.distanceTo(a) - eyes.distanceTo(b))
        .slice(0, 6);
    lines.push('', '# Around you');
    lines.push(...(people.length > 0 ? people.map(other => describePlayer(bot, other)) : ['There is nobody else.']));
    const partner = somebody === null ? null : (people.find(other => other.displayName === somebody) ?? null);
    const monsters = describeMonsters(bot, partner);
    if (monsters.length > 0) {
        lines.push(`Characters of the game itself: ${monsters.join(', ')}.`);
    }

    // whatever is in the journal does not have to be told twice
    const isNew = ({ at, talk }: Entry) => at < before && !(talk && talk.who === somebody);
    const happened = cortex.journal.recent().filter(isNew);
    const recently = Math.min(before, happened[0]?.at ?? Infinity);
    const events = memory.recentEvents(4, recently);
    if (events.length > 0) {
        lines.push('', '# Earlier', ...writeHistory(events.map(({ at, text }) => ({ at, text: `you ${text}` }))));
    }
    if (somebody) {
        lines.push(...describeBond(bot, somebody, before));
    }
    if (partner) {
        lines.push(...describeSpares(bot, partner));
    }
    if (happened.length > 0) {
        lines.push('', '# What happened lately, oldest first', ...happened.slice(-10).map(entry => `- ${Journal.write(entry)}`));
    }
    if (about !== null) {
        lines.push('', `From here on you read what ${about} types, and you write what you type back.`);
    }
    return lines.join('\n');
}
