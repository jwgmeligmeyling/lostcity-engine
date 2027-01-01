import fs from 'fs';
import os from 'os';
import path from 'path';

import Environment from '#/util/Environment.js';

Environment.node.debugProfile = false;
Environment.build.liveReload = false;
Environment.build.startup = false;
Environment.friend.enabled = false;
Environment.login.enabled = false;
Environment.logger.enabled = false;
Environment.easyStartup = false;

const { default: World } = await import('#/engine/World.js');
const { default: BotManager } = await import('#/bots/BotManager.js');
const { default: Bot } = await import('#/bots/Bot.js');
const { clock, TICK } = await import('#/bots/clock.js');
const { invId, objId, varpId } = await import('#/bots/ids.js');
const { default: ObjType } = await import('#/cache/config/ObjType.js');
const { default: PathingEntity } = await import('#/engine/entity/PathingEntity.js');
const { PlayerStatMap } = await import('#/engine/entity/PlayerStat.js');
const { activities } = await import('#/bots/life/activities/index.js');
const { default: Lexicon } = await import('#/bots/lore/lexicon.js');
const { default: ThinkTank } = await import('#/bots/llm/ThinkTank.js');
const { toSafeName } = await import('#/util/JString.js');

import type BotManagerType from '#/bots/BotManager.js';
import type BotType from '#/bots/Bot.js';
import type { Tracer } from '#/bots/Bot.js';
import type { Prompt, ToolCall } from '#/bots/llm/Model.js';
import type { Flow } from '#/bots/nervous/Flow.js';
import type { Archetype, Persona } from '#/bots/persona/Persona.js';
import type Player from '#/engine/entity/Player.js';

export interface Setup {
    name?: string;
    archetype?: Archetype;
    /** Overrides for the personality. */
    persona?: Partial<Persona>;
    /** x, z, level */
    at?: [number, number, number?];
    /** Levels by skill name. The others stay what they are, and everybody has a past. See {@link NEWCOMER}. */
    stats?: Record<string, number>;
    /** Replaces what the account starts with. Items are 'debug_name' or 'debug_name:count'. */
    inv?: string[];
    worn?: string[];
    bank?: string[];
    /** Name of the only activity this bot will do. */
    activity?: string;
    /** What exactly it should do of that. Places are names: 'Draynor willows'. */
    order?: { target?: string; place?: string; amount?: number };
    /** Replaces the life of the bot by a script. */
    script?: (bot: BotType) => Flow<unknown>;
    /** Acts as a human: no reflexes to chat, no party, no social life. */
    puppet?: boolean;
    /** Lets random events happen. */
    events?: boolean;
}

/** Somebody who has just left Tutorial Island: combat level 3. */
export const NEWCOMER = { attack: 1, strength: 1, defence: 1, hitpoints: 10, ranged: 1, prayer: 1, magic: 1 };

/** A situation to play out, see `check.ts`. Throws when things do not go as they should. */
export interface Scenario {
    name: string;
    run: (lab: Lab) => Promise<void>;
}

/** Writes the conversation down below the situation, with what the thought is about under "# Now". Easier to look something up in. */
export function inOneText(prompt: Prompt): Prompt {
    const { talk = [], partner } = prompt;
    const lines = talk.map(({ mine, text }) => {
        const [, how, heard] = text.match(/^\((whispers|to everybody around)\) ([^]*)$/) ?? [];
        if (mine) {
            return `you: ${text}`;
        }
        if (how) {
            return how === 'whispers' ? `${partner} whispered to you: "${heard}"` : `${partner} says to nobody in particular: "${heard}"`;
        }
        return text.startsWith('(') ? text.replace(/^\(|\)$/g, '') : `${partner} says to you: "${text}"`;
    });
    const now = talk.findLastIndex(({ mine }) => mine) + 1;
    return { ...prompt, situation: [prompt.situation, ...(now > 0 ? ['', '# What you just said to each other', ...lines.slice(0, now)] : []), '', '# Now', ...lines.slice(now)].join('\n') };
}

/** Boots a private world without network, as fast as the machine allows. Accounts are kept in a temporary folder. */
export class Lab {
    manager: BotManagerType;

    private constructor(readonly dir: string) {
        this.manager = new BotManager({ dir, count: -1 });
    }

    static async open(options: { tickRate?: number } = {}): Promise<Lab> {
        const lab = new Lab(fs.mkdtempSync(path.join(os.tmpdir(), 'bots-lab-')));
        World.tickRate = options.tickRate ?? 0;
        // minutes go by in seconds here, also for whoever remembers how long ago something was
        const opened = Date.now();
        clock.now = () => opened + World.currentTick * TICK;
        await World.start(false, true);
        lab.manager.open();
        return lab;
    }

