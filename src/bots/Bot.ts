import type BotPlayer from '#/bots/BotPlayer.js';
import Eyes from '#/bots/body/Eyes.js';
import Hands from '#/bots/body/Hands.js';
import Legs from '#/bots/body/Legs.js';
import Mouth from '#/bots/body/Mouth.js';
import Pack from '#/bots/body/Pack.js';
import { ago, clock } from '#/bots/clock.js';
import Cortex, { LooseEnd } from '#/bots/cortex/Cortex.js';
import { Entry } from '#/bots/cortex/Journal.js';
import Events from '#/bots/life/Events.js';
import Life, { LifeContext } from '#/bots/life/Life.js';
import Lore from '#/bots/Lore.js';
import Attention from '#/bots/nervous/Attention.js';
import Faculty from '#/bots/nervous/Faculty.js';
import Mind from '#/bots/nervous/Mind.js';
import Reflexes from '#/bots/nervous/Reflexes.js';
import Senses from '#/bots/nervous/Senses.js';
import Party, { TeamContext } from '#/bots/party/Party.js';
import { Persona } from '#/bots/persona/Persona.js';
import Memory from '#/bots/social/Memory.js';
import World from '#/engine/World.js';
import { printDebug, printException } from '#/util/Logger.js';

/** What somebody was in the middle of. Saved with their account, so that they go on with it after the server was down. */
export interface Context {
    at: number;
    journal: readonly Entry[];
    life: LifeContext | null;
    team: TeamContext | null;
    /** Conversations that we still have to think about. */
    talks: readonly LooseEnd[];
}

/** Observes what bots do, used by the lab and the self test. */
export type Tracer = (bot: Bot, topic: string, detail: string) => void;

/**
 * Somebody playing the game.
 *
 * ```
 *   world ──▶ senses ──▶ reflexes ─────────────────────▶ hands ──▶ world
 *                │      (eat, continue, run)               ▲
 *                ▼                                         │
 *            attention ──▶ faculties ──▶ mind ─────────────┘
 *           (do I notice?)     │  ▲     (interrupt stack)
 *                              ▼  │
 *                             cortex ──▶ mouth ──▶ world
 *                        (language model)
 * ```
 *
 * Every tick runs from left to right. Reflexes act on the spot, the mind makes sure that the single most important
 * thing has control over the body, and the cortex decides what is worth doing and saying. Its thoughts take seconds,
 * during which everything else simply carries on.
 */
export default class Bot {
    /** Upper bound on the number of glances and clicks in a single tick, to stop thoughts that go round in circles. */
    private static readonly MAX_EFFORT: number = 2000;

    static tracer: Tracer | null = null;
    /** Number of times that something went wrong in a way that should never happen. */
    static mishaps: number = 0;

    readonly eyes: Eyes = new Eyes(this);
    readonly hands: Hands = new Hands(this);
    readonly legs: Legs = new Legs(this);
    readonly mouth: Mouth = new Mouth(this);
    readonly pack: Pack = new Pack(this);

    readonly senses: Senses = new Senses(this);
    readonly reflexes: Reflexes = new Reflexes(this);
    readonly attention: Attention = new Attention(this);
    readonly mind: Mind;

    readonly party: Party = new Party(this);
    readonly events: Events = new Events(this);
    readonly cortex: Cortex = new Cortex(this);
    readonly life: Life = new Life(this);

    readonly lore: typeof Lore = Lore;

    /** Set while a flow is reading a dialogue, so that the reflexes do not click it away. */
    inDialogue: boolean = false;
    /** Tick at which the bot plans to call it a day. */
    bedtime: number = Infinity;
    loggedInAt: number = -1;
    /** Puppets only do what they are told: nothing gets through to their faculties. Used by the lab to play a human. */
    numb: boolean = false;

    private readonly faculties: Faculty[] = [this.events, this.party, this.cortex, this.life];
    private effort: number = 0;

    constructor(
        readonly player: BotPlayer,
        readonly persona: Persona,
        readonly memory: Memory
    ) {
        this.mind = new Mind(this, () => this.life.live());
        player.bot = this;
    }

    get name(): string {
        return this.player.displayName;
    }

