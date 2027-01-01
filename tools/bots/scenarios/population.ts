import fs from 'fs';
import path from 'path';

import type { Lab, Scenario } from '#tools/bots/harness.js';
import { World } from '#tools/bots/harness.js';

import type Bot from '#/bots/Bot.js';
import type { Place } from '#/bots/body/Eyes.js';

const { default: BotManager } = await import('#/bots/BotManager.js');
const { distance } = await import('#/bots/body/Eyes.js');
const { canWear } = await import('#/bots/lore/equipment.js');
const { placeName } = await import('#/bots/cortex/situation.js');
const { isHuman } = await import('#/bots/cortex/people.js');
const { varpId } = await import('#/bots/ids.js');
const { default: WorldNav } = await import('#/bots/nav/WorldNav.js');
const { isValidLook } = await import('#/bots/persona/wardrobe.js');
const { scoutAhead } = await import('#/bots/persona/whereabouts.js');
const { ChatMode, default: Switchboard } = await import('#/bots/social/Switchboard.js');
const { default: ObjType } = await import('#/cache/config/ObjType.js');
const { default: VarPlayerType } = await import('#/cache/config/VarPlayerType.js');
const { default: Environment } = await import('#/util/Environment.js');
const { fromBase37, toBase37, toSafeName } = await import('#/util/JString.js');
const { default: UpdateFriendList } = await import('#/network/game/server/model/UpdateFriendList.js');
const { default: UpdateIgnoreList } = await import('#/network/game/server/model/UpdateIgnoreList.js');
const { default: NullClientSocket } = await import('#/server/NullClientSocket.js');
const { FriendsServerOpcodes } = await import('#/server/friend/FriendServer.js');

function check(condition: unknown, complaint: string): asserts condition {
    if (!condition) {
        throw new Error(complaint);
    }
}

const count = (inventory: { items: ({ count: number } | null)[] }) => inventory.items.filter(item => item !== null).length;

/** The number of different values in a list. */
const variety = (values: unknown[]) => new Set(values).size;

/** Everything that has to survive a night in the save file, in a form that can be compared. */
function snapshot({ player, memory, pack }: Bot): Record<string, string> {
    const { baseLevels, combatLevel, body, colors, gender, x, z, level } = player;
    const items = (inventory: { items: ({ id: number; count: number } | null)[] }) => inventory.items.map(item => item && [item.id, item.count]);
    const vars = [...player.vars].map((value, id) => [id, value]).filter(([id, value]) => value && VarPlayerType.get(id).scope === VarPlayerType.SCOPE_PERM);
    const everything = {
        levels: [...baseLevels],
        combatLevel,
        body: [...body],
        colors: [...colors],
        gender,
        at: [x, z, level],
        worn: items(pack.worn),
        inv: items(pack.inventory),
        bank: items(pack.bank),
        vars,
        goal: memory.goal,
        friends: memory.friends.map(friend => friend.name)
    };
    return Object.fromEntries(Object.entries(everything).map(([key, value]) => [key, JSON.stringify(value)]));
}

/** Fills the world, and calls back for everybody who has just arrived. Returns what that took. */
async function fill(lab: Lab, target: number, arrived: (bot: Bot) => void = () => {}): Promise<{ ticks: number; costs: number[] }> {
    const { manager } = lab;
    const costs: number[] = [];
    const tick = manager.tick;
    manager.tick = () => {
        const before = process.cpuUsage();
        tick.call(manager);
        const { user, system } = process.cpuUsage(before);
        costs.push((user + system) / 1000);
    };
    const seen = new Set<Bot>(manager.bots);
    const started = lab.tick;
    manager.target = manager.bots.length + target;
    const full = await lab.until(() => {
        for (const bot of manager.bots) {
            if (bot.loggedInAt !== -1 && !seen.has(bot)) {
                seen.add(bot);
                arrived(bot);
            }
        }
        return manager.bots.filter(bot => bot.loggedInAt !== -1).length >= manager.target;
    }, 1500);
    manager.tick = tick;
    check(full, `only ${manager.bots.length} of ${manager.target} players arrived`);
    return { ticks: lab.tick - started, costs };
}

