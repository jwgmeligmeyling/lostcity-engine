import assert from 'node:assert/strict';

import type Bot from '#/bots/Bot.js';
import { clock } from '#/bots/clock.js';
import { Input } from '#/bots/cortex/Tool.js';
import { tools } from '#/bots/cortex/tools/index.js';
import type { Prompt, ToolCall } from '#/bots/llm/Model.js';
import Lexicon from '#/bots/lore/lexicon.js';
import { until } from '#/bots/nervous/Flow.js';
import { objection, ownedOf } from '#/bots/skills/deals.js';
import { hasAccepted, plainOf, tally, trade, tradeRequests } from '#/bots/skills/trade.js';
import type { Stack } from '#/bots/skills/trade.js';
import { objId } from '#/bots/ids.js';
import ObjType from '#/cache/config/ObjType.js';
import Environment from '#/util/Environment.js';
import type { Lab, Scenario, Setup } from '#tools/bots/harness.js';

const BANK: [number, number] = [3185, 3438];
const FIGHTER = { attack: 40, strength: 40, defence: 40, hitpoints: 40 };

/** What people write, and what they mean by it. */
const ITEMS: Record<string, string> = {
    'addy full helm': 'adamant_full_helm',
    r2h: 'rune_2h_sword',
    lobs: 'lobster',
    lobbies: 'lobster',
    swordies: 'swordfish',
    'raw lobs': 'raw_lobster',
    'rune scimmy': 'rune_scimitar',
    'mith legs': 'mithril_platelegs',
    'r plate': 'rune_platebody',
    'rune kite': 'rune_kiteshield',
    'rune med': 'rune_med_helm',
    'rune baxe': 'rune_battleaxe',
    'd long': 'dragon_longsword',
    'dragon dagger': 'dragon_dagger',
    'd med': 'dragon_med_helm',
    'str ammy': 'amulet_of_strength',
    'amulet of power': 'amulet_of_power',
    glory: 'amulet_of_glory',
    nats: 'naturerune',
    laws: 'lawrune',
    'chaos runes': 'chaosrune',
    'rune ess': 'blankrune',
    'steel bars': 'steel_bar',
    'addy bars': 'adamantite_bar',
    yews: 'yew_logs',
    'willow log': 'willow_logs',
    'bow strings': 'bow_string',
    'green dhide body': 'dragonhide_body',
    'd bones': 'dragon_bones',
    'cow hides': 'cow_hide',
    feathers: 'feather',
    santa: 'santa_hat',
    'blue phat': 'blue_partyhat',
    'red hween mask': 'halloweenmask_red',
    'rune pick': 'rune_pickaxe',
    'mith arrows': 'mithril_arrow',
    'iron platebdy': 'iron_platebody',
    'mirthil scimitar': 'mithril_scimitar',
    'my rune scimitar pls': 'rune_scimitar',
    gp: 'coins'
};

const PLACES: Record<string, RegExp> = {
    'varrock west bank': /^varrock west bank$/i,
    'the bank in varrock': /^varrock bank$/i,
    'v west': /^varrock bank$/i,
    varrock: /^varrock$/i,
    'fally park': /^falador park$/i,
    'fally east bank': /^falador east bank$/i,
    'gnome stronghold': /^tree gnome stronghold$/i,
    edge: /^edgeville$/i,
    lumby: /^lumbridge$/i,
    'draynor willows': /^draynor willows$/i,
    'yews at seers': /yews.*seers/i,
    alkharid: /^al kharid$/i,
    karamja: /^musa point$/i,
    wildy: /^wilderness$/i,
    'barb village': /^barbarian village$/i,
    'falador minin guild': /^mining guild$/i,
    'tav dungeon': /^taverley dungeon$/i,
    'edge dungeon': /^edgeville dungeon$/i,
    'the hill giants': /^hill giants/i,
    'goblin village': /^goblin village$/i,
    'ardy market': /^ardougne market$/i,
    horvik: /^horvik's shop$/i
};

