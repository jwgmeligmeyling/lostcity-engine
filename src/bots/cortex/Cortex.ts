import type Bot from '#/bots/Bot.js';
import Journal from '#/bots/cortex/Journal.js';
import { addressesAnother, anyHumanOnline, isHuman, mentions } from '#/bots/cortex/people.js';
import { OPTIONAL, describePersona, SYSTEM } from '#/bots/cortex/prompt.js';
import { describeSituation, itemName } from '#/bots/cortex/situation.js';
import { Input } from '#/bots/cortex/Tool.js';
import { tools } from '#/bots/cortex/tools/index.js';
import { Thought, ToolCall } from '#/bots/llm/Model.js';
import Faculty from '#/bots/nervous/Faculty.js';
import { until } from '#/bots/nervous/Flow.js';
import { Priority } from '#/bots/nervous/Mind.js';
import { Stimulus } from '#/bots/nervous/Stimulus.js';
import { answerChallenge } from '#/bots/skills/duels.js';
import { handlesRequest } from '#/bots/skills/market.js';
import type Player from '#/engine/entity/Player.js';
import { PlayerStatNameMap } from '#/engine/entity/PlayerStat.js';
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
    /** The only tool to use, for thoughts that nobody should notice. */
    only: string | null;
    /** Whether the model failed us the last time that we wanted to think about it. */
    isRetry: boolean;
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
    /** See {@link Reason.overheard}. */
    readonly overheard: Overheard | null;
}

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

