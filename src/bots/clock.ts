/** Milliseconds between two ticks. */
export const TICK = 600;

/**
 * What time it is for the players, in epoch milliseconds. Whatever they remember is dated with this, because ticks start
 * over when the server does. The lab replaces it: hours pass in minutes there.
 */
export const clock = { now: (): number => Date.now() };

/** How long something took or is ago, the way people put it. */
export function howLong(ms: number): string {
    const seconds = Math.max(0, Math.round(ms / 1000));
    if (seconds < 90) {
        return `${seconds} seconds`;
    }
    const minutes = Math.round(seconds / 60);
    if (minutes < 90) {
        return `${minutes} minutes`;
    }
    const hours = Math.round(minutes / 60);
    return hours < 36 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
}

/** When something happened, the way people put it. */
export function ago(at: number): string {
    const ms = clock.now() - at;
    return ms < 3000 ? 'just now' : `${howLong(ms)} ago`;
}
