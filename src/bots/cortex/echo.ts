/*
 * Small models have a favourite line and say it again and again, with another word in it or a smiley behind it. Nobody
 * believes in a player like that, so whatever comes too close to something we said before is not said.
 */

/** Words that make no difference to what a line says. */
const NOISE = new Set(
    'a an the to of is are r am im i me my u ur you your it its this that we us and or but so just rly really very lol haha hehe heh lmao rofl omg w00t woot xd hey yo m8 mate bro dude man nub nubs too here now then in on at for with be ya yea yeah yep ok well'.split(
        ' '
    )
);

/** Different ways to write the same word. */
const SPELLINGS: Record<string, string> = {
    wanna: 'want',
    wana: 'want',
    gonna: 'going',
    goin: 'going',
    gona: 'going',
    lets: 'let',
    cuz: 'because',
    coz: 'because',
    cos: 'because',
    wat: 'what',
    wot: 'what',
    wut: 'what',
    lvl: 'level',
    lvls: 'level',
    thx: 'thanks',
    ty: 'thanks',
    plz: 'please',
    pls: 'please'
};

function essence(line: string): Set<string> {
    const words = line
        .toLowerCase()
        .replace(/['’`]/g, '')
        .replace(/(.)\1{2,}/g, '$1$1')
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .map(word => SPELLINGS[word] ?? (word.length > 4 ? word.replace(/(?:ing|in|s)$/, '') : word));
    const meaning = words.filter(word => !NOISE.has(word));
    return new Set(meaning.length > 0 ? meaning : words);
}

/**
 * Whether two lines say about the same thing in about the same words. An answer gets more room: "fighting goblins" is
 * right for "how is it going" and for "what are you doing" as well, as long as it is not word for word the same.
 */
export function resembles(line: string, other: string, isAnswer: boolean = false): boolean {
    const [a, b] = [essence(line), essence(other)];
    if (a.size === 0 || b.size === 0) {
        return line.trim().toLowerCase() === other.trim().toLowerCase();
    }
    const shared = [...a].filter(word => b.has(word)).length;
    const least = Math.min(a.size, b.size);
    if (isAnswer) {
        return shared / (a.size + b.size - shared) >= 0.8;
    }
    // "53" is not an echo of "im 53, almost 54", but a whole sentence with one word less is
    return least < 3 ? shared === a.size && a.size === b.size : shared / least >= 0.75 && shared / Math.max(a.size, b.size) >= 0.5;
}

/** What people open a line with out of habit. Fine once, but not every time. Not the ones that mean something, like "nah thx". */
const OPENER = /^(w00+t|woo+t|lol|omg|haha|hehe|yo|hey|well(?! (?:done|played|said))|so(?! (?:do|did|am|is|are|was|can|will|far|many|much))|hmm+|ah+|oh+(?! no)|ooh+|dude|bro|m8|mate)\b[\s,!.]+(?=\S)/i;

/** A smiley or a laugh at the end. A model that is told to use one now and then does it in every line. */
const CLOSER = /\s+((?:[:;=]|(?<![a-z0-9])[x8])['-]?[()dpos|/\]]+|\(:|<3|lol|haha|hehe)\W*$/i;

/** Leaves out the first word or the smiley at the end when one of our last lines had the same one. */
export function vary(line: string, recent: readonly string[]): string {
    const isWorn = (pattern: RegExp, count: number) => {
        const habit = line.match(pattern)?.[1].toLowerCase();
        return habit !== undefined && recent.slice(-count).some(other => other.match(pattern)?.[1].toLowerCase() === habit);
    };
    const begun = isWorn(OPENER, 3) ? line.replace(OPENER, '') : line;
    return isWorn(CLOSER, 2) ? begun.replace(CLOSER, '') : begun;
}
