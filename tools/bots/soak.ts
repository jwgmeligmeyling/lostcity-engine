/**
 * Lets a whole population live its life for a while, and reports what it costs, what they do and what goes wrong.
 *
 *   npx tsx tools/bots/soak.ts --count 150 --ticks 6000
 *
 * Options: --count, --ticks, --human x,z (somebody who stands there and watches), --failures (all of them), --stuck ticks
 */
import { parseArgs } from 'util';

import { Bot, Lab, World } from '#tools/bots/harness.js';

// after the harness, which loads the world in the right order
const { distance } = await import('#/bots/body/Eyes.js');
const { placeName } = await import('#/bots/cortex/situation.js');
const { PlayerStat } = await import('#/engine/entity/PlayerStat.js');

const { values } = parseArgs({
    options: {
        count: { type: 'string', default: '150' },
        ticks: { type: 'string', default: '6000' },
        human: { type: 'string' },
        failures: { type: 'boolean', default: false },
        stuck: { type: 'string', default: '400' }
    }
});
const ticks = parseInt(values.ticks);
const patience = parseInt(values.stuck);

interface Life {
    name: string;
    kind: string;
    level: number;
    xp: number;
    before: number;
    at: { x: number; z: number; level: number };
    /** Last tick at which something about them changed. */
    changed: number;
    stuck: string | null;
}

const lab = await Lab.open();
const lives: Map<string, Life> = new Map();
const time: Map<string, number> = new Map();
const failures: Map<string, { count: number; who: Set<string> }> = new Map();
let outcomes = 0;
let deaths = 0;

Bot.tracer = (bot, topic, detail) => {
    if (topic === 'activity' && detail.startsWith('done with')) {
        outcomes++;
        const failure = /did not work out: (.*)/.exec(detail);
        if (failure) {
            const key = `${detail.slice(10, detail.indexOf(':'))}: ${failure[1].replace(/\d+/g, '#')}`;
            const seen = failures.get(key) ?? { count: 0, who: new Set() };
            seen.count++;
            seen.who.add(bot.name);
            failures.set(key, seen);
        }
    }
};

if (values.human) {
    const [x, z] = values.human.split(',').map(Number);
    await lab.spawn({ name: 'Watcher', puppet: true, at: [x, z] });
}
lab.manager.target = parseInt(values.count);

const costs: number[] = [];
const total = (bot: InstanceType<typeof Bot>) => bot.player.stats.reduce((sum, xp) => sum + xp, 0) / 10;
const dying: Set<object> = new Set();
let cpu = process.cpuUsage();

for (let i = 0; i < ticks; i++) {
    await lab.run(1);
    const used = process.cpuUsage(cpu);
    cpu = process.cpuUsage();
    costs.push((used.user + used.system) / 1000);

    for (const bot of lab.manager.bots) {
        const { player } = bot;
        if (player.slot === -1 || bot.numb) {
            continue;
        }
        const xp = total(bot);
        if (player.levels[PlayerStat.HITPOINTS] === 0 && !dying.has(bot)) {
            deaths++;
            dying.add(bot);
        } else if (player.levels[PlayerStat.HITPOINTS] > 0) {
            dying.delete(bot);
        }
        const life = lives.get(player.username) ?? { name: bot.name, kind: bot.persona.archetype, level: 0, xp, before: xp, at: { x: player.x, z: player.z, level: player.level }, changed: World.currentTick, stuck: null };
        lives.set(player.username, life);
        const doing = bot.party.doing ?? bot.life.activity?.name ?? 'nothing';
        time.set(doing.split(' with ')[0], (time.get(doing.split(' with ')[0]) ?? 0) + 1);
        if (distance(life.at, player) > 0 || life.at.level !== player.level || xp !== life.xp || bot.life.activity?.name === 'hanging out' || bot.life.activity?.name === 'merchanting') {
            life.changed = World.currentTick;
            life.stuck = null;
        } else if (World.currentTick - life.changed > patience && !life.stuck) {
            life.stuck = `${bot.life.activity?.name ?? 'nothing'} at ${placeName(player)} (${player.x}, ${player.z}, ${player.level}), focus ${bot.mind.focus?.name}: ${bot}`;
            console.log(`STUCK ${String(World.currentTick).padStart(5)} ${bot.name}: ${life.stuck}\n        ${bot.cortex.journal.read(4).join(' / ')}`);
        }
        life.at = { x: player.x, z: player.z, level: player.level };
        life.xp = xp;
        life.level = player.combatLevel;
    }

    if ((i + 1) % 1000 === 0) {
        const recent = costs.slice(-1000).sort((a, b) => a - b);
        console.log(
            `tick ${i + 1}: ${lab.manager.bots.length} online, ${(recent.reduce((a, b) => a + b, 0) / recent.length).toFixed(1)} ms per tick, 99% below ${recent[990].toFixed(0)} ms, longest ${recent[999].toFixed(0)} ms, ${Bot.mishaps} exceptions`
        );
    }
}

const everything = [...time.values()].reduce((a, b) => a + b, 0);
console.log('\nHow they spend their time');
for (const [name, spent] of [...time].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${((100 * spent) / everything).toFixed(1).padStart(5)}%  ${name}`);
}

console.log(`\nThings that did not work out: ${[...failures.values()].reduce((sum, { count }) => sum + count, 0)} of ${outcomes}`);
for (const [what, { count, who }] of [...failures].sort((a, b) => b[1].count - a[1].count).slice(0, values.failures ? undefined : 25)) {
    console.log(`  ${String(count).padStart(5)}x ${what} (${who.size} players)`);
}

const progress = [...lives.values()].map(life => ({ ...life, gained: life.xp - life.before })).sort((a, b) => b.gained - a.gained);
console.log(`\n${progress.length} players were online, ${progress.filter(life => life.gained > 0).length} gained experience, ${deaths} deaths, ${Bot.mishaps} exceptions`);
for (const life of progress.slice(0, 5)) {
    console.log(`  ${life.name} (${life.kind}, level ${life.level}) gained ${Math.round(life.gained)} experience`);
}
console.log(`\nStanding still at the end: ${[...lives.values()].filter(life => life.stuck).length}`);
lab.close(Bot.mishaps > 0 ? 1 : 0);
