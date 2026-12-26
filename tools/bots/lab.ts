/**
 * Watch bots do something, sped up.
 *
 *   npx tsx tools/bots/lab.ts --activity "hang out" --ticks 2000
 *   npx tsx tools/bots/lab.ts --activity woodcutting --stat woodcutting=30 --inv iron_axe --at 3087,3234 --trace all
 *
 * Options: --activity, --archetype, --count, --ticks, --at x,z[,level], --stat skill=level (repeatable),
 * --inv/--worn/--bank name[:count] (repeatable), --trace topic[,topic], --every ticks (status interval), --report
 */
import { parseArgs } from 'util';

import { Lab, report } from '#tools/bots/harness.js';

import type { Archetype } from '#/bots/persona/Persona.js';

const { values } = parseArgs({
    options: {
        activity: { type: 'string' },
        archetype: { type: 'string' },
        count: { type: 'string', default: '1' },
        ticks: { type: 'string', default: '1000' },
        at: { type: 'string' },
        stat: { type: 'string', multiple: true },
        inv: { type: 'string', multiple: true },
        worn: { type: 'string', multiple: true },
        bank: { type: 'string', multiple: true },
        trace: { type: 'string', default: 'focus,activity,nav,say' },
        every: { type: 'string', default: '200' },
        report: { type: 'boolean', default: false }
    }
});

const lab = await Lab.open();
lab.trace(...values.trace.split(','));

const bots = [];
for (let i = 0; i < parseInt(values.count); i++) {
    bots.push(
        await lab.spawn({
            activity: values.activity,
            archetype: values.archetype as Archetype | undefined,
            at: values.at?.split(',').map(Number) as [number, number, number?] | undefined,
            stats: values.stat && Object.fromEntries(values.stat.map(stat => [stat.split('=')[0], parseInt(stat.split('=')[1])])),
            inv: values.inv,
            worn: values.worn,
            bank: values.bank
        })
    );
}

const started = performance.now();
const ticks = parseInt(values.ticks);
const every = parseInt(values.every);
for (let done = 0; done < ticks; done += every) {
    await lab.run(Math.min(every, ticks - done));
    for (const bot of bots) {
        lab.log(bot, 'status', bot.toString());
    }
}
console.log(`${ticks} ticks in ${Math.round(performance.now() - started)}ms`);

if (values.report) {
    for (const bot of bots) {
        console.log(report(bot));
    }
}
lab.close();