/** Lets everybody call it a day, in their own way. */
async function sendHome(lab: Lab): Promise<void> {
    const { manager } = lab;
    manager.target = -1;
    const people = manager.bots.filter(bot => !bot.numb);
    for (const bot of people) {
        bot.bedtime = lab.tick;
        bot.life.stop();
    }
    const left = () => people.filter(bot => manager.bots.includes(bot));
    await lab.until(() => left().length === 0, 1200);
    // a duel can take forever, and there is no way out of the arena
    const stubborn = left();
    check(stubborn.length <= people.length * 0.05, `these players did not go home: ${stubborn.map(bot => `${bot.name} (${bot.life.doing})`).join(', ')}`);
    for (const bot of stubborn) {
        bot.player.preventLogoutUntil = -1;
        bot.player.requestLogout = true;
    }
    await lab.run(3);
    check(left().length === 0, `could not get rid of ${left().join(', ')}`);
}

/** Keeps an eye on who comes and goes while somebody is looking. */
function watchTheDoor(lab: Lab) {
    const { manager } = lab;
    const last = new Map<Bot, Place>();
    manager.bots.forEach(bot => last.set(bot, bot.legs.here));
    const seen = { came: 0, went: 0, appeared: [] as string[], vanished: [] as string[] };
    // what is on the screen of a human
    const watched = (at: Place) => [...World.playerLoop.all()].some(player => isHuman(player) && player.level === at.level && distance(player, at) <= 15);
    const look = () => {
        const online = new Set(manager.bots.filter(bot => bot.loggedInAt !== -1));
        for (const bot of online) {
            if (!last.has(bot)) {
                seen.came++;
                if (watched(bot.legs.here)) {
                    seen.appeared.push(`${bot.name} at ${placeName(bot.player)}`);
                }
            }
            last.set(bot, bot.legs.here);
        }
        for (const [bot, at] of last) {
            if (!online.has(bot)) {
                last.delete(bot);
                seen.went++;
                if (watched(at)) {
                    seen.vanished.push(`${bot.name} at ${placeName(at)}`);
                }
            }
        }
    };
    return { seen, look };
}

