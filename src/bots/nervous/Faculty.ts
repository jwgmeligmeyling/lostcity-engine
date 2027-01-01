import { Stimulus } from '#/bots/nervous/Stimulus.js';

/**
 * A part of the mind that works alongside whatever the body is doing: conversation, companionship, looking out for
 * trouble. A faculty may speak and make plans at any time, but has to go through {@link Mind.interrupt} to move.
 */
interface Faculty {
    /**
     * Something got through to us. Return true when this faculty deals with it and nobody after it should respond as
     * well: "follow me" is for the party, not something to make small talk about.
     */
    perceive?(stimulus: Stimulus): boolean | void;
    /** Called once per tick. */
    tick?(): void;
    /** The bot is leaving the game. */
    reset?(): void;
}

export default Faculty;
