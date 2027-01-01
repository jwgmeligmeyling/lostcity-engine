import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { Bot, Lab, World } from '#tools/bots/harness.js';
import type { Scenario } from '#tools/bots/harness.js';

/**
 * Plays out situations in a private world and checks that bots deal with them.
 *
 *   npx tsx tools/bots/check.ts                 everything
 *   npx tsx tools/bots/check.ts bank fight      only scenarios whose name contains one of these words
 *   npx tsx tools/bots/check.ts --trace fight   the same, and show what the bots are up to
 */
const args = process.argv.slice(2);
const trace = args.includes('--trace');
const filters = args.filter(arg => !arg.startsWith('--'));

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scenarios');
const scenarios: Scenario[] = [];
for (const file of fs.readdirSync(dir).sort()) {
    if (file.endsWith('.ts')) {
        const module = (await import(`#tools/bots/scenarios/${file.replace(/\.ts$/, '.js')}`)) as { default: Scenario[] };
        scenarios.push(...module.default);
    }
}

const chosen = scenarios.filter(scenario => filters.length === 0 || filters.some(filter => scenario.name.includes(filter)));
const lab = await Lab.open();
if (trace) {
    lab.trace();
}

let failures = 0;
for (const scenario of chosen) {
    const started = Date.now();
    const tick = World.currentTick;
    let outcome = 'ok';
    const mishaps = Bot.mishaps;
    try {
        await scenario.run(lab);
        if (Bot.mishaps > mishaps) {
            throw new Error('a bot ran into an exception, see above');
        }
    } catch (err) {
        failures++;
        outcome = `FAILED: ${err instanceof Error ? (trace ? err.stack : err.message) : err}`;
    }
    console.log(`${outcome === 'ok' ? 'ok  ' : 'FAIL'} ${scenario.name} (${World.currentTick - tick} ticks, ${((Date.now() - started) / 1000).toFixed(1)}s)${outcome === 'ok' ? '' : `\n     ${outcome}`}`);
    await lab.clear();
    lab.tune(null);
}

console.log(`${chosen.length - failures} of ${chosen.length} scenarios passed`);
lab.close(failures > 0 ? 1 : 0);