const scenarios: Scenario[] = [
    {
        name: 'population: two hundred new players look and dress the part, and are the same after logging back in',
        async run(lab) {
            scoutAhead();
            const { manager } = lab;
            // whoever is left of other scenarios was put together by hand
            manager['accounts'].clear();
            const tiles = new Map<string, string>();
            const crowds = new Map<string, number>();
            const { costs } = await fill(lab, 200, bot => {
                const { player, persona, pack, memory } = bot;
                const who = `${bot.name} (${persona.archetype}, level ${player.combatLevel})`;
                check(/^[a-z0-9]+(_[a-z0-9]+)*$/.test(player.username) && player.username.length <= 12 && toSafeName(persona.name) === player.username, `${persona.name} is not a name`);
                for (const item of pack.worn.items) {
                    check(!item || canWear(player, ObjType.get(item.id)), `${who} can not wear ${item && ObjType.get(item.id).debugname}`);
                }
                pack.worn.items.forEach((item, slot) => check(!item || ObjType.get(item.id).wearpos === slot, `${who} wears something in the wrong place`));
                check(isValidLook(player), `${who} does not look like anybody: ${[...player.body]} ${[...player.colors]}`);
                check(player.combatLevel === player.getCombatLevel(), `${who} should be level ${player.getCombatLevel()}`);
                check(WorldNav.canStand(player.x, player.z, player.level), `${who} stands in a wall at ${player.x},${player.z}`);
                check(memory.goal && persona.story.length > 80 && persona.voice.length > 80, `${who} has no story, voice or goal`);

                const tile = `${player.x},${player.z},${player.level},${lab.tick}`;
                check(!tiles.has(tile), `${who} and ${tiles.get(tile)} arrived on the same tile`);
                tiles.set(tile, bot.name);
                const place = placeName(player).replace('near ', '');
                crowds.set(place, (crowds.get(place) ?? 0) + 1);
            });

            // people from all walks of life, all over the world
            const people = manager.bots;
            const levels = people.map(bot => bot.player.combatLevel).sort((a, b) => a - b);
            check(levels[20] <= 15 && levels[100] >= 30 && levels[100] <= 62 && levels[185] >= 75, `combat levels are off: ${levels.join(' ')}`);
            check(variety(people.map(bot => bot.persona.archetype)) >= 10, 'some kinds of players are missing');
            check(variety(people.map(bot => bot.persona.story)) === people.length && variety(people.map(bot => bot.persona.voice)) === people.length, 'some players are the same person');
            check(variety(people.map(bot => bot.memory.goal)) >= 80, 'too many players want the same');
            check(crowds.size >= 50 && Math.max(...crowds.values()) <= 24, `they are not spread out: ${[...crowds].map(([place, number]) => `${place} ${number}`).join(', ')}`);
            const treasures = people.filter(bot => bot.persona.treasure?.endsWith('partyhat')).length;
            check(treasures <= 3, `${treasures} party hats`);
            check(people.filter(bot => bot.memory.friends.length > 0).length >= 120, 'hardly anybody has friends');
            check(people.filter(bot => count(bot.pack.bank) >= 5).length >= 160, 'most banks are empty');
            const stalls = costs.filter(cost => cost > 100).length;
            check(stalls <= 2, `letting people in took more than 100 ms ${stalls} times: ${costs.map(Math.round).join(' ')}`);

            // the beginning of their session goes as planned
            await lab.run(60);
            const idle = people.filter(bot => !bot.life.activity).length;
            check(idle <= people.length * 0.12, `${idle} players do not know what to do`);

            // and in the morning everything is where they left it
            const personas = people.map(bot => bot.persona);
            const before = new Map<string, Record<string, string>>();
            const save = manager.save.bind(manager);
            manager.save = player => {
                const mine = save(player);
                const bot = people.find(bot => bot.player === player);
                if (bot && !manager.bots.includes(bot)) {
                    before.set(player.username, snapshot(bot));
                }
                return mine;
            };
            await sendHome(lab);
            manager.save = save;
            check(before.size === personas.length, `${before.size} of ${personas.length} players were saved`);
            for (const persona of personas) {
                const bot = manager.login(persona);
                const evening = before.get(bot.player.username)!;
                for (const [key, value] of Object.entries(snapshot(bot))) {
                    check(value === evening[key], `the ${key} of ${persona.name} changed overnight:\n     ${evening[key]}\n     ${value}`);
                }
            }
            await lab.expect('everybody to be back', () => manager.bots.every(bot => bot.loggedInAt !== -1) && manager.bots.length === personas.length, 10);
            await sendHome(lab);
        }
    },
    {
        name: 'population: nobody is sent home when more people than needed are leaving already',
        async run(lab) {
            const { manager } = lab;
            await fill(lab, 20);
            const [first, second, ...rest] = manager.bots;
            for (const bot of rest) {
                bot.bedtime = Infinity;
            }
            // the two of them take their time, and there is only one too many
            for (const bot of [first, second]) {
                bot.bedtime = lab.tick;
                bot.life.stop = () => {};
            }
            manager.target = 19;
            await lab.run(10);
            const tired = rest.filter(bot => bot.bedtime !== Infinity);
            check(tired.length === 0, `${tired.length} of ${rest.length} others were sent home as well`);
        }
    },
    {
        name: 'population: players come and go, out of sight, and there are always enough of them',
        async run(lab) {
            scoutAhead();
            const { manager } = lab;
            const human = await lab.spawn({ name: 'Onlooker', puppet: true, at: [3185, 3436], stats: { hitpoints: 50, defence: 50 } });
            await fill(lab, 120);
            const { target } = manager;
            const door = watchTheDoor(lab);

            // people walk up to a human who stands in a popular place
            await lab.expect(
                'some company at the bank of Varrock',
                () => {
                    door.look();
                    return manager.bots.filter(bot => distance(bot.player, human.player) <= 15 && bot.player.level === 0).length >= 4;
                },
                1500
            );

            // everybody around the human goes to bed, together with some others
            const company = manager.bots.filter(bot => bot !== human && bot.player.level === 0 && distance(bot.player, human.player) <= 15);
            const others = manager.bots.filter(bot => bot !== human && !company.includes(bot)).slice(0, 30);
            const leaving = [...company, ...others];
            for (const bot of leaving) {
                bot.bedtime = lab.tick;
                bot.life.stop();
            }
            let fewest = Infinity;
            const gone = await lab.until(() => {
                door.look();
                fewest = Math.min(fewest, manager.bots.length);
                return leaving.every(bot => bot.loggedInAt === -1);
            }, 1500);
            check(gone, `${leaving.filter(bot => bot.loggedInAt !== -1).join(', ')} did not leave`);
            check(fewest >= target * 0.6, `only ${fewest} of ${target} players were left`);
            await lab.expect(
                'new people in their place',
                () => {
                    door.look();
                    return manager.bots.length >= target - 2;
                },
                400
            );

            const { came, went, appeared, vanished } = door.seen;
            check(came >= leaving.length * 0.8 && went >= leaving.length, `${came} came and ${went} went`);
            check(appeared.length === 0, `appeared out of thin air: ${appeared.join(', ')}`);
            check(vanished.length <= Math.max(1, company.length * 0.2), `dissolved into thin air: ${vanished.join(', ')}`);

            // some go home when there is less room, but not those who are in the middle of something with a human
            const friends = manager.bots.filter(bot => bot !== human && bot.loggedInAt !== -1 && bot.bedtime > lab.tick + 1500).slice(0, 5);
            friends.forEach(bot => bot.party.join(human.player));
            manager.target = 60;
            await lab.expect('half of them to leave', () => manager.bots.length <= 62, 1500);
            check(
                friends.every(bot => manager.bots.includes(bot)),
                `left their friend behind: ${friends.filter(bot => !manager.bots.includes(bot)).join(', ')}`
            );
            await sendHome(lab);
        }
    },
    {
        name: 'population: accounts survive a full disk, a crash and a power cut',
        async run(lab) {
            const { manager, dir } = lab;
            const roster = path.join(dir, 'roster.json');
            const saved = () => (JSON.parse(fs.readFileSync(roster, 'utf8')) as { persona: { name: string } }[]).map(({ persona }) => persona.name);
            const persona = manager.create('veteran', 'Old Timer');

            // whoever has files of their own can be found again, as soon as there is room for that
            fs.mkdirSync(`${roster}.new`);
            const bot = manager.login(persona);
            await lab.expect('somebody to log in', () => bot.loggedInAt !== -1, 10);
            manager.save(bot.player);
            fs.rmdirSync(`${roster}.new`);
            manager.save(bot.player);
            check(saved().includes(persona.name), `${persona.name} is not in the roster`);
            await sendHome(lab);

            // the file is there, but nothing is in it
            fs.writeFileSync(path.join(dir, 'accounts', `${toSafeName(persona.name)}.sav`), '');
            const again = manager.login(persona);
            await lab.expect('them to come back', () => again.loggedInAt !== -1, 10);
            check(again.player.vars[varpId('tutorial')] === 1000 && again.player.combatLevel > 20, `${again} is not the person they were`);
            await sendHome(lab);

            const list = path.join(dir, 'half.json');
            fs.writeFileSync(list, '{"grandpa_axe":{"friends":["old_ti');
            const switchboard = new Switchboard(list, () => true);
            switchboard.introduce('grandpa_axe', 'mithblade9');
            switchboard.save();
            check(fs.readFileSync(`${list}.broken`, 'utf8').includes('old_ti'), 'what was left of the friends list is gone');
            check(new Switchboard(list, () => true).isFriend('grandpa_axe', 'mithblade9'), 'the new friends list was not saved');
        }
    },
    {
        name: 'population: names of humans are theirs',
        async run(lab) {
            const { manager, dir } = lab;
            for (const name of ['Early Bird', 'Late Riser']) {
                const bot = await lab.spawn({ name });
                manager.save(bot.player);
            }
            await sendHome(lab);
            // the bots were off for a while, in which somebody real took one of the names
            const { profile } = Environment.node;
            Environment.node.profile = path.basename(dir);
            const players = path.join('data/players', Environment.node.profile);
            try {
                fs.mkdirSync(players, { recursive: true });
                fs.writeFileSync(path.join(players, 'early_bird.sav'), '');
                const next = new BotManager({ dir, count: -1 });
                check(!next.owns('early_bird'), 'nobody can log in as Early Bird');
                check(next.owns('late_riser'), 'Late Riser is gone');
            } finally {
                fs.rmSync(players, { recursive: true, force: true });
                Environment.node.profile = profile;
            }
        }
    },
    {
        name: 'population: makes way for a human who is known to the login server',
        async run(lab) {
            const { manager } = lab;
            /** What the login server says when somebody enters the right password. */
            const logIn = (username: string, save: Uint8Array | null) => {
                const answers: number[] = [];
                const client = new NullClientSocket();
                client.send = data => void answers.push(data[0]);
                World.loginRequests.set(client.uuid, client);
                World.onLoginMessage({ type: 'player_login', username, socket: client.uuid, reply: save ? 0 : 4, save, lowMemory: false, reconnecting: false, account_id: 1, members: true });
                return answers;
            };
            const bot = await lab.spawn({ name: 'Early Bird' });
            const { registration } = Environment.website;
            Environment.website.registration = false;
            try {
                check(logIn('early_bird', null)[0] === 3 && manager.owns('early_bird'), 'anybody can chase a bot away');
            } finally {
                Environment.website.registration = registration;
            }
            check(logIn('early_bird', bot.player.save())[0] === 5, 'let in while there is somebody else with that name');
            await lab.expect('the bot to leave', () => !World.getPlayerByUsername('early_bird'), 30);
            check(!manager.owns('early_bird'), 'nobody else can log in as Early Bird');
        }
    },
    {
        name: 'population: whoever is ignored stays ignored, also with a friend server',
        async run(lab) {
            const { switchboard } = lab.manager;
            const human = await lab.spawn({ name: 'Grandpa Axe', puppet: true });
            await lab.spawn({ name: 'Early Bird' });
            const lists: bigint[][] = [];
            const { write } = human.player;
            human.player.write = message => {
                if (message instanceof UpdateIgnoreList) {
                    lists.push(message.names);
                }
                write.call(human.player, message);
            };
            Environment.friend.enabled = true;
            try {
                switchboard.addIgnore(human.player, toBase37('early_bird'));
                World.onFriendMessage({ opcode: FriendsServerOpcodes.UPDATE_IGNORELIST, data: { username37: human.player.username37.toString(), ignored: [toBase37('zezima').toString()] } });
            } finally {
                Environment.friend.enabled = false;
            }
            check(lists.length === 1 && lists[0].map(fromBase37).sort().join() === 'early_bird,zezima', `the client got ${JSON.stringify(lists.map(names => names.map(fromBase37)))}`);

            // a client has room for a hundred names, and only the bots on the list can be left out without somebody getting through
            const full = Array.from({ length: 100 }, (_, i) => toBase37(`pest_${i}`));
            check(switchboard.completeIgnoreList(human.player, full).join() === full.join(), 'somebody on a full list was left out to make room for a bot');
            check(switchboard.completeIgnoreList(human.player, full.slice(1)).map(fromBase37).at(-1) === 'early_bird', 'there was room for one more');
        }
    },
    {
        name: 'population: whoever is taken off a list sees that right away',
        async run(lab) {
            const { switchboard } = lab.manager;
            const human = await lab.spawn({ name: 'Grandpa Axe', puppet: true });
            const { player } = await lab.spawn({ name: 'Early Bird' });
            const target = human.player.username37;
            switchboard.introduce(player.username, human.player.username);
            player.privateChat = ChatMode.FRIENDS;

            let isShown: boolean | null = null;
            const { write } = human.player;
            human.player.write = message => {
                if (message instanceof UpdateFriendList && message.name === player.username37) {
                    isShown = message.nodeId > 0;
                }
                write.call(human.player, message);
            };
            const expected: [string, () => unknown, boolean][] = [
                ['removed', () => switchboard.removeFriend(player, target), false],
                ['added', () => switchboard.addFriend(player, target), true],
                ['ignored', () => switchboard.addIgnore(player, target), false],
                ['forgiven', () => switchboard.removeIgnore(player, target), true]
            ];
            for (const [what, change, outcome] of expected) {
                isShown = null;
                change();
                check(isShown === outcome, `${what}, and then the client shows ${isShown}`);
            }
        }
    },
    {
        name: 'population: old hands come back, with their friends',
        async run(lab) {
            const { manager } = lab;
            await fill(lab, 40);
            const people = manager.bots;
            const everybody = new Set(people.map(bot => bot.player.username));
            const isRegular = new Set(manager.regulars);

            const { switchboard } = manager;
            for (const bot of people) {
                for (const friend of bot.memory.friends) {
                    const username = toSafeName(friend.name);
                    if (everybody.has(username)) {
                        check(switchboard.isFriend(bot.player.username, username) && switchboard.isFriend(username, bot.player.username), `${bot.name} and ${friend.name} are not on each other's list`);
                        check(friend.notes.length > 0, `${bot.name} has no idea why ${friend.name} is a friend`);
                    }
                }
            }

            await sendHome(lab);
            // everybody had a good night's sleep
            const { now } = Date;
            Date.now = () => now() + 24 * 3600_000;
            try {
                await fill(lab, 40);
            } finally {
                Date.now = now;
                manager.target = -1;
            }
            const regulars = manager.bots.filter(bot => isRegular.has(bot.player.username)).length;
            check(regulars >= 15, `only ${regulars} of 40 players have been here before`);
            await sendHome(lab);
        }
    },
    {
        name: 'population: places near a human are lively, and the rest of the world as well',
        async run(lab) {
            scoutAhead();
            const { manager } = lab;
            const human = await lab.spawn({ name: 'Woodsman', puppet: true, at: [3088, 3236], stats: { hitpoints: 50, defence: 50 } });
            await fill(lab, 250);
            const near = () => manager.bots.filter(bot => bot !== human && bot.player.level === 0 && distance(bot.player, human.player) <= 40);
            const samples: { heads: number; pastimes: string[]; places: number; far: number }[] = [];
            for (let i = 0; i < 6; i++) {
                await lab.run(250);
                const company = near();
                const strangers = manager.bots.filter(bot => distance(bot.player, human.player) > 110);
                samples.push({ heads: company.length, pastimes: company.map(bot => bot.life.activity?.name ?? 'nothing'), places: variety(strangers.map(bot => placeName(bot.player))), far: strangers.length });
            }
            const report = samples.map(({ heads, pastimes, places, far }) => `${heads} (${[...new Set(pastimes)].join(', ')}), ${far} others at ${places} places`).join('\n     ');
            const late = samples.slice(2);
            const average = late.reduce((sum, { heads }) => sum + heads, 0) / late.length;
            check(average >= 12 && average <= 70, `not a believable number of people around Draynor:\n     ${report}`);
            check(variety(late.flatMap(({ pastimes }) => pastimes)) >= 4, `everybody around Draynor does the same:\n     ${report}`);
            check(
                late.every(({ far, places }) => far >= 125 && places >= 45),
                `the rest of the world is empty:\n     ${report}`
            );
            await sendHome(lab);
        }
    }
];

export default scenarios;
