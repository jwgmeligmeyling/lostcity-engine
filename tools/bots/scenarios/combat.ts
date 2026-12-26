import assert from 'assert';

import { Bot, report, World } from '#tools/bots/harness.js';
import type { Lab, Scenario } from '#tools/bots/harness.js';

import { PlayerStat } from '#/engine/entity/PlayerStat.js';

const { objId, varpId } = await import('#/bots/ids.js');
const { EntityLifeCycle } = await import('#/engine/entity/EntityLifeCycle.js');
const { default: Obj } = await import('#/engine/entity/Obj.js');

type AnyBot = InstanceType<typeof Bot>;

/** Remembers what bots think of their day, to be able to check why they stopped. */
function outcomes(bot: AnyBot): string[] {
    const lines: string[] = [];
    const add = bot.cortex.journal.add.bind(bot.cortex.journal);
    bot.cortex.journal.add = (text: string) => {
        lines.push(text);
        add(text);
    };
    return lines;
}

const xp = (bot: AnyBot, stat: PlayerStat) => bot.player.stats[stat];

const FULL_RUNE = ['rune_full_helm', 'rune_chainbody', 'rune_platelegs', 'antidragonbreathshield', 'amulet_of_strength', 'rune_scimitar'];

/** Somebody who has seen it all. */
const champion = (lab: Lab, at: [number, number], extra: object = {}) =>
    lab.spawn({
        archetype: 'legend',
        at,
        stats: { attack: 90, strength: 92, defence: 88, hitpoints: 92, prayer: 60, ranged: 70, magic: 70 },
        worn: FULL_RUNE,
        inv: [],
        bank: ['shark:150', 'coins:200000', '4doseprayerrestore:6', '4dose2strength:5', '4dose2attack:5', '4dose1antidragon:3', 'knife'],
        ...extra
    });

