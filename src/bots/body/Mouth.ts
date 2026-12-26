import type Bot from '#/bots/Bot.js';
import type { Topic } from '#/bots/cortex/Cortex.js';
import { resembles } from '#/bots/cortex/echo.js';
import World from '#/engine/World.js';
import Packet from '#/io/Packet.js';
import ClientGameProt from '#/network/game/client/ClientGameProt.js';
import ClientGameProtRepository from '#/network/game/client/ClientGameProtRepository.js';
import MessagePrivate from '#/network/game/client/model/MessagePrivate.js';
import MessagePublic from '#/network/game/client/model/MessagePublic.js';
import { toBase37, toSafeName } from '#/util/JString.js';
import WordPack from '#/wordenc/WordPack.js';

/** Chat colours and effects as typed in 2005 ("red:wave:selling lobs"). */
const COLOURS = ['yellow', 'red', 'green', 'cyan', 'purple', 'white', 'flash1', 'flash2', 'flash3', 'glow1', 'glow2', 'glow3'];
const EFFECTS = ['', 'wave', 'wave2', 'shake', 'scroll', 'slide'];

const LINE_LENGTH = 80;

interface Utterance {
    text: string;
    /** All of it, when it did not fit on one line. */
    whole: string;
    /** Name of the player to whisper to, or null to say it out loud. */
    to: string | null;
    about: Topic | null;
    isAdvert: boolean;
    isAside: boolean;
    notBefore: number;
    expires: number;
    colour: number;
    effect: number;
    headStart: number;
}

export interface SpeechOptions {
    /** Ticks to think before starting to type. */
    delay?: number;
    /** Whisper to this player instead of saying it out loud. */
    to?: string;
    /** Who this is an answer to. Everybody can hear it, but it is meant for them. */
    about?: Topic | null;
    /** Shouted at everybody who passes by, not something to remember as part of a conversation. */
    isAdvert?: boolean;
    /** Forget about it when it could not be said within this many ticks. */
    ttl?: number;
    colour?: string;
    effect?: string;
    /** Something to bridge a silence, like "sec". Not worth remembering, and not an answer to anything. */
    isAside?: boolean;
    /** Ticks that were already spent on it: we started typing while we were still thinking. */
    headStart?: number;
}

/**
 * Speech. Messages are typed at a human speed, one at a time, and while the bot is typing its hands are not on the
 * mouse. This is what makes a bot fall silent halfway a sentence because a tree went down, and stand around for a few
 * seconds because it was telling you something.
 */
export default class Mouth {
    private readonly queue: Utterance[] = [];
    private current: Utterance | null = null;
    private doneAt: number = 0;

    /** How many lines we wanted to say so far. */
    count: number = 0;
    /** Tick at which we last said something out loud. */
    lastSaid: number = -1000;
    /** The last things we said out loud, most recent last. */
    readonly recent: string[] = [];
    /** The last things we said to anybody, most recent last. */
    private readonly said: { text: string; to: string | null; at: number }[] = [];

    constructor(private readonly bot: Bot) {}

    get isTyping(): boolean {
        return this.current !== null;
    }

    /** Whether there is anything still waiting to be said. */
    get isBusy(): boolean {
        return this.current !== null || this.queue.length > 0;
    }

    /** Everything we are about to say. */
    get pending(): string[] {
        return [this.current, ...this.queue].filter(utterance => utterance !== null).map(utterance => utterance.text);
    }

    /**
     * Tick at which we last said this to somebody, or something so much like it that nobody can tell the difference. The
     * same when we are about to. When it is not meant for anybody, everybody who is around has heard all of it.
     */
    toldAt(text: string, to: string | null, isAnswer: boolean = false): number {
        const line = text.toLowerCase();
        if ([this.current, ...this.queue].some(utterance => utterance && resembles(utterance.whole, line, isAnswer))) {
            return World.currentTick;
        }
        return this.said.findLast(said => (to === null || said.to === null || toSafeName(said.to) === toSafeName(to)) && resembles(said.text, line, isAnswer))?.at ?? -Infinity;
    }

    /** Whether we said anything at all to somebody in the last so many ticks. */
    spokeTo(name: string, ticks: number): boolean {
        return this.said.some(({ to, at }) => to !== null && toSafeName(to) === toSafeName(name) && World.currentTick - at <= ticks);
    }

