import type Bot from '#/bots/Bot.js';
import { clock } from '#/bots/clock.js';
import type { Line } from '#/bots/cortex/menu.js';
import { describePersona } from '#/bots/cortex/prompt.js';
import { describeSituation, whereabouts } from '#/bots/cortex/situation.js';
import type { Prompt, Turn } from '#/bots/llm/Model.js';
import { describeTable } from '#/bots/skills/trade.js';
import World from '#/engine/World.js';
import { toSafeName } from '#/util/JString.js';

/** Something that was said, or that happened in the meantime, and when. */
export interface Moment extends Turn {
    readonly at: number;
    /** What they typed. The text can have a note in front of it. Null for our own lines, and for what happened. */
    readonly heard: string | null;
}

/** What a thought is based on: a prompt without the parts that everybody has in common. */
export type Brief = Pick<Prompt, 'character' | 'situation' | 'talk' | 'partner'>;

const sentence = (text: string) => `(${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'})`;

/**
 * A conversation with one player, the way a language model understands it best: a chat. It begins with who we are and
 * what is going on, and after that the two of us take turns.
 *
 * Nothing that has been sent changes afterwards. What happens during the conversation is added to the end, in brackets.
 * A model on somebody's own computer remembers what it has read, so it only has to read the last line of a conversation
 * instead of everything we know, which is the difference between an answer now and an answer in half a minute.
 */
export default class Dialogue {
    /** After so many moments it is time to begin with a clean slate. What was said before is in our memory. */
    private static readonly LONGEST: number = 40;
    /** Ticks of silence after which too much has changed. */
    private static readonly PAUSE: number = 300;
    /** Things that happened that are still worth telling. */
    private static readonly NEWS: number = 4;

    private readonly moments: Moment[] = [];
    private opening: { character: string; situation: string } | null = null;
    /** Tick at which we wrote that. */
    private openedAt: number = 0;
    /** How many of the moments the model has seen, or goes before anything that it has not seen. */
    private sent: number = 0;
    /** The last entry of the journal that is a part of this. */
    private seen: number = 0;
    /** What we told about ourselves, to notice when that is no longer true. */
    private readonly told: Map<string, string> = new Map();
    /** Tick of the last thing that was said. */
    at: number = 0;

    constructor(
        private readonly bot: Bot,
        readonly name: string
    ) {}

    /** They said something. */
    hear(text: string, how: 'whispers' | 'to everybody around' | null = null): void {
        this.refresh();
        this.at = World.currentTick;
        this.catchUp();
        this.moments.push({ mine: false, text: how ? `(${how}) ${text}` : text, at: clock.now(), heard: text });
    }

    /** We said something, in response to a certain moment. They may have said more since then. */
    say(text: string, after: Moment | null = null): void {
        this.at = World.currentTick;
        let index = after ? this.moments.indexOf(after) + 1 : this.moments.length;
        if (after && index === 0) {
            index = this.moments.length;
        }
        while (this.moments[index]?.mine) {
            index++;
        }
        this.moments.splice(index, 0, { mine: true, text, at: clock.now(), heard: null });
        this.sent += index <= this.sent ? 1 : 0;
    }

    /** The last thing that they said or that happened. */
    get last(): Moment | null {
        return this.moments.at(-1) ?? null;
    }

    /** The last thing that they said. */
    get heard(): string {
        return this.moments.findLast(({ heard }) => heard !== null)?.heard ?? '';
    }

    /** What was said lately, oldest first, with what we are still typing. */
    lately(count: number, pending: readonly string[] = []): Line[] {
        const lines = this.moments.filter(({ mine, heard }) => mine || heard !== null).map(({ mine, text, heard, at }) => ({ mine, text: heard ?? text, at }));
        return [...lines, ...pending.map(text => ({ mine: true, text, at: clock.now() }))].slice(-count);
    }

    /** Everything there is to know for an answer. The `coda` is only for this thought, like a question or what was wrong with our last attempt. */
    brief(coda: readonly Turn[] = []): Brief {
        const { bot, moments } = this;
        this.refresh();
        if (moments.length > Dialogue.LONGEST) {
            this.close(6);
        }
        if (!this.opening) {
            const before = moments[0]?.at ?? Infinity;
            this.opening = { character: describePersona(bot.persona, bot.memory.goal), situation: describeSituation(bot, { about: this.name, before }) };
            this.seen = bot.cortex.journal.last;
            this.openedAt = World.currentTick;
            this.tell(false);
        }
        this.catchUp();
        this.tell(true);
        this.sent = moments.length;
        return { ...this.opening, talk: [...moments.map(({ mine, text }) => ({ mine, text })), ...coda], partner: this.name };
    }

    /** Everything that we already know for the first answer, before they said anything. */
    prepare(): Brief {
        if (this.moments.length === 0) {
            this.close(0);
        }
        return this.brief();
    }

    /** What we knew when they were last here is not what is going on now. */
    private refresh(): void {
        if (World.currentTick - Math.max(this.at, this.openedAt) > Dialogue.PAUSE) {
            this.close(0);
        }
    }

    /** Starts all over with only the last few moments. */
    private close(keep: number): void {
        this.moments.splice(0, this.moments.length - keep);
        this.opening = null;
        this.sent = 0;
        this.told.clear();
    }

    /** Adds something that happened, before whatever they said that we did not think about yet. */
    private insert(text: string): void {
        this.moments.splice(Math.min(this.sent, this.moments.length), 0, { mine: false, text: sentence(text), at: clock.now(), heard: null });
        this.sent++;
    }

    /** What happened since the last time, apart from what the two of us said. */
    private catchUp(): void {
        if (!this.opening) {
            return;
        }
        const { journal } = this.bot.cortex;
        const news = journal.since(this.seen).filter(({ talk }) => !talk || (!talk.mine && toSafeName(talk.who) !== toSafeName(this.name)));
        this.seen = journal.last;
        news.slice(-Dialogue.NEWS).forEach(({ text }) => this.insert(text));
    }

    /** What changed about ourselves since the last time that we mentioned it. */
    private tell(isNews: boolean): void {
        const { bot, told } = this;
        const facts = {
            doing: `you are ${whereabouts(bot.player)} now, ${bot.party.doing ?? bot.life.doing}`,
            table: describeTable(bot) ?? 'the trade window is closed'
        };
        for (const [key, text] of Object.entries(facts)) {
            if (told.get(key) !== text) {
                told.set(key, text);
                if (isNews) {
                    this.insert(text);
                }
            }
        }
    }
}
