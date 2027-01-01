import type Bot from '#/bots/Bot.js';
import { Place } from '#/bots/body/Eyes.js';
import { Flow } from '#/bots/nervous/Flow.js';

/** What exactly somebody has in mind. Everything is optional: whatever is left out is up to the activity. */
export interface Order {
    /** What to cut, catch, kill or make, in the words of a player: "willow", "hill giants", "steel platebody". */
    target?: string;
    /** Where to do it. */
    place?: Place & { name: string };
    /** Stop after this many. */
    amount?: number;
}

/** How a flow finds out when it is time for something else. */
export interface Session {
    readonly order: Order;
    /** The moment the bot has had enough of this. */
    readonly until: number;
    /** Whether to carry on. Check this between trips, not in the middle of something. */
    readonly going: boolean;
    /** Stop after this. The summary is what the bot remembers of it: "you caught 200 lobsters". */
    enough(summary?: string): void;
    /** It can not be done, and why: "you need an axe and can not afford one". Followed by a `return`. */
    fail(reason: string): void;
}

/**
 * Something players spend their time on: cutting willows, fighting cows, selling fish.
 *
 * An activity is written as a plain script that runs until `session.going` turns false. It never has to deal with chat,
 * level-ups, random events, hunger or other players: those are handled by the rest of the nervous system, which
 * suspends the activity when it needs the body. All it needs to do is not assume too much after a wait returned
 * `'disturbed'`.
 */
export interface Activity {
    /** Unique name, as the language model gets to see it: "woodcutting", "smelting". */
    name: string;
    /** Kind of activity. Personas can like or dislike these. */
    tags: string[];
    /** Skill that is trained, if any. */
    skill?: number;
    /** Minutes it takes at least to be worth the trouble. Without this, the patience of the bot is all that counts. */
    minutes?: number;

    /** What there is to choose from for this bot right now, most sensible first. Shown to the language model. */
    targets?(bot: Bot): string[];

    /**
     * How attractive this is to this bot right now. Zero when it is impossible or silly, around 1 when it is a sensible
     * thing to do for an account like this. Taste, variety and randomness are added by the caller.
     */
    appeal(bot: Bot): number;

    /** What the bot is doing, to follow "you are": "cutting willows at Draynor", "taking iron ore to the bank". */
    describe(bot: Bot): string;

    /** Does it. Returning early is fine, something else will be picked. */
    run(bot: Bot, session: Session): Flow<void>;
}
