import assert from 'node:assert/strict';

import Shops from '#/bots/atlas/shops.js';
import { bankById, restock } from '#/bots/skills/bank.js';
import { fight, findPrey, FightResult, loot } from '#/bots/skills/fight.js';
import { chooseStyle, dress, wear } from '#/bots/skills/gear.js';
import { goBuy, goSell } from '#/bots/skills/shop.js';
import { trade, TradeResult } from '#/bots/skills/trade.js';
import { openBank } from '#/bots/skills/bank.js';
import { objId } from '#/bots/ids.js';
import { report } from '#tools/bots/harness.js';
import type { Scenario } from '#tools/bots/harness.js';

const scenarios: Scenario[] = [
    {
        name: 'bank: swaps an inventory for another',
        run: async lab => {
            let result: boolean | null = null;
            const bot = await lab.spawn({
                at: [3185, 3430],
                inv: ['bronze_axe', 'logs', 'logs', 'logs', 'coins:500', 'tinderbox'],
                bank: ['lobster:100', 'feather:1000', 'steel_axe'],
                puppet: true,
                script: function* (self) {
                    result = yield* restock(
                        self,
                        [
                            { item: 'steel_axe', amount: 1 },
                            { item: 'coins', amount: 123 },
                            { item: 'feather', amount: 77 },
                            { item: 'lobster', amount: 20, noted: true },
                            { item: 'lobster', amount: 'fill' }
                        ],
                        bankById('varrock_west')
                    );
                }
            });
            await lab.expect('a bank trip', () => result !== null, 200);
            assert.equal(result, true);
            const { pack } = bot;
            assert.deepEqual([pack.count('steel_axe'), pack.count('coins'), pack.count('feather'), pack.count('lobster'), pack.count('cert_lobster')], [1, 123, 77, 24, 20]);
            assert.deepEqual([pack.banked('logs'), pack.banked('coins'), pack.banked('bronze_axe'), pack.banked('lobster')], [3, 377, 1, 56]);
        }
    },
    {
        name: 'bank: every bank opens',
        run: async lab => {
            for (const id of [
                'varrock_east',
                'falador_west',
                'falador_east',
                'edgeville',
                'draynor',
                'al_kharid',
                'shantay_pass',
                'duel_arena',
                'catherby',
                'seers',
                'ardougne_north',
                'ardougne_south',
                'yanille',
                'grand_tree',
                'gnome_stronghold_south',
                'canifis',
                'castle_wars'
            ]) {
                const bank = bankById(id)!;
                let result: boolean | null = null;
                await lab.spawn({
                    at: [bank.x, bank.z, bank.level],
                    puppet: true,
                    script: function* (self) {
                        result = yield* openBank(self, bank);
                    }
                });
                await lab.expect(`${id} to open`, () => result !== null, 60);
                assert.equal(result, true, `${id} did not open`);
            }
        }
    },
    {
        name: 'shop: buys and sells',
        run: async lab => {
            let bought = -1;
            let sold = -1;
            const bot = await lab.spawn({
                at: [3230, 3215],
                inv: ['coins:1000', 'cert_logs:12'],
                puppet: true,
                script: function* (self) {
                    bought = yield* goBuy(self, 'steel_axe', 1);
                    sold = yield* goSell(self, 'cert_logs');
                }
            });
            await lab.expect('a shopping trip', () => sold !== -1, 400);
            assert.equal(bought, 1);
            assert.equal(sold, 12);
            assert.ok(bot.pack.has('steel_axe') && bot.pack.coins < 1000);
        }
    },
    {
        name: 'shop: buys no more than it was asked for',
        run: async lab => {
            const bought: number[] = [];
            const bot = await lab.spawn({
                at: [3253, 3404],
                inv: ['coins:1000'],
                puppet: true,
                script: function* (self) {
                    for (const amount of [12, 27]) {
                        bought.push(yield* goBuy(self, 'airrune', amount));
                    }
                }
            });
            await lab.expect('two purchases', () => bought.length === 2, 200);
            assert.deepEqual(bought, [12, 27]);
            assert.equal(bot.pack.count('airrune'), 39);
        }
    },
    {
        name: 'shop: keepers are where we think they are',
        run: async () => {
            assert.ok(Shops.all.length > 60, `only ${Shops.all.length} shops`);
            for (const item of ['bronze_axe', 'bronze_pickaxe', 'net', 'tinderbox', 'airrune', 'bronze_arrow', 'iron_scimitar', 'needle', 'vial_empty']) {
                assert.ok(Shops.selling(objId(item)).length > 0, `nobody sells ${item}`);
            }
        }
    },
    {
        name: 'trade: two bots swap goods',
        run: async lab => {
            const results: TradeResult[] = [];
            const seller = await lab.spawn({ at: [3212, 3424], inv: ['cert_lobster:100'], puppet: true });
            const buyer = await lab.spawn({ at: [3214, 3425], inv: ['coins:20000'], puppet: true });
            const lobsters = objId('cert_lobster');
            const coins = objId('coins');
            seller.mind.interrupt({
                name: 'sell',
                priority: 50,
                flow: function* () {
                    results.push(yield* trade(seller, buyer.player, { give: [{ item: lobsters, count: 100 }], fair: theirs => theirs.some(stack => stack.id === coins && stack.count >= 15000) }));
                }
            });
            await lab.run(5);
            buyer.mind.interrupt({
                name: 'buy',
                priority: 50,
                flow: function* () {
                    results.push(yield* trade(buyer, seller.player, { give: [{ item: coins, count: 15000 }], fair: theirs => theirs.some(stack => stack.id === lobsters && stack.count >= 100) }));
                }
            });
            await lab.expect('both to finish', () => results.length === 2, 120);
            assert.deepEqual(results, ['done', 'done']);
            assert.deepEqual([seller.pack.coins, buyer.pack.coins, buyer.pack.count(lobsters)], [15000, 5000, 100]);
        }
    },
    {
        name: 'trade: does not fall for a lousy offer',
        run: async lab => {
            const results: TradeResult[] = [];
            const coins = objId('coins');
            const seller = await lab.spawn({ at: [3212, 3424], inv: ['rune_scimitar'], puppet: true });
            const scammer = await lab.spawn({ at: [3214, 3425], inv: ['coins:20000'], puppet: true });
            seller.mind.interrupt({
                name: 'sell',
                priority: 50,
                flow: function* () {
                    results.push(yield* trade(seller, scammer.player, { give: [{ item: 'rune_scimitar', count: 1 }], fair: theirs => theirs.some(stack => stack.id === coins && stack.count >= 20000), patience: 25 }));
                }
            });
            scammer.mind.interrupt({
                name: 'buy',
                priority: 50,
                flow: function* () {
                    results.push(yield* trade(scammer, seller.player, { give: [{ item: coins, count: 2000 }], fair: () => true, patience: 60 }));
                }
            });
            await lab.expect('both to finish', () => results.length === 2, 200);
            assert.ok(!results.includes('done'), results.join());
            assert.ok(seller.pack.has('rune_scimitar'));
            assert.equal(scammer.pack.coins, 20000);
        }
    },
    {
        name: 'fight: dresses up, kills a cow and takes the hide',
        run: async lab => {
            let result: FightResult | null = null;
            let done = false;
            const bot = await lab.spawn({
                at: [3258, 3270],
                stats: { attack: 20, strength: 20, defence: 20, hitpoints: 20 },
                inv: ['mithril_scimitar', 'iron_platebody', 'steel_platebody', 'rune_scimitar'],
                puppet: true,
                script: function* (self) {
                    yield* dress(self, 'melee');
                    chooseStyle(self, 'strength');
                    while (result !== 'won') {
                        const cow = findPrey(self, ['cow', 'cow2', 'cow3']);
                        if (cow) {
                            result = yield* fight(self, cow);
                            if (result === 'won') {
                                yield* loot(self, { corpse: cow, extra: new Set(['cow_hide', 'bones', 'raw_beef']) });
                            }
                        }
                        yield { ticks: 1 };
                    }
                    done = true;
                }
            });
            await lab.expect('a dead cow', () => done, 300);
            assert.ok(bot.pack.wears('mithril_scimitar') && bot.pack.wears('steel_platebody'), `wrong outfit: ${report(bot)}`);
            assert.ok(bot.pack.has('cow_hide'), `no hide: ${report(bot)}`);
        }
    },
    {
        name: 'fight: eats when it gets hurt',
        run: async lab => {
            const bot = await lab.spawn({
                at: [3105, 9831],
                stats: { attack: 25, strength: 25, defence: 1, hitpoints: 25 },
                inv: ['rune_scimitar', 'steel_scimitar', ...Array(20).fill('trout')],
                puppet: true,
                script: function* (self) {
                    yield* wear(self, 'steel_scimitar');
                    while (true) {
                        const giant = findPrey(self, ['giant', 'giant2', 'giant3']);
                        if (giant) {
                            yield* fight(self, giant);
                        }
                        yield { ticks: 1 };
                    }
                }
            });
            await lab.expect('some trout to be eaten', () => bot.pack.count('trout') <= 15, 900);
            assert.ok(bot.player.stats[2] + bot.player.stats[0] > 0);
        }
    }
];

export default scenarios;
