/** Rolling dice about people who do not exist yet. Existing ones use the randomness of their {@link Bot}. */
export const chance = (probability: number): boolean => Math.random() < probability;

/** A whole number, both ends included. */
export const between = (min: number, max: number): number => min + Math.floor(Math.random() * (max - min + 1));

export const within = (min: number, max: number): number => min + Math.random() * (max - min);

/** Like {@link within}, but the middle is far more common than the ends. */
export const bell = (min: number, max: number): number => min + ((Math.random() + Math.random() + Math.random()) / 3) * (max - min);

export const pick = <T>(options: readonly T[]): T => options[Math.floor(Math.random() * options.length)];

export function shuffle<T>(options: readonly T[]): T[] {
    const deck = [...options];
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
}

/** Picks one, taking into account how likely each of them is. Null when none of them has a chance. */
export function draw<T>(options: readonly T[], weight: (option: T) => number): T | null {
    const weights = options.map(option => Math.max(0, weight(option)));
    let roll = Math.random() * weights.reduce((total, one) => total + one, 0);
    for (let i = 0; i < options.length; i++) {
        roll -= weights[i];
        if (roll < 0) {
            return options[i];
        }
    }
    return null;
}

/** Picks one key of a table of odds. */
export const drawKey = <K extends string>(odds: Partial<Record<K, number>>): K => draw(Object.keys(odds) as K[], key => odds[key] ?? 0)!;
