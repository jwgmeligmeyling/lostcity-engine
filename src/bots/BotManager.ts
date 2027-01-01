import fs from 'fs';
import path from 'path';

import Bot from '#/bots/Bot.js';
import BotClientSocket from '#/bots/BotClientSocket.js';
import BotPlayer from '#/bots/BotPlayer.js';
import { read, write } from '#/bots/files.js';
import { anyHumanOnline, isHuman } from '#/bots/cortex/people.js';
import { SYSTEM } from '#/bots/cortex/prompt.js';
import { toolbox } from '#/bots/cortex/tools/index.js';
import { createModel, seatsFor } from '#/bots/llm/createModel.js';
import type { Prompt } from '#/bots/llm/Model.js';
import ThinkTank from '#/bots/llm/ThinkTank.js';
import Lore from '#/bots/Lore.js';
import Crowd from '#/bots/atlas/Crowd.js';
import Shops from '#/bots/atlas/shops.js';
import { Place } from '#/bots/body/Eyes.js';
import { activities } from '#/bots/life/activities/index.js';
import WorldNav from '#/bots/nav/WorldNav.js';
import { createPersona, liveThrough, prepare } from '#/bots/persona/accounts.js';
import { KINDS } from '#/bots/persona/archetypes.js';
import { bell, chance, draw } from '#/bots/persona/dice.js';
import { chooseFriends, describeBond } from '#/bots/persona/friendships.js';
import { Archetype, Persona } from '#/bots/persona/Persona.js';
import { scoutAhead, Scene } from '#/bots/persona/whereabouts.js';
import Circle from '#/bots/social/Circle.js';
import Memory, { MemoryData } from '#/bots/social/Memory.js';
import Lexicon from '#/bots/lore/lexicon.js';
import Switchboard from '#/bots/social/Switchboard.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerLoading } from '#/engine/entity/PlayerLoading.js';
import World from '#/engine/World.js';
import Packet from '#/io/Packet.js';
import Environment from '#/util/Environment.js';
import { toDisplayName, toSafeName } from '#/util/JString.js';
import { printException, printInfo } from '#/util/Logger.js';

interface Account {
    persona: Persona;
    /** Epoch milliseconds before which this player has better things to do than play. 0 for somebody who is online, or was when the world stopped. */
    awayUntil: number;
    /** Where they were when they left, and will be when they come back. */
    at?: Place;
}

/** The part that all thoughts have in common, and nothing else. */
const DAYDREAM: Prompt = { system: SYSTEM, character: 'You are about to log in.', situation: 'Nothing is going on yet.', tools: toolbox() };

/** Runs the population: who exists, who is online, and where they are kept in between. */
export default class BotManager {
    /** Online time per session, in ticks: twenty minutes to three hours. */
    private static readonly SESSION: [number, number] = [2000, 18000];
    /** Time between two sessions, in minutes. */
    private static readonly BREAK: [number, number] = [15, 150];
    private static readonly SAVE_INTERVAL: number = 500;
    /** Ticks between looking after what happened with humans, which people care about most. */
    private static readonly KEEP_INTERVAL: number = 25;
    /** How many players make sure to be there for a human who knows them, and for how many humans at the start of the world. */
    private static readonly FRIENDS: number = 5;
    /** Ticks after the world comes up in which everybody gets back in. */
    private static readonly RUSH: number = 500;
    /** Milliseconds per tick that may be spent on letting people in. */
    private static readonly PATIENCE: number = 25;
    /** Accounts per player online. Enough to not see the same faces all the time, not too many to recognise some. */
    private static readonly REGULARS: number = 1.7;
    private static readonly MAX_REGULARS: number = 3;

    /** Milliseconds without thoughts after which a provider may have forgotten what all of them have in common. */
    private static readonly DOZES_OFF: number = 240_000;

    readonly switchboard: Switchboard;
    /** Who knows the humans that play here. */
    private readonly circle: Circle;

    private readonly accounts: Map<string, Account> = new Map();
    private readonly online: Map<string, Bot> = new Map();
    /** People who are about to log in for the first time, and what they are in the middle of. */
    private readonly openings: Map<Bot, Scene> = new Map();
    /** Usernames of those who come online before anybody else, because a human who knows them is here or was here last, or because they were in the middle of something when the world stopped. */
    private readonly expected: Set<string> = new Set();
    /** Humans who are online, by username. */
    private readonly visitors: Set<string> = new Set();
    /** Those who have something to remember that should not get lost in a power cut. */
    private readonly unsaved: Set<Bot> = new Set();
    private readonly dir: string;
    private rosterDirty: boolean = false;
    /** Whether there are people who are not in the roster on disk yet. */
    private hasNewcomers: boolean = false;
    /** Those of whom nothing at all has been saved yet. Somebody may be talking with them already. */
    private readonly newcomers: Set<string> = new Set();

