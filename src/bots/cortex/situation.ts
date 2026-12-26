import { BANKS } from '#/bots/atlas/banks.js';
import { SPOTS } from '#/bots/atlas/spots.js';
import type Bot from '#/bots/Bot.js';
import { ago } from '#/bots/cortex/Journal.js';
import { distance } from '#/bots/body/Eyes.js';
import { npcName } from '#/bots/ids.js';
import { worth, writePrice } from '#/bots/lore/prices.js';
import { TOWNS } from '#/bots/nav/places.js';
import { describeTable } from '#/bots/skills/trade.js';
import InvType from '#/cache/config/InvType.js';
import ObjType from '#/cache/config/ObjType.js';
import Npc from '#/engine/entity/Npc.js';
import Player from '#/engine/entity/Player.js';
import { PlayerStat, PlayerStatEnabled, PlayerStatNameMap } from '#/engine/entity/PlayerStat.js';
import type { Inventory } from '#/engine/Inventory.js';
import World from '#/engine/World.js';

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

/**
 * Everything a bot is aware of at this moment, for the language model to read. What it could go and do is a long list,
 * so that is only there when there is something to decide.
 */
export function describeSituation(bot: Bot, reason: string, isDeciding: boolean): string {
    const { player, pack, eyes, life, party, mouth, cortex } = bot;
    const lines: string[] = [];

    lines.push('# You');
    lines.push(`You are ${bot.loggedInAt === -1 ? '' : `${whereabouts(player)}, `}${party.doing ?? life.doing}${life.activity && !party.doing ? ` (started ${ago(World.currentTick - life.since)})` : ''}.`);
    if (bot.mind.focus && bot.mind.focus.name !== 'life' && bot.mind.focus.name !== 'company') {
        lines.push(`Right now you are interrupted by something else: ${bot.mind.focus.name}.`);
    }
    const table = describeTable(bot);
    if (table) {
        lines.push(table);
    }
    lines.push(`Combat level ${player.combatLevel}, ${player.levels[PlayerStat.HITPOINTS]} of ${player.baseLevels[PlayerStat.HITPOINTS]} hitpoints. Skills: ${describeSkills(player)}.`);
    lines.push(`Wearing: ${listItems(pack.worn)}. Carrying: ${listItems(pack.inventory)}. In the bank: ${listItems(pack.bank, 10)}.`);
    if (party.members.size > 0) {
        lines.push(`You are teamed up with ${[...party.members].map(name => World.getPlayerByUsername(name)?.displayName ?? name).join(', ')}. ${party.describe()}`);
    }

    const people = eyes
        .players()
        .sort((a, b) => Number(party.isMember(b)) - Number(party.isMember(a)) || eyes.distanceTo(a) - eyes.distanceTo(b))
        .slice(0, 8);
    lines.push('', '# Around you');
    lines.push(...(people.length > 0 ? people.map(other => describePlayer(bot, other)) : ['There is nobody else.']));
    const monsters = new Map<string, number>();
    for (const npc of eyes.npcs(npc => eyes.distanceTo(npc) <= 10)) {
        const name = `${npcName(npc.type).toLowerCase()}`;
        monsters.set(name, (monsters.get(name) ?? 0) + 1);
    }
    if (monsters.size > 0) {
        lines.push(`Characters of the game itself: ${[...monsters].map(([name, count]) => (count > 1 ? `${count}x ${name}` : name)).join(', ')}.`);
    }

    const happened = cortex.journal.read();
    if (happened.length > 0) {
        lines.push('', '# What happened, oldest first', ...happened.map(entry => `- ${entry}`));
    }
    if (mouth.pending.length > 0) {
        lines.push(`You are still typing: ${mouth.pending.join(' / ')}`);
    }

    const options = isDeciding ? life.options().slice(0, 10) : [];
    if (options.length > 0) {
        lines.push('', '# Things you could go and do (tool: do)');
        for (const { activity } of options) {
            const targets = activity.targets?.(bot).slice(0, 4) ?? [];
            lines.push(`- ${activity.name}${targets.length > 0 ? `: ${targets.join(', ')}` : ''}`);
        }
    }

    lines.push('', '# Now', reason);
    return lines.join('\n');
}
