/**
 * Prints a freshly made population, to see whether it looks like a world full of players.
 *
 * ```
 * npx tsx tools/bots/census.ts [how many] [--stories] [--only=archetype]
 * ```
 */
import { Lab } from '#tools/bots/harness.js';

import type Bot from '#/bots/Bot.js';
import type { Inventory } from '#/engine/Inventory.js';

const { placeName } = await import('#/bots/cortex/situation.js');
const { worth, writePrice } = await import('#/bots/lore/prices.js');
const { questPoints } = await import('#/bots/persona/quests.js');
const { default: ObjType } = await import('#/cache/config/ObjType.js');
const { PlayerStat, PlayerStatNameMap } = await import('#/engine/entity/PlayerStat.js');

const flags = process.argv.slice(2).filter(argument => argument.startsWith('--'));
const count = parseInt(process.argv.slice(2).find(argument => !argument.startsWith('--')) ?? '100');
const only = flags.find(flag => flag.startsWith('--only='))?.slice(7);

const total = (inventory: Inventory): number => inventory.items.reduce((sum, item) => sum + (item ? worth(item.id, item.count) : 0), 0);

function list(inventory: Inventory, most: number): string {
    const items = inventory.items.filter(item => item !== null).sort((a, b) => worth(b.id, b.count) - worth(a.id, a.count));
    return `${items
        .slice(0, most)
        .map(({ id, count }) => {
            const type = ObjType.get(id);
            const name = type.certtemplate !== -1 ? `${ObjType.get(type.certlink).debugname}#` : type.debugname;
            return count > 1 ? `${name}:${writePrice(count)}` : name;
        })
        .join(' ')}${items.length > most ? ` +${items.length - most}` : ''}`;
}

const wealthOf = ({ pack }: Bot): number => total(pack.inventory) + total(pack.worn) + total(pack.bank);

function skills({ player }: Bot): string {
    const { baseLevels } = player;
    const combat = [PlayerStat.ATTACK, PlayerStat.STRENGTH, PlayerStat.DEFENCE, PlayerStat.HITPOINTS, PlayerStat.RANGED, PlayerStat.MAGIC, PlayerStat.PRAYER].map(stat => baseLevels[stat]).join('/');
    const best = [...PlayerStatNameMap.keys()]
        .filter(stat => stat >= PlayerStat.COOKING && baseLevels[stat] > 1)
        .sort((a, b) => baseLevels[b] - baseLevels[a])
        .slice(0, 5);
    return `${combat}  ${best.map(stat => `${PlayerStatNameMap.get(stat)!.toLowerCase()} ${baseLevels[stat]}`).join(', ')}`;
}

/** How many of each there are, most common first. */
function tally(title: string, names: string[]): void {
    const counts = new Map<string, number>();
    names.forEach(name => counts.set(name, (counts.get(name) ?? 0) + 1));
    console.log(`\n${title}`);
    for (const [name, number] of [...counts].sort((a, b) => b[1] - a[1])) {
        console.log(`  ${String(number).padStart(4)}  ${name}`);
    }
}

const lab = await Lab.open();
const { manager } = lab;
const place = new Map<string, string>();
manager.target = count;
await lab.until(() => {
    for (const bot of manager.bots) {
        if (bot.loggedInAt !== -1 && !place.has(bot.name)) {
            place.set(bot.name, placeName(bot.player));
        }
    }
    return place.size >= count;
}, 2000);
manager.target = -1;
await lab.run(12);

const people = manager.bots.filter(bot => !only || bot.persona.archetype === only).sort((a, b) => a.persona.archetype.localeCompare(b.persona.archetype) || a.player.combatLevel - b.player.combatLevel);
for (const bot of people) {
    const { player, persona, pack, memory } = bot;
    console.log(`\n${bot.name.padEnd(13)}${persona.archetype.padEnd(9)} level ${player.combatLevel}  ${persona.gender === 1 ? 'f' : 'm'}  ${questPoints(player)} qp  ${writePrice(wealthOf(bot))}  at ${place.get(bot.name)}, ${bot.life.doing}`);
    console.log(`    skills  ${skills(bot)}`);
    console.log(`    worn    ${list(pack.worn, 12)}`);
    console.log(`    carried ${list(pack.inventory, 8)}`);
    console.log(`    bank    ${list(pack.bank, 14)}`);
    console.log(`    goal    ${memory.goal}`);
    console.log(`    friends ${memory.friends.map(friend => `${friend.name} (${friend.notes.join('; ')})`).join(', ')}`);
    if (flags.includes('--stories')) {
        console.log(`    story   ${persona.story}`);
        console.log(`    voice   ${persona.voice}`);
    }
}

tally(
    'Kinds of players',
    people.map(bot => bot.persona.archetype)
);
tally('Combat levels', people.map(bot => `${String(Math.floor(bot.player.combatLevel / 10) * 10).padStart(3)}+`).sort());
tally(
    'Places',
    people.map(bot => place.get(bot.name)!.replace('near ', ''))
);
tally(
    'Busy with',
    people.map(bot => bot.life.activity?.name ?? 'nothing')
);
const wealth = people.map(wealthOf).sort((a, b) => a - b);
console.log(`\nWealth: ${[0.1, 0.25, 0.5, 0.75, 0.9, 1].map(part => `${part * 100}% has up to ${writePrice(wealth[Math.min(wealth.length - 1, Math.floor(part * wealth.length))])}`).join(', ')}`);
lab.close();
