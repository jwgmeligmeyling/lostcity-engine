import type Bot from '#/bots/Bot.js';
import { Place } from '#/bots/body/Eyes.js';
import { npcDebugName, objDebugName } from '#/bots/ids.js';
import { solveBoxes } from '#/bots/life/events/box.js';
import Death from '#/bots/life/events/Death.js';
import Finds from '#/bots/life/events/Finds.js';
import { isInMaze, solveMaze } from '#/bots/life/events/maze.js';
import { copyMime, isOnStage } from '#/bots/life/events/mime.js';
import Stuck from '#/bots/life/events/Stuck.js';
import { BROKEN, HANDLE, mend, repair } from '#/bots/life/events/tools.js';
import Trouble from '#/bots/life/events/Trouble.js';
import { greet, isForUs, pickFruit, rubLamp, VISITORS } from '#/bots/life/events/visitors.js';
import Faculty from '#/bots/nervous/Faculty.js';
import { Flow } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { Stimulus } from '#/bots/nervous/Stimulus.js';
import Npc from '#/engine/entity/Npc.js';
import type Player from '#/engine/entity/Player.js';
import World from '#/engine/World.js';

const PLANT = 'macro_triffidseed';
/** Plants do not run away, everybody else does something nasty when they have to wait. */
const GARDENING = Priority.EVENT - 5;

interface Visitor {
    npc: Npc;
    at: number;
    patience: number;
}

/**
 * Deals with everything the game throws at a player: attacks, random events, death and unexpected windfalls. None of
 * this needs any thought. The cortex is told about it afterwards, so that there is something to talk about.
 */
export default class Events implements Faculty {
    private readonly trouble: Trouble;
    private readonly death: Death;
    private readonly finds: Finds;
    private readonly stuck: Stuck;

    /** Those who want something from us, and when we get round to them. */
    private visitors: Visitor[] = [];
    /** Visitors we have already dealt with, or who came for somebody else. */
    private strangers: WeakSet<Npc> = new WeakSet();
    /** How long we have been carrying something that needs attention, by name. */
    private readonly chores: Map<string, number> = new Map();

    constructor(private readonly bot: Bot) {
        this.trouble = new Trouble(bot);
        this.death = new Death(bot, this.trouble);
        this.finds = new Finds(bot);
        this.stuck = new Stuck(bot);
    }

    /** Whether we learned the hard way to stay away from a place. */
    shuns(place: Place): boolean {
        return this.trouble.shuns(place);
    }

    /** The player who hit us in the last few seconds. */
    get assailant(): Player | null {
        return this.trouble.assailant;
    }

    perceive(stimulus: Stimulus): boolean {
        switch (stimulus.kind) {
            case 'hurt':
                this.trouble.perceive();
                return false;
            case 'death':
                this.death.perceive();
                return false;
            case 'loot':
                return this.finds.perceive(stimulus);
            case 'npc':
                this.finds.marvel(stimulus.npc);
                this.expect(stimulus.npc);
                return false;
            case 'attention':
                if (stimulus.from instanceof Npc) {
                    this.expect(stimulus.from);
                }
                return false;
            default:
                return false;
        }
    }

    tick(): void {
        const { bot } = this;
        this.stuck.tick();
        this.finds.tick();
        this.receive();
        if (isOnStage(bot.player)) {
            this.interrupt('mime', () => copyMime(bot));
        } else if (isInMaze(bot.player)) {
            this.interrupt('maze', () => solveMaze(bot));
        }
        if ((World.currentTick + bot.player.slot) % 4 === 0) {
            this.lookAround();
            this.checkPockets();
        }
    }

    reset(): void {
        this.death.reset();
        this.trouble.reset();
        this.finds.reset();
        this.stuck.reset();
        this.visitors = [];
        this.strangers = new WeakSet();
        this.chores.clear();
    }

    // ---- visitors

