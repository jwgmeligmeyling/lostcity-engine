import fs from 'fs';

import { printException } from '#/util/Logger.js';

/**
 * Writes a file in one go, so that whoever reads it finds either the old content or the new, and never half of it.
 * Returns whether that worked. A full disk is no reason for the world to stand still: there is always a next time.
 */
export function write(file: string, content: string | Uint8Array): boolean {
    try {
        fs.writeFileSync(`${file}.new`, content);
        fs.renameSync(`${file}.new`, file);
        return true;
    } catch (err) {
        printException(`[Bots] Could not write ${file}`, err);
        return false;
    }
}

/**
 * Turns a file with json into something else, or returns null when that is not possible. What can not be read is put
 * aside, because the next {@link write} would wipe out whatever can still be saved of it.
 */
export function read<T, R>(file: string, use: (content: T) => R): R | null {
    if (!fs.existsSync(file)) {
        return null;
    }
    try {
        return use(JSON.parse(fs.readFileSync(file, 'utf8')) as T);
    } catch (err) {
        printException(`[Bots] Could not read ${file}, continuing without it. It is still there as ${file}.broken`, err);
        fs.renameSync(file, `${file}.broken`);
        return null;
    }
}
