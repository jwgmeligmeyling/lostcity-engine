/** Checks that the bots know the way: plans (and with --walk also walks) between well-known places. */
import { Lab } from '#tools/bots/harness.js';

import type { Place } from '#/bots/body/Eyes.js';
import WorldNav from '#/bots/nav/WorldNav.js';

const at = (x: number, z: number, level: number = 0): Place => ({ x, z, level });

const PLACES: Record<string, Place> = {
    lumbridge: at(3222, 3218),
    'lumbridge bank floor': at(3208, 3220, 2),
    'draynor bank': at(3093, 3244),
    'varrock west bank': at(3185, 3436),
    'varrock east bank': at(3253, 3420),
    'edgeville bank': at(3094, 3493),
    'falador west bank': at(2946, 3370),
    'falador east bank': at(3012, 3355),
    'al kharid bank': at(3269, 3167),
    'hill giants': at(3115, 9835),
    'varrock sewers': at(3237, 9866),
    'dwarven mine': at(3044, 9785),
    'barbarian village': at(3082, 3420),
    'port sarim': at(3014, 3225),
    karamja: at(2924, 3178),
    'ice caves': at(3008, 9549),
    'wizards tower basement': at(3104, 9570),
    'taverley dungeon': at(2884, 9800),
    seers: at(2725, 3492),
    catherby: at(2809, 3440),
    'ardougne bank': at(2655, 3283),
    yanille: at(2612, 3093),
    'fishing guild gate': at(2612, 3392),
    'gnome stronghold': at(2461, 3400),
    burthorpe: at(2926, 3559),
    'white knights top': at(2960, 3338, 3),
    rimmington: at(2957, 3214)
};

const walk = process.argv.includes('--walk');
const only = process.argv.filter(arg => !arg.startsWith('--')).slice(2);

const lab = await Lab.open();
lab.trace('nav', 'link');

const traveller = { combatLevel: 126, canUse: () => true };
const penniless = { combatLevel: 3, canUse: () => false };
let planned = 0;
const start = performance.now();
const failures: string[] = [];
const done: Set<string> = new Set();
for (const [from, a] of Object.entries(PLACES)) {
    const line: string[] = [];
    for (const [to, b] of Object.entries(PLACES)) {
        const plan = WorldNav.plan(a, b, traveller);
        planned++;
        if (!plan) {
            failures.push(`${from} -> ${to}`);
        }
        line.push(plan ? String(WorldNav.length(plan)).padStart(5) : '    -');
    }
    console.log(from.padEnd(24), line.join(''));
}
console.log(`${planned} plans in ${Math.round(performance.now() - start)}ms, ${failures.length} impossible`);
console.log(failures.join('\n'));
for (const [to, b] of Object.entries(PLACES)) {
    if (!WorldNav.plan(PLACES.lumbridge, b, penniless)) {
        console.log(`without money or skills there is no way from lumbridge to ${to}`);
    }
}

if (walk) {
    const names = only.length > 0 ? only : Object.keys(PLACES);
    const results = await Promise.all(
        names.map(async name => {
            const bot = await lab.spawn({
                at: [3222, 3218],
                stats: { hitpoints: 99, defence: 99, fishing: 99, mining: 99, agility: 99 },
                inv: ['coins:1000'],
                puppet: true,
                script: function* (self) {
                    const begin = lab.tick;
                    const there = yield* self.legs.goTo(PLACES[name], { radius: 2, timeout: 2500 });
                    lab.log(self, 'route', `${name}: ${there ? 'arrived' : 'FAILED'} in ${lab.tick - begin} ticks at ${self.player.x},${self.player.z},${self.player.level}`);
                    done.add(name);
                }
            });
            return bot;
        })
    );
    await lab.until(() => done.size === results.length, 3000);
}
lab.close();