    /** Where they get their thoughts from. */
    tank: ThinkTank = new ThinkTank(null);

    /** How many bots should be online. Can be changed while the world is running. Negative means: leave it to others. */
    target: number;

    constructor(options: { dir?: string; count?: number } = {}) {
        this.dir = path.resolve(options.dir ?? Environment.bots.dataDir);
        this.target = options.count ?? Environment.bots.count;
        fs.mkdirSync(path.join(this.dir, 'accounts'), { recursive: true });
        this.switchboard = new Switchboard(path.join(this.dir, 'friends.json'), name => this.owns(name));
        this.circle = new Circle(path.join(this.dir, 'circle.json'));
        this.loadRoster();
    }

    /** Lets the bots into the world. The world must have been started. */
    open(): void {
        Lore.init();
        Lexicon.init();
        WorldNav.init();
        Shops.init();
        void this.connect();
        World.bots = this;
        const friends = this.circle.recent(BotManager.FRIENDS).flatMap(human => this.friendsOf(human));
        if (this.target > 0) {
            // everybody who was here when the world stopped, however that came about, and those who know a human first of all
            const wereHere = [...friends, ...this.accounts.keys()].filter(username => this.accounts.get(username)!.awayUntil === 0);
            [...new Set([...wereHere, ...friends])].slice(0, this.target).forEach(username => this.expected.add(username));
            // there is no place for the others anymore, so they left
            for (const [username, account] of this.accounts) {
                if (account.awayUntil === 0 && !this.expected.has(username)) {
                    account.awayUntil = Date.now();
                    this.rosterDirty = true;
                }
            }
            scoutAhead();
            printInfo(`[Bots] ${this.target} players are on their way`);
        } else if (this.target < 0) {
            friends.forEach(username => this.expected.add(username));
        }
    }

    /** Gives everybody a mind. They start playing without one, so there is no need to wait. */
    private async connect(): Promise<void> {
        try {
            this.tank = new ThinkTank(await createModel(), { ...Environment.bots.llm, concurrency: seatsFor(Environment.bots.llm) }, path.join(this.dir, 'tokens.json'));
            printInfo(this.tank.model ? `[Bots] Thinking with ${this.tank.model.label}` : '[Bots] No language model has been set up: players will play, but not talk or make up their own mind');
            await this.tank.wakeUp(DAYDREAM);
        } catch (err) {
            printException('[Bots] Could not set up the language model', err);
        }
    }

    owns(username: string): boolean {
        return this.accounts.has(username);
    }

    /** The usernames of everybody who ever played here, whether they are online or not. */
    get regulars(): string[] {
        return [...this.accounts.keys()];
    }

    get bots(): Bot[] {
        return [...this.online.values()];
    }

    find(name: string): Bot | undefined {
        return this.online.get(toSafeName(name));
    }

    // ---- population

    /** Called every tick, right before new players enter the world. */
    tick(): void {
        try {
            this.manage();
        } catch (err) {
            // whatever goes wrong here, the world has to go on for everybody else
            Bot.mishaps++;
            printException('[Bots] Something went wrong while looking after everybody', err);
        }
    }

    private manage(): void {
        const now = World.currentTick;

        if (now % 10 === 0 && this.tank.idle > BotManager.DOZES_OFF && anyHumanOnline()) {
            this.tank.ask({ who: '', urgency: 0, expires: Infinity, prompt: () => DAYDREAM, done: () => {} });
        }
        this.tank.tick();

        if (now % BotManager.SAVE_INTERVAL === BotManager.SAVE_INTERVAL >> 1) {
            this.switchboard.save();
        }
        if (now % BotManager.KEEP_INTERVAL === 0) {
            this.saveRoster();
            this.lookOut();
            this.keep();
        }
        for (const [username, bot] of this.online) {
            if (bot.player.slot === -1 && !World.newPlayers.has(bot.player)) {
                // turned away at the door, for example because the previous session is still being saved
                this.online.delete(username);
                Crowd.leave(username);
            } else if (bot.loggedInAt !== -1 && (this.newcomers.delete(username) || (now + bot.player.slot) % BotManager.SAVE_INTERVAL === 0)) {
                this.save(bot.player);
            }
        }
        this.raiseCurtains();

        if (World.shutdownSoon || this.target < 0) {
            return;
        }

        const missing = this.target - this.online.size;
        // for somebody who is here, a few more than there should be is fine
        const spare = this.visitors.size > 0 ? BotManager.FRIENDS : 0;
        if (this.expected.size > 0 && this.target > 0 && missing > -spare && chance(0.1) && this.reunite()) {
            return;
        }
        if (missing > Math.max(5, this.target * 0.1)) {
            this.fill(Math.min(missing, Math.ceil(this.target / 60)));
        } else if (missing > 0) {
            // people come one at a time, and a little faster when many have left
            if (chance(0.1 + missing * 0.1)) {
                void (this.reunite() ?? this.invite());
            }
        } else if (missing < 0 && now % 5 === 0) {
            this.thinOut(-missing);
        }
    }

