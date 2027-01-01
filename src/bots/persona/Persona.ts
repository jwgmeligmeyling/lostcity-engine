/** What kind of player somebody is, which decides how the account looks and what it spends its time on. */
export type Archetype = 'newbie' | 'casual' | 'skiller' | 'fighter' | 'ranger' | 'mage' | 'merchant' | 'pker' | 'quester' | 'veteran' | 'legend';

/** Who is behind the keyboard. Fixed for the lifetime of an account. All traits run from 0 to 1. */
export interface Persona {
    name: string;
    archetype: Archetype;
    gender: number;
    /** A few sentences about them, written to them: "You have been playing since the classic days and ...". */
    story: string;
    /** How they type, written to them: "You never use capitals and cut words short." */
    voice: string;

    /** How easily they start talking. */
    chatty: number;
    /** How nice they are to strangers. */
    friendly: number;
    /** How much they care about money. */
    greedy: number;
    /** How low they let their hitpoints get, and what they dare to fight. */
    bravery: number;
    /** How absorbed they get in what they are doing. */
    focus: number;
    /** How long they stick with one activity. */
    patience: number;

    /** Characters per tick. */
    typingSpeed: number;
    /** Run energy (0-1) at which they start running again. */
    runThreshold: number;

    /** How much they like each kind of activity, 1 is neutral. Keys are activity names or tags. */
    tastes: Record<string, number>;
    /** Town they consider home. */
    home: string;
    /** Debug name of something nearly nobody else has. */
    treasure?: string;
}
