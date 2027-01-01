import type Bot from '#/bots/Bot.js';
import BotPlayer from '#/bots/BotPlayer.js';
import { clock } from '#/bots/clock.js';
import { addresseesOf } from '#/bots/cortex/addressee.js';
import Dialogue, { Moment } from '#/bots/cortex/Dialogue.js';
import { resembles } from '#/bots/cortex/echo.js';
import { expectsAnswer, fallbackFor, refusalsFor, wordsFor } from '#/bots/cortex/fallback.js';
import Journal from '#/bots/cortex/Journal.js';
import { asList, chosenFrom, followUp, Option } from '#/bots/cortex/menu.js';
import { addressesAnother, anyHumanOnline, isHuman, mentions } from '#/bots/cortex/people.js';
import { OPTIONAL, describePersona, SYSTEM } from '#/bots/cortex/prompt.js';
import { describeSituation, itemName } from '#/bots/cortex/situation.js';
import { Input, Outcome } from '#/bots/cortex/Tool.js';
import { toolbox, tools } from '#/bots/cortex/tools/index.js';
import { linesIn } from '#/bots/cortex/tools/speech.js';
import { subjectFor } from '#/bots/cortex/topics.js';
import { Prompt, Thought, ToolCall, Turn } from '#/bots/llm/Model.js';
import Faculty from '#/bots/nervous/Faculty.js';
import { until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { Stimulus } from '#/bots/nervous/Stimulus.js';
import { answerChallenge } from '#/bots/skills/duels.js';
import { reconsider } from '#/bots/skills/deals.js';
import { handlesRequest } from '#/bots/skills/market.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStatNameMap } from '#/engine/entity/PlayerStat.js';
import { CoordGrid } from '#/engine/CoordGrid.js';
import World from '#/engine/World.js';
import Environment from '#/util/Environment.js';
import { toDisplayName, toSafeName } from '#/util/JString.js';

/** How badly somebody needs to think. */
export const Urgency = {
    /** A human said something to us. */
    HUMAN: 100,
    /** Something serious happened: we died, or are under attack by another player. */
    ALARM: 80,
    /** A human said something, but not to us. */
    OVERHEARD: 60,
    /** Time to decide what to do. */
    CHOICE: 40,
    /** Another bot said something and there are humans around to hear the answer. */
    BANTER: 30,
    /** Just thinking. */
    MUSING: 10
} as const;

interface Reason {
    /** What happened or what there is to decide. Empty when it is what somebody just said, because that is a part of the conversation. */
    text: string;
    /** Whether somebody is waiting for the outcome, or it is fine to do nothing with it. */
    answer: 'expected' | 'optional';
    urgency: number;
    /** Tick at which it happened. */
    since: number;
    /** Tick from which we want to think about it. A moment later, so that people can finish their sentence. */
    from: number;
    expires: number;
    /** How many thoughts in a row led to this one, because the bot had to look something up first. */
    step: number;
    /** Name of the player it is about, if any. What we said to each other before is part of the thought. */
    about: string | null;
    /** What they said, when it was to nobody in particular. */
    overheard: Overheard | null;
    /** The only tool to use, for thoughts that nobody should notice. Whatever the model writes is for that tool. */
    only: string | null;
    /** What to choose from, for questions that have a number for an answer. */
    options: readonly Option[] | null;
    /** What there is to know for another attempt, like what was wrong with the first one. */
    hint: string | null;
    /** Whether the model failed us the last time that we wanted to think about it. */
    isRetry: boolean;
    /** Whether there is a line in the conversation that they are still waiting for an answer to, besides what this is about. */
    isOwed: boolean;
    /** What became of something that we said we would do, when that is not what they expect. */
    aftermath: 'failed' | 'concern' | null;
    /** Whether the model knows about it, so that whatever it is about has been dealt with. */
    isWorded: boolean;
}

interface Overheard {
    readonly from: Player;
    readonly text: string;
    /** Whether we responded to it, which is the beginning of a conversation. */
    isTaken: boolean;
}

/** What we were thinking about when we came up with something to say. */
export interface Topic {
    /** Name of the player that it was about. */
    readonly name: string;
    /** Tick at which we started. What they said after that is still waiting for an answer. */
    readonly at: number;
    /** The last thing of the conversation that we took into account. */
    readonly after: Moment | null;
    /** See {@link Reason.overheard}. */
    readonly overheard: Overheard | null;
}

/** Whether somebody said something that this is the answer to. */
const isOwed = ({ text, answer, options, only, isOwed }: Reason): boolean => answer === 'expected' && !options && !only && (isOwed || !text);

/** Something else about the same person comes first, but they are still waiting for an answer. */
function inherit(heir: Reason, reason: Reason): void {
    if (heir !== reason && heir.about !== null && heir.about === reason.about && !heir.options && !heir.only && isOwed(reason)) {
        heir.answer = 'expected';
        heir.isOwed = true;
        heir.since = Math.min(heir.since, reason.since);
    }
}

/** Whether it is fine to say nothing at all about something that happened. */
const isRemark = ({ answer, overheard, only, options }: Reason): boolean => answer === 'optional' && !overheard && !only && !options;

/** Whether there is only room for one of these: everything makes way for people, but not one of them for another. */
const areRivals = (one: Reason, other: Reason): boolean => one.about === other.about || Math.min(one.urgency, other.urgency) < Urgency.HUMAN - 1;

/** A conversation with a human that we did not think about yet. */
export interface LooseEnd {
    name: string;
    /** How much they said. */
    lines: number;
}

/** Somebody of flesh and blood who told us things that we have not thought about yet. */
interface Impression extends LooseEnd {
    at: number;
    /** How many times we tried to think about it. */
    attempts: number;
}

/** Tools that have nothing to do with what somebody says while they use them. When it does not work, nobody has to know. */
const ASIDES = new Set(['look_up', 'remember', 'add_friend', 'emote']);
/** How many thoughts in a row we spend on the same thing. */
const LAST_STEP = 2;

/** After this many ticks of silence a conversation is over. */
const SILENCE = 150;
/** For so many ticks after a line, the next one is still part of the same exchange. */
const PAUSE = 60;
/** The same when it is our turn to say something. A model on somebody's own computer can take minutes for that. */
const TURN = 400;

/** What we write down after a thought for only one tool, by the name of that tool: the parameter that it is for. */
const NOTES: Record<string, string> = { remember: 'note', advertise: 'text' };

/** Lines that nobody asked for before somebody has to respond to them. After that we are talking to ourselves. */
const PATIENCE_OF_OTHERS = 2;
/** Ticks before we give it another try, and between any two of those lines. */
const HINT_TAKEN = 1000;
const BREATH = 80;
/** Ticks before we prepare for a conversation once more. What we know is old news by then. */
const REHEARSAL = 200;
/** Conversations that we keep the whole text of. */
const MAX_DIALOGUES = 8;

interface Conversation {
    name: string;
    /** Tick of the last line, of either of us. */
    at: number;
    /** Tick of the last line that they said. */
    heardAt: number;
    /** Lines they said so far. */
    lines: number;
    human: boolean;
    /** Whether they said something that we did not answer yet. */
    isWaiting: boolean;
    /** Whether they went on to talk to somebody else. */
    hasTurned: boolean;
}

function isGoingOn({ at, heardAt, isWaiting, hasTurned }: Conversation): boolean {
    const now = World.currentTick;
    return !hasTurned && (now - at < PAUSE || (isWaiting && now - heardAt < TURN));
}

/** Lines that were not said to anybody in particular, and how many bots are already thinking of a reply. */
const floor: Map<string, { at: number; takers: number }> = new Map();

/**
 * The thinking part of the brain: a language model that is told what the bot sees and decides what to say and do.
 *
 * It runs beside everything else. A thought takes seconds, in which the body carries on with what it was doing; when
 * the answer comes in, it is carried out through {@link tools}. Thinking is expensive, so it only happens for a reason:
 * somebody talks to us, something happened, or it is time for something else. Whether anybody is there to see it
 * decides how good that reason has to be.
 */
export default class Cortex implements Faculty {
    readonly journal: Journal = new Journal();

    /** What we want to think about, oldest first. No two of these are rivals, see {@link areRivals}. */
    private reasons: Reason[] = [];
    private answer: Thought | null = null;
    /** What we are thinking about at the moment, or waiting for our turn to think about. */
    private thinking: Reason | null = null;
    private wondering: boolean = false;
    /** What led to our last thought. */
    private last: Reason | null = null;
    /** Who our last thought was about, if anybody. */
    private topic: Topic | null = null;
    private nextMusing: number = 0;
    /** Whether we decided to go somewhere in the middle of a conversation, so there is no need to stand still for it. */
    private excused: boolean = false;
    /** People we are having a conversation with, by username. */
    private readonly conversations: Map<string, Conversation> = new Map();
    /** People who whispered to us, by username, when they last did and how often in a row. */
    private readonly whispers: Map<string, { at: number; lines: number }> = new Map();
    /** By username. See {@link reflect}. */
    private readonly impressions: Map<string, Impression> = new Map();
    /** What our last {@link reflect} was about. */
    private reflectingOn: Impression | null = null;
    /** Everything that was said lately, by username. */
    private readonly dialogues: Map<string, Dialogue> = new Map();
    /** What we said without anybody asking for it, since somebody last said something to us. */
    private monologue: { lines: number; at: number } = { lines: 0, at: -HINT_TAKEN };
    /** By username: when we last made up our mind about what comes of a conversation, in epoch milliseconds. See {@link keepPromise}. */
    private readonly decidedAt: Map<string, number> = new Map();
    /** Things that we brought up ourselves, and when. */
    private readonly broughtUp: Map<string, number> = new Map();
    /** When they said the last thing that we stood still for, and since when we do. */
    private pause: { heardAt: number; since: number } = { heardAt: -1, since: -1 };
    /** Who stood next to us when we last looked, and when we last prepared for a conversation. */
    private visitor: number = -1;
    private rehearsedAt: number = -REHEARSAL;
    /** Whether the model was there the last time that we looked. */
    private wasAwake: boolean = true;
    /** Tick at which we last filled a silence. */
    private lastFiller: number = -1000;

    constructor(private readonly bot: Bot) {}

    private get tank() {
        return World.bots?.tank ?? null;
    }

    /** Whether we can think about something. In a world without humans nobody would ever know what came of it. */
    get canThink(): boolean {
        return (this.tank?.isAvailable ?? false) && anyHumanOnline();
    }

    /** Whether we are still making up our mind about what to do next. */
    get isWondering(): boolean {
        return this.wondering;
    }

    get isThinking(): boolean {
        return this.thinking !== null;
    }

    /** Whether somebody is waiting for what comes out of our current thought. */
    get isExpected(): boolean {
        return this.last?.answer === 'expected';
    }

    /** Whether we thought about it over and over, and somebody is still waiting. Anything is better than silence then. */
    get isInsisting(): boolean {
        return this.isExpected && this.last!.step > 1;
    }

    /** Who our current thought is about, if anybody. */
    get subject(): Topic | null {
        return this.topic;
    }

    /** Whether there are humans who can see and hear us. */
    get hasAudience(): boolean {
        return this.bot.eyes.players(isHuman).length > 0;
    }

    /** Whether somebody seems to be talking to us. */
    isForMe(from: Player, text: string): boolean {
        return this.targetOf(from, text) === 'me';
    }

    /** Whether it is up to us to respond to something, also when it was said to everybody. */
    concernsMe(from: Player, text: string): boolean {
        return this.targetOf(from, text) !== null;
    }

    /** Whether something is said to us in particular, or to everybody while it is up to us to respond. */
    private targetOf(from: Player, text: string): 'me' | 'everybody' | null {
        const { bot } = this;
        if (mentions(text, bot.name)) {
            return 'me';
        }
        if (addressesAnother(from, text, bot.player)) {
            return null;
        }
        if (isHuman(from)) {
            const { bots, isOpen } = addresseesOf(from, text);
            return !bots.includes(bot) ? null : isOpen ? 'everybody' : 'me';
        }
        if (bot.party.isMember(from) || this.isTalkingWith(from) || from.target === bot.player) {
            return 'me';
        }
        // nobody else around to talk to
        const isAlone = !this.isLeftBy(from) && bot.eyes.distanceTo(from) <= 5 && !bot.eyes.players().some(other => other !== from && Math.max(Math.abs(other.x - from.x), Math.abs(other.z - from.z)) <= 7);
        return isAlone ? 'me' : null;
    }

    /** Whether somebody went on to talk to somebody else a moment ago. They may be calling out to them at a distance. */
    isLeftBy({ username }: Player): boolean {
        const talk = this.conversations.get(username);
        return !!talk?.hasTurned && World.currentTick - talk.at < SILENCE;
    }

    /** Tick at which one of us last said something to the other. */
    lastTalk({ username }: Player): number {
        return this.conversations.get(username)?.at ?? -1000;
    }

    /** Whether we are in the middle of a conversation with somebody. */
    isTalkingWith({ username }: Player): boolean {
        const talk = this.conversations.get(username);
        return talk !== undefined && isGoingOn(talk);
    }

    /** Whether somebody talked to us in the last couple of minutes, wherever they are. */
    hasHeardFrom({ username }: Player): boolean {
        const last = Math.max(this.conversations.get(username)?.at ?? -1000, this.whispers.get(username)?.at ?? -1000);
        return World.currentTick - last < TURN;
    }

    // ---- reasons to think

    /**
     * Wants to think about something. The most urgent reason wins, everything else is in the journal anyway. Only people
     * never have to make way for each other: everybody who asks something gets their turn.
     */
    ponder(text: string, urgency: number, { delay = 0, ...details }: Partial<Omit<Reason, 'text' | 'urgency' | 'from' | 'expires'>> & { delay?: number } = {}): void {
        // looking back on a conversation is for the next time that we meet, so they do not have to be here for that
        if (details.only ? !this.tank?.isAvailable : !this.canThink) {
            return;
        }
        const now = World.currentTick;
        if (urgency < Urgency.HUMAN - 1 && !this.hasAudience && !this.bot.party.hasHuman) {
            // however bad it is, somebody who does have an audience or could whisper to a friend goes first
            urgency = Urgency.MUSING;
        }
        const patience = urgency >= Urgency.HUMAN - 1 ? TURN : urgency >= Urgency.OVERHEARD ? 100 : 200;
        const reason: Reason = {
            answer: 'optional',
            step: 0,
            about: null,
            overheard: null,
            only: null,
            options: null,
            hint: null,
            isRetry: false,
            isOwed: false,
            aftermath: null,
            isWorded: false,
            since: now,
            ...details,
            text,
            urgency,
            from: now + delay,
            expires: now + patience
        };
        if (this.isReserved && this.isUncalledFor(reason)) {
            return;
        }
        if (this.isUnasked(reason) && this.isIgnored) {
            return;
        }
        const rivals = this.reasons.filter(other => areRivals(other, reason));
        const better = rivals.find(other => other.urgency > urgency);
        if (better) {
            inherit(better, reason);
            return;
        }
        rivals.forEach(other => inherit(reason, other));
        if (this.thinking && !this.thinking.isWorded) {
            inherit(reason, this.thinking);
        }
        this.reasons = [...this.reasons.filter(other => !rivals.includes(other)), reason];
    }

    /** Whether nobody is waiting to hear what we think of something. */
    private isUnasked(reason: Reason): boolean {
        return isRemark(reason) && reason.urgency < Urgency.HUMAN - 1;
    }

    /** Whether nobody did anything that we are responding to, like trading with us. People who we are teamed up with do want to know what is going on. */
    private isUncalledFor(reason: Reason): boolean {
        return isRemark(reason) && (this.isUnasked(reason) || reason.about === null) && !this.bot.party.hasHuman;
    }

    /** Whether we only speak when spoken to. */
    get isReserved(): boolean {
        return this.talkativeness === 0;
    }

    /** Whether people have had enough of us for a while: we just said something out of the blue, or did so a few times and nobody cared. */
    private get isIgnored(): boolean {
        const { lines, at } = this.monologue;
        const since = World.currentTick - at;
        return since < BREATH || (lines >= PATIENCE_OF_OTHERS && since < HINT_TAKEN);
    }

    /** Whether something else came up that makes it pointless to think about this now, like the rest of what somebody was saying. */
    private isOvertaken(reason: Reason): boolean {
        return this.reasons.some(other => areRivals(other, reason) && other.urgency >= reason.urgency);
    }

    /** Wants to know what to do next. See {@link isWondering}. */
    wonder(): void {
        // without anybody to see it, the bot does what it feels like most of the time
        if (!this.tank || !this.canThink || !(this.hasAudience || this.bot.chance(this.tank.pressure < 0.5 ? 0.5 : 0.1))) {
            return;
        }
        const { bot } = this;
        const options = bot.life
            .options()
            .slice(0, 8)
            .map(({ activity }): Option => {
                const targets = activity.targets?.(bot).slice(0, 4) ?? [];
                return { text: `${activity.name}${targets.length > 0 ? `: ${targets.join(', ')}` : ''}`, run: () => this.use('do', { activity: activity.name }) };
            });
        this.wondering = true;
        this.ponder('You have nothing to do at the moment. What do you do next, in line with who you are and what you are working towards?', Urgency.CHOICE, { answer: 'expected', options });
    }

    perceive(stimulus: Stimulus): void {
        const { bot, journal } = this;
        switch (stimulus.kind) {
            case 'chat':
                this.hear(stimulus.from, stimulus.text);
                break;
            case 'whisper': {
                const human = this.isHumanName(stimulus.from);
                const username = toSafeName(stimulus.from);
                const now = World.currentTick;
                const before = this.whispers.get(username);
                const lines = before && now - before.at < (human ? SILENCE : TURN) ? before.lines + 1 : 1;
                journal.add(`${stimulus.from} whispers to you: ${stimulus.text}`, { who: stimulus.from, mine: false });
                this.whispers.set(username, { at: now, lines });
                this.dialogueWith(stimulus.from).hear(stimulus.text, 'whispers');
                // two bots could go on forever, and nobody would even notice
                if (human || (anyHumanOnline() && bot.chance(0.8 ** lines * this.talkativeness))) {
                    this.takeIn(stimulus.from, stimulus.text, { human, whispered: true });
                    this.ponder('', human ? Urgency.HUMAN : Urgency.BANTER, { delay: 1, answer: 'expected', about: stimulus.from });
                }
                break;
            }
            case 'request':
                journal.add(stimulus.what === 'trade' ? `${stimulus.from} wants to trade with you` : `${stimulus.from} challenges you to a duel`);
                if ((stimulus.what === 'trade' ? handlesRequest : answerChallenge)(bot, stimulus.from, this.canThink)) {
                    break;
                }
                this.ponder(`${stimulus.from} is waiting for an answer to the ${stimulus.what} request.`, this.isHumanName(stimulus.from) ? Urgency.HUMAN : Urgency.BANTER, { delay: 1, answer: 'expected', about: stimulus.from });
                break;
            case 'level': {
                const skill = PlayerStatNameMap.get(stimulus.stat)?.toLowerCase() ?? 'a skill';
                journal.add(`you reached level ${stimulus.level} ${skill}!`);
                bot.memory.record(`reached ${stimulus.level} ${skill}`);
                if (this.hasAudience && bot.chance((0.3 + bot.persona.chatty * 0.5) * this.talkativeness)) {
                    this.ponder(`You just reached level ${stimulus.level} ${skill}.`, Urgency.BANTER, { delay: 2 });
                }
                break;
            }
            case 'death':
                journal.add('you died');
                bot.memory.record('died');
                this.ponder('You just died.', Urgency.ALARM, { delay: 8 });
                break;
            case 'sight':
                this.witness(stimulus.who, stimulus.what, stimulus.value);
                break;
            case 'attention':
                if ('username' in stimulus.from && isHuman(stimulus.from)) {
                    journal.add(`${stimulus.from.displayName} is paying attention to you, maybe following you`);
                }
                break;
            case 'arrival':
                if (isHuman(stimulus.who)) {
                    journal.add(`${stimulus.who.displayName} (level ${stimulus.who.combatLevel}) walks up`);
                }
                break;
            case 'loot':
                journal.add(`${itemName(stimulus.obj, stimulus.count)} landed on the ground nearby`);
                break;
            case 'friend':
                // the others come and go all the time
                if (stimulus.online && this.isHumanName(stimulus.name)) {
                    journal.add(`your friend ${stimulus.name} came online`);
                }
                break;
        }
    }

    private isHumanName(name: string): boolean {
        const player = World.getPlayerByUsername(toSafeName(name));
        return player !== undefined && isHuman(player);
    }

    private get talkativeness(): number {
        return Environment.bots.chattiness / 100;
    }

    private hear(from: Player, text: string): void {
        const { bot, journal } = this;
        const now = World.currentTick;
        const human = isHuman(from);
        const name = from.displayName;
        const line = `${name} says: ${text}`;
        const target = this.targetOf(from, text);
        const isForMe = target === 'me' || (target === 'everybody' && !(journal.recalls(line) && bot.mouth.spokeTo(name, 100)));
        if ((!human || !isForMe) && journal.recalls(line)) {
            // sellers repeat the same line all day long
            return;
        }
        journal.add(line, { who: name, mine: false });

        if (isForMe) {
            const lines = this.engage(from);
            this.dialogueWith(name).hear(text, target === 'everybody' ? 'to everybody around' : null);
            if (human) {
                this.monologue.lines = 0;
                reconsider(bot, from);
            }
            // two bots could go on forever
            if (human || (this.hasAudience && bot.chance(0.8 ** lines * this.talkativeness))) {
                this.takeIn(name, text, { human });
                bot.memory.meet(name).talks++;
                this.ponder('', human ? Urgency.HUMAN : Urgency.BANTER, { delay: 1, answer: 'expected', about: name });
                this.excused = false;
            }
            return;
        }

        if (addressesAnother(from, text, bot.player)) {
            const talk = this.conversations.get(from.username);
            if (talk) {
                talk.hasTurned = true;
            }
            return;
        }
        // what a player says to a human is not an invitation for the rest of the crowd
        if (!human && (!this.hasAudience || (from instanceof BotPlayer && from.bot.cortex.inConversation))) {
            return;
        }
        // not everybody has to respond to everything
        const topic = `${from.username}:${text}`;
        const seats = floor.get(topic);
        const taken = seats && now - seats.at < 30 ? seats.takers : 0;
        // somebody else is going to answer a human, so this is only for those who can not keep their mouth shut
        if (taken < 1 && (!human || addresseesOf(from, text).isOpen) && bot.chance(0.25 * bot.persona.chatty * this.talkativeness)) {
            floor.set(topic, { at: now, takers: taken + 1 });
            this.dialogueWith(name).hear(text, 'to everybody around');
            this.ponder('', human ? Urgency.OVERHEARD : Urgency.BANTER, { delay: 2, about: name, overheard: { from, text, isTaken: false } });
        }
        if (floor.size > 200) {
            for (const [key, value] of floor) {
                if (now - value.at > 30) {
                    floor.delete(key);
                }
            }
        }
    }

    /** The text of our conversation with somebody. */
    private dialogueWith(name: string): Dialogue {
        const { dialogues } = this;
        const username = toSafeName(name);
        let dialogue = dialogues.get(username);
        if (!dialogue) {
            if (dialogues.size >= MAX_DIALOGUES) {
                const [oldest] = [...dialogues].reduce((a, b) => (a[1].at <= b[1].at ? a : b));
                dialogues.delete(oldest);
            }
            dialogue = new Dialogue(this.bot, name);
            dialogues.set(username, dialogue);
        }
        return dialogue;
    }

    /** What somebody said to us in the last couple of minutes, and after a certain moment. */
    lately(name: string, since: number = 0): string[] {
        const dialogue = this.dialogues.get(toSafeName(name));
        const lines = dialogue && World.currentTick - dialogue.at < 2 * SILENCE ? dialogue.lately(8) : [];
        return lines.filter(({ mine, at }) => !mine && at > since).map(({ text }) => text);
    }

    /** We are having a conversation with somebody. Returns how many lines they said so far. */
    private engage(from: Player, heardAt: number = World.currentTick): number {
        const now = World.currentTick;
        const human = isHuman(from);
        const talk = this.conversations.get(from.username);
        // with a slow model two bots need minutes for every line, and that does not make it another conversation
        const lines = talk && now - talk.at < (human ? SILENCE : TURN) ? talk.lines + 1 : 1;
        this.conversations.set(from.username, { name: from.displayName, at: now, heardAt, lines, human, isWaiting: true, hasTurned: false });
        return lines;
    }

    /** Remembers what somebody said to us, also when we have long forgotten what else happened around that time. */
    private takeIn(name: string, text: string, { human, whispered = false }: { human: boolean; whispered?: boolean }): void {
        const { bot, impressions } = this;
        bot.memory.converse(name, text, { mine: false, human, whispered });
        if (human) {
            const username = toSafeName(name);
            impressions.set(username, { name, at: World.currentTick, lines: (impressions.get(username)?.lines ?? 0) + 1, attempts: 0 });
            World.bots?.treasure(bot, username);
        }
    }

    /**
     * When a conversation with a human is over we think about what is worth keeping. We remember what was said for a
     * while, but not forever.
     */
    private reflect(): void {
        const now = World.currentTick;
        for (const [username, impression] of this.impressions) {
            const { name, at, lines, attempts } = impression;
            if (now - at < SILENCE) {
                continue;
            }
            if (lines < 3 || attempts >= 3) {
                this.impressions.delete(username);
                continue;
            }
            if (this.reasons.length > 0 || this.thinking || !this.tank?.isAvailable) {
                return;
            }
            // when nothing comes of it, for example because somebody else had to think first, we try again a while later
            impression.attempts++;
            impression.at = now;
            this.reflectingOn = impression;
            this.ponder(
                `Your conversation with ${name} is over for now. Is there anything about them that you want to know the next time you meet, like a plan, a promise or what they are after? Write that down for yourself in one short sentence, without what you remember already. If there is not, write only: nothing`,
                Urgency.CHOICE,
                { about: name, only: 'remember' }
            );
            return;
        }
    }

    /** Conversations that we still have to think about, to go on with later. */
    get loose(): LooseEnd[] {
        return [...this.impressions.values()].map(({ name, lines }) => ({ name, lines }));
    }

    /** Thinks about conversations from before we left. */
    tieUp(ends: readonly LooseEnd[]): void {
        for (const { name, lines } of ends) {
            this.impressions.set(toSafeName(name), { name, lines, at: World.currentTick, attempts: 0 });
        }
    }

    /** Whether we are talking with a human right now. */
    get inConversation(): boolean {
        const now = World.currentTick;
        const isBusy = this.thinking !== null || this.bot.mouth.isBusy;
        return !this.excused && [...this.conversations.values()].some(({ human, at, isWaiting, hasTurned }) => human && !hasTurned && now - at < (isBusy ? (isWaiting ? TURN : 100) : 25));
    }

    /** Who we are talking with right now, when it is a human who we can see. */
    private get listener(): { talk: Conversation; player: Player } | null {
        const talk = [...this.conversations.values()].filter(({ human, hasTurned }) => human && !hasTurned).reduce<Conversation | null>((last, talk) => (last && last.at >= talk.at ? last : talk), null);
        const player = talk && this.inConversation ? this.bot.eyes.player(talk.name) : null;
        return player ? { talk: talk!, player } : null;
    }

    /**
     * Shows that we are paying attention. Whoever is walking past stops for a moment, whoever is not busy turns around,
     * and everybody just carries on after that: nobody stands there like a statue until they know what to say.
     */
    private listen(): void {
        const { bot, pause } = this;
        const { player, legs, mind, party } = bot;
        const now = World.currentTick;
        const listener = this.listener;
        if (!listener) {
            return;
        }
        const { talk, player: other } = listener;
        if (talk.heardAt > pause.heardAt) {
            this.pause = { heardAt: talk.heardAt, since: now };
        }
        const isStill = !player.hasWaypoints() && player.target === null;
        const [x, z] = [CoordGrid.fine(other.x, other.width), CoordGrid.fine(other.z, other.length)];
        if (isStill && bot.eyes.distanceTo(other) > 0 && (player.faceAngleX !== x || player.faceAngleZ !== z)) {
            player.focus(x, z, true);
        }
        if (legs.isTravelling && !party.members.size && now - this.pause.since < this.attentionSpan) {
            mind.interrupt({
                name: 'talking',
                priority: Priority.CURIOSITY,
                ttl: 5,
                *flow() {
                    bot.hands.stop();
                    yield* until(() => !bot.cortex.inConversation || World.currentTick - bot.cortex.pause.since >= bot.cortex.attentionSpan, TURN);
                }
            });
        }
        this.fillSilence(talk);
    }

    /** Ticks that we stand still for somebody who said something: long enough to come up with an answer, but not forever. */
    private get attentionSpan(): number {
        return Math.min(100, Math.max(40, Math.round(((this.tank?.pace ?? 0) / 600) * 1.5)));
    }

    /** With a slow model it takes a while before there is an answer. People say "sec" then. */
    private fillSilence({ name, heardAt, isWaiting }: Conversation): void {
        const { bot, tank } = this;
        const now = World.currentTick;
        if (isWaiting && this.thinking && now - heardAt === 14 && (tank?.pace ?? 0) > 8000 && now - this.lastFiller > 500 && !bot.mouth.isBusy) {
            this.lastFiller = now;
            const to = this.whispererOf(name) ?? undefined;
            bot.mouth.say(bot.pick(['sec', '1 sec', 'hmm', 'uh sec']), { to, isAside: true });
        }
    }

    private witness(who: Player, what: string, value: number): void {
        const { bot, journal } = this;
        const name = who.displayName;
        if (what === 'level') {
            journal.add(`${name} gained a level, there are fireworks`);
            if (isHuman(who) ? bot.chance(0.6 * this.talkativeness) : this.hasAudience && bot.chance(0.1 * bot.persona.chatty * this.talkativeness)) {
                this.ponder(`${name} just gained a level right next to you.`, Urgency.BANTER, { delay: 1, about: name });
            }
        } else if (what === 'death') {
            journal.add(`${name} died`);
        } else if (what === 'emote') {
            journal.add(`${name} does an emote`);
        } else if (what === 'hit' && value >= 15) {
            journal.add(`${name} got hit for ${value}`);
        }
    }

    // ---- thinking

    tick(): void {
        const now = World.currentTick;
        this.listen();
        this.reflect();

        if (this.answer) {
            const { answer } = this;
            this.answer = null;
            this.act(answer);
        }

        if (this.nextMusing === 0) {
            this.nextMusing = now + this.untilNextMusing();
        } else if (now >= this.nextMusing) {
            this.nextMusing = now + this.untilNextMusing();
            this.muse();
        }

        this.catchUp();
        this.welcome();

        const { tank } = this;
        const reason = this.reasons.filter(({ from }) => now >= from).reduce<Reason | null>((best, reason) => (best && best.urgency >= reason.urgency ? best : reason), null);
        if (!reason || !tank || tank.isOccupied(this.bot.player.username, reason.urgency) || (this.thinking && !areRivals(this.thinking, reason))) {
            return;
        }
        if (this.bot.mouth.isBusy) {
            // first things first: what we are still typing is a part of the conversation
            return;
        }
        this.reasons = this.reasons.filter(other => other !== reason);
        if (now > reason.expires) {
            this.wondering = false;
            return;
        }
        this.last = reason;
        this.topic = reason.about === null ? null : { name: reason.about, at: now, after: null, overheard: reason.overheard };
        const isAsked = tank.ask({
            who: this.bot.player.username,
            urgency: reason.urgency,
            expires: Date.now() + (reason.expires - now) * 600,
            prompt: () => {
                if (this.bot.player.slot === -1 || this.isOvertaken(reason)) {
                    // gone, or somebody just said something and we are only waiting for the rest of it
                    return null;
                }
                if (!reason.only) {
                    // everything up to this moment is part of the prompt, so nothing before it is a reason to think again
                    this.reasons = this.reasons.filter(other => !areRivals(other, reason));
                }
                reason.isWorded = true;
                return this.promptFor(reason);
            },
            done: (thought, isFailure) => {
                this.thinking = null;
                if (thought) {
                    if (reason.only && this.reflectingOn && this.impressions.get(toSafeName(this.reflectingOn.name)) === this.reflectingOn) {
                        this.impressions.delete(toSafeName(this.reflectingOn.name));
                    }
                    // carried out in the next tick, when the world is not in the middle of something
                    this.answer = thought;
                } else {
                    this.wondering = false;
                    if (!isFailure || reason.urgency < Urgency.HUMAN - 1 || this.isOvertaken(reason)) {
                        return;
                    }
                    // somebody is still waiting for this
                    if (!reason.isRetry) {
                        this.ponder(reason.text, reason.urgency, { ...reason, delay: 2, isRetry: true, isWorded: false });
                    } else if (isOwed(reason)) {
                        reason.step = LAST_STEP;
                        this.answer = { calls: [], usage: { input: 0, cached: 0, output: 0 } };
                    }
                }
            }
        });
        this.thinking = isAsked ? reason : null;
        this.wondering &&= isAsked;
    }

    /** Answers whoever said something while the model was still being loaded. */
    private catchUp(): void {
        const isAwake = this.tank?.isAvailable ?? false;
        if (isAwake && !this.wasAwake) {
            for (const talk of this.conversations.values()) {
                if (talk.human && talk.isWaiting && isGoingOn(talk)) {
                    this.ponder('', Urgency.HUMAN, { answer: 'expected', about: talk.name });
                }
            }
        }
        this.wasAwake = isAwake;
    }

    /** Somebody stops next to us. Those who like a chat say hi to people who they never talked with. */
    private welcome(): void {
        const { bot } = this;
        const now = World.currentTick;
        if ((now + bot.player.slot) % 5 !== 0 || this.thinking || this.reasons.length > 0) {
            return;
        }
        const isNear = (other: Player) => isHuman(other) && bot.eyes.distanceTo(other) <= 6;
        const visitor = bot.eyes.players(isNear).find(other => addresseesOf(other, '').bots[0] === bot);
        const isNew = visitor?.slot !== this.visitor;
        this.visitor = visitor?.slot ?? -1;
        if (!visitor || isNew) {
            // most people just pass by
            return;
        }
        const { displayName: name } = visitor;
        this.rehearse(name);
        const key = `meet ${name}`;
        if (!this.broughtUp.has(key) && !this.inConversation && !bot.memory.recall(name)?.talks) {
            this.broughtUp.set(key, now);
            if (bot.chance((0.3 + 0.6 * bot.persona.chatty) * this.talkativeness)) {
                this.ponder(`${name} stopped next to you, and the two of you never talked. Say hi, or something about what you are both doing here.`, Urgency.MUSING, { about: name, delay: bot.between(5, 30) });
            }
        }
    }

    /** A slow model reads up on somebody and on what we are doing now, so that it only has to read their question once they have one. */
    private rehearse(name: string): void {
        const { bot, tank } = this;
        const now = World.currentTick;
        if (now - this.rehearsedAt < REHEARSAL || !tank?.canRehearse) {
            return;
        }
        this.rehearsedAt = now;
        tank.ask({
            who: bot.player.username,
            urgency: 0,
            expires: Date.now() + 5000,
            prompt: () => ({ system: SYSTEM, ...this.dialogueWith(name).prepare(), tools: toolbox(), isRehearsal: true }),
            done: () => {}
        });
    }

    /** Everything that the model needs to know for a thought. */
    private promptFor(reason: Reason): Prompt {
        const { bot, topic, dialogues } = this;
        const { text, hint, options, answer, overheard } = reason;
        const question = options ? asList(text, options) : text;
        const optional = answer === 'optional' && !reason.only ? OPTIONAL : '';
        // what happens to a team is a part of the conversation that they are having
        const company = bot.party.human;
        const dialogue = reason.about !== null ? this.dialogueWith(reason.about) : !options && company ? dialogues.get(toSafeName(company)) : undefined;
        // we said something in the meantime, like "sec", and that was not the answer
        const reminder = !text && !hint && dialogue?.last?.mine ? `You did not respond yet to: "${dialogue.heard}". What do you say to that?` : '';
        const note = [question, hint, reminder, optional].filter(Boolean).join(' ');
        const coda: Turn[] = note ? [{ mine: false, text: `(${note})` }] : [];
        const brief = dialogue?.brief(coda) ?? { character: describePersona(bot.persona, bot.memory.goal), situation: describeSituation(bot), talk: coda };
        if (topic) {
            this.topic = { ...topic, at: World.currentTick, after: dialogue?.last ?? null, overheard };
        }
        return { system: SYSTEM, ...brief, tools: toolbox() };
    }

    /** Comes up with something to talk about, if there is anything. */
    private muse(): void {
        const now = World.currentTick;
        if (!this.hasAudience || this.isIgnored || this.inConversation) {
            return;
        }
        const subject = subjectFor(this.bot, key => this.broughtUp.has(key));
        if (subject) {
            this.broughtUp.set(subject.key, now);
            this.ponder(`${subject.text}. You could say something about that to whoever is around.`, Urgency.MUSING);
        }
        if (this.broughtUp.size > 40) {
            this.broughtUp.delete(this.broughtUp.keys().next().value!);
        }
    }

    /** Skilling is quiet: a line every couple of minutes from those who like to talk, much less from others. */
    private untilNextMusing(): number {
        const minutes = (2 + 8 * (1 - this.bot.persona.chatty) + 3 * this.bot.random()) / Math.max(0.05, this.talkativeness);
        return Math.round(minutes * 100);
    }

    /** Uses a tool. What comes of it is something that happened. */
    private use(name: string, input: Record<string, unknown>): Outcome {
        const { bot, topic, journal } = this;
        const tool = tools.find(candidate => candidate.name === name)!;
        if ('player' in tool.parameters.properties && !tool.parameters.required.includes('player') && !input.player && topic && !NOTES[name]) {
            input = { ...input, player: topic.name };
        }
        bot.trace('decide', `${name} ${JSON.stringify(input)}`);
        const outcome = tool.run(bot, new Input(input));
        if (outcome.text) {
            bot.trace('outcome', outcome.text);
            if (!outcome.unsaid) {
                journal.add(outcome.text);
            }
        }
        this.excused ||= name === 'do';
        return outcome;
    }

    /** Carries out what the language model came up with. */
    private act({ text = '', calls }: Thought): void {
        const { bot, last: reason, topic } = this;
        this.wondering = false;
        if (!reason) {
            return;
        }
        const useful = calls.filter(({ name }) => tools.some(tool => tool.name === name)).slice(0, 5);
        if (reason.only) {
            this.takeNote(reason, text, useful);
            return;
        }
        if (reason.options) {
            this.choose(reason, reason.options, text, useful);
            return;
        }

        const { mouth } = bot;
        const before = mouth.count;
        const lines = linesIn(text, bot.name);
        const outcomes = useful.map(({ name, input }) => {
            const outcome = this.use(name, input);
            if (outcome.ok && name !== 'say' && name !== 'whisper') {
                lines.push(...linesIn(typeof input.say === 'string' ? input.say : '', bot.name));
            }
            return outcome;
        });
        const failures = useful.filter((_, i) => !outcomes[i].ok && !outcomes[i].unsaid);
        const hasFailed = failures.some(({ name }) => !ASIDES.has(name));
        const words = outcomes.find(outcome => outcome.words)?.words;
        if (words) {
            lines.splice(0, lines.length, bot.pick(words));
        }
        // "here you go" makes no sense when there is nothing to give
        const flaw = hasFailed ? null : this.speak(lines);
        const hasSpoken = mouth.count > before;
        if (!hasSpoken && useful.length === 0) {
            bot.trace('decide', 'nothing');
        }
        if (hasSpoken && this.isUnasked(reason)) {
            this.monologue = { lines: this.monologue.lines + 1, at: World.currentTick };
        }

        const unsaid = flaw ?? outcomes.find(({ unsaid }) => unsaid)?.text;
        const isWaiting = this.isAwaited(reason) && !hasSpoken;
        let hint: string | null = null;
        if (hasFailed || (failures.length > 0 && !hasSpoken)) {
            hint = 'That did not work, see above. Say something about it, or do something else.';
        } else if (outcomes.some(({ ok, more }) => ok && more)) {
            hint = 'You know that now, so carry on from there.';
        } else if (!hasSpoken && unsaid && reason.answer === 'expected') {
            hint = unsaid;
        } else if (isWaiting && useful.length === 0) {
            hint = `${topic?.name} is waiting for an answer. Write what you say to them.`;
        }
        if (hint && reason.step < LAST_STEP) {
            const { answer, about, since, isOwed, aftermath, step } = reason;
            this.ponder(reason.text, Math.min(reason.urgency, Urgency.HUMAN - 1), { answer, about, since, isOwed, aftermath, step: step + 1, overheard: topic?.overheard ?? null, hint });
            return;
        }
        const deed = useful.find((_, i) => outcomes[i].ok && !outcomes[i].unsaid)?.name;
        const isRefused = hasFailed || reason.aftermath === 'failed';
        // what happened is not a question, so there is no answer to it that is always right
        if (isWaiting && (deed || isRefused || isOwed(reason)) && this.speak(deed ? wordsFor(bot, deed) : isRefused ? refusalsFor(bot) : fallbackFor(bot, this.dialogueWith(topic!.name).heard, bot.eyes.player(topic!.name)), 1)) {
            bot.trace('decide', 'nothing');
        }
        // a model that broke down twice in a row does not have to be asked what to do next
        const isBroken = reason.isRetry && !text && useful.length === 0;
        if (reason.answer === 'expected' && !reason.aftermath && !isBroken && topic && this.isHumanName(topic.name) && (!deed || deed === 'say')) {
            this.keepPromise(topic!.name);
        }
        if (topic && !mouth.isBusy) {
            // we let it pass
            this.settle(topic);
        }
    }

    /** Whether a human is waiting for what we have to say to this. Not everything needs an answer, like "ok" and "lol". */
    private isAwaited({ answer, about, aftermath }: Reason): boolean {
        if (answer !== 'expected' || about === null || !this.isHumanName(about)) {
            return false;
        }
        if (aftermath) {
            return aftermath === 'failed';
        }
        const heard = this.dialogueWith(about).heard;
        return heard === '' || expectsAnswer(heard) || !this.bot.mouth.spokeTo(about, 100);
    }

    /** Says a few lines, as far as there is nothing wrong with them. Returns what is wrong when there is nothing left to say. */
    private speak(lines: readonly string[], max: number = 2): string | null {
        const said: string[] = [];
        let flaw: string | null = null;
        for (const line of lines) {
            if (said.length >= max || said.some(other => resembles(other, line))) {
                continue;
            }
            const outcome = tools.find(({ name }) => name === 'say')!.run(this.bot, new Input({ text: line }));
            if (outcome.ok) {
                said.push(line);
            } else {
                this.bot.trace('outcome', outcome.text);
                flaw ??= outcome.text;
            }
        }
        return said.length > 0 ? null : flaw;
    }

    /** Writes something down that nobody hears. */
    private takeNote({ only, about }: Reason, text: string, calls: readonly ToolCall[]): void {
        const written = linesIn(text, this.bot.name).join(' ');
        const input = calls.find(({ name }) => name === only)?.input ?? (written && calls.length === 0 ? { [NOTES[only!]]: written } : null);
        if (input) {
            this.use(only!, about === null ? input : { ...input, player: about });
        }
    }

    /** Does what we picked from a list. */
    private choose(reason: Reason, options: readonly Option[], text: string, calls: readonly ToolCall[]): void {
        const { bot, journal } = this;
        const deeds = calls.filter(({ name }) => name !== 'say' && name !== 'whisper');
        const option = deeds.length > 0 ? null : chosenFrom(text, options);
        bot.trace('decide', option?.text ?? (deeds.length > 0 ? 'something else' : 'nothing'));
        const isDecided = option !== null || deeds.length > 0;
        if (reason.about !== null) {
            this.decidedAt.set(toSafeName(reason.about), clock.now());
        }
        const outcomes = deeds.map(({ name, input }) => this.use(name, input));
        if (option?.run) {
            const outcome = option.run(bot);
            outcomes.push(outcome);
            if (reason.about !== null && outcome.text) {
                // for the next time that they ask what we are up to
                bot.trace('outcome', outcome.text);
                journal.add(outcome.text);
            }
        }
        const failure = outcomes.find(({ ok, more }) => !ok || more);
        const words = outcomes.find(outcome => outcome.words)?.words;
        if (words) {
            this.speak([bot.pick(words)]);
        }
        if (reason.about === null) {
            if ((!isDecided || failure) && reason.step < 1) {
                this.wondering = true;
                this.ponder(reason.text, reason.urgency, { ...reason, step: reason.step + 1, hint: failure ? `${failure.text}.` : null });
            }
        } else if (failure) {
            // we said that we would, so they have to know why nothing comes of it
            this.ponder('', Urgency.HUMAN - 1, {
                answer: 'expected',
                about: reason.about,
                step: 1,
                aftermath: failure.ok ? 'concern' : 'failed',
                hint: `${failure.text.charAt(0).toUpperCase()}${failure.text.slice(1)}. ${failure.ok ? 'Tell them about that.' : 'So that is not going to happen. Tell them.'}`
            });
        }
    }

    /** Asks ourselves what comes of what was just said, when we may have agreed to something without doing anything about it. */
    private keepPromise(name: string): void {
        const username = toSafeName(name);
        const decidedAt = this.decidedAt.get(username) ?? 0;
        // when they went on talking before we got around to it, what we said before that still counts
        const lines = this.dialogueWith(name)
            .lately(8, this.bot.mouth.pending)
            .filter(({ at }, i, { length }) => i >= length - 3 || at > decidedAt);
        const options = followUp(this.bot, name, lines);
        if (!options) {
            this.decidedAt.set(username, clock.now());
        } else {
            this.ponder('What do you do now? Pick what fits with what you just said:', Urgency.HUMAN - 1, { about: name, answer: 'expected', options });
        }
    }

    /** Whatever they said before we started to think about it is not waiting for an answer any longer. */
    private settle({ name, at }: Topic): Conversation | undefined {
        const talk = this.conversations.get(toSafeName(name));
        if (talk && talk.heardAt <= at) {
            talk.isWaiting = false;
        }
        return talk;
    }

    /** How long ago the thing happened that we are responding to, in ticks. Time spent thinking counts as time spent typing. */
    get headStart(): number {
        return this.last ? World.currentTick - this.last.since : 0;
    }

    /** We said something out loud or in private. */
    spoke(text: string, { to, about, isAdvert }: { to: string | null; about: Topic | null; isAdvert: boolean }): void {
        const receiver = to && toDisplayName(to);
        const line = receiver ? `you whispered to ${receiver}: ${text}` : `you said: ${text}`;
        const username = toSafeName(receiver ?? about?.name ?? '');
        if (isAdvert) {
            // the same line all day long
            if (!this.journal.recalls(line)) {
                this.journal.add(line);
            }
            return;
        }
        this.journal.add(line, { who: receiver ?? about?.name ?? '', mine: true });
        if (receiver) {
            this.dialogues.get(username)?.say(text, about?.name === receiver ? about.after : null);
            this.keepWord(receiver, text, { human: this.isHumanName(receiver), whispered: true });
            return;
        }
        if (about?.overheard && !about.overheard.isTaken && about.overheard.from.slot !== -1) {
            const { from, text } = about.overheard;
            about.overheard.isTaken = true;
            this.engage(from, about.at);
            this.takeIn(about.name, text, { human: isHuman(from) });
        }
        const listeners = this.listeners(about);
        if (about) {
            this.dialogues.get(username)?.say(text, about.after);
        }
        for (const [name, human] of listeners) {
            this.keepWord(name, text, { human });
            if (!about) {
                this.dialogues.get(toSafeName(name))?.say(text);
            }
        }
        // an answer to somebody does not keep the conversation with somebody else going
        const talk = about && this.settle(about);
        for (const other of about ? (talk ? [talk] : []) : [...this.conversations.values()].filter(isGoingOn)) {
            other.at = World.currentTick;
        }
    }

    /** By name: who takes something that we say as said to them, and whether they are human. */
    private listeners(about: Topic | null): Map<string, boolean> {
        const listeners = new Map(this.bot.party.humansNearby.map(({ displayName }) => [displayName, true]));
        for (const talk of this.conversations.values()) {
            // whoever we answer hears it, however long it took us
            if (about ? talk.name === about.name : isGoingOn(talk)) {
                listeners.set(talk.name, talk.human);
            }
        }
        if (!about) {
            return listeners;
        }
        return new Map([...listeners].filter(([listener]) => listener === about.name));
    }

    /** Name of the player who whispered what we are thinking about, if that is what happened. What is said in private is answered in private. */
    get whisperer(): string | null {
        return this.topic && this.whispererOf(this.topic.name);
    }

    private whispererOf(name: string): string | null {
        const username = toSafeName(name);
        const whisper = this.whispers.get(username);
        const isLast = whisper && World.currentTick - whisper.at < TURN && whisper.at > (this.conversations.get(username)?.heardAt ?? -1000);
        return isLast ? name : null;
    }

    /** Remembers what we said to somebody. */
    private keepWord(name: string, text: string, { human, whispered = false }: { human: boolean; whispered?: boolean }): void {
        this.bot.memory.converse(name, text, { mine: true, human, whispered });
        if (human) {
            World.bots?.treasure(this.bot, toSafeName(name));
        }
    }

    reset(): void {
        this.journal.clear();
        this.conversations.clear();
        this.whispers.clear();
        this.impressions.clear();
        this.reflectingOn = null;
        this.reasons = [];
        this.answer = null;
        this.thinking = null;
        this.last = null;
        this.topic = null;
        this.wondering = false;
        this.nextMusing = 0;
        this.excused = false;
        this.dialogues.clear();
        this.decidedAt.clear();
        this.broughtUp.clear();
        this.monologue = { lines: 0, at: -HINT_TAKEN };
        this.pause = { heardAt: -1, since: -1 };
        this.lastFiller = -1000;
    }
}
