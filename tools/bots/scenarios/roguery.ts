import assert from 'node:assert/strict';

import type { Scenario } from '#tools/bots/harness.js';
import { report, without, World } from '#tools/bots/harness.js';

const { PlayerStat } = await import('#/engine/entity/PlayerStat.js');
const { invId, varpId } = await import('#/bots/ids.js');
const { PlayerOption } = await import('#/bots/body/Hands.js');
const { Interaction } = await import('#/engine/entity/Interaction.js');
const { NpcMode } = await import('#/engine/entity/NpcMode.js');
const { rest, until } = await import('#/bots/nervous/Flow.js');
const { arrange, duel } = await import('#/bots/skills/duels.js');

type Bot = Awaited<ReturnType<Parameters<Scenario['run']>[0]['spawn']>>;

const xp = (bot: Bot, stat: number) => bot.player.stats[stat] / 10;
const remembers = (bot: Bot, text: string | RegExp) => bot.cortex.journal.read(40).some(line => (typeof text === 'string' ? line.includes(text) : text.test(line)));

/** Somebody who can take care of themselves. */
const FIT = { hitpoints: 60, attack: 60, strength: 60, defence: 60 };

/** Somebody without armour or food, who has something to lose. */
const EASY = { stats: FIT, worn: ['bronze_dagger'], inv: ['coins:3000', 'rune_med_helm', 'mithril_platebody', 'adamant_scimitar', 'steel_platebody', 'uncut_diamond'], bank: [] };
/** Somebody who came to fight. */
const PKER = { persona: { bravery: 0.7 }, stats: FIT, worn: ['rune_scimitar', 'mithril_platebody', 'mithril_platelegs', 'amulet_of_strength'], inv: ['lobster:16'], bank: ['coins:150000'] };
const DUELLIST = { stats: FIT, worn: ['rune_scimitar', 'mithril_platebody', 'mithril_platelegs'], inv: ['coins:5000', 'lobster:3'], bank: [] };

/** Plays out a fight, and takes everybody apart afterwards: nobody can log out in the middle of one. */
function brawl(run: Scenario['run']): Scenario['run'] {
    return async lab => {
        try {
            await run(lab);
        } finally {
            for (const [i, bot] of lab.manager.bots.entries()) {
                bot.life.forced = null;
                bot.player.teleJump(3222 + i * 3, 3218, 0);
            }
            await lab.run(20);
        }
    };
}

const isSafe = (bot: Bot) => bot.player.z < 3520 || bot.player.z > 6400;
const hurts = (bot: Bot) => bot.player.levels[PlayerStat.HITPOINTS] < bot.player.baseLevels[PlayerStat.HITPOINTS];

/** What a person does with the screens of a duel: puts up coins, sets a rule, and clicks accept until it starts. */
function* clickThroughDuel(bot: Bot, stake: number, rule?: string) {
    const { hands, pack, player } = bot;
    const pledged = () => player.getInventory(invId('dueloffer'))?.items.reduce((total, item) => total + (item?.count ?? 0), 0) ?? 0;
    yield* until(() => hands.isOpen('duel_select_type'), 100);
    yield* rest(3);
    if (rule) {
        hands.press(`duel_select_type:${rule}`);
        yield* rest(2);
    }
    if (stake > 0) {
        hands.pressItem('duel_side:inv', pack.slot('coins'), 5);
        yield* until(() => hands.canCount, 3);
        hands.enterAmount(stake);
        yield* until(() => pledged() === stake, 5);
    }
    while (hands.isOpen('duel_select_type')) {
        hands.press('duel_select_type:accept');
        yield* until(() => !hands.isOpen('duel_select_type'), 8);
    }
    while (hands.isOpen('duel_confirm')) {
        hands.press('duel_confirm:accept');
        yield* until(() => !hands.isOpen('duel_confirm'), 8);
    }
}