    /** Somebody shows up. It takes a while to notice when we are busy, which is why they repeat themselves. */
    private expect(npc: Npc): void {
        const { bot } = this;
        const name = npcDebugName(npc.type);
        // a plant comes up next to us, but we may be two steps further when we see it
        if (this.strangers.has(npc) || this.visitors.some(visitor => visitor.npc === npc) || !(name === PLANT ? bot.eyes.distanceTo(npc) <= 3 : name in VISITORS && isForUs(bot, npc))) {
            return;
        }
        // a plant needs half a minute to grow, everybody else is waiting for an answer and dwarves throw stones after another
        const patience = name === 'macro_dwarf' ? 8 : 20;
        const delay = name === PLANT ? bot.between(46, 62) : 2 + Math.floor(bot.random() * (3 + patience * bot.attention.absorption));
        this.visitors.push({ npc, at: World.currentTick + delay, patience });
        bot.attention.awaken(0.5);
    }

    private receive(): void {
        const { bot } = this;
        const now = World.currentTick;
        if (this.visitors.length === 0) {
            return;
        }
        // we may have wandered off, and think of them again when they come back into view
        this.visitors = this.visitors.filter(({ npc, at }) => now < at || (npc.isActive && now < at + 100));
        const isPlant = ({ npc }: Visitor) => npcDebugName(npc.type) === PLANT;
        const due = this.visitors.filter(({ npc, at }) => now >= at && bot.eyes.sees(npc));
        const visitor = due.find(visitor => !isPlant(visitor)) ?? due[0];
        if (!visitor) {
            return;
        }
        // first finish what we are doing at the bank, or with the person we are trading with
        const busy = bot.player.modalMain !== -1 || bot.mind.focus?.priority === Priority.TRADE;
        const [name, priority] = isPlant(visitor) ? ['plant', GARDENING] : ['visitor', Priority.EVENT];
        if ((busy && now < visitor.at + visitor.patience) || bot.mind.rank >= priority) {
            return;
        }
        const { npc } = visitor;
        const { strangers } = this;
        this.visitors.splice(this.visitors.indexOf(visitor), 1);
        strangers.add(npc);
        const welcome = function* () {
            const dealtWith = yield* name === 'plant' ? pickFruit(bot, npc) : greet(bot, npc);
            if (!dealtWith) {
                strangers.delete(npc);
            }
        };
        this.interrupt(name, welcome, priority);
    }

    private interrupt(name: string, flow: () => Flow<unknown>, priority: number = Priority.EVENT): void {
        if (this.bot.mind.interrupt({ name, priority, ttl: 50, flow })) {
            this.bot.trace('event', name);
        }
    }

    // ---- things we find out by looking

    private lookAround(): void {
        const { eyes } = this.bot;
        eyes.npcs(npc => eyes.distanceTo(npc) <= 3 && (npcDebugName(npc.type) === PLANT || npcDebugName(npc.type) in VISITORS)).forEach(npc => this.expect(npc));
    }

    /** Random events leave things in our pockets that somebody has to do something about. */
    private checkPockets(): void {
        const { bot, chores } = this;
        const found: Set<string> = new Set();
        for (const inventory of [bot.pack.inventory, bot.pack.worn]) {
            for (const item of inventory.items) {
                const name = item ? objDebugName(item.id) : '';
                if (name === 'macro_cube' || name === 'macro_genilamp' || BROKEN.test(name) || HANDLE.test(name)) {
                    found.add(name);
                }
            }
        }
        for (const name of chores.keys()) {
            if (!found.has(name)) {
                chores.delete(name);
            }
        }
        for (const name of found) {
            const since = chores.get(name) ?? World.currentTick;
            chores.set(name, since);
            this.doChore(name, World.currentTick - since);
        }
    }

    private doChore(name: string, waited: number): void {
        const { bot } = this;
        if (name === 'macro_cube') {
            this.interrupt('box', () => solveBoxes(bot));
        } else if (BROKEN.test(name)) {
            this.interrupt('repair', () => repair(bot, name), Priority.CURIOSITY);
        } else if (name === 'macro_genilamp' && waited > 30) {
            this.interrupt('lamp', () => rubLamp(bot), Priority.CURIOSITY);
        } else if (HANDLE.test(name) && waited > 20) {
            // whoever lost it had time enough to look for the rest
            this.interrupt('mend', () => mend(bot, name));
        }
    }
}