const scenarios: Scenario[] = [
    {
        name: 'combat: a newbie trains on something harmless',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'newbie',
                at: [3222, 3218],
                stats: { attack: 4, strength: 4, defence: 3, hitpoints: 11 },
                worn: ['bronze_sword', 'wooden_shield'],
                inv: ['bread:5'],
                bank: ['shrimp:30', 'coins:100'],
                activity: 'training'
            });
            const before = xp(bot, PlayerStat.HITPOINTS);
            await lab.expect('some hitpoints experience', () => xp(bot, PlayerStat.HITPOINTS) - before > 400, 2500);
        }
    },
    {
        name: 'combat: kills five hill giants, buries or keeps the bones and brings loot to the bank',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'fighter',
                at: [3094, 3493],
                stats: { attack: 50, strength: 50, defence: 45, hitpoints: 50 },
                worn: ['rune_scimitar', 'rune_chainbody', 'adamant_platelegs', 'adamant_kiteshield', 'adamant_full_helm'],
                inv: ['bronze_axe', 'logs:3'],
                bank: ['lobster:60', 'amulet_of_strength', 'coins:5000'],
                activity: 'training',
                order: { target: 'hill giants', amount: 5 }
            });
            const diary = outcomes(bot);
            await lab.expect('five dead giants', () => diary.some(line => /you killed 5 hill giants/.test(line)), 2500);
            assert.ok(bot.pack.wears('amulet_of_strength'), `did not dress up: ${report(bot)}`);
            assert.ok(bot.pack.banked('logs') === 3, `did not put away its junk: ${report(bot)}`);
            assert.ok(bot.pack.owned('big_bones') > 0 || xp(bot, PlayerStat.PRAYER) > 0, `nothing happened to the bones: ${report(bot)}`);
        }
    },
    {
        name: 'combat: an archer shoots cows and picks up the arrows',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'ranger',
                at: [3269, 3170],
                stats: { attack: 1, strength: 1, defence: 10, hitpoints: 20, ranged: 30 },
                inv: [],
                bank: ['willow_shortbow', 'steel_arrow:150', 'leather_armour', 'trout:20', 'coins:500'],
                activity: 'training',
                order: { target: 'cows', amount: 6 }
            });
            const diary = outcomes(bot);
            const before = xp(bot, PlayerStat.RANGED);
            await lab.expect('six dead cows', () => diary.some(line => /you killed 6 cows/.test(line)), 2500);
            assert.ok(xp(bot, PlayerStat.RANGED) > before, `no ranged experience: ${report(bot)}`);
            assert.equal(xp(bot, PlayerStat.STRENGTH), 0);
            assert.ok(bot.pack.owned('steel_arrow') >= 120, `lost its arrows: ${report(bot)}`);
        }
    },
    {
        name: 'combat: an archer without arrows buys some',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'ranger',
                at: [3212, 3424],
                stats: { defence: 10, hitpoints: 25, ranged: 30 },
                worn: ['willow_shortbow'],
                inv: [],
                bank: ['trout:20', 'coins:20000'],
                activity: 'training',
                order: { target: 'giant rats', amount: 2 }
            });
            const diary = outcomes(bot);
            const before = xp(bot, PlayerStat.RANGED);
            await lab.expect('two dead rats', () => diary.some(line => /you killed 2 giant rats/.test(line)), 2500);
            assert.ok(xp(bot, PlayerStat.RANGED) > before, `no ranged experience: ${report(bot)}`);
        }
    },
    {
        name: 'combat: a mage lets the staff do the work',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'mage',
                at: [3269, 3170],
                stats: { attack: 1, strength: 1, defence: 5, hitpoints: 20, magic: 30 },
                inv: [],
                bank: ['staff_of_air', 'chaosrune:200', 'earthrune:900', 'mindrune:200', 'trout:20', 'coins:500'],
                activity: 'training',
                order: { target: 'al kharid warriors', amount: 3 }
            });
            const diary = outcomes(bot);
            const before = xp(bot, PlayerStat.MAGIC);
            await lab.expect('three dead warriors', () => diary.some(line => /you killed 3 al kharid warriors/.test(line)), 2500);
            assert.ok(xp(bot, PlayerStat.MAGIC) - before > 500, `no magic experience: ${report(bot)}`);
            assert.equal(xp(bot, PlayerStat.STRENGTH), 0);
        }
    },
    {
        name: 'combat: wakes up rock crabs',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'fighter',
                at: [2688, 3722],
                stats: { attack: 50, strength: 50, defence: 45, hitpoints: 50 },
                worn: ['rune_scimitar', 'rune_chainbody', 'adamant_platelegs', 'adamant_kiteshield', 'adamant_full_helm'],
                inv: ['lobster:8'],
                bank: ['lobster:30'],
                activity: 'training',
                order: { target: 'rock crabs', amount: 8 }
            });
            const diary = outcomes(bot);
            await lab.expect('eight dead crabs', () => diary.some(line => /you killed 8 rock crabs/.test(line)), 2500);
        }
    },
    {
        name: 'combat: cuts through a web to get to the moss giants',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'fighter',
                at: [3253, 3421],
                stats: { attack: 65, strength: 65, defence: 65, hitpoints: 65, prayer: 45 },
                worn: ['rune_mace', 'rune_chainbody', 'rune_platelegs', 'rune_kiteshield', 'rune_full_helm'],
                inv: [],
                bank: ['swordfish:60', 'knife', 'coins:5000'],
                activity: 'training',
                order: { target: 'moss giants', amount: 3, place: 'Varrock sewer moss giants' }
            });
            const diary = outcomes(bot);
            await lab.expect('three dead giants', () => diary.some(line => /you killed 3 moss giants/.test(line)), 2500);
        }
    },
    {
        name: 'combat: refuses what is far too strong',
        run: async lab => {
            const bot = await lab.spawn({ at: [3094, 3493], stats: { hitpoints: 10 }, inv: [], bank: [], activity: 'training', order: { target: 'lesser demons' } });
            const diary = outcomes(bot);
            await lab.expect('an excuse', () => diary.some(line => /too strong for you/.test(line)), 60);
        }
    },
    {
        name: 'combat: hits hard with a special attack',
        run: async lab => {
            const bot = await champion(lab, [3094, 3493], { bank: ['shark:40', 'dragon_dagger', 'coins:1000'], worn: FULL_RUNE.filter(item => item !== 'rune_scimitar'), activity: 'training', order: { target: 'hill giants', amount: 3 } });
            bot.player.setVar(varpId('zanaris'), 6);
            const diary = outcomes(bot);
            let lowest = 1000;
            await lab.expect(
                'three dead giants',
                () => {
                    lowest = Math.min(lowest, bot.player.getVar(varpId('sa_energy')) as number);
                    return diary.some(line => /you killed 3 hill giants/.test(line));
                },
                2000
            );
            assert.ok(lowest < 1000, `never used its special attack: ${report(bot)}`);
        }
    },
    {
        name: 'combat: friends slay the king black dragon together',
        run: async lab => {
            const friends = [];
            for (let i = 0; i < 4; i++) {
                friends.push(await champion(lab, [3093 + i, 3494], { activity: 'boss trip' }));
            }
            const diaries = friends.map(outcomes);
            for (const friend of friends) {
                friend.life.forced!.order = { target: 'king black dragon', amount: 1 };
            }
            await lab.expect('a dead dragon', () => diaries.filter(diary => diary.some(line => /killed 1 king black dragon/.test(line))).length >= 3, 4000);
        }
    },
    {
        name: 'combat: unlocks the deep end of a dungeon and prays against the claws of black demons',
        run: async lab => {
            const bot = await champion(lab, [2946, 3370], {
                bank: ['shark:60', 'coins:20000', '4doseprayerrestore:6', '4dose2strength:3', 'dusty_key'],
                activity: 'boss trip',
                order: { target: 'black demons', amount: 2 }
            });
            const diary = outcomes(bot);
            const { isPraying } = await import('#/bots/skills/boosts.js');
            await lab.expect('a prayer', () => isPraying(bot, 'protectfrommelee'), 1500);
            await lab.expect('two dead demons', () => diary.some(line => /killed 2 black demons/.test(line)), 2500);
        }
    },
    {
        name: 'combat: gets a shield from the duke and rubs an amulet to get out of the lair',
        run: async lab => {
            const bot = await champion(lab, [3222, 3222], {
                worn: ['rune_full_helm', 'rune_chainbody', 'rune_platelegs', 'amulet_of_glory_4', 'rune_scimitar'],
                bank: ['shark:28', '3doseprayerrestore:3', 'knife'],
                activity: 'boss trip',
                order: { target: 'king black dragon' }
            });
            bot.player.vars[varpId('dragonquest')] = 10;
            await lab.expect('a shield', () => bot.pack.owned('antidragonbreathshield') > 0, 600);
            const inLair = () => bot.player.z > 9780 && bot.player.x < 2800;
            await lab.expect('to be in the lair', inLair, 2500);
            await lab.expect('to leave it', () => !inLair(), 2500);
            assert.ok(bot.player.levels[PlayerStat.HITPOINTS] > 0, `died in the lair\n${report(bot)}`);
            await lab.run(8);
            assert.ok(bot.eyes.distanceTo({ x: 3087, z: 3496 }) < 20, `not at Edgeville\n${report(bot)}`);
        }
    },
    {
        name: 'combat: burns the caged demon from behind the bars',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'mage',
                at: [3113, 3190],
                stats: { magic: 60, hitpoints: 40 },
                worn: ['staff_of_fire'],
                inv: ['deathrune:300', 'airrune:1200'],
                bank: [],
                activity: 'training',
                order: { target: 'lesser demons', amount: 2, place: "Caged lesser demon, Wizards' Tower" }
            });
            const diary = outcomes(bot);
            await lab.expect('two dead demons', () => diary.some(line => /killed 2 lesser demons/.test(line)), 1500);
            assert.equal(bot.player.levels[PlayerStat.HITPOINTS], bot.player.baseLevels[PlayerStat.HITPOINTS], 'it was within reach of its claws');
        }
    },
    {
        name: 'combat: does not steal from others where only one can fight',
        run: async lab => {
            const people: AnyBot[] = [];
            for (let i = 0; i < 6; i++) {
                people.push(
                    await lab.spawn({
                        archetype: 'fighter',
                        at: [3252 + i, 3280],
                        stats: { attack: 15, strength: 15, defence: 15, hitpoints: 20 },
                        worn: ['iron_scimitar'],
                        inv: ['trout:5'],
                        bank: [],
                        activity: 'training',
                        order: { target: 'cows', place: 'Lumbridge cow field' }
                    })
                );
            }
            const { opponentOf } = await import('#/bots/skills/fight.js');
            let clashes = 0;
            for (let i = 0; i < 300; i++) {
                await lab.run(1);
                const busy = people.map(opponentOf).filter(npc => npc !== null);
                clashes += busy.length - new Set(busy).size;
            }
            assert.ok(clashes < 100, `fought over the same cows ${clashes} times`);
            await lab.expect('everybody to get a turn', () => people.every(person => person.player.stats[PlayerStat.HITPOINTS] > 44700), 1500);
        }
    },
    {
        name: 'combat: drops everything in the middle of a fight for a new plan',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'fighter',
                at: [3254, 3275],
                stats: { attack: 10, strength: 1, defence: 40, hitpoints: 40 },
                worn: ['bronze_dagger'],
                inv: [],
                bank: ['logs:20'],
                activity: 'training',
                order: { target: 'cows' }
            });
            const { opponentOf } = await import('#/bots/skills/fight.js');
            const { activities } = await import('#/bots/life/activities/index.js');
            await lab.expect('a fight', () => opponentOf(bot) !== null && xp(bot, PlayerStat.HITPOINTS) > 37224, 300);
            const burying = activities.find(activity => activity.name === 'burying bones')!;
            bot.life.forced = null;
            bot.life.start(burying);
            // the cow may not agree, and hit back first
            await lab.expect('to do something else', () => /bones/.test(bot.life.doing), 200);
        }
    },
    {
        name: 'combat: finds a monster that nobody makes a map of',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'fighter',
                at: [3100, 3420],
                stats: { attack: 40, strength: 40, defence: 40, hitpoints: 40 },
                worn: ['adamant_scimitar', 'mithril_chainbody'],
                inv: ['trout:6'],
                bank: [],
                activity: 'training',
                order: { target: 'unicorns', amount: 2 }
            });
            const diary = outcomes(bot);
            await lab.expect('two dead unicorns', () => diary.some(line => /killed 2 unicorns/.test(line)), 2000);
        }
    },
    {
        name: 'combat: prays at an altar until the gods are happy',
        run: async lab => {
            const { recharge } = await import('#/bots/skills/boosts.js');
            const bot = await lab.spawn({ at: [3094, 3494], stats: { prayer: 45 }, script: person => recharge(person, 400) });
            bot.player.levels[PlayerStat.PRAYER] = 3;
            await lab.expect('all prayer points', () => bot.player.levels[PlayerStat.PRAYER] >= 45, 500);
        }
    },
    {
        name: 'combat: buries the bones from the bank',
        run: async lab => {
            const bot = await lab.spawn({ at: [3253, 3420], inv: ['logs:2'], bank: ['big_bones:40', 'bones:5'], activity: 'burying bones', order: { target: 'big bones', amount: 34 } });
            const diary = outcomes(bot);
            await lab.expect('34 buried bones', () => diary.some(line => /you buried 34 bones/.test(line)), 600);
            assert.ok(xp(bot, PlayerStat.PRAYER) >= 34 * 150, report(bot));
            assert.equal(bot.pack.owned('big_bones'), 6);
        }
    },
    {
        name: 'combat: picks up bones that others leave behind',
        run: async lab => {
            const bot = await lab.spawn({ archetype: 'newbie', at: [3254, 3275], stats: { hitpoints: 15, defence: 10 }, inv: [], bank: [], activity: 'burying bones', order: { place: 'Lumbridge cow field' } });
            for (let i = 0; i < 3; i++) {
                await lab.spawn({
                    at: [3252 + i, 3280],
                    persona: { tastes: { 'burying bones': 0 } },
                    stats: { attack: 40, strength: 40, defence: 30, hitpoints: 40 },
                    worn: ['mithril_scimitar'],
                    inv: [],
                    activity: 'training',
                    order: { target: 'cows' }
                });
            }
            await lab.expect('some prayer experience', () => xp(bot, PlayerStat.PRAYER) >= 45 * 3, 1500);
        }
    },
    {
        name: 'combat: makes room for bones, and gets them from behind a fence',
        run: async lab => {
            const bones = new Obj(0, 3250, 3270, EntityLifeCycle.DESPAWN, objId('bones'), 1);
            World.addObj(bones, Obj.NO_RECEIVER, 5000);
            const bot = await lab.spawn({ at: [3253, 3420], stats: { hitpoints: 20, defence: 20, attack: 20, strength: 20 }, inv: ['logs:28'], bank: [], activity: 'burying bones', order: { place: 'Lumbridge cow field' } });
            await lab.expect('those bones to be buried', () => !bones.isActive && !bot.pack.has('bones') && xp(bot, PlayerStat.PRAYER) >= 45, 1500);
            assert.equal(bot.pack.banked('logs'), 28);
        }
    },
    {
        name: 'combat: turns yew longbows into gold',
        run: async lab => {
            const bot = await lab.spawn({
                archetype: 'mage',
                at: [3185, 3436],
                stats: { magic: 60, hitpoints: 30 },
                inv: [],
                bank: ['yew_longbow:30', 'naturerune:40', 'staff_of_fire', 'lobster:5', 'rune_platebody'],
                activity: 'high alching',
                order: { amount: 20 }
            });
            const diary = outcomes(bot);
            await lab.expect('twenty casts', () => diary.some(line => /high alchemy 20 times/.test(line)), 600);
            assert.equal(bot.pack.owned('yew_longbow'), 10);
            assert.equal(bot.pack.owned('naturerune'), 20);
            assert.equal(bot.pack.owned('coins'), 20 * 768);
            assert.equal(bot.pack.owned('rune_platebody'), 1);
        }
    },
    {
        name: 'combat: teleports for the experience',
        run: async lab => {
            const bot = await lab.spawn({ archetype: 'mage', at: [2726, 3491], stats: { magic: 50 }, inv: [], bank: ['staff_of_air', 'lawrune:60'], activity: 'teleport training', order: { amount: 10 } });
            const diary = outcomes(bot);
            await lab.expect('ten teleports', () => diary.some(line => /teleported to camelot 10 times/.test(line)), 600);
        }
    }
];

export default scenarios;
