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
import { toSafeName } from '#/util/JString.js';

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
    /** Tick from which we want to think about it. A moment later, so that people can finish their sentence. */
    from: number;
    expires: number;
    /** How many thoughts in a row led to this one, because the bot had to look something up first. */
    step: number;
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

    private reason: Reason | null = null;
    private answer: Thought | null = null;
    private thinking: boolean = false;
    private wondering: boolean = false;
    /** See {@link Reason.step}, of our last thought. */
    private step: number = 0;
    private nextMusing: number = 0;
    /** What our last thought was about. */
    private subject: string = '';
    /** Whether somebody is waiting for the answer to our last thought. */
    private expected: boolean = false;
    /** Whether we decided to go somewhere in the middle of a conversation, so there is no need to stand still for it. */
    private excused: boolean = false;
    /** People we are having a conversation with, by username. */
    private readonly conversations: Map<string, { at: number; lines: number; human: boolean }> = new Map();
    /** People who whispered to us, by username, and when they last did. */
    private readonly whispers: Map<string, number> = new Map();
    /** Tick at which the thing happened that we are replying to. */
    private promptedAt: number = -1;

    constructor(private readonly bot: Bot) {}

    private get tank() {
        return World.bots?.tank ?? null;
    }

    /** Whether we are still making up our mind about what to do next. */
    get isWondering(): boolean {
        return this.wondering;
    }

    /** Whether somebody is waiting for what comes out of our current thought. */
    get isExpected(): boolean {
        return this.expected;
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
        if ((talk && World.currentTick - talk.at < 60) || from.target === bot.player) {
            return true;
        }
        // nobody else around to talk to
        return bot.eyes.distanceTo(from) <= 5 && !bot.eyes.players().some(other => other !== from && Math.max(Math.abs(other.x - from.x), Math.abs(other.z - from.z)) <= 7);
    }

    /** Whether somebody talked to us in the last couple of minutes, wherever they are. */
    hasHeardFrom({ username }: Player): boolean {
        const last = Math.max(this.conversations.get(username)?.at ?? -1000, this.whispers.get(username) ?? -1000);
        return World.currentTick - last < 300;
    }

    // ---- reasons to think

    /** Wants to think about something. The most urgent reason wins, everything else is in the journal anyway. */
    ponder(text: string, urgency: number, delay: number = 0, answer: 'expected' | 'optional' = 'optional', step: number = 0): void {
        if (!this.tank?.isAvailable) {
            return;
        }
        const now = World.currentTick;
        if (urgency < Urgency.HUMAN - 1 && !this.hasAudience) {
            // however bad it is, somebody who does have an audience goes first
            urgency = Urgency.MUSING;
        }
        if (!this.reason || urgency >= this.reason.urgency) {
            this.reason = { text, answer, urgency, from: now + delay, expires: now + (urgency >= Urgency.OVERHEARD && urgency < Urgency.HUMAN - 1 ? 100 : 200), step };
        }
    }

    /** Wants to know what to do next. See {@link isWondering}. */
    wonder(): void {
        // without anybody to see it, the bot does what it feels like most of the time
        if (!this.tank?.isAvailable || !(this.hasAudience || (this.bot.chance(this.tank.pressure < 0.5 ? 0.5 : 0.1) && anyHumanOnline()))) {
            return;
        }
        this.wondering = true;
        this.ponder('You have nothing to do at the moment. Decide what you want to do next, in line with who you are, what you have and what you are working towards, and call do.', Urgency.CHOICE, 0, 'expected');
    }

    perceive(stimulus: Stimulus): void {
        const { bot, journal } = this;
        switch (stimulus.kind) {
            case 'chat':
                this.hear(stimulus.from, stimulus.text);
                break;
            case 'whisper':
                journal.add(`${stimulus.from} whispers to you: ${stimulus.text}`);
                this.whispers.set(toSafeName(stimulus.from), World.currentTick);
                this.promptedAt = World.currentTick;
                this.ponder(`${stimulus.from} whispered to you: "${stimulus.text}". Whisper back with say and to.`, this.isHumanName(stimulus.from) ? Urgency.HUMAN : Urgency.BANTER, 1, 'expected');
                break;
            case 'request':
                journal.add(stimulus.what === 'trade' ? `${stimulus.from} wants to trade with you` : `${stimulus.from} challenges you to a duel`);
                if ((stimulus.what === 'trade' ? handlesRequest : answerChallenge)(bot, stimulus.from, this.tank?.isAvailable ?? false)) {
                    break;
                }
                this.ponder(`${stimulus.from} is waiting for an answer to the ${stimulus.what} request.`, this.isHumanName(stimulus.from) ? Urgency.HUMAN : Urgency.BANTER, 1, 'expected');
                break;
            case 'level': {
                const skill = PlayerStatNameMap.get(stimulus.stat)?.toLowerCase() ?? 'a skill';
                journal.add(`you reached level ${stimulus.level} ${skill}!`);
                bot.memory.record(`reached ${stimulus.level} ${skill}`);
                if (this.hasAudience && bot.chance(0.3 + bot.persona.chatty * 0.5)) {
                    this.ponder(`You just reached level ${stimulus.level} ${skill}.`, Urgency.BANTER, 2);
                }
                break;
            }
            case 'death':
                journal.add('you died');
                bot.memory.record('died');
                this.ponder('You just died.', Urgency.ALARM, 8);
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
                    this.ponder(`${stimulus.who.displayName} just showed up. You could say something, but people usually do not.`, Urgency.MUSING, 4);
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
        const isForMe = bot.party.isMember(from) || this.isForMe(from, text);
        if ((!human || !isForMe) && journal.recalls(`${from.displayName} says: ${text}`)) {
            // sellers repeat the same line all day long
            return;
        }
        journal.add(`${from.displayName} says: ${text}`);

        if (isForMe) {
            const talk = this.conversations.get(from.username);
            const lines = talk && now - talk.at < 150 ? talk.lines + 1 : 1;
            this.conversations.set(from.username, { at: now, lines, human });
            // two bots could go on forever
            if (human || (this.hasAudience && bot.chance(0.8 ** lines * this.talkativeness))) {
                this.promptedAt = now;
                bot.memory.meet(from.displayName).talks++;
                this.ponder(
                    `${from.displayName} says to you: "${text}". Answer them: call say. If they want to do something together with you, you usually do: also call team_up. If they want something else from you and you like that, also call the tool that does it.`,
                    human ? Urgency.HUMAN : Urgency.BANTER,
                    2,
                    'expected'
                );
                this.excused = false;
            }
            return;
        }

        if ((!human && !this.hasAudience) || addressesAnother(from, text, bot.player)) {
            return;
        }
        // not everybody has to respond to everything
        const line = `${from.username}:${text}`;
        const seats = floor.get(line);
        const taken = seats && now - seats.at < 30 ? seats.takers : 0;
        if (taken < (human ? 2 : 1) && bot.chance((human ? 0.5 + 0.5 * bot.persona.chatty : 0.25 * bot.persona.chatty) * this.talkativeness)) {
            floor.set(line, { at: now, takers: taken + 1 });
            this.promptedAt = now;
            this.ponder(`${from.displayName} says to nobody in particular: "${text}". Respond only if you feel like it.`, human ? Urgency.OVERHEARD : Urgency.BANTER, 2);
        }
        if (floor.size > 200) {
            for (const [key, value] of floor) {
                if (now - value.at > 30) {
                    floor.delete(key);
                }
            }
        }
    }

    /** Whether we are talking with a human right now. */
    get inConversation(): boolean {
        const now = World.currentTick;
        return !this.excused && [...this.conversations.values()].some(talk => talk.human && now - talk.at < (this.thinking || this.bot.mouth.isBusy ? 100 : 25));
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
                    yield* until(() => !bot.cortex.inConversation, 150);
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
                this.promptedAt = World.currentTick;
                this.ponder(`${name} just gained a level right next to you.`, Urgency.BANTER, 1);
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

        const { reason, tank } = this;
        if (!reason || !tank || now < reason.from || tank.isOccupied(this.bot.player.username, reason.urgency)) {
            return;
        }
        this.reason = null;
        if (now > reason.expires) {
            this.wondering = false;
            return;
        }
        this.expected = reason.answer === 'expected';
        this.step = reason.step;
        this.subject = reason.text;
        const question = reason.step === 0 ? reason.text : `${reason.text} You already did something about that. See the last lines of what happened, and carry on from there.`;
        this.thinking = tank.ask({
            who: this.bot.player.username,
            urgency: reason.urgency,
            expires: Date.now() + (reason.expires - now) * 600,
            prompt: () => {
                if (this.bot.player.slot === -1 || (this.reason && this.reason.urgency >= reason.urgency)) {
                    // gone, or somebody just said something and we are only waiting for the rest of it
                    return null;
                }
                // everything up to this moment is part of the prompt, so nothing before it is a reason to think again
                this.reason = null;
                return {
                    system: SYSTEM,
                    character: describePersona(this.bot.persona, this.bot.memory.goal),
                    situation: describeSituation(this.bot, reason.answer === 'optional' ? `${question} ${OPTIONAL}` : question, reason.answer === 'expected'),
                    tools
                };
            },
            done: thought => {
                this.thinking = false;
                if (thought) {
                    // carried out in the next tick, when the world is not in the middle of something
                    this.answer = thought;
                } else {
                    this.wondering = false;
                }
            }
        });
        if (!this.thinking) {
            this.wondering = false;
        }
    }

    /** Skilling is quiet: a line every couple of minutes from those who like to talk, much less from others. */
    private untilNextMusing(): number {
        const minutes = (2 + 8 * (1 - this.bot.persona.chatty) + 3 * this.bot.random()) / Math.max(0.05, this.talkativeness);
        return Math.round(minutes * 100);
    }

    /** Carries out what the language model came up with. */
    private act(calls: ToolCall[]): void {
        const { bot, journal } = this;
        let more = false;
        if (calls.length === 0) {
            bot.trace('decide', 'nothing');
        }
        for (const call of calls.slice(0, 5)) {
            const tool = tools.find(candidate => candidate.name === call.name);
            if (!tool) {
                continue;
            }
            bot.trace('decide', `${call.name} ${JSON.stringify(call.input)}`);
            const outcome = tool.run(bot, new Input(call.input));
            if (outcome.text) {
                journal.add(outcome.text);
                bot.trace('outcome', outcome.text);
            }
            more ||= outcome.more ?? false;
            this.excused ||= call.name === 'do';
        }
        this.wondering = false;

        if (more && this.step < 2) {
            this.ponder(this.subject, Urgency.HUMAN - 1, 0, this.expected ? 'expected' : 'optional', this.step + 1);
        }
    }

    /** How long ago the thing happened that we are responding to, in ticks. Time spent thinking counts as time spent typing. */
    get headStart(): number {
        const since = World.currentTick - this.promptedAt;
        return since < 200 ? since : 0;
    }

    /** We said something out loud or in private. */
    spoke(text: string, to: string | null): void {
        const line = to ? `you whispered to ${to}: ${text}` : `you said: ${text}`;
        if (!this.journal.recalls(line)) {
            this.journal.add(line);
        }
        for (const talk of this.conversations.values()) {
            if (World.currentTick - talk.at < 60) {
                talk.at = World.currentTick;
            }
        }
    }

    reset(): void {
        this.journal.clear();
        this.conversations.clear();
        this.whispers.clear();
        this.reason = null;
        this.answer = null;
        this.thinking = false;
        this.wondering = false;
        this.step = 0;
        this.nextMusing = 0;
        this.excused = false;
    }
}