const MONSTERS: Record<string, string> = {
    'hill giants': 'giant',
    hills: 'giant',
    mossies: 'mossgiant',
    lessers: 'lesser_demon',
    kbd: 'king_dragon',
    chicks: 'chicken',
    gobs: 'goblin',
    'varrock guards': 'guard1',
    bks: 'black_knight',
    'dark wizards': 'bearded_dark_wizard',
    'rock crabs': 'horror_rockcrab',
    'green drags': 'green_dragon',
    'baby blues': 'babybluedragon',
    'al kharid warriors': 'al_kharid_warrior',
    firegiants: 'firegiant',
    scorpian: 'scorpion'
};

/** Things that do not exist yet, or not at all. Better to say so than to take them for something else. */
const NONSENSE = ['abyssal whip', 'fire cape', 'combat bracelet', 'ur mum'];

const GOODS: Record<string, string> = {
    '100 noted lobs and 5k': '100 lobster and 5000 coins',
    '20k': '20k coins',
    '2 mill': '2m coins',
    '2,500 coins': '2500 coins',
    'rune scimitar, 5k': 'rune scimitar and 5000 coins',
    '12 swordfish 5 lobsters': '12 swordfish and 5 lobster',
    '500 coal for 60k': '500 coal',
    '100 lobs 150 ea': '100 lobster',
    'lobs x50': '50 lobster',
    'all my coal': 'all coal',
    'full addy': 'adamant full helm, adamant platebody, adamant platelegs and adamant kiteshield',
    nothing: 'nothing'
};

const use = (bot: Bot, tool: string, input: Record<string, unknown>) => tools.find(({ name }) => name === tool)!.run(bot, new Input(input));

const journalOf = (bot: Bot) => bot.cortex.journal.read(30, Infinity).join('\n');

const coinsOf = (bot: Bot) => ownedOf(bot, objId('coins'));
const has = (stacks: readonly Stack[], item: string) => tally(stacks).get(objId(item)) ?? 0;
const total = (bot: Bot, item: string) => ownedOf(bot, plainOf(objId(item)));

/** Plays a human who sits down with whoever asks for a trade. What is in `give` can change along the way. */
function sitDown(human: Bot, give: Stack[], happy: (theirs: Stack[]) => boolean, patience: number = 200): { result: string } {
    const outcome = { result: '' };
    human.mind.interrupt({
        name: 'trading like a human',
        priority: 50,
        ttl: 1000,
        *flow() {
            yield* until(() => tradeRequests(human).length > 0, 600);
            const [partner] = tradeRequests(human);
            if (!partner) {
                outcome.result = 'nobody asked';
                return;
            }
            const deal = {
                get give() {
                    return give.map(({ id, count }) => ({ item: id, count }));
                },
                fair: happy,
                patience
            };
            outcome.result = yield* trade(human, partner, deal);
        }
    });
    return outcome;
}

/** Answers with some tool calls the first time that a situation comes by, for each line in the list. */
function script(lab: Lab, lines: [when: string, ...calls: ToolCall[]][]): { seen: string[] } {
    const seen: string[] = [];
    const left = [...lines];
    lab.tune((prompt: Prompt) => {
        const now = prompt.situation.slice(prompt.situation.lastIndexOf('# Now'));
        seen.push(prompt.situation);
        const index = left.findIndex(([when]) => now.includes(when));
        return index === -1 ? [] : (left.splice(index, 1)[0].slice(1) as ToolCall[]);
    });
    return { seen };
}

/** Accounts are kept from one scenario to the next, so everything that is not mentioned starts out empty. */
const spawn = (lab: Lab, setup: Setup) => lab.spawn({ inv: [], worn: [], bank: [], ...setup });

const call = (name: string, input: Record<string, unknown>): ToolCall => ({ name, input });