    /** Lets a crowd in, as fast as it can be done without anybody noticing a hiccup. */
    private fill(amount: number): void {
        const deadline = performance.now() + BotManager.PATIENCE;
        for (let i = 0; i < amount && performance.now() < deadline; i++) {
            const bot = this.reunite() ?? this.invite();
            if (bot && !bot.party.hasHuman) {
                // it is not everybody's first minute
                bot.bedtime -= Math.floor(Math.random() * (bot.bedtime - World.currentTick - 500));
            }
        }
    }

    /** Sends some people to bed. Those that nobody is looking at first, then those that nobody knows, and those who play together with a human last. */
    private thinOut(surplus: number): void {
        const now = World.currentTick;
        const awake = this.bots.filter(bot => bot.bedtime > now && bot.loggedInAt !== -1);
        const leaving = this.online.size - awake.length;
        const missed = this.missed;
        const importance = (bot: Bot) => {
            const rank = missed.indexOf(bot.player.username);
            return bot.party.hasHuman ? 3 : rank !== -1 ? 2 - rank / missed.length : Number(Crowd.inSight(bot.player));
        };
        const tired = awake.map(bot => ({ bot, importance: importance(bot) })).sort((a, b) => a.importance - b.importance);
        // more people than we need may be leaving already
        const amount = Math.max(0, Math.min(surplus - leaving, Math.ceil(surplus / 20)));
        for (const { bot } of tired.slice(0, amount)) {
            bot.bedtime = now;
            bot.life.stop();
        }
    }

    /** New faces are in the middle of something when we first see them. */
    private raiseCurtains(): void {
        for (const [bot, { activity, order }] of this.openings) {
            if (bot.loggedInAt === -1 && World.newPlayers.has(bot.player)) {
                continue;
            }
            this.openings.delete(bot);
            const pastime = activities.find(({ name }) => name === activity);
            if (pastime && bot.loggedInAt !== -1) {
                bot.life.start(pastime, order);
            }
        }
    }

    /** Notices which humans come and go. */
    private lookOut(): void {
        const present = new Set([...World.playerLoop.all()].filter(isHuman).map(player => player.username));
        for (const username of present) {
            if (!this.visitors.has(username)) {
                this.visitors.add(username);
                this.expect(username);
            }
        }
        for (const username of this.visitors) {
            if (!present.has(username)) {
                this.visitors.delete(username);
            }
        }
    }

    /** Those who know a human make sure that they are around. */
    private expect(human: string): void {
        for (const username of this.friendsOf(human)) {
            if (!this.online.has(username)) {
                this.expected.add(username);
            }
        }
    }

    /** Usernames of those a human met last. */
    private friendsOf(human: string): string[] {
        // where there is only room for a few, the last ones are enough
        const places = this.target > 0 ? Math.min(BotManager.FRIENDS, this.target) : BotManager.FRIENDS;
        return this.circle.of(human, places).filter(username => this.accounts.has(username));
    }

    /** Usernames of those that somebody who is online now, or will be any minute, would look for. Whom they met last comes first. */
    private get missed(): string[] {
        const humans = this.visitors.size > 0 || World.currentTick > BotManager.RUSH ? [...this.visitors] : this.circle.recent(BotManager.FRIENDS);
        const circles = humans.map(human => this.circle.of(human, BotManager.FRIENDS));
        return Array.from({ length: BotManager.FRIENDS }, (_, i) => circles.flatMap(friends => friends.slice(i, i + 1))).flat();
    }

    /** Lets in one of those who are expected, unless somebody would see them appear. Right after a restart that is what everybody does. */
    private reunite(): Bot | null {
        const isBusyHour = World.currentTick < BotManager.RUSH;
        for (const username of this.expected) {
            const account = this.accounts.get(username);
            if (!account || this.online.has(username)) {
                this.expected.delete(username);
            } else if (!World.getPlayerByUsername(username) && (isBusyHour || !(account.at && Crowd.inSight(account.at)))) {
                this.expected.delete(username);
                return this.letIn(() => this.welcomeBack(username, account), account);
            }
        }
        return null;
    }