    /** Randomness lives here so that it can be replaced in tests. */
    random(): number {
        this.spend();
        return Math.random();
    }

    chance(probability: number): boolean {
        return this.random() < probability;
    }

    between(min: number, max: number): number {
        return min + Math.floor(this.random() * (max - min + 1));
    }

    pick<T>(options: readonly T[]): T {
        return options[Math.floor(this.random() * options.length)];
    }

    /** Accounts for looking and clicking. Throws when a flow forgets to wait and would freeze the world. */
    spend(amount: number = 1): void {
        this.effort += amount;
        if (this.effort > Bot.MAX_EFFORT) {
            throw new Error('Thought in circles without waiting for a tick');
        }
    }

    trace(topic: string, detail: string): void {
        Bot.tracer?.(this, topic, detail);
    }

    /** One tick of consciousness. */
    think(): void {
        try {
            this.effort = 0;

            // peripheral: react before knowing why
            const noticed = this.senses.drain();
            for (const stimulus of noticed) {
                this.reflexes.perceive(stimulus);
                this.attention.offer(stimulus);
            }

            // central: what got through, and what does it mean
            this.attention.settle();
            const conscious = this.numb ? [] : this.faculties;
            for (const stimulus of this.attention.due()) {
                for (const faculty of conscious) {
                    if (faculty.perceive?.(stimulus)) {
                        break;
                    }
                }
            }
            for (const faculty of conscious) {
                faculty.tick?.();
            }

            this.mouth.tick();

            if (this.reflexes.tick()) {
                // the body moved by itself, whoever was in control has to look again
                this.mind.disturb();
            } else if (!this.mouth.isTyping || this.mind.rank >= this.typingPriority) {
                this.mind.step();
            }
        } catch (err) {
            printException(`[Bots] ${this.name} lost its train of thought`, err);
            Bot.mishaps++;
            this.mind.clear();
        } finally {
            // whoever has us look around after this, for example to describe the situation, starts with a clean slate
            this.effort = 0;
        }
    }

    /** Things more important than this can not wait until we have finished typing. */
    private get typingPriority(): number {
        return World.currentTick - this.senses.lastHurt < 10 ? 0 : 60;
    }

    onLogin(): void {
        this.loggedInAt = World.currentTick;
        this.life.begin();
        this.pickUpTheThread();
    }

    /** Goes on where we were when we left. */
    private pickUpTheThread(): void {
        const { context } = this.memory;
        this.memory.context = null;
        if (!context || this.numb) {
            return;
        }
        this.cortex.journal.restore(context.journal);
        this.cortex.tieUp(context.talks ?? []);
        this.cortex.journal.add(`you logged in again, you left ${ago(context.at)}`);
        const activity = context.life && this.life.resume(context.life);
        if (context.team) {
            this.party.resume(context.team, activity);
        }
    }

    /** Makes sure that {@link memory} has everything we need to go on where we are now. */
    collectThoughts(): void {
        if (this.loggedInAt !== -1) {
            this.memory.context = { at: clock.now(), journal: this.cortex.journal.toJSON(), life: this.life.snapshot(), team: this.party.snapshot(), talks: this.cortex.loose };
        }
    }

    onLogout(): void {
        if (this.loggedInAt === -1) {
            // the world asks more than once when it goes down
            return;
        }
        this.collectThoughts();
        if (!World.shutdownSoon && this.memory.context) {
            // going to bed is the end of it, unlike when the world goes down with us in it
            this.memory.context.life = null;
            this.memory.context.team = null;
        }
        this.mind.clear();
        for (const faculty of this.faculties) {
            faculty.reset?.();
        }
        this.senses.reset();
        this.reflexes.reset();
        this.attention.clear();
        this.mouth.hush();
        this.inDialogue = false;
        this.loggedInAt = -1;
    }

    toString(): string {
        const { x, z, level, combatLevel } = this.player;
        return `${this.name} (level ${combatLevel}, ${this.persona.archetype}) at ${x},${z},${level}: ${this.mind.focus?.name ?? 'nothing'} / ${this.life.doing}`;
    }

    debug(): void {
        printDebug(`[Bots] ${this}`);
    }
}