const scenarios: Scenario[] = [
    {
        name: 'commerce: knows what people mean',
        run: async lab => {
            await lab.run(1);
            const wrong: string[] = [];
            const check = (text: string, found: unknown, right: boolean) => right || wrong.push(`"${text}" became ${found}`);
            for (const [text, item] of Object.entries(ITEMS)) {
                const found = Lexicon.findItem(text);
                check(text, found && ObjType.get(found.value).debugname, found !== null && ObjType.get(found.value).debugname === item);
            }
            for (const [text, place] of Object.entries(PLACES)) {
                const found = Lexicon.findPlace(text)?.value.name ?? 'nothing';
                check(text, found, place.test(found));
            }
            for (const [text, monster] of Object.entries(MONSTERS)) {
                const found = Lexicon.findMonster(text)?.value ?? [];
                check(text, found, found.includes(monster));
            }
            for (const text of NONSENSE) {
                check(text, 'an item', Lexicon.findItem(text) === null);
            }
            for (const [text, goods] of Object.entries(GOODS)) {
                const found = Lexicon.writeGoods(Lexicon.readGoods(text).goods);
                check(text, found, found === goods);
            }
            assert.deepEqual(wrong, []);
        }
    },
    {
        name: 'commerce: sells lobsters out of the bank to a human',
        run: async lab => {
            const { seen } = script(lab, [['says to you', call('trade', { player: 'grandpa axe', give: '100 lobs', want: '16k' }), call('say', { text: 'k 1 sec gettin em' })]]);
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, bank: ['lobster:300', 'coins:500'], inv: ['bronze_axe'], script: function* () {} });
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 1, BANK[1] - 2], inv: ['coins:20000'], puppet: true });
            const outcome = sitDown(human, [{ id: objId('coins'), count: 16000 }], theirs => has(theirs, 'lobster') === 100);
            human.mouth.say('mithblade ill buy 100 lobs 16k');
            await lab.expect('the lobsters to change hands', () => outcome.result, 400);
            await lab.run(3);
            assert.equal(outcome.result, 'done');
            assert.equal(total(human, 'lobster'), 100);
            assert.equal(coinsOf(human), 4000);
            assert.equal(total(bot, 'lobster'), 200);
            assert.equal(coinsOf(bot), 16500);
            assert.match(journalOf(bot), /you traded with Grandpa Axe: you gave 100 lobster and got 16k coins/);
            assert(
                seen.some(text => text.includes('from the bank')),
                'the model should know about the trip to the bank'
            );
        }
    },
    {
        name: 'commerce: haggles in the trade window',
        run: async lab => {
            const { seen } = script(lab, [
                ['says to you', call('trade', { player: 'Grandpa Axe', give: '100 coal', want: '13k' })],
                ['offers 8000 coins', call('say', { text: 'nah 11k at least' }), call('trade', { player: 'Grandpa Axe', give: '100 coal', want: '11k' })]
            ]);
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, bank: [], inv: ['cert_coal:250'], script: function* () {} });
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], inv: ['coins:20000'], puppet: true });
            const give = [{ id: objId('coins'), count: 8000 }];
            const outcome = sitDown(human, give, theirs => has(theirs, 'coal') === 100);
            human.mouth.say('mithblade buy 100 coal');
            await lab.expect('the bot to ask for more', () => bot.mouth.recent.includes('nah 11k at least'), 200);
            assert.equal(coinsOf(bot), 0);
            await lab.run(10);
            give[0].count = 11000;
            await lab.expect('a deal', () => outcome.result, 200);
            await lab.run(3);
            assert.equal(outcome.result, 'done');
            assert.equal(coinsOf(bot), 11000);
            assert.equal(total(bot, 'coal'), 150);
            assert(
                seen.some(text => text.includes('You have a trade window open with Grandpa Axe. On your side: 100 coal')),
                'the model should see what is on the table'
            );
        }
    },
    {
        name: 'commerce: is not fooled when somebody changes their offer',
        run: async lab => {
            script(lab, [['says to you', call('trade', { player: 'Grandpa Axe', give: 'rune scimitar', want: '30k' })]]);
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, bank: [], inv: ['rune_scimitar'], script: function* () {} });
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], inv: ['coins:30000'], puppet: true });
            const give = [{ id: objId('coins'), count: 30000 }];
            // waits until the bot has accepted, takes most of it back and hopes that nobody notices
            const outcome = sitDown(human, give, () => give[0].count < 30000);
            human.mouth.say('mithblade buyin r scim 30k');
            await lab.expect('the bot to accept', () => hasAccepted(bot.player), 200);
            give[0].count = 300;
            await lab.expect('the bot to call it off', () => outcome.result, 400);
            await lab.run(3);
            assert.notEqual(outcome.result, 'done');
            assert.equal(total(bot, 'rune_scimitar'), 1);
            assert.equal(coinsOf(human), 30000);
            assert.match(journalOf(bot), /not what you had agreed on|did not happen/);
        }
    },
    {
        name: 'commerce: refuses to be ripped off but gives small presents',
        run: async lab => {
            const { seen } = script(lab, [
                ['did not work', call('trade', { player: 'Grandpa Axe', give: '3 lobster' })],
                ['says to you', call('trade', { player: 'Grandpa Axe', give: 'rune scimitar', want: '500 gp' })]
            ]);
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, bank: ['coins:20000'], inv: ['rune_scimitar', 'lobster:5'], script: function* () {} });
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], inv: ['coins:500'], puppet: true });
            const outcome = sitDown(human, [], theirs => theirs.length > 0);
            human.mouth.say('mithblade can i buy ur scimmy 500gp');
            await lab.expect('a present', () => outcome.result, 300);
            await lab.run(3);
            assert.equal(outcome.result, 'done');
            assert.equal(total(human, 'lobster'), 3);
            assert.equal(total(bot, 'rune_scimitar'), 1);
            assert(seen.some(text => /terrible deal: rune scimitar is worth about \d+k/.test(text)));
            assert.match(journalOf(bot), /you gave Grandpa Axe 3 lobster/);
        }
    },
    {
        name: 'commerce: nobody can beg it out of everything',
        run: async lab => {
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], puppet: true });
            const setup = { name: 'Rich Rick', at: BANK, stats: FIGHTER, bank: ['coins:1000000'], inv: [], worn: [], script: function* () {} };
            const gift = (count: number) => ({ give: [{ id: objId('coins'), count, noted: false }], want: [] });
            let bot = await spawn(lab, setup);
            const wouldGive = (count: number) => objection(bot, human.player, gift(count)) === null;

            assert(wouldGive(15_000) && !wouldGive(30_000), 'a stranger');
            bot.party.join(human.player);
            assert(wouldGive(45_000) && !wouldGive(60_000), 'somebody who teamed up a moment ago');
            bot.memory.meet(human.name).friend = true;
            lab.manager.switchboard.introduce(bot.player.username, human.player.username);
            assert(wouldGive(450_000) && !wouldGive(600_000), 'a friend');

            bot.memory.give(human.player.username, 450_000);
            assert(!wouldGive(100_000), 'a friend who comes back for more');
            bot.player.requestLogout = true;
            await lab.expect('the bot to leave', () => !lab.manager.bots.includes(bot), 50);
            bot = await spawn(lab, setup);
            assert(!wouldGive(100_000), 'a friend who comes back the next day');
            const { now } = clock;
            clock.now = () => now() + 60 * 24 * 3600_000;
            try {
                assert(wouldGive(450_000), 'a friend who comes back after two months');
            } finally {
                clock.now = now;
            }
        }
    },
    {
        name: 'commerce: takes a present without a language model',
        run: async lab => {
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, inv: ['bronze_axe'], script: function* () {} });
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], inv: ['steel_platebody', 'coins:1000'], puppet: true });
            let result = '';
            human.mind.interrupt({
                name: 'giving',
                priority: 50,
                *flow() {
                    result = yield* trade(human, bot.player, {
                        give: [
                            { item: 'steel_platebody', count: 1 },
                            { item: 'coins', count: 1000 }
                        ],
                        fair: () => true,
                        patience: 100
                    });
                }
            });
            await lab.expect('the present to arrive', () => result, 200);
            await lab.run(3);
            assert.equal(result, 'done');
            assert.equal(total(bot, 'steel_platebody'), 1);
            assert.equal(coinsOf(bot) >= 1000, true);
            assert.match(journalOf(bot), /Grandpa Axe gave you/);
        }
    },
    {
        name: 'commerce: does not take something that looks like it and walks away',
        run: async lab => {
            const { seen } = script(lab, [
                ['says to you', call('trade', { player: 'Grandpa Axe', give: '35k', want: 'rune 2h' })],
                ['offers mithril 2h sword', call('say', { text: 'thats mith lol' }), call('stop', {})]
            ]);
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, inv: ['coins:50000'], script: function* () {} });
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], inv: ['mithril_2h_sword'], puppet: true });
            const outcome = sitDown(human, [{ id: objId('mithril_2h_sword'), count: 1 }], () => true);
            human.mouth.say('mithblade sellin r2h 35k');
            await lab.expect('the bot to walk away', () => outcome.result, 300);
            await lab.expect('the bot to say why', () => bot.mouth.recent.includes('thats mith lol'), 15);
            assert.notEqual(outcome.result, 'done');
            assert.equal(coinsOf(bot), 50000);
            assert.equal(total(human, 'mithril_2h_sword'), 1);
            assert(seen.some(text => /offers mithril 2h sword \(worth about [\d.]+k\)/.test(text)));
            assert.equal(bot.hands.isOpen('trademain'), false);
        }
    },
    {
        name: 'commerce: thinks about a request before answering it',
        run: async lab => {
            const { seen } = script(lab, [
                ['answer to the trade request', call('trade', { player: 'Grandpa Axe' })],
                ['went through', call('say', { text: 'omg ty!!' })]
            ]);
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, inv: ['bronze_axe'], script: function* () {} });
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], inv: ['cert_lobster:50'], puppet: true });
            const outcome = { result: '' };
            human.mind.interrupt({
                name: 'giving',
                priority: 50,
                *flow() {
                    outcome.result = yield* trade(human, bot.player, { give: [{ item: 'lobster', count: 50 }], fair: () => true, patience: 150 });
                }
            });
            await lab.expect('the present to arrive', () => outcome.result, 300);
            await lab.expect('a thank you', () => bot.mouth.recent.includes('omg ty!!'), 60);
            assert.equal(outcome.result, 'done');
            assert.equal(total(bot, 'lobster'), 50);
            assert(seen.length > 0);
        }
    },
    {
        name: 'commerce: drops food and changes clothes',
        run: async lab => {
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: { ...FIGHTER, attack: 20 }, inv: ['lobster:5', 'rune_scimitar'], worn: ['iron_platebody'], bank: ['steel_platebody', 'coins:100000'], script: function* () {} });
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], puppet: true });
            assert(use(bot, 'drop', { item: 'lobs', amount: 3 }).ok);
            await lab.expect('three lobsters on the floor', () => bot.pack.count('lobster') === 2, 40);
            await lab.expect('others to see them', () => human.eyes.obj(obj => obj.type === objId('lobster'), 5), 150);
            assert.match(journalOf(bot), /you dropped 3 lobster on the ground/);

            const refused = use(bot, 'wear', { item: 'rune scimmy' });
            assert.equal(refused.ok, false);
            assert.match(refused.text, /takes 40 attack/);
            assert.equal(use(bot, 'drop', { item: 'rune scimitar' }).ok, false);

            assert(use(bot, 'wear', { item: 'steel plate' }).ok);
            await lab.expect('a steel platebody', () => bot.pack.wears('steel_platebody') && /you put on your steel platebody/.test(journalOf(bot)), 100);
        }
    },
    {
        name: 'commerce: looks things up',
        run: async lab => {
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: { ...FIGHTER, smithing: 45, cooking: 30 }, inv: ['lobster:5'], script: function* () {} });
            const facts: [subject: string, ...facts: RegExp[]][] = [
                ['rune scimitar', /25k to 40k/, /40 attack/, /90 smithing/, /You own none/],
                ['lobs', /150 to 180/, /Heals 12/, /40 cooking/, /You own 5/],
                ['air runes', /Aubury's shop/, /\d+ steps/],
                ['r2h', /rune 2h sword/, /no shop/],
                ['hill giants', /level 28, 35 hitpoints/, /Edgeville/, /big bones/],
                ['varrock guards', /guard: level \d+ to \d+/, /Varrock palace/],
                ['fally park', /Falador park/, /steps to the .*west/],
                ['smithing', /level 45/, /mithril/i, /at 50/],
                ['wc', /woodcutting: you have level 1/],
                ['prayer', /burst of strength at 4/],
                ['high alch', /level 55 magic/, /nature rune/],
                ['telegrab', /telekinetic grab: a spell for level 33/],
                ['bones to bananas', /level 15 magic/]
            ];
            for (const [subject, ...expected] of facts) {
                const { ok, text, more } = use(bot, 'look_up', { subject });
                assert(ok && more, `${subject}: ${text}`);
                assert(text.length < 400, `${subject}: ${text.length} characters`);
                for (const fact of expected) {
                    assert.match(text, fact);
                }
            }
            assert.equal(use(bot, 'look_up', { subject: 'abyssal whip' }).ok, false);
        }
    },
    {
        name: 'commerce: bots trade with each other without a word',
        run: async lab => {
            const seller = await spawn(lab, { name: 'Coal Bob', at: BANK, stats: FIGHTER, bank: ['coal:400'], inv: ['bronze_axe'], activity: 'merchanting', order: { target: 'selling coal', place: 'varrock west bank' } });
            await lab.expect('a stall', () => seller.pack.has('cert_coal', 400) && /selling 400 coal/.test(seller.life.doing), 300);
            const buyer = await spawn(lab, { name: 'Smithy Joe', at: [3209, 3428], stats: { ...FIGHTER, smithing: 60 }, bank: [], inv: ['coins:60000'], activity: 'merchanting', order: { target: 'buying coal', amount: 200 } });
            await lab.expect('two hundred coal', () => total(buyer, 'coal') === 200, 600);
            await lab.run(3);
            const paid = 60000 - coinsOf(buyer);
            assert(paid >= 200 * 100 && paid <= 200 * 130, `paid ${paid}`);
            assert.equal(total(seller, 'coal'), 200);
            assert(coinsOf(seller) >= paid);
            await lab.expect('the coal in the bank', () => buyer.pack.banked('coal') === 200, 60);
            await lab.expect('a story about it', () => /you bought 200 coal from Coal Bob/.test(journalOf(buyer)), 20);
        }
    },
    {
        name: 'commerce: sells to a bot that is buying',
        run: async lab => {
            const buyer = await spawn(lab, { name: 'Smithy Joe', at: BANK, stats: { ...FIGHTER, smithing: 60 }, bank: ['coins:100000'], inv: [], activity: 'merchanting', order: { target: 'buying coal', amount: 300, place: 'varrock west bank' } });
            await lab.expect('a buyer at the bank', () => buyer.pack.coins > 10000 && /buying 300 coal/.test(buyer.life.doing), 300);
            const seller = await spawn(lab, { name: 'Coal Bob', at: [3209, 3428], stats: FIGHTER, bank: ['coal:120'], inv: [], activity: 'merchanting', order: { target: 'selling coal' } });
            await lab.expect('money for coal', () => coinsOf(seller) >= 120 * 100, 600);
            assert.equal(total(buyer, 'coal'), 120);
            assert.equal(total(seller, 'coal'), 0);
        }
    },
    {
        name: 'commerce: keeps shouting the line that it came up with',
        run: async lab => {
            let ideas = 0;
            lab.tune(prompt => {
                if (!prompt.situation.includes('keep repeating')) {
                    return [];
                }
                ideas++;
                return [call('advertise', { text: 'Selling yew logs 270 ea', effect: 'flash1:wave' })];
            });
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, bank: ['yew_logs:500'], inv: [], activity: 'merchanting', order: { target: 'selling yew logs', place: 'varrock west bank' } });
            await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], puppet: true });
            const times: Set<number> = new Set();
            await lab.expect('the same line at least five times', () => bot.mouth.recent.includes('selling yew logs 270 ea') && times.add(bot.mouth.lastSaid).size >= 5, 400);
            assert.equal(ideas, 1);
            assert.equal(journalOf(bot).split('you said: Selling yew logs').length - 1 <= 2, true, journalOf(bot));
        }
    },
    {
        name: 'commerce: a seller who only speaks when spoken to does not shout',
        run: async lab => {
            const { seen } = script(lab, [['keep repeating', call('advertise', { text: 'selling yew logs 270 ea' })]]);
            const { chattiness } = Environment.bots;
            Environment.bots.chattiness = 0;
            try {
                const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, bank: ['yew_logs:500'], inv: [], activity: 'merchanting', order: { target: 'selling yew logs', place: 'varrock west bank' } });
                await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], puppet: true });
                await lab.expect('something to sell', () => /selling 500 yew logs/.test(bot.life.doing), 300);
                await lab.run(200);
                assert.deepEqual(bot.mouth.recent, []);
                assert.deepEqual(seen, [], 'thinks of a line that it is not going to say');
            } finally {
                Environment.bots.chattiness = chattiness;
            }
        }
    },
    {
        name: 'commerce: a human buys from a seller at the bank',
        run: async lab => {
            const { seen } = script(lab, [
                ['keep repeating', call('advertise', { text: 'selling coal 120 ea' })],
                ['says to', call('say', { text: 'k 12k' }), call('trade', { player: 'Grandpa Axe', give: '100 coal', want: '12k' })],
                ['keep repeating', call('advertise', { text: 'selling 300 coal' })]
            ]);
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: { ...FIGHTER, smithing: 1 }, bank: ['coal:400'], activity: 'merchanting', order: { target: 'selling coal', place: 'varrock west bank' } });
            const human = await spawn(lab, { name: 'Grandpa Axe', at: [BANK[0] - 2, BANK[1]], inv: ['coins:20000'], puppet: true });
            await lab.expect('an advert', () => bot.mouth.recent.includes('selling coal 120 ea'), 300);
            const outcome = sitDown(human, [{ id: objId('coins'), count: 12000 }], theirs => has(theirs, 'coal') === 100);
            human.mouth.say('mithblade ill take 100 coal');
            await lab.expect('coal', () => outcome.result, 300);
            assert.equal(outcome.result, 'done');
            // and then it carries on with what is left
            await lab.expect('a new advert', () => bot.mouth.recent.includes('selling 300 coal'), 300);
            assert.equal(total(human, 'coal'), 100);
            assert.match(bot.life.doing, /selling 300 coal/);
            assert(seen.some(text => /You are [^,]*, selling 400 coal for \d+ each/.test(text)));
        }
    },
    {
        name: 'commerce: buys better armour and puts it on',
        run: async lab => {
            const bot = await spawn(lab, {
                name: 'Mithblade9',
                at: BANK,
                stats: { attack: 30, strength: 30, defence: 30, hitpoints: 30 },
                worn: ['iron_scimitar', 'iron_med_helm', 'iron_chainbody', 'iron_platelegs', 'wooden_shield'],
                inv: ['bronze_dagger'],
                bank: ['coins:12000'],
                activity: 'shopping',
                persona: { home: 'varrock' }
            });
            const before = new Set(bot.pack.worn.items.map(item => item?.id));
            await lab.expect('something better to wear', () => bot.pack.worn.items.some(item => item && !before.has(item.id)), 1500);
            await lab.expect('a story about it', () => /you bought .* and put it on/.test(journalOf(bot)), 200);
        }
    },
    {
        name: 'commerce: buys what somebody asked for, or says why not',
        run: async lab => {
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, inv: [], bank: ['coins:3000'], activity: 'shopping', order: { target: 'air runes', amount: 150 } });
            await lab.expect('air runes', () => bot.pack.owned('airrune') >= 150, 800);
            const poor = await spawn(lab, { name: 'Poor Joe', at: BANK, stats: FIGHTER, inv: [], bank: ['coins:300'], activity: 'shopping', order: { target: 'mithril platebody' } });
            await lab.expect('an excuse', () => /mithril platebody costs 5\.2k from Horvik's shop.* and you only have 300 coins/.test(journalOf(poor)), 50);
        }
    },
    {
        name: 'commerce: stocks up on arrows',
        run: async lab => {
            const bot = await spawn(lab, {
                name: 'Robin Hoodie',
                at: BANK,
                stats: { ranged: 40, defence: 30, hitpoints: 35 },
                worn: ['oak_shortbow', 'studded_body', 'studded_chaps', 'coif', 'leather_vambraces', 'leather_boots', 'amulet_of_power'],
                bank: ['coins:9000'],
                activity: 'shopping',
                persona: { home: 'varrock' }
            });
            const arrows = () => ['bronze', 'iron', 'steel', 'mithril', 'adamant'].reduce((sum, metal) => sum + bot.pack.owned(`${metal}_arrow`), 0);
            await lab.expect('arrows', () => arrows() >= 50, 1000);
            await lab.expect('a story about it', () => /you bought .*arrow/.test(journalOf(bot)), 200);
        }
    },
    {
        name: 'commerce: sells old armour to a shop',
        run: async lab => {
            const bot = await spawn(lab, { name: 'Mithblade9', at: BANK, stats: FIGHTER, worn: ['rune_chainbody'], inv: [], bank: ['iron_platebody:4', 'steel_chainbody:3'], activity: 'shopping', order: { target: 'selling loot' } });
            await lab.expect('money for old iron', () => coinsOf(bot) >= 500, 800);
            await lab.expect('a story about it', () => /you sold .*(iron platebody|steel chainbody)/.test(journalOf(bot)), 100);
        }
    }
];

export default scenarios;
