import { distance, Place } from '#/bots/body/Eyes.js';
import { Order } from '#/bots/life/Activity.js';

/** Words that say nothing about what somebody wants. */
const FILLER = new Set(['some', 'the', 'a', 'an', 'of', 'more', 'few', 'lots', 'my', 'any', 'tree', 'trees', 'log', 'logs', 'raw', 'ore', 'ores', 'rock', 'rocks', 'bar', 'bars']);

/** The words that matter, in singular: "Yew trees" is about "yew". */
function essence(text: string): string[] {
    const words = text
        .toLowerCase()
        .replace(/['’]/g, '')
        .split(/[^a-z0-9]+/)
        .filter(word => word);
    const meaningful = words.filter(word => !FILLER.has(word));
    return (meaningful.length > 0 ? meaningful : words).map(word => word.replace(/(?<=\w{2})(ies)$/, 'y').replace(/(?<=\w{2}[^s])s$/, ''));
}

/** Finds what somebody asked for in a list of possibilities, by name: "willows", "yew logs", "hill giant". */
export function findTarget<T>(options: readonly T[], name: (option: T) => string, wanted: string): T | null {
    const words = essence(wanted);
    if (words.length === 0) {
        return null;
    }
    let best: { option: T; score: number } | null = null;
    for (const option of options) {
        const own = essence(name(option));
        const shared = words.filter(word => own.some(other => other === word || (word.length >= 4 && other.startsWith(word)) || (other.length >= 4 && word.startsWith(other)))).length;
        const score = shared / words.length + shared / own.length;
        if (shared > 0 && (!best || score > best.score)) {
            best = { option, score };
        }
    }
    return best && best.score >= 0.75 ? best.option : null;
}

/** Narrows places down to those at or near the place somebody has in mind. All of them when they did not say. */
export function placesFor<T extends Place>(order: Order, places: readonly T[], radius: number = 90): T[] {
    const { place } = order;
    if (!place) {
        return [...places];
    }
    const exact = places.filter(candidate => 'name' in candidate && candidate.name === place.name);
    return exact.length > 0 ? exact : places.filter(candidate => distance({ x: place.x, z: place.z % 6400 }, { x: candidate.x, z: candidate.z % 6400 }) <= radius);
}