    say(text: string, options: SpeechOptions = {}): void {
        const now = World.currentTick;
        let notBefore = now + Math.max(0, Math.round(options.delay ?? 0));
        for (const line of splitLines(text)) {
            this.queue.push({
                text: line,
                whole: text.toLowerCase(),
                to: options.to ?? null,
                about: options.about ?? null,
                isAdvert: options.isAdvert ?? false,
                isAside: options.isAside ?? false,
                notBefore,
                expires: notBefore + (options.ttl ?? 50),
                colour: Math.max(0, COLOURS.indexOf(options.colour ?? '')),
                effect: Math.max(0, EFFECTS.indexOf(options.effect ?? '')),
                headStart: notBefore === now ? (options.headStart ?? 0) : 0
            });
            notBefore++;
            this.count++;
        }
    }

    whisper(name: string, text: string, options: SpeechOptions = {}): void {
        this.say(text, { ...options, to: name });
    }

    /** Stop talking, for example because there is a dragon. */
    hush(): void {
        this.queue.length = 0;
        this.current = null;
    }

    tick(): void {
        const now = World.currentTick;

        if (this.current && now >= this.doneAt) {
            if (this.utter(this.current)) {
                this.current = null;
            } else if (now > this.current.expires) {
                this.current = null;
            }
        }

        if (this.current) {
            return;
        }

        while (this.queue.length > 0 && this.queue[0].expires < now) {
            this.queue.shift();
        }

        const next = this.queue[0];
        if (next && next.notBefore <= now) {
            this.queue.shift();
            this.current = next;
            const effort = Math.max(1, Math.round(next.text.length / this.bot.persona.typingSpeed) - next.headStart);
            // whoever is waiting for an answer does not care how fast we type
            this.doneAt = now + (next.headStart >= 10 ? Math.min(3, effort) : next.about ? Math.min(Math.max(2, 8 - next.headStart), effort) : effort);
        }
    }

    private utter(utterance: Utterance): boolean {
        const me = this.bot.player;
        if (me.socialProtect) {
            return false;
        }

        const input = packText(utterance.text);
        if (utterance.to !== null) {
            const sent = ClientGameProtRepository.getHandler(ClientGameProt.MESSAGE_PRIVATE)?.handle(new MessagePrivate(toBase37(utterance.to), input), me) ?? false;
            if (sent) {
                this.remember(utterance);
                this.bot.cortex.spoke(utterance.text, utterance);
                this.bot.trace('whisper', `(to ${utterance.to}) ${utterance.text}`);
            }
            return sent;
        }

        const said = ClientGameProtRepository.getHandler(ClientGameProt.MESSAGE_PUBLIC)?.handle(new MessagePublic(input, utterance.colour, utterance.effect), me) ?? false;
        if (said) {
            this.lastSaid = World.currentTick;
            this.bot.trace('say', utterance.text);
            if (utterance.isAside) {
                return true;
            }
            this.recent.push(utterance.text.toLowerCase());
            if (this.recent.length > 8) {
                this.recent.shift();
            }
            if (!utterance.isAdvert) {
                this.remember(utterance);
            }
            this.bot.cortex.spoke(utterance.text, utterance);
        }
        return said;
    }

    private remember({ whole, to, about }: Utterance): void {
        this.said.push({ text: whole, to: to ?? about?.name ?? null, at: World.currentTick });
        if (this.said.length > 40) {
            this.said.shift();
        }
    }
}

export function packText(text: string): Uint8Array {
    const buf = Packet.alloc(0);
    WordPack.pack(buf, text);
    const packed = new Uint8Array(buf.pos);
    buf.pos = 0;
    buf.gdata(packed, 0, packed.length);
    buf.release();
    return packed;
}

/** Breaks a long text into chat lines at word boundaries. */
export function splitLines(text: string): string[] {
    const lines: string[] = [];
    let line = '';
    for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) {
        if (line.length > 0 && line.length + 1 + word.length > LINE_LENGTH) {
            lines.push(line);
            line = '';
        }
        line = line.length > 0 ? `${line} ${word}` : word.slice(0, LINE_LENGTH);
    }
    if (line.length > 0) {
        lines.push(line);
    }
    return lines;
}