const scenarios: Scenario[] = [
    {
        name: 'agility: runs laps at the gnome stronghold',
        run: async lab => {
            const bot = await lab.spawn({ at: [2466, 3440], inv: [], bank: [], activity: 'agility', order: { amount: 3 } });
            await lab.expect('three laps', () => remembers(bot, 'you ran 3 laps on the gnome stronghold course'), 700);
            assert(xp(bot, PlayerStat.AGILITY) >= 3 * 86, report(bot));
        }
    },
    {
        name: 'agility: a crowd shares the gnome course',
        run: async lab => {
            const bots: Bot[] = [];
            for (let i = 0; i < 6; i++) {
                bots.push(await lab.spawn({ at: [2470 + i, 3438], inv: [], bank: [], activity: 'agility', order: { target: 'gnome' } }));
            }
            await lab.expect('everybody to get round twice', () => bots.every(bot => xp(bot, PlayerStat.AGILITY) >= 2 * 86), 700);
        }
    },
    {
        name: 'agility: barbarian outpost, falls and all',
        run: async lab => {
            const bot = await lab.spawn({ at: [2545, 3572], stats: { ...FIT, agility: 35 }, inv: ['lobster:5'], bank: [], activity: 'agility', order: { target: 'barbarian outpost', amount: 3 } });
            bot.player.setVar(varpId('barcrawl'), 2);
            const before = xp(bot, PlayerStat.AGILITY);
            await lab.expect('three laps', () => remembers(bot, 'you ran 3 laps on the barbarian outpost course'), 1500);
            assert(xp(bot, PlayerStat.AGILITY) - before >= 3 * 139, report(bot));
        }
    },
    {
        name: 'agility: no way into the outpost without the barcrawl',
        run: async lab => {
            const bot = await lab.spawn({ at: [2545, 3572], stats: { ...FIT, agility: 35 }, inv: [], bank: [], activity: 'agility', order: { target: 'barbarian outpost' } });
            await lab.expect('to hear why not', () => remembers(bot, 'before you have done the barcrawl'), 30);
        }
    },
    {
        name: 'agility: wilderness course for the brave',
        run: async lab => {
            const bot = await lab.spawn({ at: [3000, 3905], stats: { ...FIT, agility: 60 }, worn: ['iron_scimitar'], inv: ['lobster:10'], bank: [], activity: 'agility', order: { target: 'wilderness', amount: 2 } });
            const before = xp(bot, PlayerStat.AGILITY);
            await lab.expect('two laps', () => remembers(bot, 'you ran 2 laps on the wilderness course'), 1500);
            assert(xp(bot, PlayerStat.AGILITY) - before >= 2 * 560, report(bot));
        }
    },
    {
        name: 'agility: finds the way out from the middle of a course',
        run: async lab => {
            const places: [from: [number, number, number], to: [number, number]][] = [
                [
                    [2471, 3424, 1],
                    [2470, 3440]
                ],
                [
                    [2483, 3420, 2],
                    [2470, 3440]
                ],
                [
                    [2537, 3546, 1],
                    [2545, 3572]
                ],
                [
                    [2537, 3553, 0],
                    [2545, 3572]
                ],
                [
                    [2994, 3945, 0],
                    [3000, 3933]
                ]
            ];
            const arrived: Bot[] = [];
            for (const [at, [x, z]] of places) {
                const bot = await lab.spawn({
                    at,
                    stats: { ...FIT, agility: 70 },
                    inv: [],
                    bank: [],
                    *script(me) {
                        if (yield* me.legs.goTo({ x, z, level: 0 }, { radius: 3 })) {
                            arrived.push(me);
                        }
                    }
                });
                bot.player.setVar(varpId('barcrawl'), 2);
            }
            await lab.expect('everybody to get out', () => arrived.length === places.length, 300);
        }
    },
    {
        name: 'thieving: a new player picks the pockets of the men in Lumbridge',
        run: async lab => {
            const bot = await lab.spawn({ at: [3222, 3218], inv: ['bread:5'], bank: [], activity: 'thieving', order: { amount: 10 } });
            await lab.expect('ten pockets', () => remembers(bot, 'you stole 10 times'), 900);
            assert(xp(bot, PlayerStat.THIEVING) >= 80 && bot.pack.coins >= 30, report(bot));
        }
    },
    {
        name: 'thieving: stops before it kills them',
        run: async lab => {
            const bot = await lab.spawn({ at: [3222, 3218], inv: [], bank: [], activity: 'thieving' });
            bot.player.levels[PlayerStat.HITPOINTS] = 4;
            await lab.run(1500);
            assert(xp(bot, PlayerStat.THIEVING) > 0 && !remembers(bot, 'you died'), report(bot));
            assert(bot.eyes.at({ x: 3221, z: 3225, level: 0 }, 40), report(bot));
        }
    },
    {
        name: 'thieving: guards in Falador, and eats when it hurts',
        run: async lab => {
            const bot = await lab.spawn({ at: [2966, 3380], stats: { thieving: 45, hitpoints: 20 }, inv: ['trout:16'], bank: [], activity: 'thieving', order: { target: 'guards', place: 'Falador' } });
            bot.player.levels[PlayerStat.HITPOINTS] = 5;
            await lab.expect('thirty pockets worth of coins', () => bot.pack.coins >= 900, 1500);
            assert(bot.pack.count('trout') < 16, report(bot));
        }
    },
    {
        name: 'thieving: cakes from the market, all the way to the bank',
        run: async lab => {
            const bot = await lab.spawn({ at: [2662, 3305], stats: { ...FIT, thieving: 10 }, inv: [], bank: [], activity: 'thieving', order: { target: 'cakes' } });
            await lab.expect('a pile of bread and cake in the bank', () => bot.pack.banked('cake') >= 10 && bot.pack.banked('bread') >= 2, 2500);
        }
    },
    {
        name: 'thieving: silk, by somebody who has to run from the guards',
        run: async lab => {
            const bot = await lab.spawn({ at: [2662, 3305], stats: { thieving: 25, hitpoints: 25 }, inv: ['cake:3'], bank: [], activity: 'thieving', order: { target: 'silk stall' } });
            await lab.expect('ten pieces of silk', () => bot.pack.owned('silk') >= 10, 1500);
        }
    },
    {
        name: 'thieving: the chest next to the market',
        run: async lab => {
            const bot = await lab.spawn({ at: [2662, 3305], stats: { thieving: 15 }, inv: [], bank: [], activity: 'thieving', order: { target: 'chest', amount: 5 } });
            await lab.expect('five chests', () => remembers(bot, 'you stole 5 times'), 500);
            assert(bot.pack.coins === 50, report(bot));
        }
    },
    {
        name: 'thieving: the chest upstairs behind a locked door',
        run: async lab => {
            const bot = await lab.spawn({ at: [2662, 3305], stats: { thieving: 35 }, inv: [], bank: [], activity: 'thieving', order: { target: 'nature rune chest', amount: 3 } });
            await lab.expect('three chests', () => remembers(bot, 'you stole 3 times'), 700);
            assert(bot.pack.count('naturerune') === 3 && bot.pack.coins === 9, report(bot));
        }
    },
    {
        name: 'thieving: knows its limits',
        run: async lab => {
            const bot = await lab.spawn({ at: [2662, 3305], stats: { thieving: 15 }, inv: [], bank: [], activity: 'thieving', order: { target: 'paladins' } });
            await lab.expect('to hear what level it takes', () => remembers(bot, 'you need level 70 thieving'), 30);
        }
    },
    {
        name: 'pking: kills somebody at the edge of the wilderness and takes what they had',
        run: brawl(async lab => {
            const victim = await lab.spawn({ ...EASY, at: [3088, 3535], puppet: true });
            const bot = await lab.spawn({ ...PKER, at: [3092, 3500], activity: 'pking', order: { place: 'Edgeville', amount: 1 } });
            await lab.expect('a kill', () => remembers(bot, `you killed ${victim.name} in the wilderness and got`), 900);
            assert(bot.pack.owned('steel_platebody') === 1 && bot.pack.owned('coins') === 153000, report(bot));
            await lab.expect('to walk away from it', () => remembers(bot, 'you killed 1 player') && isSafe(bot), 300);
        })
    },
    {
        name: 'pking: does not stop for what lives along the road',
        run: brawl(async lab => {
            const bot = await lab.spawn({ ...PKER, at: [3082, 3550], activity: 'pking', order: { place: "Dark Warriors' Fortress" } });
            const start = World.currentTick;
            const isHit = () => bot.senses.lastHurt > start;
            const arrives = () => {
                const beast = bot.eyes.npc(npc => bot.eyes.npcOption(npc, 'attack') > 0);
                if (beast && !isHit() && bot.life.doing.startsWith('on your way')) {
                    // not everything that lives there is fast enough to get to somebody who runs past
                    beast.teleport(bot.player.x + 1, bot.player.z, 0);
                    beast.setInteraction(Interaction.SCRIPT, bot.player, NpcMode.OPPLAYER2);
                }
                return bot.eyes.at({ x: 3030, z: 3631, level: 0 }, 12);
            };
            await lab.expect('to get there', arrives, 300);
            assert(isHit(), 'nothing attacked');
        })
    },
    {
        name: 'pking: two of a kind',
        run: brawl(async lab => {
            const kit = { ...PKER, inv: ['lobster:10'], bank: ['coins:150000', 'lobster:40'], activity: 'pking', order: { place: 'Edgeville' } };
            const one = await lab.spawn({ ...kit, at: [3088, 3530] });
            const other = await lab.spawn({ ...kit, at: [3091, 3536] });
            const isOver = (bot: Bot) => remembers(bot, /you killed .* in the wilderness|you run from|killed you/);
            await lab.expect('a fight with an end', () => isOver(one) || isOver(other), 1500);
            assert(remembers(one, 'attack') && remembers(other, 'attack'), `${report(one)}\n${report(other)}`);
        })
    },
    {
        name: 'pking: leaves friends, small fry and the other team alone',
        run: brawl(async lab => {
            const bot = await lab.spawn({ ...PKER, at: [3088, 3560], activity: 'pking', order: { place: 'Edgeville' } });
            const friend = await lab.spawn({ ...EASY, at: [3089, 3558], puppet: true });
            const mate = await lab.spawn({
                ...EASY,
                at: [3090, 3560],
                puppet: true,
                *script(me) {
                    while (true) {
                        yield* me.legs.goTo(bot.legs.here, { radius: 2, timeout: 10 });
                        yield* rest(3);
                    }
                }
            });
            const small = await lab.spawn({ ...EASY, stats: { ...FIT, attack: 40, strength: 40, defence: 40, hitpoints: 50 }, at: [3087, 3562], puppet: true });
            bot.memory.meet(friend.name).friend = true;
            bot.party.join(mate.player, { lead: true });
            const others = [friend, mate, small].map(other => other.player);
            const mistake = await lab.until(() => others.some(other => bot.player.target === other), 400);
            assert(!mistake && !remembers(bot, 'you attack') && bot.life.doing.startsWith('looking for players to fight'), report(bot));
        })
    },
    {
        name: 'pking: leaves humans alone when the server says so, until they attack',
        run: brawl(lab =>
            without('pvp', async () => {
                const human = await lab.spawn({ ...PKER, at: [3088, 3545], puppet: true });
                const bot = await lab.spawn({ ...PKER, at: [3089, 3540], activity: 'pking', order: { place: 'Edgeville' } });
                const mistake = await lab.until(() => bot.player.target === human.player, 200);
                assert(!mistake && !remembers(bot, `you attack ${human.name}`), report(bot));
                // whoever is still busy with a monster can not be attacked here
                for (let i = 0; i < 20; i++) {
                    [human, bot].flatMap(({ eyes }) => eyes.npcs()).forEach(npc => World.removeNpc(npc, 300));
                    await lab.run(1);
                }
                bot.player.teleJump(human.player.x + 1, human.player.z, 0);
                await lab.run(1);
                human.hands.usePlayer(bot.player, PlayerOption.ATTACK);
                await lab.expect('to fight back', () => bot.player.target === human.player && remembers(bot, 'attacks you in the wilderness and you fight back'), 30);
                await lab.expect('to hurt them', () => hurts(human), 60);
                assert(!remembers(bot, `you attack ${human.name}`), report(bot));
            })
        )
    },
    {
        name: 'pking: runs when it goes wrong',
        run: brawl(async lab => {
            const strong = await lab.spawn({ stats: FIT, worn: ['rune_scimitar', 'rune_platebody', 'rune_platelegs', 'rune_full_helm', 'amulet_of_strength'], inv: ['lobster:20'], bank: [], at: [3089, 3528], puppet: true });
            const bot = await lab.spawn({ ...PKER, persona: { bravery: 0.5 }, inv: ['lobster:8'], at: [3089, 3533], activity: 'pking', order: { place: 'Edgeville' } });
            await lab.expect('to look for trouble', () => /^(looking for players|fighting)/.test(bot.life.doing), 250);
            bot.player.teleJump(3089, 3529, 0);
            await lab.run(1);
            strong.hands.usePlayer(bot.player, PlayerOption.ATTACK);
            await lab.expect('to get away', () => remembers(bot, `you got away from ${strong.name}`) || remembers(bot, 'killed you'), 1200);
            assert(remembers(bot, 'you run from'), report(bot));
        })
    },
    {
        name: 'pking: only wears what it can afford to lose',
        run: brawl(async lab => {
            const bot = await lab.spawn({
                stats: { hitpoints: 70, attack: 70, strength: 70, defence: 70 },
                persona: { bravery: 0.8 },
                at: [3094, 3494],
                worn: ['dragon_longsword', 'dragon_med_helm', 'rune_platebody', 'rune_platelegs', 'amulet_of_glory'],
                inv: ['coins:20000', 'yew_logs:10'],
                bank: ['rune_scimitar', 'mithril_platebody', 'mithril_platelegs', 'iron_full_helm', 'swordfish:60', 'strength4:2'],
                activity: 'pking',
                order: { place: 'Edgeville' }
            });
            await lab.expect('to go north', () => bot.player.z >= 3525, 500);
            const { pack } = bot;
            assert(pack.wears('rune_scimitar') && pack.count('swordfish') >= 8 && pack.coins === 0 && pack.count('yew_logs') === 0, report(bot));
            assert(pack.banked('dragon_med_helm') === 1 && pack.banked('dragon_longsword') === 1 && pack.has('strength4'), report(bot));
        })
    },
    {
        name: 'pking: goes with a small group',
        run: brawl(async lab => {
            const kit = { ...PKER, persona: { friendly: 1, bravery: 0.9 }, activity: 'pking', order: { place: 'north of Varrock' } };
            const bots = [await lab.spawn({ ...kit, at: [3253, 3420] }), await lab.spawn({ ...kit, at: [3254, 3421] }), await lab.spawn({ ...kit, at: [3252, 3422] })];
            await lab.expect('a team', () => bots.some(bot => bot.party.members.size > 0), 400);
            const victim = await lab.spawn({ ...EASY, inv: ['lobster:12'], at: [3245, 3534], puppet: true });
            const team = bots.filter(bot => bot.party.members.size > 0);
            const before = team.map(bot => bot.player.stats[PlayerStat.HITPOINTS]);
            // no matter who gets the last blow in
            await lab.expect('a kill', () => isSafe(victim), 900);
            const helped = team.filter((bot, i) => bot.player.stats[PlayerStat.HITPOINTS] > before[i]);
            assert(helped.length >= 2, `${helped.length} of ${team.length} helped\n${team.map(report).join('\n')}`);
        })
    },
    {
        name: 'duelling: regulars of the arena fight each other',
        run: async lab => {
            const kit = { ...DUELLIST, activity: 'duelling', order: { amount: 2 } };
            const one = await lab.spawn({ ...kit, at: [3366, 3269] });
            const other = await lab.spawn({ ...kit, at: [3363, 3270] });
            const done = (bot: Bot) => remembers(bot, /you fought 2 duels at the duel arena and won [012]/);
            await lab.expect('two duels', () => done(one) && done(other), 3000);
            for (const bot of [one, other]) {
                assert(bot.pack.wears('rune_scimitar') && bot.pack.wears('mithril_platebody') && !remembers(bot, 'you died'), report(bot));
            }
            assert(one.pack.coins + other.pack.coins === 10000, `${report(one)}\n${report(other)}`);
        }
    },
    {
        name: 'duelling: gets ready at home and walks to the arena',
        run: async lab => {
            const bot = await lab.spawn({ stats: FIT, at: [3222, 3218], worn: [], inv: [], bank: ['rune_scimitar', 'mithril_platebody', 'coins:5000', 'lobster:20'], activity: 'duelling' });
            await lab.expect('somebody who is ready', () => bot.pack.wears('rune_scimitar') && bot.pack.has('lobster', 3) && bot.life.doing.startsWith('looking for somebody to duel'), 1200);
        }
    },
    {
        name: 'duelling: puts up what was agreed, and the winner gets it',
        run: async lab => {
            const one = await lab.spawn({ ...DUELLIST, at: [3366, 3269], puppet: true });
            const other = await lab.spawn({ ...DUELLIST, at: [3363, 3270], puppet: true });
            arrange(one, other.player, { stake: 750 });
            await lab.run(8);
            arrange(other, one.player, { stake: 0, upTo: 1000 });
            const purses = () => [one.pack.coins, other.pack.coins].sort((a, b) => a - b);
            await lab.expect('a winner', () => purses()[1] === 5750, 1500);
            assert.deepEqual(purses(), [4250, 5750]);
            await lab.expect('both back upstairs', () => [one, other].every(bot => !hurts(bot) && remembers(bot, 'the duel against')), 50);
        }
    },
    {
        name: 'duelling: takes up a challenge, for coins and with rules',
        run: async lab => {
            const prompts: string[] = [];
            lab.tune(prompt => {
                prompts.push(prompt.situation);
                return prompt.situation.includes('is waiting for an answer to the duel request') ? [{ name: 'duel', input: { player: 'grandpa', stake: 1000 } }] : [];
            });
            const bot = await lab.spawn({ ...DUELLIST, at: [3366, 3269], activity: 'hanging out', order: { place: 'duel arena' } });
            const human = await lab.spawn({
                name: 'Grandpa Axe',
                ...DUELLIST,
                worn: ['bronze_dagger'],
                at: [3364, 3270],
                puppet: true,
                *script(me) {
                    yield* rest(5);
                    me.hands.usePlayer(bot.player, PlayerOption.CHALLENGE);
                    yield* clickThroughDuel(me, 1000, 'no_food');
                }
            });
            const saved: string[] = [];
            const { savePlayer } = World;
            World.savePlayer = player => saved.push(player.username);
            try {
                await lab.expect('the prize', () => bot.pack.coins === 6000, 1500);
                await lab.expect('it to be saved for both', () => saved.includes(bot.player.username) && saved.includes(human.player.username), 30);
            } finally {
                World.savePlayer = savePlayer;
            }
            await lab.expect('to remember it', () => remembers(bot, 'you won the duel against Grandpa Axe and got'), 20);
            assert(human.pack.coins === 4000 && bot.pack.count('lobster') === 3, report(bot));
            await lab.expect('to think about it', () => prompts.some(text => /you won the duel against Grandpa Axe/i.test(text)), 20);
        }
    },
    {
        name: 'duelling: challenges somebody, and does not get robbed',
        run: async lab => {
            let told = 0;
            lab.tune(prompt => {
                if (told === 0 && prompt.situation.includes('duel me')) {
                    told = 1;
                    return [{ name: 'duel', input: { player: 'Grandpa Axe', stake: 1000 } }];
                }
                if (told === 1 && prompt.situation.includes('you have put up 1000 coins, but Grandpa Axe only waits')) {
                    told = 2;
                    return [{ name: 'duel', input: { player: 'Grandpa Axe' } }];
                }
                return [];
            });
            const bot = await lab.spawn({ name: 'Mithblade9', ...DUELLIST, at: [3366, 3269], activity: 'hanging out', order: { place: 'duel arena' } });
            const human = await lab.spawn({
                name: 'Grandpa Axe',
                ...DUELLIST,
                at: [3364, 3270],
                puppet: true,
                *script(me) {
                    yield* until(() => bot.mind.focus?.name.startsWith('duelling'), 100);
                    yield* rest(4);
                    me.hands.usePlayer(bot.player, PlayerOption.CHALLENGE);
                    yield* clickThroughDuel(me, 0);
                }
            });
            human.mouth.say('hey mithblade duel me');
            await lab.expect('a fight for nothing', () => hurts(human), 400);
            assert(told === 2 && bot.pack.coins === 5000, report(bot));
            await lab.expect('an end', () => remembers(bot, /you (won|lost) the duel against Grandpa Axe$/), 1500);
        }
    },
    {
        name: 'duelling: turns down rules that make no sense',
        run: async lab => {
            const bot = await lab.spawn({ ...DUELLIST, at: [3366, 3269], puppet: true });
            const human = await lab.spawn({
                ...DUELLIST,
                at: [3364, 3270],
                puppet: true,
                *script(me) {
                    yield* rest(5);
                    me.hands.usePlayer(bot.player, PlayerOption.CHALLENGE);
                    yield* clickThroughDuel(me, 0, 'no_melee');
                }
            });
            let outcome = '';
            bot.mind.interrupt({
                name: 'a duel',
                priority: 50,
                *flow() {
                    yield* rest(8);
                    outcome = yield* duel(bot, human.player, { stake: 0 });
                }
            });
            await lab.expect('a refusal', () => outcome === 'unsuitable', 100);
            await lab.run(2);
            assert(!bot.hands.isOpen('duel_select_type') && !human.hands.isOpen('duel_select_type'), report(bot));
        }
    }
];

export default scenarios;