    /** Something happened between one of our players and a human that both will want to remember. */
    treasure(bot: Bot, human: string): void {
        this.circle.add(human, bot.player.username);
        this.unsaved.add(bot);
    }

    /** Writes down what happened with humans, long before it is time to save everything. */
    private keep(): void {
        this.circle.save();
        for (const bot of this.unsaved) {
            if (this.online.get(bot.player.username) === bot && bot.loggedInAt !== -1) {
                bot.collectThoughts();
                this.writeMemory(bot.player.username, bot.memory);
            }
        }
        this.unsaved.clear();
    }

    /** Somebody who is not online comes online, unless everybody would see them appear. */
    private invite(): Bot | null {
        const now = Date.now();
        const offline = [...this.accounts.entries()].filter(([name, account]) => !this.online.has(name) && !World.getPlayerByUsername(name) && !(account.at && Crowd.inSight(account.at)));
        const rested = offline.filter(([, account]) => account.awayUntil <= now);

        // new faces keep coming, but only just enough to have somebody new now and then
        const crowded = this.accounts.size / this.target;
        const curious = rested.length === 0 ? crowded < BotManager.MAX_REGULARS : chance(crowded < BotManager.REGULARS ? 0.35 : crowded < BotManager.MAX_REGULARS ? 0.02 : 0);
        // whoever was near a human comes back sooner, so that the streets around them do not empty
        const back = curious ? null : (draw(rested, ([, account]) => (account.at ? Crowd.pull(account.at) : 1)) ?? offline.sort((a, b) => a[1].awayUntil - b[1].awayUntil)[0]);
        return this.letIn(() => (curious ? this.welcome() : back ? this.welcomeBack(...back) : null), back?.[1]);
    }

    /** Somebody who can not get out of bed is no reason for the world to stand still. */
    private letIn(enter: () => Bot | null, account?: Account): Bot | null {
        try {
            return enter();
        } catch (err) {
            Bot.mishaps++;
            printException(`[Bots] ${account?.persona.name ?? 'Somebody new'} could not log in`, err);
            if (account) {
                account.awayUntil = Date.now() + 24 * 3600_000;
            }
            return null;
        }
    }

    private welcomeBack(username: string, { persona }: Account): Bot | null {
        if (this.hasHumanSave(username)) {
            // somebody real goes by that name now
            this.accounts.delete(username);
            this.rosterDirty = true;
            return null;
        }
        return this.login(persona);
    }

    /** Somebody plays here for the first time. */
    private welcome(): Bot {
        const persona = this.create();
        const others = [...this.accounts.values()].map(account => account.persona);
        const bot = this.login(persona);
        for (const friend of chooseFriends(persona, others)) {
            const bond = describeBond(persona, friend);
            const username = toSafeName(friend.name);
            this.switchboard.introduce(bot.player.username, username);
            befriend(bot.memory, friend.name, bond);

            const other = this.online.get(username);
            const memory = other?.memory ?? this.readMemory(username);
            befriend(memory, persona.name, bond);
            if (!other) {
                this.writeMemory(username, memory);
            }
        }
        return bot;
    }

    /** A human turns out to have had this name all along, on a server that keeps its accounts elsewhere. */
    makeWayFor(username: string): void {
        this.accounts.delete(username);
        this.rosterDirty = true;
        const bot = this.online.get(username);
        if (bot) {
            bot.bedtime = World.currentTick;
            bot.player.requestLogout = true;
        }
    }

    private isFree(username: string): boolean {
        return !this.accounts.has(username) && !World.getPlayerByUsername(username) && !this.hasHumanSave(username);
    }

    private hasHumanSave(username: string): boolean {
        return fs.existsSync(`data/players/${Environment.node.profile}/${username}.sav`);
    }