    /** Prints what bots are up to. Topics: focus, activity, nav, say, whisper, heard, party, ... */
    trace(...topics: string[]): void {
        const tracer: Tracer = (bot, topic, detail) => {
            if (topics.length === 0 || topics.includes('all') || topics.includes(topic)) {
                this.log(bot, topic, detail);
            }
        };
        Bot.tracer = tracer;
    }

    /**
     * Replaces the language model by a function that gets to see the prompt and returns the tools to call, so that a
     * scenario can check what happens with a decision without depending on the mood of a real model. Null turns it off.
     * Answers after a number of ticks. It reads the conversation as a part of the situation. What it writes is a string,
     * and it only gets to choose from a list what comes of its words when it wants to.
     */
    tune(think: ((prompt: Prompt) => ToolCall[] | string) | null, ticks: number = 0, { followsUp = false }: { followsUp?: boolean } = {}): void {
        const model = think && {
            label: 'a script',
            think: async (prompt: Prompt) => {
                const isFollowUp = prompt.talk?.at(-1)?.text.startsWith('(What do you do now?') ?? false;
                const answer = isFollowUp && !followsUp ? '1' : think(inOneText(prompt));
                await this.run(ticks);
                return { ...(typeof answer === 'string' ? { text: answer, calls: [] } : { calls: answer }), usage: { input: 0, cached: 0, output: 0 } };
            }
        };
        this.manager.tank = new ThinkTank(model, { callsPerMinute: 1e6, concurrency: 100, dailyTokens: 0 });
    }

    log(bot: BotType, topic: string, detail: string): void {
        console.log(`${String(World.currentTick).padStart(6)} ${bot.name.padEnd(12)} ${topic.padEnd(9)} ${detail}`);
    }

    get tick(): number {
        return World.currentTick;
    }

    /** Creates an account and logs it in. Resolves once it stands in the world. */
    async spawn(setup: Setup = {}): Promise<BotType> {
        const persona = { ...this.manager.create(setup.archetype, setup.name), ...setup.persona };
        if (setup.puppet) {
            // nobody wants to wait for a slow typist
            persona.typingSpeed = 4;
        }
        const bot = this.manager.login(persona, player => customize(player, setup));
        if (setup.activity) {
            const activity = activities.find(candidate => candidate.name === setup.activity);
            if (!activity) {
                throw new Error(`No activity called '${setup.activity}'. There are: ${activities.map(candidate => candidate.name).join(', ')}`);
            }
            const place = setup.order?.place ? Lexicon.findPlace(setup.order.place) : undefined;
            if (place === null) {
                throw new Error(`No place called '${setup.order!.place}'`);
            }
            bot.life.forced = { activity, order: { ...setup.order, place: place?.value } };
        }
        // every scenario starts from scratch, whatever this one was doing in the last
        bot.memory.context = null;
        bot.player.setVar(varpId('option_nodef'), 0);
        return this.letIn(bot, setup);
    }

    /** Lets somebody in who was here before the {@link restart}, with whatever they remember. */
    async welcomeBack(name: string, setup: Pick<Setup, 'events' | 'puppet' | 'script'> = {}): Promise<BotType> {
        const account = this.manager['accounts'].get(toSafeName(name));
        if (!account) {
            throw new Error(`Nobody called ${name} ever played here`);
        }
        return this.letIn(this.manager.login(account.persona), setup);
    }

    private async letIn(bot: BotType, { events, puppet, script }: Setup): Promise<BotType> {
        bot.bedtime = Infinity;
        if (!events) {
            Object.defineProperty(bot.player, 'afkEventReady', { get: () => false, set: () => {} });
        }
        if (script || puppet) {
            bot.life.live = function* () {
                if (script) {
                    yield* script(bot) as Flow<void>;
                }
                while (true) {
                    yield { ticks: 1000 };
                }
            };
        }
        if (puppet) {
            bot.numb = true;
        }
        if (!(await this.until(() => bot.player.slot !== -1, 10))) {
            throw new Error(`${bot.persona.name} could not log in`);
        }
        return bot;
    }

    /** Lets the world run for a number of ticks. */
    async run(ticks: number): Promise<void> {
        await this.until(() => false, ticks);
    }

    /** Lets the world run until something is the case. Returns whether that happened in time. */
    async until(condition: () => unknown, ticks: number): Promise<boolean> {
        const deadline = World.currentTick + ticks;
        while (World.currentTick < deadline) {
            if (condition()) {
                return true;
            }
            const now = World.currentTick;
            while (World.currentTick === now) {
                // do not keep a processor busy while the world waits for its next tick: a local language model needs it
                await new Promise(resolve => (World.tickRate > 0 ? setTimeout(resolve, 5) : setImmediate(resolve)));
            }
        }
        return !!condition();
    }

