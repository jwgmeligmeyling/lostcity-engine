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
const { invId, objId } = await import('#/bots/ids.js');
const { default: ObjType } = await import('#/cache/config/ObjType.js');
const { default: PathingEntity } = await import('#/engine/entity/PathingEntity.js');
const { PlayerStatMap } = await import('#/engine/entity/PlayerStat.js');
const { activities } = await import('#/bots/life/activities/index.js');
const { default: Lexicon } = await import('#/bots/lore/lexicon.js');
const { default: ThinkTank } = await import('#/bots/llm/ThinkTank.js');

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
    /** Levels by skill name. */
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

/** A situation to play out, see `check.ts`. Throws when things do not go as they should. */
export interface Scenario {
    name: string;
    run: (lab: Lab) => Promise<void>;
}

/** Boots a private world without network, as fast as the machine allows. Accounts are kept in a temporary folder. */
export class Lab {
    readonly manager: BotManagerType;

    private constructor(readonly dir: string) {
        this.manager = new BotManager({ dir, count: -1 });
    }

    static async open(options: { tickRate?: number } = {}): Promise<Lab> {
        const lab = new Lab(fs.mkdtempSync(path.join(os.tmpdir(), 'bots-lab-')));
        World.tickRate = options.tickRate ?? 0;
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
     */
    tune(think: ((prompt: Prompt) => ToolCall[]) | null): void {
        this.manager.tank = new ThinkTank(think && { label: 'a script', think: async prompt => ({ calls: think(prompt), usage: { input: 0, cached: 0, output: 0 } }) }, { callsPerMinute: 1e6, concurrency: 100, dailyTokens: 0 });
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
        bot.bedtime = Infinity;
        if (!setup.events) {
            Object.defineProperty(bot.player, 'afkEventReady', { get: () => false, set: () => {} });
        }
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
        if (setup.script || setup.puppet) {
            const script = setup.script;
            bot.life.live = function* () {
                if (script) {
                    yield* script(bot) as Flow<void>;
                }
                while (true) {
                    yield { ticks: 1000 };
                }
            };
        }
        if (setup.puppet) {
            bot.numb = true;
        }
        if (!(await this.until(() => bot.player.slot !== -1, 10))) {
            throw new Error(`${persona.name} could not log in`);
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

    /** Sends everybody away. */
    async clear(): Promise<void> {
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