    /**
     * Logs somebody in at the end of this tick. New accounts are created on the spot, with the past that belongs to
     * somebody like this, or as a blank slate when there is a `customize` to take care of it.
     */
    login(persona: Persona, customize?: (player: Player) => void): Bot {
        const username = toSafeName(persona.name);
        // what is left of somebody who is no longer in the roster belongs to another person
        const known = this.accounts.has(username);
        const save = known ? this.readSave(username) : new Uint8Array();
        // a power cut can leave a file with nothing in it, which would load as somebody who never left Tutorial Island
        const existing = save.length > 1;

        const player = PlayerLoading.load(username, new Packet(save), new BotClientSocket(), BotPlayer) as BotPlayer;
        if (!existing) {
            prepare(player, persona);
        }
        customize?.(player);

        const memory = known ? this.readMemory(username) : new Memory();
        if (memory.context && this.accounts.get(username)?.awayUntil !== 0) {
            // whatever they were in the middle of was a while ago
            memory.context = { ...memory.context, life: null, team: null };
        }
        const bot = new Bot(player, persona, memory);
        const scene = existing || customize ? null : liveThrough(bot);
        // the dedicated ones stay longer
        const [shortest, longest] = BotManager.SESSION;
        bot.bedtime = World.currentTick + Math.round(shortest + (longest - shortest) * bell(0, 0.6 + 0.4 * KINDS[persona.archetype].dedication));
        if (scene) {
            this.openings.set(bot, scene);
        }

        this.rosterDirty = true;
        this.hasNewcomers ||= !known;
        if (!existing) {
            this.newcomers.add(username);
        }
        this.accounts.set(username, { ...this.accounts.get(username), persona, awayUntil: 0 });
        this.online.set(username, bot);
        World.newPlayers.add(player);
        return bot;
    }

    /** Thinks up somebody who does not exist yet. Without wishes, it is whoever the world is short of. */
    create(archetype?: Archetype, name?: string): Persona {
        return createPersona(
            username => this.isFree(username),
            archetype,
            name,
            [...this.accounts.values()].map(account => account.persona)
        );
    }

    // ---- persistence

    private file(username: string, extension: string): string {
        return path.join(this.dir, 'accounts', `${username}.${extension}`);
    }

    private readSave(username: string): Uint8Array {
        const file = this.file(username, 'sav');
        return fs.existsSync(file) ? new Uint8Array(fs.readFileSync(file)) : new Uint8Array();
    }

    private readMemory(username: string): Memory {
        return read(this.file(username, 'json'), (data: MemoryData) => new Memory(data)) ?? new Memory();
    }

    private writeMemory(username: string, memory: Memory): void {
        write(this.file(username, 'json'), JSON.stringify(memory));
    }

    /** Keeps the progress of a bot. Returns false if this is not one of ours. */
    save(player: Player): boolean {
        if (!(player instanceof BotPlayer)) {
            return false;
        }

        if (this.hasNewcomers) {
            // after a crash nobody would know whose files these are
            this.saveRoster();
        }
        try {
            write(this.file(player.username, 'sav'), player.save());
            player.bot.memory.balance();
            player.bot.collectThoughts();
            this.writeMemory(player.username, player.bot.memory);
        } catch (err) {
            printException(`[Bots] Could not save ${player.username}`, err);
        }

        if (player.slot === -1 || !player.isActive) {
            // logging out
            this.online.delete(player.username);
            Crowd.leave(player.username);
            const account = this.accounts.get(player.username);
            if (account) {
                // when the world goes down, everybody is waiting to get back in
                account.awayUntil = World.shutdownSoon ? 0 : Date.now() + this.timeAway(account.persona);
                account.at = { x: player.x, z: player.z, level: player.level };
                this.rosterDirty = true;
            }
            if (World.shutdownSoon) {
                this.saveRoster();
                this.switchboard.save();
                this.circle.save();
            }
        }
        return true;
    }

    /** How long somebody stays away, in milliseconds. */
    private timeAway(persona: Persona): number {
        const [shortest, longest] = BotManager.BREAK;
        return (shortest + (longest - shortest) * bell(0, 1.3 - 0.7 * KINDS[persona.archetype].dedication)) * 60_000;
    }

    private loadRoster(): void {
        const roster = read(path.join(this.dir, 'roster.json'), (accounts: Account[]) => accounts.map(account => [toSafeName(account.persona.name), account] as const));
        for (const [username, account] of roster ?? []) {
            if (this.hasHumanSave(username)) {
                // somebody real took that name while we were away, and can not log in for as long as it is ours
                this.rosterDirty = true;
            } else {
                this.accounts.set(username, account);
            }
        }
    }

    private saveRoster(): void {
        if (this.rosterDirty && write(path.join(this.dir, 'roster.json'), JSON.stringify([...this.accounts.values()], null, 1))) {
            this.rosterDirty = false;
            this.hasNewcomers = false;
        }
    }
}

function befriend(memory: Memory, name: string, bond: string): void {
    const friend = memory.meet(toDisplayName(name));
    friend.friend = true;
    friend.affinity = Math.max(friend.affinity, 0.3 + Math.random() * 0.5);
    friend.talks = Math.max(friend.talks, 5 + Math.floor(Math.random() * 100));
    memory.note(friend.name, bond);
}