    /** Lets the world run until something is the case, and complains when that does not happen in time. */
    async expect(what: string, condition: () => unknown, ticks: number): Promise<void> {
        if (!(await this.until(condition, ticks))) {
            const people = this.manager.bots.map(bot => report(bot)).join('\n     ');
            throw new Error(`expected ${what} within ${ticks} ticks\n     ${people}`);
        }
    }

    /**
     * Shuts down the server and starts it again: everybody leaves the way they do then, and all that is left of them is
     * what is on disk. The clock moves on by a number of minutes in the meantime. With a count, others log in by themselves.
     */
    async restart(minutes: number = 1, count: number = -1): Promise<void> {
        const { tank } = this.manager;
        this.manager.target = -1;
        const shutdown = World.shutdownTick;
        World.shutdownTick = World.currentTick;
        for (const bot of this.manager.bots) {
            bot.player.logout();
            World.removePlayer(bot.player);
        }
        World.shutdownTick = shutdown;
        await this.run(3);
        const { now } = clock;
        clock.now = () => now() + minutes * 60_000;
        this.manager = new BotManager({ dir: this.dir, count });
        this.manager.open();
        await this.run(3);
        this.manager.tank = tank;
    }

    /** Sends everybody away. */
    async clear(): Promise<void> {
        // or else others come in their place
        this.manager.target = -1;
        const gone = await this.until(() => {
            // refused while they are in the middle of something, so keep asking
            for (const { player } of this.manager.bots) {
                // the game does not let anybody leave in the middle of a fight, and some would go on with theirs forever
                if (World.currentTick < player.preventLogoutUntil && player.target instanceof PathingEntity) {
                    player.teleJump(3222, 3218, 0);
                }
                player.requestLogout = true;
                player.requestIdleLogout = true;
            }
            return this.manager.bots.length === 0;
        }, 100);
        if (!gone) {
            throw new Error(`could not log out ${this.manager.bots.map(bot => bot.name).join(', ')}`);
        }
        // their names are only free when the world has really let go of them
        await this.run(3);
    }

    close(code: number = 0): never {
        fs.rmSync(this.dir, { recursive: true, force: true });
        process.exit(code);
    }
}

function customize(player: Player, setup: Setup): void {
    for (const [name, level] of Object.entries(setup.stats ?? {})) {
        const stat = PlayerStatMap.get(name.toUpperCase());
        if (stat === undefined) {
            throw new Error(`Unknown skill '${name}'`);
        }
        player.setLevel(stat, level);
    }
    if (setup.at) {
        [player.x, player.z] = setup.at;
        player.level = setup.at[2] ?? 0;
    }
    const fill = (inv: string, items: string[] | undefined) => {
        if (!items) {
            return;
        }
        const container = player.getInventory(invId(inv))!;
        container.removeAll();
        for (const item of items) {
            const [name, count] = item.split(':');
            const id = objId(name);
            if (id === -1) {
                throw new Error(`Unknown item '${name}'`);
            }
            if (inv === 'worn') {
                container.set(ObjType.get(id).wearpos, { id, count: parseInt(count ?? '1') });
            } else {
                player.invAdd(invId(inv), id, parseInt(count ?? '1'));
            }
        }
    };
    fill('inv', setup.inv);
    fill('worn', setup.worn);
    fill('bank', setup.bank);
    player.combatLevel = player.getCombatLevel();
}

/** Runs something with a setting of the server turned off. */
export async function without(setting: 'pvp', run: () => Promise<void>): Promise<void> {
    Environment.bots[setting] = false;
    try {
        await run();
    } finally {
        Environment.bots[setting] = true;
    }
}

/** What somebody is carrying, wearing and has achieved. For reports. */
export function report(bot: BotType): string {
    const { player } = bot;
    const list = (inv: string) =>
        player
            .getInventory(invId(inv))!
            .items.filter(item => item !== null)
            .map(item => ObjType.get(item.id).debugname + (item.count > 1 ? `:${item.count}` : ''))
            .join(' ');
    const stats = [...PlayerStatMap.entries()].map(([name, stat]) => `${name.toLowerCase()} ${player.baseLevels[stat]} (${Math.floor(player.stats[stat] / 10)}xp)`).join(', ');
    return `${bot}\n  stats: ${stats}\n  inv:   ${list('inv')}\n  worn:  ${list('worn')}\n  bank:  ${list('bank')}`;
}

export { Bot, World, activities };