/** After this many ticks of silence a conversation is over. */
const SILENCE = 150;
/** For so many ticks after a line, the next one is still part of the same exchange. */
const PAUSE = 60;
/** The same when it is our turn to say something. A model on somebody's own computer can take minutes for that. */
const TURN = 400;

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

    /** Whether somebody seems to be talking to us. A guess: the language model has the final say. */
    isForMe(from: Player, text: string): boolean {
        const { bot } = this;
        if (mentions(text, bot.name)) {
            return true;
        }
        if (addressesAnother(from, text, bot.player)) {
            return false;
        }
        const talk = this.conversations.get(from.username);
        if (bot.party.isMember(from) || this.isTalkingWith(from) || from.target === bot.player) {
            return true;
        }
        if (talk?.hasTurned && World.currentTick - talk.at < SILENCE) {
            // they may be calling out to somebody at a distance
            return false;
        }
        // nobody else around to talk to
        return bot.eyes.distanceTo(from) <= 5 && !bot.eyes.players().some(other => other !== from && Math.max(Math.abs(other.x - from.x), Math.abs(other.z - from.z)) <= 7);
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
        const reason: Reason = { answer: 'optional', step: 0, about: null, overheard: null, only: null, isRetry: false, since: now, ...details, text, urgency, from: now + delay, expires: now + patience };
        if (!this.reasons.some(other => areRivals(other, reason) && other.urgency > urgency)) {
            this.reasons = [...this.reasons.filter(other => !areRivals(other, reason)), reason];
        }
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
        this.wondering = true;
        this.ponder('You have nothing to do at the moment. Decide what you want to do next, in line with who you are, what you have and what you are working towards, and call do.', Urgency.CHOICE, { answer: 'expected' });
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
                journal.add(`${stimulus.from} whispers to you: ${stimulus.text}`);
                this.whispers.set(username, { at: now, lines });
                // two bots could go on forever, and nobody would even notice
                if (human || (anyHumanOnline() && bot.chance(0.8 ** lines * this.talkativeness))) {
                    this.takeIn(stimulus.from, stimulus.text, { human, whispered: true });
                    this.ponder(`${stimulus.from} whispered to you: "${stimulus.text}". Whisper back with say and to.`, human ? Urgency.HUMAN : Urgency.BANTER, { delay: 1, answer: 'expected', about: stimulus.from });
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
                if (this.hasAudience && bot.chance(0.3 + bot.persona.chatty * 0.5)) {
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
                if (isHuman(stimulus.who) && bot.chance(0.15 * bot.persona.chatty * this.talkativeness)) {
                    journal.add(`${stimulus.who.displayName} (level ${stimulus.who.combatLevel}) walks up`);
                    this.ponder(`${stimulus.who.displayName} just showed up. You could say something, but people usually do not.`, Urgency.MUSING, { delay: 4, about: stimulus.who.displayName });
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
        const isForMe = this.isForMe(from, text);
        if ((!human || !isForMe) && journal.recalls(`${from.displayName} says: ${text}`)) {
            // sellers repeat the same line all day long
            return;
        }
        journal.add(`${from.displayName} says: ${text}`);

        if (isForMe) {
            const lines = this.engage(from);
            // two bots could go on forever
            if (human || (this.hasAudience && bot.chance(0.8 ** lines * this.talkativeness))) {
                this.takeIn(from.displayName, text, { human });
                bot.memory.meet(from.displayName).talks++;
                this.ponder(
                    `${from.displayName} says to you: "${text}". Answer them: call say. If they want to do something together with you, you usually do: also call team_up. If they want something else from you and you like that, also call the tool that does it.`,
                    human ? Urgency.HUMAN : Urgency.BANTER,
                    { delay: 2, answer: 'expected', about: from.displayName }
                );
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
        if (!human && !this.hasAudience) {
            return;
        }
        // not everybody has to respond to everything
        const line = `${from.username}:${text}`;
        const seats = floor.get(line);
        const taken = seats && now - seats.at < 30 ? seats.takers : 0;
        if (taken < (human ? 2 : 1) && bot.chance((human ? 0.5 + 0.5 * bot.persona.chatty : 0.25 * bot.persona.chatty) * this.talkativeness)) {
            floor.set(line, { at: now, takers: taken + 1 });
            this.ponder(`${from.displayName} says to nobody in particular: "${text}". Respond only if you feel like it.`, human ? Urgency.OVERHEARD : Urgency.BANTER, {
                delay: 2,
                about: from.displayName,
                overheard: { from, text, isTaken: false }
            });
        }
        if (floor.size > 200) {
            for (const [key, value] of floor) {
                if (now - value.at > 30) {
                    floor.delete(key);
                }
            }
        }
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
                `Your conversation with ${name} is over for now. Did they tell you something, or did you agree on something, that you want to know the next time you meet, like a plan, a promise or what they are after? Then call remember with player ${name}, once, and leave out what you remember already.`,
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

    /** Stands still for somebody who talks to us while we are walking past. Whoever is busy at a place just carries on. */
    private listen(): void {
        const { bot } = this;
        if (this.inConversation && bot.legs.isTravelling && !bot.party.members.size) {
            bot.mind.interrupt({
                name: 'talking',
                priority: Priority.CURIOSITY,
                ttl: 5,
                *flow() {
                    bot.hands.stop();
                    yield* until(() => !bot.cortex.inConversation, TURN);
                }
            });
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
            const { calls } = this.answer;
            this.answer = null;
            this.act(calls);
        }

        if (this.nextMusing === 0) {
            this.nextMusing = now + this.untilNextMusing();
        } else if (now >= this.nextMusing) {
            this.nextMusing = now + this.untilNextMusing();
            if (this.hasAudience) {
                this.ponder('Nothing special is going on. If something comes to mind that you would say out loud, say it.', Urgency.MUSING);
            }
        }

        const { tank } = this;
        const reason = this.reasons.filter(({ from }) => now >= from).reduce<Reason | null>((best, reason) => (best && best.urgency >= reason.urgency ? best : reason), null);
        if (!reason || !tank || tank.isOccupied(this.bot.player.username, reason.urgency) || (this.thinking && !areRivals(this.thinking, reason))) {
            return;
        }
        this.reasons = this.reasons.filter(other => other !== reason);
        if (now > reason.expires) {
            this.wondering = false;
            return;
        }
        this.last = reason;
        this.topic = reason.about === null ? null : { name: reason.about, at: now, overheard: reason.overheard };
        const question = reason.step === 0 ? reason.text : `${reason.text} You already did something about that. See the last lines of what happened, and carry on from there.`;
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
                if (this.topic) {
                    this.topic = { ...this.topic, at: World.currentTick };
                }
                return {
                    system: SYSTEM,
                    character: describePersona(this.bot.persona, this.bot.memory.goal),
                    situation: describeSituation(this.bot, reason.answer === 'optional' ? `${question} ${OPTIONAL}` : question, { isDeciding: reason.answer === 'expected', about: reason.about }),
                    tools
                };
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
                    if (isFailure && reason.urgency >= Urgency.HUMAN - 1 && !reason.isRetry && !this.isOvertaken(reason)) {
                        // somebody is still waiting for this
                        this.ponder(reason.text, reason.urgency, { ...reason, delay: 2, isRetry: true });
                    }
                }
            }
        });
        this.thinking = isAsked ? reason : null;
        this.wondering &&= isAsked;
    }

    /** Skilling is quiet: a line every couple of minutes from those who like to talk, much less from others. */
    private untilNextMusing(): number {
        const minutes = (2 + 8 * (1 - this.bot.persona.chatty) + 3 * this.bot.random()) / Math.max(0.05, this.talkativeness);
        return Math.round(minutes * 100);
    }

    /** Carries out what the language model came up with. */
    private act(calls: ToolCall[]): void {
        const { bot, journal, last, topic } = this;
        if (!last) {
            return;
        }
        const { text, step, about, only } = last;
        let more = false;
        if (calls.length === 0) {
            bot.trace('decide', 'nothing');
        }
        for (const call of calls.slice(0, 5)) {
            const tool = tools.find(candidate => candidate.name === call.name);
            if (!tool || (only && call.name !== only)) {
                continue;
            }
            bot.trace('decide', `${call.name} ${JSON.stringify(call.input)}`);
            const outcome = tool.run(bot, new Input(only && about ? { ...call.input, player: about } : call.input));
            if (outcome.text) {
                journal.add(outcome.text);
                bot.trace('outcome', outcome.text);
            }
            more ||= outcome.more ?? false;
            this.excused ||= call.name === 'do';
        }
        this.wondering = false;
        if (more && step < 2 && !only) {
            this.ponder(text, Math.min(last.urgency, Urgency.HUMAN - 1), { answer: last.answer, step: step + 1, about, overheard: topic?.overheard ?? null, since: last.since });
        } else if (topic && !bot.mouth.isBusy) {
            // we let it pass
            this.settle(topic);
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
        if (isAdvert) {
            // the same line all day long
            if (!this.journal.recalls(line)) {
                this.journal.add(line);
            }
            return;
        }
        this.journal.add(line);
        if (receiver) {
            this.keepWord(receiver, text, { human: this.isHumanName(receiver), whispered: true });
            return;
        }
        if (about?.overheard && !about.overheard.isTaken && about.overheard.from.slot !== -1) {
            const { from, text } = about.overheard;
            about.overheard.isTaken = true;
            this.engage(from, about.at);
            this.takeIn(about.name, text, { human: isHuman(from) });
        }
        for (const [name, human] of this.listeners(about)) {
            this.keepWord(name, text, { human });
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
        const username = this.topic && toSafeName(this.topic.name);
        const whisper = username ? this.whispers.get(username) : undefined;
        const isLast = whisper && World.currentTick - whisper.at < TURN && whisper.at > (this.conversations.get(username!)?.heardAt ?? -1000);
        return isLast ? this.topic!.name : null;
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
    }
}
