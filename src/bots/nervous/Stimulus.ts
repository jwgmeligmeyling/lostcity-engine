import type Npc from '#/engine/entity/Npc.js';
import type Player from '#/engine/entity/Player.js';

/** Something that happened in the world, as noticed by a bot's senses. */
export type Stimulus =
    /** Somebody said something within earshot. */
    | { kind: 'chat'; from: Player; text: string; distance: number }
    /** A private message. */
    | { kind: 'whisper'; from: string; text: string }
    /** A line of text from the game itself. */
    | { kind: 'message'; text: string }
    /** Somebody wants to trade or duel. */
    | { kind: 'request'; what: 'trade' | 'duel'; from: string }
    /** We took a hit. */
    | { kind: 'hurt'; damage: number }
    /** Hitpoints reached zero. */
    | { kind: 'death' }
    /** We gained a level. */
    | { kind: 'level'; stat: number; level: number }
    /** We gained experience. */
    | { kind: 'xp'; stat: number; amount: number }
    /** Another player walked into view. */
    | { kind: 'arrival'; who: Player }
    /** Another player left our view. */
    | { kind: 'departure'; slot: number; name: string }
    /** An npc appeared nearby that was not there before. */
    | { kind: 'npc'; npc: Npc }
    /** Something turned its attention to us: somebody is following, attacking or talking to us. */
    | { kind: 'attention'; from: Player | Npc }
    /** Another player did something visible: an emote, a level up, a big hit. */
    | { kind: 'sight'; who: Player; what: 'emote' | 'level' | 'hit' | 'death' | 'teleport'; value: number }
    /** Something landed on the ground nearby. `mine` when nobody else can see it yet. */
    | { kind: 'loot'; obj: number; count: number; x: number; z: number; mine: boolean }
    /** A friend logged in or out. */
    | { kind: 'friend'; name: string; online: boolean };

export type StimulusKind = Stimulus['kind'];
export type StimulusOf<K extends StimulusKind> = Extract<Stimulus, { kind: K }>;
